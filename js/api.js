// REST de la práctica 3.3. El token vive solo en la sesión del juego.
export const BASE_URL = "https://nexus-vr-proxy.vercel.app/api";

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryable = status === 0 || status === 408 || status === 429 || status >= 500;
  }
}

async function request(path, { method = "GET", token, body } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`${BASE_URL}${path}`, {
      method, headers, signal: controller.signal, cache: "no-store",
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let data;
    try { data = await response.json(); }
    catch { throw new ApiError("Respuesta no JSON del servidor", response.ok ? 0 : response.status); }
    if (!response.ok) {
      throw new ApiError(typeof data?.detail === "string" ? data.detail : `HTTP ${response.status}`, response.status);
    }
    return data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("Sin confirmación de red o tiempo de espera agotado");
  } finally { clearTimeout(timeout); }
}

export const api = Object.freeze({
  start: () => request("/intentos", { method: "POST" }),
  classify: (id, token, body) => request(`/intentos/${id}/eventos`, { method: "POST", token, body }),
  dashboard: id => request(`/intentos/${id}/dashboard`),
  finish: (id, token) => request(`/intentos/${id}/finalizar`, { method: "PUT", token }),
  cancel: (id, token) => request(`/intentos/${id}/cancelar`, { method: "PUT", token }),
  // Mejor esfuerzo al cerrar la página: no sustituye la cancelación confirmada.
  cancelOnExit(id, token) {
    return fetch(`${BASE_URL}/intentos/${id}/cancelar`, {
      method: "PUT", headers: { Authorization: `Bearer ${token}` },
      keepalive: true, cache: "no-store"
    }).catch(() => {});
  }
});
