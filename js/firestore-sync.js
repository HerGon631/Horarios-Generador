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

export function subscribeAreaData({
  areaId,
  onStaff,
  onTemplates,
  onRules,
  onSchedules,
  onIncidencias,
  onError
}) {
  const unsubs = [];
  const sub = (colName, cb) => {
    const q = query(collection(db, colName), where("areaId", "==", areaId));
    unsubs.push(
      onSnapshot(
        q,
        (snap) => cb(snap.docs.map((d) => ({ id: d.id, docId: d.id, ...d.data() }))),
        (err) => {
          console.error(`[firestore-sync] ${colName}:`, err);
          onError?.(colName, err);
        }
      )
    );
  };

  sub("staff", onStaff);
  sub("schedule_templates", onTemplates);
  sub("rules", onRules);
  sub("schedules", onSchedules);
  sub("incidencias", onIncidencias);

  return () => unsubs.forEach((u) => u());
}

export function subscribeUserPreferences(uid, onPrefs, onError) {
  if (!uid) return () => {};
  return onSnapshot(
    doc(db, "user_preferences", uid),
    (snap) => {
      onPrefs(
        snap.exists()
          ? snap.data()
          : { draftAssignments: {}, distributionRules: {}, yellowMaxConfig: { maxPerDay: 0, tolerance: 1 } }
      );
    },
    (err) => {
      console.error("[firestore-sync] user_preferences:", err);
      onError?.("user_preferences", err);
    }
  );
}

export async function saveUserPreferences(uid, areaId, patch) {
  if (!uid) return;
  await setDoc(
    doc(db, "user_preferences", uid),
    { uid, areaId, ...patch, updatedAt: serverTimestamp() },
    { merge: true }
  );
}

export async function saveStaffMember(data) {
  const payload = { ...data, updatedAt: serverTimestamp() };
  if (data.id) {
    const { id, ...rest } = payload;
    await setDoc(doc(db, "staff", id), rest, { merge: true });
    return id;
  }
  const ref = await addDoc(collection(db, "staff"), { ...payload, createdAt: serverTimestamp() });
  return ref.id;
}

export async function deleteStaffMember(id) {
  await deleteDoc(doc(db, "staff", id));
}

export async function saveTemplate(areaId, tpl) {
  const docId = tpl.docId || `${areaId}_${tpl.id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const payload = {
    areaId,
    id: tpl.id,
    descripcion: tpl.descripcion || "",
    colorOverride: tpl.colorOverride || "",
    dias: tpl.dias || {},
    updatedAt: serverTimestamp()
  };
  await setDoc(doc(db, "schedule_templates", docId), payload, { merge: true });
  return docId;
}

export async function deleteTemplate(docId) {
  await deleteDoc(doc(db, "schedule_templates", docId));
}

export async function saveRule(data) {
  const payload = { ...data, updatedAt: serverTimestamp() };
  if (data.id) {
    const { id, ...rest } = payload;
    await setDoc(doc(db, "rules", id), rest, { merge: true });
    return id;
  }
  const ref = await addDoc(collection(db, "rules"), { ...payload, createdAt: serverTimestamp() });
  return ref.id;
}

export async function deleteRule(id) {
  await deleteDoc(doc(db, "rules", id));
}

export async function createIncidenciaDoc(data) {
  const ref = await addDoc(collection(db, "incidencias"), {
    ...data,
    createdAt: serverTimestamp()
  });
  return ref.id;
}

export async function updateIncidencia(id, patch) {
  await updateDoc(doc(db, "incidencias", id), { ...patch, updatedAt: serverTimestamp() });
}

export async function saveGeneratedSchedule(data) {
  const docId = `${data.areaId}_${data.semanaId}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  await setDoc(
    doc(db, "schedules", docId),
    { ...data, updatedAt: serverTimestamp() },
    { merge: true }
  );
  return docId;
}

export async function deleteSavedSchedule(id) {
  await deleteDoc(doc(db, "schedules", id));
}
