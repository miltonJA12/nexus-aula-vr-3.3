// NEXUS Aula VR - Practica 3.3
// Contrato de identificadores con MySQL

export const TOTAL_OBJECTS = 20;
export const OBJECTS_PER_CATEGORY = 5;

export const SQL_CATEGORIES = Object.freeze({
  esfera: Object.freeze({
    prefix: "ESF",
    containerId: 1
  }),
  cubo: Object.freeze({
    prefix: "CUB",
    containerId: 2
  }),
  piramide: Object.freeze({
    prefix: "PIR",
    containerId: 3
  }),
  prisma: Object.freeze({
    prefix: "HEX",
    containerId: 4
  })
});

export function getObjectCode(category, index) {
  const config = SQL_CATEGORIES[category];

  if (!config) {
    throw new Error(`Categoria desconocida: ${category}`);
  }

  if (
    !Number.isInteger(index) ||
    index < 1 ||
    index > OBJECTS_PER_CATEGORY
  ) {
    throw new Error(`Indice de figura invalido: ${index}`);
  }

  return `${config.prefix}-${String(index).padStart(2, "0")}`;
}

export function getContainerId(category) {
  const config = SQL_CATEGORIES[category];

  if (!config) {
    throw new Error(`Contenedor desconocido: ${category}`);
  }

  return config.containerId;
}
