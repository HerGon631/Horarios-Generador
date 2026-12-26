import { collection, addDoc, doc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { db, storage } from "./firebase-config.js";

export async function crearSolicitudIncidencia({ staffId, areaId, tipo, fechaInicio, fechaFin, detalle = "", archivo = null, creadoPorUid }) {
  let documentoUrl = null;
  if (tipo === "incapacidad" && archivo) {
    const safeName = `${Date.now()}_${archivo.name.replace(/\s+/g, "_")}`;
    const fileRef = ref(storage, `incapacidades/${staffId}/${safeName}`);
    await uploadBytes(fileRef, archivo);
    documentoUrl = await getDownloadURL(fileRef);
  }
  const esIncapacidad = tipo === "incapacidad";
  return addDoc(collection(db, "incidencias"), {
    staffId, areaId, tipo, fechaInicio, fechaFin, detalle, documentoUrl,
    estado: esIncapacidad ? "pendiente_validacion" : "pendiente",
    descansoAbsorbido: esIncapacidad,
    creadoPorUid, autorizadoPorUid: null, createdAt: serverTimestamp()
  });
}

export async function resolverIncidencia({ incidenciaId, tipo, nuevoEstado, session }) {
  if (session?.role !== "gestor") {
    throw new Error("Solo un usuario con rol 'gestor' puede resolver incidencias.");
  }
  if (tipo === "incapacidad" && nuevoEstado === "denegada") {
    throw new Error("Las incapacidades no pueden ser denegadas.");
  }
  await updateDoc(doc(db, "incidencias", incidenciaId), {
    estado: nuevoEstado, autorizadoPorUid: session.uid, resolvedAt: serverTimestamp()
  });
}

export function filtrarIncidenciasActivas(incidencias = []) {
  return incidencias.filter(
    (inc) => inc.estado === "autorizada" || inc.estado === "validada" || (inc.tipo === "incapacidad" && inc.estado === "pendiente_validacion")
  );
}
