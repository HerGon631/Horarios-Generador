import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { auth, db } from "./firebase-config.js";

export const DEPARTAMENTOS = [
  { id: "la-comer-en-tu-casa", nombre: "La Comer en tu Casa" },
  { id: "fresko-en-tu-casa", nombre: "Fresko en tu Casa" },
  { id: "cajas", nombre: "Cajas" },
  { id: "abarrotes", nombre: "Abarrotes" },
  { id: "perecederos", nombre: "Perecederos" },
  { id: "salchichoneria", nombre: "Salchichonería" },
  { id: "frutas-y-verduras", nombre: "Frutas y Verduras" },
  { id: "carniceria", nombre: "Carnicería" },
  { id: "pescaderia", nombre: "Pescadería" },
  { id: "panaderia", nombre: "Panadería" },
  { id: "farmacia", nombre: "Farmacia" },
  { id: "atencion-clientes", nombre: "Atención a Clientes" },
  { id: "operaciones", nombre: "Operaciones" }
];

export function fetchAreasForAuth() {
  return Promise.resolve(DEPARTAMENTOS);
}

export function loginUser(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}

export async function registerUser({ email, password, nombre = "", areaId = "la-comer-en-tu-casa", areaNombre = "La Comer en tu Casa" }) {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await setDoc(doc(db, "users", cred.user.uid), {
    email,
    nombre: nombre.trim() || email.split("@")[0],
    role: "colaborador",
    areaId,
    areaNombre,
    createdAt: serverTimestamp()
  });
  return cred.user;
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
      : { role: "colaborador", areaId: "la-comer-en-tu-casa", areaNombre: "La Comer en tu Casa" };
    onChange({ uid: user.uid, email: user.email, ...profile });
  });
}
