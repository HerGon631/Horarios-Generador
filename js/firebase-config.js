import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, enableIndexedDbPersistence } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAjGEkDPurAG7hizSuAUUhF4RYluhIbZIA",
  authDomain: "horarios-generador.firebaseapp.com",
  projectId: "horarios-generador",
  storageBucket: "horarios-generador.firebasestorage.app",
  messagingSenderId: "660846689018",
  appId: "1:660846689018:web:654f64087f567961d2a743"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

enableIndexedDbPersistence(db).catch(() => {});
