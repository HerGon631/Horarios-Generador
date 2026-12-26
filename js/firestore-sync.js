import { collection, doc, setDoc, addDoc, onSnapshot, query, where, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";

export function subscribeAreaData({ areaId = "default", onStaff, onTemplates, onIncidencias }) {
  const unsubs = [];
  unsubs.push(onSnapshot(query(collection(db, "staff"), where("areaId", "==", areaId)), (snap) => {
    onStaff?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }));
  unsubs.push(onSnapshot(collection(db, "schedule_templates"), (snap) => {
    onTemplates?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }));
  unsubs.push(onSnapshot(query(collection(db, "incidencias"), where("areaId", "==", areaId)), (snap) => {
    onIncidencias?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
  }));
  return () => unsubs.forEach((fn) => fn());
}

export function saveStaffMember(emp) {
  if (emp.id) return setDoc(doc(db, "staff", emp.id), emp, { merge: true });
  return addDoc(collection(db, "staff"), { ...emp, activo: emp.activo ?? true, createdAt: serverTimestamp() });
}

export function saveGeneratedSchedule({ semanaId, areaId, meta, asignaciones, coberturaPorDia }) {
  return setDoc(doc(db, "schedules", `${semanaId}_${areaId}`), {
    semanaId, areaId, meta, asignaciones, coberturaPorDia, updatedAt: serverTimestamp()
  }, { merge: true });
}
