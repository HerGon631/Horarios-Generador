import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";

export function loginUser(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerUser({ email, password, nombre = "", areaId = "default", areaNombre = "Área Operativa" }) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, "users", cred.user.uid), {
    email,
    nombre: nombre.trim() || email.split("@")[0],
    role: "colaborador",
    areaId: areaId || "default",
    areaNombre: areaNombre || "Área Operativa",
    createdAt: serverTimestamp()
  });
  return cred.user;
}

export async function fetchAreasForAuth() {
  try {
    const snap = await getDocs(collection(db, "areas"));
    const areas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    return areas.length ? areas : [{ id: "default", nombre: "Área Operativa" }];
  } catch {
    return [{ id: "default", nombre: "Área Operativa" }];
  }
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
      : { role: "colaborador", areaId: "default", areaNombre: "Área Operativa" };
    onChange({ uid: user.uid, email: user.email, ...profile });
  });
}
