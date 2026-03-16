// js/firebase-config.js
const firebaseConfig = {
    apiKey: "AIzaSyAdunIUrX_vywRVoo6yoGKZYh4U0LMOtT0",
    authDomain: "liquidador-ganancias-ph.firebaseapp.com",
    projectId: "liquidador-ganancias-ph",
    storageBucket: "liquidador-ganancias-ph.firebasestorage.app",
    messagingSenderId: "746394613587",
    appId: "1:746394613587:web:acac6c14256d142a1f93a6",
    measurementId: "G-KW25ZLLVF4"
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