import { auth, provider, db, ADMIN_EMAIL } from './firebase-config.js';
import { state } from './state.js';


// --- LOGIN ---
const loginGoogle = () => {
    console.log("Intentando Login con Google...");
    auth.signInWithPopup(provider)
        .then((result) => {
            console.log("Login exitoso:", result.user.email);
        })
        .catch(e => {
            console.error(e);
            Swal.fire('Error de Acceso', e.message, 'error');
        });
};

window.logout = function () {
    localStorage.removeItem('lastCompany');
    auth.signOut().then(() => location.reload());
};

// --- ACEPTAR TÉRMINOS (MODAL BLOQUEANTE) ---
window.acceptTerms = async function () {
    if (!state.currentUser) return;

    const currentVer = state.terms.version || 1;

    try {
        await db.collection('users').doc(state.currentUser.uid).update({
            acceptedTermsVersion: currentVer,
            acceptedTermsDate: new Date().toISOString()
        });

        if (state.userProfile) state.userProfile.acceptedTermsVersion = currentVer;

        document.getElementById('modalTerms').style.display = 'none';
        Swal.fire({
            icon: 'success',
            title: 'Bienvenido',
            text: 'Gracias por aceptar los términos y condiciones.',
            timer: 1500,
            showConfirmButton: false
        });

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo guardar la aceptación. Verifique su conexión.', 'error');
    }
}

// --- VER TÉRMINOS SOLO LECTURA (PRE-LOGIN) ---
// MEJORADA: Quita el foco para evitar error aria-hidden y carga datos si faltan
window.showTermsReadOnly = async function () {
    // 1. Quitar foco del botón para evitar error de accesibilidad
    if (document.activeElement) {
        document.activeElement.blur();
    }

    let text = (state.terms && state.terms.text) ? state.terms.text : "";

    // Si la variable está vacía, buscamos en Firebase
    if (!text || text === "Cargando términos...") {
        Swal.fire({ title: 'Cargando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

        try {
            const doc = await db.collection('config').doc('global').get();
            if (doc.exists && doc.data().terms) {
                state.terms = doc.data().terms;
                text = state.terms.text;
            } else {
                text = "No se encontraron términos cargados en el sistema.";
            }
        } catch (e) {
            console.error("Error fetching terms:", e);
            text = "Error de conexión. No se pudieron descargar los términos.";
        }
    }

    // Mostramos el resultado
    Swal.fire({
        title: '📜 Términos y Condiciones',
        html: `<div style="text-align:left; max-height:300px; overflow-y:auto; white-space:pre-wrap; font-size:0.85rem; border:1px solid #eee; padding:10px;">${text}</div>`,
        width: '800px',
        confirmButtonText: 'Cerrar',
        confirmButtonColor: '#0d47a1'
    });
}

// --- INICIO ---
export function initAuth() {
    const btnLogin = document.getElementById('btnLogin');
    if (btnLogin) btnLogin.addEventListener('click', loginGoogle);

    auth.onAuthStateChanged(async (user) => {
        if (user) {
            state.currentUser = user;
            try {
                const doc = await db.collection('users').doc(user.uid).get();
                if (doc.exists) {
                    state.userProfile = doc.data();
                    // --- INICIO BLOQUEO DE SEGURIDAD ---
                    if (state.userProfile.accountStatus === 'suspended') {
                        await Swal.fire({
                            icon: 'error',
                            title: 'Cuenta Suspendida',
                            html: `<p style="font-size:1.1em;">${state.userProfile.suspensionMessage || 'Contacte al administrador.'}</p>`,
                            allowOutsideClick: false,
                            allowEscapeKey: false,
                            showConfirmButton: true,
                            confirmButtonText: 'Cerrar Sesión'
                        });

                        await auth.signOut();
                        window.location.reload();
                        return; // IMPORTANTE: Esto detiene la carga de la app
                    }
                    // --- FIN BLOQUEO DE SEGURIDAD ---
                } else {
                    const sixMonthsLater = new Date();
                    sixMonthsLater.setMonth(sixMonthsLater.getMonth() + 6);

                    state.userProfile = {
                        email: user.email,
                        maxCompanies: 1,
                        validUntil: sixMonthsLater.toISOString(),
                        acceptedTermsVersion: 0
                    };
                    await db.collection('users').doc(user.uid).set(state.userProfile);
                }

                const systemVer = (state.terms && state.terms.version) ? state.terms.version : 1;
                const userVer = state.userProfile.acceptedTermsVersion || 0;

                if (userVer < systemVer) {
                    const txtDiv = document.getElementById('termsTextDisplay');
                    if (txtDiv) txtDiv.innerText = (state.terms && state.terms.text) ? state.terms.text : "Cargando...";

                    const modal = document.getElementById('modalTerms');
                    if (modal) {
                        modal.style.display = 'flex';
                        window.onclick = function (event) {
                            if (event.target.classList.contains('modal') && event.target.id !== 'modalTerms') {
                                event.target.style.display = "none";
                            }
                        };
                    }
                }

                // --- NUEVO: CÁLCULO DE DÍAS RESTANTES Y ALERTAS ---
                if (state.userProfile && state.userProfile.validUntil) {
                    const validDate = new Date(state.userProfile.validUntil);
                    const today = new Date();
                    
                    // Normalizamos ambas fechas a la medianoche exacta para evitar decimales por huso horario
                    const validMidnight = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate());
                    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
                    
                    const diffTime = validMidnight.getTime() - todayMidnight.getTime();
                    const daysLeft = Math.round(diffTime / (1000 * 60 * 60 * 24));
                    
                    // 1. Mostrar los días en "Mi Cuenta"
                    const daysLeftEl = document.getElementById('modalUserDaysLeft');
                    if (daysLeftEl) {
                        if (daysLeft < 0) {
                            daysLeftEl.innerHTML = '<span style="color:#d32f2f; font-weight:bold;">Plan Vencido (Solo Lectura)</span>';
                        } else {
                            const color = daysLeft <= 10 ? '#d32f2f' : '#2e7d32'; // Rojo si faltan 10 o menos
                            const weight = daysLeft <= 10 ? 'bold' : 'normal';
                            daysLeftEl.innerHTML = `<span style="color:${color}; font-weight:${weight};">Quedan ${daysLeft} días de suscripción</span>`;
                        }
                    }

                    // 2. Alerta de inicio si faltan 5 días o menos
                    if (daysLeft <= 5 && daysLeft >= 0) {
                        Swal.fire({
                            icon: 'warning',
                            title: 'Suscripción por Vencer',
                            html: `Tu plan vencerá en <b>${daysLeft} días</b>.<br><br>Recuerda contactar a administración para renovarlo y evitar que tu cuenta pase a modo <i>Solo Lectura</i>.`,
                            confirmButtonColor: '#ff9800',
                            confirmButtonText: 'Entendido'
                        });
                    }
                }

            } catch (e) {
                console.error("Error perfil", e);
                state.userProfile = { email: user.email, maxCompanies: 1 };
            }

            document.getElementById('authScreen').style.display = 'none';
            document.getElementById('mainHeader').style.display = 'flex';
            document.getElementById('mainTabs').style.display = 'flex';
            document.getElementById('dispUserEmail').innerText = user.email;

            if (window.loadCompanies) window.loadCompanies();
            if (window.switchTab) window.switchTab('home');

            if (user.email === ADMIN_EMAIL) {
                document.getElementById('tabAdmin').style.display = 'block';
            }
        } else {
            document.getElementById('authScreen').style.display = 'flex';
        }
    });
}