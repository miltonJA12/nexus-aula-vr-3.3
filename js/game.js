import * as CANNON from "cannon-es";
import { api, ApiError } from "./api.js";

import {
  playStart,
  playCorrect,
  playError,
  playReset,
  playFinish
} from "./audio.js";

const STABILITY_SECONDS = 0.8;
const MAX_STABLE_SPEED = 0.18;
const RECOVERY_SECONDS = 1.5;

const SPAWN_SLOTS = [
  [-0.42, -0.20],
  [0, -0.20],
  [0.42, -0.20],
  [-0.22, 0.20],
  [0.22, 0.20]
];

function shuffle(values) {
  const result = [...values];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

function randomDistribution(categories) {
  const result = Array.from(
    { length: 4 },
    () => []
  );

  for (const category of categories) {
    for (let table = 0; table < 4; table++) {
      result[table].push(category);
    }
  }

  const extraTables = shuffle([0, 1, 2, 3]);

  categories.forEach((category, index) => {
    result[extraTables[index]].push(category);
  });

  return result.map(shuffle);
}

export function createGame({
  pieces,
  containers,
  tables,
  world,
  onChange = () => {},
  beforeReset = () => {},
  transport = api
}) {
  const categoryIds = containers.map(c => c.id);

  let state;
  let session = null; // No exponer el token en getState ni en NEXUS_DEBUG.
  let queue = [];
  let draining = false;
  let closing = false;
  let abandonRequested = false;
  let anchor = 0;
  let anchorElapsed = 0;

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const elapsedNow = () => session
    ? Math.max(0, anchorElapsed + (performance.now() - anchor) / 1000)
    : state.elapsed;

  function sync(label, message) {
    state.sync = label;
    state.pending = queue.length;
    if (message) state.message = message;
    notify();
  }

  async function retry(operation, label) {
    let attempts = 0;
    for (;;) {
      try { return await operation(); }
      catch (error) {
        if (!error.retryable) throw error;
        const wait = Math.min(15000, 750 * 2 ** Math.min(attempts++, 5)) + Math.random() * 250;
        sync("REINTENTANDO", `${label}: sin confirmacion. Reintento automatico.`);
        await sleep(wait);
      }
    }
  }

  function failure(error) {
    state.elapsed = elapsedNow();
    state.status = "error";
    if ([401, 403, 404].includes(error.status)) {
      // La sesión ya no permite escrituras. No dar por guardados los pendientes.
      session = null;
      for (const item of queue) item.piece._syncPending = false;
      queue = [];
      sync("SESION PERDIDA", "Sesion rechazada. Pendientes sin confirmar. Reinicia.");
    } else {
      sync("ERROR", `HTTP ${error.status || "?"}: ${error.message}`);
    }
  }


  function initialState() {
    return {
      status: "preparado",
      sync: "SIN INTENTO",
      pending: 0,
      idIntento: null,
      elapsed: 0,
      correct: 0,
      errors: 0,
      attempts: 0,
      progress: Object.fromEntries(
        categoryIds.map(id => [id, 0])
      ),
      completionTimes: Object.fromEntries(
        categoryIds.map(id => [id, null])
      ),
      message: "Presiona COMENZAR para iniciar."
    };
  }

  function getState() {
    return {
      ...state,
      elapsed: session && ["jugando", "finalizando", "cancelando"].includes(state.status)
        ? elapsedNow() : state.elapsed,
      canReset: !draining && !closing && queue.length === 0 && state.status !== "conectando",
      canRetry: state.status === "error" && !!session && queue.length > 0 && !draining,
      progress: { ...state.progress },
      completionTimes: {
        ...state.completionTimes
      },
      precision: state.attempts > 0
        ? state.correct / state.attempts * 100
        : 0
    };
  }

  function notify() {
    onChange(getState());
  }

  function resetPieceTracking(piece) {
    piece._stableTime = 0;
    piece._wrongTime = 0;
    piece._wrongContainer = null;
    piece._recoveryTime = 0;
    piece._counted = false;
    piece._errorRegistered = false;
    piece._needsRecovery = false;
    piece._syncPending = false;
  }

  function findContainer(piece) {
    const body = piece.body;
    const position = body.position;

    // Actualizar los limites fisicos reales.
    body.updateAABB();

    const bounds = body.aabb;
    const lower = bounds.lowerBound;
    const upper = bounds.upperBound;

    const tolerance = 0.015;

    return containers.find(container => {
      const v = container.interior;

      return (
        lower.x >= v.minX - tolerance &&
        upper.x <= v.maxX + tolerance &&
        lower.z >= v.minZ - tolerance &&
        upper.z <= v.maxZ + tolerance &&
        lower.y >= v.floorY - tolerance &&
        position.y > v.floorY &&
        position.y < v.rimY - 0.03
      );
    }) || null;
  }

  function stopped(piece) {
    return (
      piece.body.velocity.length() < MAX_STABLE_SPEED &&
      piece.body.angularVelocity.length() < 0.45
    );
  }

  function restorePiece(piece) {
    if (piece._syncPending) return false;
    const table = tables[piece.tableIndex];

    const topY = table.userData.surfaceY;
    const x = table.position.x;
    const z = table.position.z;

    const occupied = pieces.filter(other =>
      other !== piece &&
      other.state !== "clasificado" &&
      other.state !== "sujeto" &&
      other.tableIndex === piece.tableIndex &&
      other.body.position.y > topY - 0.15
    );

    const slots = shuffle(SPAWN_SLOTS);
    let chosen = slots[0];

    for (const slot of slots) {
      const sx = x + slot[0];
      const sz = z + slot[1];

      const free = occupied.every(other => {
        const dx = other.body.position.x - sx;
        const dz = other.body.position.z - sz;

        return Math.hypot(dx, dz) > 0.34;
      });

      if (free) {
        chosen = slot;
        break;
      }
    }

    const body = piece.body;

    body.type = CANNON.Body.DYNAMIC;
    body.mass = piece.originalMass ?? 0.35;
    body.updateMassProperties();

    body.position.set(
      x + chosen[0],
      topY + 0.3,
      z + chosen[1]
    );

    body.quaternion.setFromAxisAngle(
      new CANNON.Vec3(0, 1, 0),
      Math.random() * Math.PI * 2
    );

    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);

    body.aabbNeedsUpdate = true;
    body.wakeUp();

    piece.state = "disponible";

    resetPieceTracking(piece);

    world.broadphase.dirty = true;
  }

  // Conserva el retorno booleano síncrono para los botones WebXR existentes.
  function start() {
    if (state.status === "error" && session && queue.length && !draining) {
      state.status = "jugando";
      void drain();
      return true;
    }
    if (state.status !== "preparado") return false;
    state.status = "conectando";
    sync("CONECTANDO", "Creando intento en el servidor...");
    // No reintentar automáticamente POST /intentos: no es idempotente.
    void (async () => {
      try {
        const result = await transport.start();
        if (!Number.isInteger(result?.id_intento) || !/^[0-9a-f]{64}$/i.test(result?.token || "")) {
          throw new ApiError("Creacion sin ID o token valido");
        }
        session = { id: result.id_intento, token: result.token };
        state.idIntento = session.id;
        anchor = performance.now();
        anchorElapsed = 0;
        state.status = "jugando";
        if (abandonRequested) { void closeAttempt(false); return; }
        playStart();
        sync("SINCRONIZADO", "Clasifica las 20 figuras.");
      } catch (error) {
        state.status = "preparado";
        abandonRequested = false;
        sync("ERROR", "Inicio sin confirmar. Puede existir un intento remoto.");
      }
    })();
    return true;
  }

  function reset() {
    if (!getState().canReset) {
      notify();
      return false;
    }
    if (session) { void closeAttempt(state.correct === pieces.length); return true; }
    resetLocal();
    return true;
  }

  function resetLocal() {
    beforeReset();
    session = null;
    queue = [];
    abandonRequested = false;
    state = initialState();

    containers.forEach(container => {
      container.count = 0;
    });

    const distribution =
      randomDistribution(categoryIds);

    const slotsByTable = Array.from(
      { length: 4 },
      () => shuffle(SPAWN_SLOTS)
    );

    const remaining = [...pieces];

    distribution.forEach(
      (categories, tableIndex) => {
        const table = tables[tableIndex];

        categories.forEach(
          (category, slotIndex) => {
            const index = remaining.findIndex(
              piece => piece.category === category
            );

            if (index < 0) {
              throw new Error(
                "No se encontró una figura disponible."
              );
            }

            const piece = remaining.splice(
              index,
              1
            )[0];

            const [dx, dz] =
              slotsByTable[tableIndex][slotIndex];

            const body = piece.body;

            piece.tableIndex = tableIndex;
            piece.state = "disponible";

            resetPieceTracking(piece);

            body.type = CANNON.Body.DYNAMIC;
            body.mass = piece.originalMass ?? 0.35;
            body.updateMassProperties();

            body.position.set(
              table.position.x + dx,
              table.userData.surfaceY + 0.3,
              table.position.z + dz
            );

            body.quaternion.setFromAxisAngle(
              new CANNON.Vec3(0, 1, 0),
              Math.random() * Math.PI * 2
            );

            body.velocity.set(0, 0, 0);
            body.angularVelocity.set(0, 0, 0);

            body.aabbNeedsUpdate = true;
            body.wakeUp();
          }
        );
      }
    );

    world.broadphase.dirty = true;

    playReset();
    notify();

    return true;
  }

  // El estado clasificado se usa como bloqueo de selección compatible con
  // los punteros originales. _syncPending distingue bloqueo de confirmación.
  // El score NO cambia hasta recibir la respuesta de MySQL.
  function enqueue(piece, container) {
    if (piece._syncPending || piece._counted || piece._errorRegistered || !session) return;
    const event = {
      codigo: piece.codigo,
      id_contenedor: container.id_contenedor,
      clave_evento: crypto.randomUUID()
    };
    piece._syncPending = true;
    piece.state = "clasificado";
    piece.body.velocity.set(0, 0, 0);
    piece.body.angularVelocity.set(0, 0, 0);
    piece.body.sleep();
    queue.push({ piece, container, event });
    sync("PENDIENTE", "Deposito estable. Esperando confirmacion del servidor.");
    void drain();
  }

  function applyConfirmed(item, result) {
    const { piece, container, event } = item;
    if (result?.clave_evento !== event.clave_evento || result?.id_intento !== session.id ||
        result?.codigo !== event.codigo || ![0, 1, false, true].includes(result?.es_correcto)) {
      throw new ApiError("Evento sin confirmacion verificable");
    }
    piece._syncPending = false;
    state.attempts++;
    const seconds = Number(result.tiempo_transcurrido_ms) / 1000;
    if (Number.isFinite(seconds)) {
      anchorElapsed = Math.max(elapsedNow(), seconds);
      anchor = performance.now();
    }
    if (Number(result.es_correcto) === 1) {
      piece._counted = true;
      piece.state = "clasificado";
      state.correct++;
      state.progress[container.id]++;
      container.count++;
      piece.body.velocity.set(0, 0, 0);
      piece.body.angularVelocity.set(0, 0, 0);
      piece.body.sleep();
      if (container.count === 5) {
        state.completionTimes[container.id] = Number.isFinite(seconds) ? seconds : null;
      }
      state.message = `Correcto confirmado: ${container.name} (${container.count}/5).`;
      playCorrect();
    } else {
      piece._errorRegistered = true;
      piece._needsRecovery = true;
      piece._recoveryTime = 0;
      piece.state = "error";
      state.errors++;
      state.message = `Error confirmado: ${piece.category} en ${container.name}.`;
      playError();
    }
  }

  async function drain() {
    if (draining || !session) return;
    draining = true;
    try {
      while (queue.length) {
        const item = queue[0];
        const result = await retry(async () => {
          const data = await transport.classify(session.id, session.token, item.event);
          // Una respuesta ambigua se vuelve a solicitar con el mismo UUID.
          if (data?.clave_evento !== item.event.clave_evento || data?.id_intento !== session.id ||
              data?.codigo !== item.event.codigo || ![0, 1, false, true].includes(data?.es_correcto)) {
            throw new ApiError("Evento sin confirmacion verificable");
          }
          return data;
        }, "Clasificacion");
        applyConfirmed(item, result);
        queue.shift();
        sync(queue.length ? "PENDIENTE" : "SINCRONIZADO");
      }
    } catch (error) {
      failure(error);
    } finally {
      draining = false;
      notify();
    }
    if (state.status === "jugando" && session && !queue.length) {
      if (state.correct === pieces.length) void closeAttempt(true);
      else if (abandonRequested) void closeAttempt(false);
    }
  }

  async function closeAttempt(completed) {
    if (closing || draining || queue.length || !session) return;
    closing = true;
    state.status = completed ? "finalizando" : "cancelando";
    sync("PENDIENTE", completed ? "20/20. Confirmando finalizacion..." : "Confirmando cancelacion...");
    try {
      const result = await retry(async () => {
        const data = await (completed
          ? transport.finish(session.id, session.token)
          : transport.cancel(session.id, session.token));
        if (data?.id_intento !== session.id || data?.estado !== (completed ? "FINALIZADO" : "CANCELADO")) {
          throw new ApiError("Cierre sin confirmacion verificable");
        }
        return data;
      }, completed ? "Finalizacion" : "Cancelacion");
      state.elapsed = Number(result.tiempo_transcurrido_ms) / 1000;
      session = null;
      abandonRequested = false;
      if (completed) {
        state.status = "completado";
        sync("SINCRONIZADO", "Laboratorio completado y guardado: 20/20.");
        playFinish();
      } else {
        resetLocal();
        sync("CANCELADO", "Intento cancelado y guardado. Listo para comenzar.");
      }
    } catch (error) { failure(error); }
    finally { closing = false; notify(); }
  }

  function abandon() {
    if (!session && state.status !== "conectando") return;
    abandonRequested = true;
    if (session && !draining && !closing && queue.length === 0) {
      void closeAttempt(state.correct === pieces.length);
    } else if (state.status === "jugando") {
      sync("PENDIENTE", "Salida VR: esperando confirmar cola antes de cerrar.");
    }
  }

  function abandonOnPageHide() {
    if (session && !queue.length && !draining && !closing) {
      void transport.cancelOnExit(session.id, session.token);
    }
  }

  function update(dt) {
    if (state.status !== "jugando" || abandonRequested) {
      return;
    }

    state.elapsed = elapsedNow();

    for (const piece of pieces) {
      if (
        piece.state === "clasificado" ||
        piece.state === "sujeto"
      ) {
        continue;
      }

      if (piece._needsRecovery) {
        piece._recoveryTime += dt;

        if (
          piece._recoveryTime >= RECOVERY_SECONDS
        ) {
          restorePiece(piece);
        }

        continue;
      }

      const container = findContainer(piece);

      if (!container) {
        piece._stableTime = 0;
        piece._wrongTime = 0;
        piece._wrongContainer = null;
        continue;
      }

      if (
        piece.state !== "liberado" &&
        piece.state !== "estabilizandose"
      ) {
        continue;
      }

      if (!stopped(piece)) {
        piece._stableTime = 0;
        piece._wrongTime = 0;
        piece.state = "liberado";
        continue;
      }

      piece.state = "estabilizandose";

      if (container.id === piece.category) {
        piece._stableTime += dt;
        piece._wrongTime = 0;

        if (
          piece._stableTime >= STABILITY_SECONDS
        ) {
          enqueue(piece, container);
        }
      } else {
        if (
          piece._wrongContainer !== container.id
        ) {
          piece._wrongContainer = container.id;
          piece._wrongTime = 0;
        }

        piece._wrongTime += dt;

        if (
          piece._wrongTime >= STABILITY_SECONDS
        ) {
          enqueue(piece, container);
        }
      }
    }
  }

  state = initialState();

  return {
    start,
    reset,
    update,
    getState,
    abandon,
    abandonOnPageHide,
    restorePiece
  };
}
