import {
  collection,
  doc,
  setDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";

export function subscribeAreaData({
  areaId = "la-comer-en-tu-casa",
  onAreas,
  onStaff,
  onTemplates,
  onRules,
  onSchedules,
  onIncidencias
}) {
  const unsubs = [];

  unsubs.push(
    onSnapshot(collection(db, "areas"), (snap) => {
      onAreas?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  unsubs.push(
    onSnapshot(query(collection(db, "staff"), where("areaId", "==", areaId)), (snap) => {
      onStaff?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  unsubs.push(
    onSnapshot(query(collection(db, "schedule_templates"), where("areaId", "==", areaId)), (snap) => {
      onTemplates?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  unsubs.push(
    onSnapshot(query(collection(db, "rules"), where("areaId", "==", areaId)), (snap) => {
      onRules?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  unsubs.push(
    onSnapshot(query(collection(db, "schedules"), where("areaId", "==", areaId)), (snap) => {
      onSchedules?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  unsubs.push(
    onSnapshot(query(collection(db, "incidencias"), where("areaId", "==", areaId)), (snap) => {
      onIncidencias?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  return () => unsubs.forEach((fn) => fn());
}

export function saveStaffMember(emp) {
  const clean = {
    nombre: emp.nombre || "",
    puesto: emp.puesto || "",
    etiqueta: emp.etiqueta || "Auxiliar",
    defaultOffDay: emp.defaultOffDay || "",
    areaId: emp.areaId || "la-comer-en-tu-casa",
    activo: emp.activo ?? true,
    updatedAt: serverTimestamp()
  };
  if (emp.id) {
    return setDoc(doc(db, "staff", emp.id), clean, { merge: true });
  }
  return addDoc(collection(db, "staff"), { ...clean, createdAt: serverTimestamp() });
}

export function deleteStaffMember(id) {
  return deleteDoc(doc(db, "staff", id));
}

export function saveRule(rule) {
  const clean = {
    areaId: rule.areaId || "la-comer-en-tu-casa",
    titulo: rule.titulo || "",
    descripcion: rule.descripcion || "",
    updatedAt: serverTimestamp()
  };
  if (rule.id) return setDoc(doc(db, "rules", rule.id), clean, { merge: true });
  return addDoc(collection(db, "rules"), { ...clean, createdAt: serverTimestamp() });
}

export function deleteRule(id) {
  return deleteDoc(doc(db, "rules", id));
}

export function saveTemplate(areaId, tpl) {
  const safeId = String(tpl.id).replace(/[^\w\-]/g, "_");
  return setDoc(
    doc(db, "schedule_templates", `${areaId}_${safeId}`),
    { ...tpl, id: safeId, areaId, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export function updateIncidencia(id, patch) {
  return setDoc(doc(db, "incidencias", id), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
}

export function saveGeneratedSchedule({ semanaId, areaId, meta, asignaciones, coberturaPorDia, weekDays }) {
  return setDoc(
    doc(db, "schedules", `${semanaId}_${areaId}`),
    { semanaId, areaId, meta, asignaciones, coberturaPorDia, weekDays: weekDays || [], updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export function deleteSavedSchedule(docId) {
  return deleteDoc(doc(db, "schedules", docId));
}
