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
  query,
  setDoc,
  where,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";

export const DEPARTAMENTOS = [
  { id: "la-comer-en-tu-casa", nombre: "La Comer en tu Casa" },
  { id: "fresko-en-tu-casa", nombre: "Fresko en tu Casa" },
  { id: "cajas", nombre: "Cajas" },
  { id: "abarrotes", nombre: "Abarrotes" },
  { id: "perecederos", nombre: "Perecederos" },
  { id: "operaciones", nombre: "Operaciones" }
];

const GESTOR_AUTH_KEY_FALLBACK = "CAMBIA-ESTA-CLAVE";

export async function fetchAreasForAuth() {
  try {
    const q = query(collection(db, "areas"), where("activo", "==", true));
    const snap = await getDocs(q);
    if (!snap.empty) {
      return snap.docs
        .map((d) => ({ id: d.id, nombre: d.data().nombre || d.id }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    }
  } catch {
    // Respaldo si no existe la colección o falla la red
  }
  return DEPARTAMENTOS;
}

export function getAuthorizedAreas(profile = {}) {
  const list = Array.isArray(profile.allowedAreas) ? profile.allowedAreas : [];
  if (profile.areaId && !list.includes(profile.areaId)) list.unshift(profile.areaId);
  return list.length ? list : ["la-comer-en-tu-casa"];
}

export function isAreaAuthorized(profile = {}, areaId) {
  if (!areaId) return true;
  if (profile.role === "admin") return true;
  return getAuthorizedAreas(profile).includes(areaId);
}

async function resolveGestorKey(areaId) {
  try {
    const snap = await getDoc(doc(db, "config", "auth_keys"));
    if (snap.exists()) {
      const data = snap.data();
      if (data.byArea && data.byArea[areaId]) return String(data.byArea[areaId]);
      if (data.gestorKey) return String(data.gestorKey);
    }
  } catch {
    // Respaldo si no se puede leer config/auth_keys
  }
  return GESTOR_AUTH_KEY_FALLBACK;
}

export function loginUser(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerUser({
  email,
  password,
  areaId = "la-comer-en-tu-casa",
  areaNombre = "La Comer en tu Casa",
  authKey = ""
}) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  const expectedKey = await resolveGestorKey(areaId);
  const role = authKey && authKey.trim() === expectedKey ? "gestor" : "pelicano";

  await setDoc(doc(db, "users", cred.user.uid), {
    email,
    nombre: email.split("@")[0],
    role,
    areaId,
    areaNombre,
    allowedAreas: [areaId],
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
    const profile = snap.exists()
      ? snap.data()
      : {
          role: "pelicano",
          areaId: "la-comer-en-tu-casa",
          areaNombre: "La Comer en tu Casa",
          allowedAreas: ["la-comer-en-tu-casa"]
        };
    onChange({ uid: user.uid, email: user.email, ...profile });
  });
}
