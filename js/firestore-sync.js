import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { db } from "./firebase-config.js";

function stripUndefined(obj = {}) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined)
  );
}

export function subscribeAreaData({ areaId, onStaff, onTemplates, onRules, onSchedules, onIncidencias }) {
  const unsubs = [];
  const sub = (colName, cb) => {
    const q = query(collection(db, colName), where("areaId", "==", areaId));
    unsubs.push(
      onSnapshot(q, (snap) => {
        cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      })
    );
  };

  sub("staff", onStaff);
  sub("schedule_templates", onTemplates);
  sub("rules", onRules);
  sub("schedules", onSchedules);
  sub("incidencias", onIncidencias);

  return () => unsubs.forEach((u) => u());
}

export function subscribeUserPreferences(uid, onPrefs) {
  if (!uid) return () => {};
  return onSnapshot(doc(db, "user_preferences", uid), (snap) => {
    onPrefs(
      snap.exists()
        ? snap.data()
        : { draftAssignments: {}, distributionRules: {}, yellowMaxConfig: { maxPerDay: 0, tolerance: 1 } }
    );
  });
}

export async function saveUserPreferences(uid, areaId, patch) {
  if (!uid) return;
  const cleanPatch = stripUndefined(patch);
  await setDoc(
    doc(db, "user_preferences", uid),
    { uid, areaId, ...cleanPatch, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function saveStaffMember(data) {
  const clean = stripUndefined(data);
  const { id, ...rest } = clean;
  const payload = { ...rest, updatedAt: serverTimestamp() };

  if (id) {
    await setDoc(doc(db, "staff", id), payload, { merge: true });
    return id;
  }
  const ref = await addDoc(collection(db, "staff"), {
    ...payload,
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function deleteStaffMember(id) {
  await deleteDoc(doc(db, "staff", id));
}

export async function saveTemplate(areaId, tpl) {
  const docId = tpl.docId || `${areaId}_${tpl.id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const payload = stripUndefined({
    areaId,
    id: tpl.id,
    descripcion: tpl.descripcion || "",
    colorOverride: tpl.colorOverride || "",
    dias: tpl.dias || {},
    updatedAt: serverTimestamp()
  });
  await setDoc(doc(db, "schedule_templates", docId), payload, { merge: true });
  return docId;
}

export async function deleteTemplate(docId) {
  await deleteDoc(doc(db, "schedule_templates", docId));
}

export async function saveRule(data) {
  const clean = stripUndefined(data);
  const { id, ...rest } = clean;
  const payload = { ...rest, updatedAt: serverTimestamp() };

  if (id) {
    await setDoc(doc(db, "rules", id), payload, { merge: true });
    return id;
  }
  const ref = await addDoc(collection(db, "rules"), {
    ...payload,
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function deleteRule(id) {
  await deleteDoc(doc(db, "rules", id));
}

export async function createIncidenciaDoc(data) {
  const clean = stripUndefined(data);
  const ref = await addDoc(collection(db, "incidencias"), {
    ...clean,
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function updateIncidencia(id, patch) {
  const cleanPatch = stripUndefined(patch);
  await updateDoc(doc(db, "incidencias", id), { ...cleanPatch, updatedAt: serverTimestamp() });
}

export async function saveGeneratedSchedule(data) {
  const clean = stripUndefined(data);
  const docId = `${clean.areaId}_${clean.semanaId}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  await setDoc(
    doc(db, "schedules", docId),
    { ...clean, updatedAt: serverTimestamp() },
    { merge: true }
  );
  return docId;
}

export async function deleteSavedSchedule(id) {
  await deleteDoc(doc(db, "schedules", id));
}
