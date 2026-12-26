// js/firestore-sync.js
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
  areaId = "default",
  onAreas,
  onStaff,
  onTemplates,
  onRules,
  onSchedules,
  onIncidencias
}) {
  const unsubs = [];

  // 1. Áreas / Departamentos (compartido para el selector superior y registro)
  unsubs.push(
    onSnapshot(collection(db, "areas"), (snap) => {
      onAreas?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    })
  );

  // 2. Personal del área
  unsubs.push(
    onSnapshot(
      query(collection(db, "staff"), where("areaId", "==", areaId)),
      (snap) => {
        onStaff?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    )
  );

  // 3. Catálogo de IDs de horarios del área
  unsubs.push(
    onSnapshot(
      query(collection(db, "schedule_templates"), where("areaId", "==", areaId)),
      (snap) => {
        onTemplates?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    )
  );

  // 4. Reglas operativas del área (CRUD)
  unsubs.push(
    onSnapshot(
      query(collection(db, "rules"), where("areaId", "==", areaId)),
      (snap) => {
        onRules?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    )
  );

  // 5. Historial de horarios guardados del área
  unsubs.push(
    onSnapshot(
      query(collection(db, "schedules"), where("areaId", "==", areaId)),
      (snap) => {
        onSchedules?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    )
  );

  // 6. Incidencias del área
  unsubs.push(
    onSnapshot(
      query(collection(db, "incidencias"), where("areaId", "==", areaId)),
      (snap) => {
        onIncidencias?.(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      }
    )
  );

  return () => unsubs.forEach((fn) => fn());
}

/* --- Áreas --- */
export function saveArea({ id, nombre }) {
  const safeId =
    id ||
    nombre
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") ||
    `area-${Date.now()}`;

  return setDoc(
    doc(db, "areas", safeId),
    { nombre: nombre.trim(), updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/* --- Personal --- */
export function saveStaffMember(emp) {
  if (emp.id) {
    return setDoc(doc(db, "staff", emp.id), { ...emp, updatedAt: serverTimestamp() }, { merge: true });
  }
  return addDoc(collection(db, "staff"), {
    ...emp,
    activo: emp.activo ?? true,
    createdAt: serverTimestamp()
  });
}

export function deleteStaffMember(id) {
  return deleteDoc(doc(db, "staff", id));
}

/* --- Reglas --- */
export function saveRule(rule) {
  if (rule.id) {
    return setDoc(doc(db, "rules", rule.id), { ...rule, updatedAt: serverTimestamp() }, { merge: true });
  }
  return addDoc(collection(db, "rules"), { ...rule, createdAt: serverTimestamp() });
}

export function deleteRule(id) {
  return deleteDoc(doc(db, "rules", id));
}

/* --- Plantillas de IDs --- */
export function saveTemplate(areaId, tpl) {
  const docId = `${areaId}_${tpl.id}`;
  return setDoc(
    doc(db, "schedule_templates", docId),
    { ...tpl, areaId, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/* --- Incidencias --- */
export function updateIncidencia(id, patch) {
  return setDoc(doc(db, "incidencias", id), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
}

/* --- Horarios guardados (Historial) --- */
export function saveGeneratedSchedule({ semanaId, areaId, meta, asignaciones, coberturaPorDia, weekDays }) {
  return setDoc(
    doc(db, "schedules", `${semanaId}_${areaId}`),
    {
      semanaId,
      areaId,
      meta,
      asignaciones,
      coberturaPorDia,
      weekDays: weekDays || [],
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}
