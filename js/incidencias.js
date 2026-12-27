import { collection, addDoc, doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";

export function filtrarIncidenciasActivas(incidencias = []) {
  return incidencias.filter((i) => i.estado === "autorizada" || i.estado === "validada");
}

export function crearSolicitudIncidencia({ staffId, areaId, tipo, fechaInicio, fechaFin, detalle = "", creadoPorUid = "anon" }) {
  const estado = tipo === "incapacidad" ? "pendiente_validacion" : "pendiente";
  return addDoc(collection(db, "incidencias"), {
    staffId, areaId, tipo, fechaInicio, fechaFin: fechaFin || fechaInicio, detalle, estado, creadoPorUid, createdAt: serverTimestamp()
  });
}

export function resolverIncidencia({ incidenciaId, tipo, nuevoEstado, session }) {
  const patch = {
    estado: nuevoEstado,
    resueltoPorUid: session?.uid || "",
    resueltoPorRol: session?.role || "",
    resueltoEn: serverTimestamp()
  };
  if (tipo === "incapacidad" && nuevoEstado === "validada") patch.validadaPorRH = true;
  return setDoc(doc(db, "incidencias", incidenciaId), patch, { merge: true });
}
