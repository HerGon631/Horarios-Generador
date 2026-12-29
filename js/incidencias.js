import { createIncidenciaDoc, updateIncidencia } from "./firestore-sync.js";

export async function crearSolicitudIncidencia({
  staffId,
  areaId,
  tipo,
  fechaInicio,
  fechaFin,
  detalle = "",
  creadoPorUid = ""
}) {
  const estadoInicial = tipo === "incapacidad" ? "pendiente_validacion" : "pendiente";
  return createIncidenciaDoc({
    staffId,
    areaId,
    tipo,
    fechaInicio,
    fechaFin: fechaFin || fechaInicio,
    detalle,
    estado: estadoInicial,
    creadoPorUid
  });
}

export async function resolverIncidencia({ incidenciaId, tipo, nuevoEstado, session }) {
  const role = session?.role;
  if (role !== "gestor" && role !== "admin") {
    throw new Error("Solo gestor o admin pueden autorizar o validar incidencias.");
  }
  if (tipo === "incapacidad" && nuevoEstado !== "validada") {
    throw new Error("Las incapacidades solo pueden marcarse como validadas.");
  }
  await updateIncidencia(incidenciaId, {
    estado: nuevoEstado,
    resueltoPorUid: session.uid || ""
  });
}

export function filtrarIncidenciasActivas(incidencias = []) {
  return incidencias.filter((i) => i.estado === "autorizada" || i.estado === "validada");
}
