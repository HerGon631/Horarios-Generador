import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";

const GESTOR_AUTH_KEY_FALLBACK = "CAMBIA-ESTA-CLAVE";

function humanizeAreaId(id = "") {
  return String(id)
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

export async function fetchAreasForAuth() {
  const snap = await getDocs(collection(db, "area"));
  if (snap.empty) return [];
  return snap.docs
    .map((d) => {
      const data = d.data() || {};
      const activo = data.activo === false || data.activo === "false" ? false : true;
      return { id: d.id, nombre: data.nombre || humanizeAreaId(d.id), activo };
    })
    .filter((a) => a.activo)
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export function getAuthorizedAreas(profile = {}) {
  if (profile.role === "admin") {
    return Array.isArray(profile.allowedAreas) && profile.allowedAreas.length
      ? profile.allowedAreas
      : profile.areaId
        ? [profile.areaId]
        : [];
  }
  return profile.areaId ? [profile.areaId] : [];
}

export function isAreaAuthorized(profile = {}, areaId) {
  if (!areaId) return false;
  if (profile.role === "admin") return true;
  const boundArea = String(profile.areaId || "").trim().toLowerCase();
  return boundArea !== "" && boundArea === String(areaId).trim().toLowerCase();
}

async function resolveGestorKey(areaId) {
  for (const docName of ["auth_keys", "auth_key"]) {
    try {
      const snap = await getDoc(doc(db, "config", docName));
      if (snap.exists()) {
        const data = snap.data() || {};
        if (data.byArea && data.byArea[areaId]) return String(data.byArea[areaId]).trim();
        if (data.gestorKey) return String(data.gestorKey).trim();
      }
    } catch {}
  }
  return GESTOR_AUTH_KEY_FALLBACK;
}

export function loginUser(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerUser({ email, password, areaId, areaNombre, authKey = "" }) {
  const cleanArea = String(areaId || "").trim();
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  const expectedKey = await resolveGestorKey(cleanArea);
  const role = authKey && authKey.trim() === expectedKey ? "gestor" : "pelicano";

  await setDoc(doc(db, "users", cred.user.uid), {
    email,
    nombre: email.split("@")[0],
    role,
    areaId: cleanArea,
    areaNombre,
    allowedAreas: [cleanArea],
    createdAt: serverTimestamp()
  });
  return { user: cred.user, role };
}

export function logoutUser() {
  return signOut(auth);
}

export function watchSession(onChange) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) return onChange(null);
    const snap = await getDoc(doc(db, "users", user.uid));
    const profile = snap.exists() ? snap.data() : {};
    onChange({ uid: user.uid, email: user.email, ...profile });
  });
}
