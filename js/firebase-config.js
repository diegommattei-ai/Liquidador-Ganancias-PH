// js/firebase-config.js
const firebaseConfig = {
  apiKey: "AIzaSyCFsZdfYusz-aHvGyWNwKHBYtz6IUpgq4A",
  authDomain: "retengan830.firebaseapp.com",
  projectId: "retengan830",
  storageBucket: "retengan830.firebasestorage.app",
  messagingSenderId: "5489480108",
  appId: "1:5489480108:web:5e816957e2292d0c96aa09"
};

// Inicializar Firebase solo si no existe ya
try { 
    if (typeof firebase !== 'undefined' && !firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
        console.log("Firebase inicializado correctamente.");
    }
} catch(e){ 
    console.error("Error inicializando Firebase:", e); 
}

// Exportar las instancias listas para usar
const auth = firebase.auth();
const db = firebase.firestore();
const provider = new firebase.auth.GoogleAuthProvider();
const ADMIN_EMAIL = "diegomatteiblanco@gmail.com";

export { auth, db, provider, ADMIN_EMAIL };