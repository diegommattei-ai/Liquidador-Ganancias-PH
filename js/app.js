// js/app.js

import './support.js'; // <--- AGREGAR ESTO AL PRINCIPIO
import './firebase-config.js';
import { state } from './state.js'; 
import './utils.js';
import { regimes, subjectTypes, agentCategories } from './config.js';
import { fillSelectItems, formatCurrency } from './utils.js';

import './companies.js';
import './suppliers.js';
import './invoices.js';
import './import.js';
import './calc.js';
import './payments.js';
import './admin.js'; 
import './proposal.js';
import './exports.js';
import './messages.js';

import { db, auth } from './firebase-config.js'; // 2. Importamos 'auth'
import { GLOBAL_CONFIG, regimes as regimesMem, scaleTable } from './config.js';
import { initAuth } from './auth.js';


// --- SISTEMA DE MENSAJES (Broadcast) ---
// 3. Listener para disparar los mensajes
auth.onAuthStateChanged((user) => {
    if (user) {
        // Esperamos un poco para no invadir la pantalla apenas carga
        setTimeout(() => {
            if(window.checkSystemMessages) window.checkSystemMessages();
        }, 2000); 
    }
});

// --- FUNCIONES DE INTERFAZ (UI) GLOBALES ---

window.switchTab = function(tabName) {
    // Evitamos navegar si no hay contribuyente seleccionado
    if (tabName !== 'home' && tabName !== 'admin' && tabName !== 'manual' && !state.currentCompany) {
        return Swal.fire({
            title: 'Atención',
            text: 'Debe seleccionar un contribuyente para continuar.',
            icon: 'warning',
            timer: 2000,
            showConfirmButton: false
        });
    }

    document.querySelectorAll('.view').forEach(el => el.style.display = 'none');

    const view = document.getElementById(`view-${tabName}`);
    if(view) view.style.display = 'block';
    
    document.querySelectorAll('.tab').forEach(t => {
        t.classList.remove('active');
        if(t.getAttribute('onclick') && t.getAttribute('onclick').includes(`'${tabName}'`)) {
            t.classList.add('active');
        }
    });

    // Aquí agregaremos luego las funciones para cargar los datos de cada pestaña nueva (Rentas, Deducciones, etc.)
    if (tabName === 'admin' && window.loadAdminData) {
        window.loadAdminData(); 
        if(window.loadAdminTaxParameters) window.loadAdminTaxParameters();
    }
};

window.openModal = function(modalId) {
    const modal = document.getElementById(modalId);
    if(modal) modal.style.display = 'block';
};

window.closeModal = function(modalId) {
    const modal = document.getElementById(modalId);
    if(modal) modal.style.display = 'none';
};

window.onclick = function(event) {
    if (event.target.classList.contains('modal')) {
        event.target.style.display = "none";
    }
};

// --- FUNCIÓN NUEVA: CALCULAR PRECIOS Y ABRIR MODAL ---
window.openPayModal = function() {
    // Valores por defecto si no cargó la config
    const base = (state.pricing && state.pricing.base) ? state.pricing.base : 22000;
    const extra = (state.pricing && state.pricing.extra) ? state.pricing.extra : 8000;

    const tbody = document.getElementById('pricingTableBody');
    tbody.innerHTML = '';

    // Planes a mostrar (Lineal de 5 en 5 hasta 25)
    const plans = [5, 10, 15, 20, 25];

    plans.forEach(limit => {
        // Fórmula: Base (5) + Extra por cada pack de 5 adicional
        // Packs extra = (Limite - 5) / 5
        let price = 0;
        if (limit === 5) {
            price = base;
        } else {
            const extraPacks = (limit - 5) / 5;
            price = base + (extraPacks * extra);
        }

        tbody.innerHTML += `
            <tr>
                <td style="padding:8px; border-bottom:1px solid #eee;">Hasta <strong>${limit} Empresas</strong></td>
                <td style="padding:8px; border-bottom:1px solid #eee; text-align:right;"><strong>$ ${formatCurrency(price)}</strong></td>
            </tr>
        `;
    });

    // Actualizar textos informativos de precios
    document.getElementById('txtPriceBase').innerText = `$ ${formatCurrency(base)}`;
    document.getElementById('txtPriceExtra').innerText = `$ ${formatCurrency(extra)}`;

    // INYECTAR LA ADVERTENCIA DE USO GRATUITO
    const modalContent = document.querySelector('#modalPay .modal-content div[style*="background:#f5f5f5"]');
    
    const existingWarning = document.getElementById('freePlanWarning');
    if(existingWarning) existingWarning.remove();

    const warningDiv = document.createElement('div');
    warningDiv.id = 'freePlanWarning';
    warningDiv.style.marginTop = '15px';
    warningDiv.style.padding = '10px';
    warningDiv.style.backgroundColor = '#fff3e0';
    warningDiv.style.border = '1px solid #ffe0b2';
    warningDiv.style.borderRadius = '5px';
    warningDiv.style.fontSize = '0.85rem';
    warningDiv.style.color = '#e65100';
    
    warningDiv.innerHTML = `
        <p style="margin:0 0 5px 0;"><strong>ℹ️ Sobre el Plan Gratuito:</strong></p>
        <p style="margin:0;">Disponés de <strong>6 meses de prueba</strong> para que puedas palpar la utilidad del sistema y el ahorro de tiempo que genera.</p>
        <p style="margin:10px 0 0 0; color:#d32f2f; font-weight:bold;">⚠️ Importante:</p>
        <p style="margin:0; font-size:0.8rem; color:#d32f2f;">No intentes maniobras elusivas, ya que serán detectadas y bloqueadas permanentemente.</p>
    `;

    if(modalContent) modalContent.appendChild(warningDiv);

    window.openModal('modalPay');
}

// --- CARGA DE DATOS INICIALES ---

async function loadSystemConfig() {
    console.log("Cargando configuración...");
    try {
        const doc = await db.collection('config').doc('global').get();
        if (doc.exists) {
            const data = doc.data();
            
            // Historial
            if (data.history && Array.isArray(data.history)) {
                state.fiscalHistory = data.history;
            }

            // Precios (Guardamos en state para usar en el modal)
            if (data.pricing) {
                state.pricing = data.pricing;
            } else {
                state.pricing = { base: 22000, extra: 8000 };
            }

            // Términos
            if (data.terms) {
                state.terms = data.terms;
            } else {
                state.terms = { version: 1, text: "Cargando términos..." };
            }
        }
    } catch (e) {
        console.error("Error cargando config nube:", e);
        // Fallback offline
        state.pricing = { base: 22000, extra: 8000 };
        state.terms = { version: 1, text: "Error de conexión." };
    }
}

function initDropdowns() {
    // Check de seguridad por si la pestaña no está activa y el ID no existe
    if(document.getElementById('newSupCond'))
        fillSelectItems('newSupCond', subjectTypes, 'id', 'label', 'Seleccione Condición...');
    
    const agentSelects = ['newCoAgentCat', 'editCoAgentCat', 'newSupSubjectCat'];
    agentSelects.forEach(id => {
        if(document.getElementById(id))
            fillSelectItems(id, agentCategories, 'id', 'label', 'Seleccione Categoría...');
    });
    
    const regimeFormat = (r) => `${r.code} - ${r.desc} (${r.rate}%)`;
    if(document.getElementById('calcRegime'))
        fillSelectItems('calcRegime', regimes, 'code', regimeFormat, 'Seleccione Régimen...');
    if(document.getElementById('newSupDefaultRegime'))
        fillSelectItems('newSupDefaultRegime', regimes, 'code', regimeFormat, 'Sin predeterminado');
}

// --- INICIALIZACIÓN ---

document.addEventListener('DOMContentLoaded', async () => {
    console.log("RetenGan 830 Modular App Iniciada");
    await loadSystemConfig();
    initDropdowns();
    initAuth();
});

// --- LÓGICA PWA (INSTALAR APP) ---

let deferredPrompt; // Variable para guardar el evento de instalación

// 1. Escuchar el evento que indica que la App se puede instalar
window.addEventListener('beforeinstallprompt', (e) => {
    // Prevenir que Chrome muestre la barra de instalación automática inmediatamente
    e.preventDefault();
    // Guardar el evento para dispararlo cuando el usuario toque el botón
    deferredPrompt = e;
    console.log("App lista para instalar (evento capturado)");
});

// 2. Función que ejecuta el botón "Instalar App"
window.installApp = async function() {
    // Verificamos la variable original (sin el window. por si está declarada localmente)
    if (typeof deferredPrompt !== 'undefined' && deferredPrompt) {
        // 1. Disparar el cartel nativo de Android de inmediato (como antes)
        deferredPrompt.prompt();
        
        // 2. Esperar en silencio a que el usuario toque "Instalar" o "Cancelar"
        const { outcome } = await deferredPrompt.userChoice;
        
        // 3. Solo si tocó "Instalar", le mostramos el mensaje de éxito
        if (outcome === 'accepted') {
            Swal.fire({
                icon: 'success',
                title: '¡Excelente!',
                text: 'La aplicación se está agregando a tu pantalla principal.',
                timer: 2500,
                showConfirmButton: false
            });
        }
        
        // Limpiamos la variable
        deferredPrompt = null;
    } else {
        // Este mensaje solo saldrá en iPhone, o si el usuario YA la tiene instalada
        Swal.fire('Información', 'Para instalar: En su celular busque la opción "Agregar a la pantalla principal" en el menú (tres puntitos) de Chrome o Safari. En PC busque el ícono de instalación arriba en la barra de direcciones.', 'info');
    }
}

// 3. Detectar si ya se instaló para felicitar al usuario (Opcional)
window.addEventListener('appinstalled', () => {
    Swal.fire('¡Genial!', 'RetenGan 830 se ha instalado correctamente.', 'success');
    deferredPrompt = null;
});

// =====================================================================
// --- BUSCADOR INTELIGENTE DEL MANUAL ---
// =====================================================================

let manualSearchMatches = [];
let currentManualSearchIndex = -1;

window.performManualSearch = function() {
    const inputRaw = document.getElementById('manualSearchInput').value.trim();
    const input = inputRaw.toLowerCase();
    const container = document.getElementById('manualContentArea');
    
    // Limpiar búsquedas anteriores sin borrar lo que el usuario escribió
    window.clearManualSearch(false); 
    
    if (!input || input.length < 2) {
        document.getElementById('manualSearchCount').innerText = '0/0';
        return;
    }

    // Escapar caracteres para no romper la búsqueda
    const escapeRegExp = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const safeInput = escapeRegExp(inputRaw);

    // Buscar todos los textos dentro del manual sin romper el HTML
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
    const nodesToReplace = [];
    let node;
    while (node = walker.nextNode()) {
        if (node.parentElement.tagName !== 'SCRIPT' && node.parentElement.tagName !== 'STYLE') {
            if (node.nodeValue.toLowerCase().includes(input)) {
                nodesToReplace.push(node);
            }
        }
    }

    // Envolver las palabras encontradas en una etiqueta <mark> amarilla
    nodesToReplace.forEach(textNode => {
        const regex = new RegExp(`(${safeInput})`, 'gi');
        const parts = textNode.nodeValue.split(regex);
        const fragment = document.createDocumentFragment();
        
        parts.forEach(part => {
            if (part.toLowerCase() === input) {
                const mark = document.createElement('mark');
                mark.className = 'manual-highlight';
                mark.textContent = part;
                fragment.appendChild(mark);
            } else if (part) {
                fragment.appendChild(document.createTextNode(part));
            }
        });
        textNode.parentNode.replaceChild(fragment, textNode);
    });

    manualSearchMatches = Array.from(document.querySelectorAll('.manual-highlight'));
    
    if (manualSearchMatches.length > 0) {
        // Magia: Abrir los capítulos <details> que estaban cerrados y contienen la palabra
        manualSearchMatches.forEach(el => {
            let parent = el.parentElement;
            while (parent && parent.id !== 'manualContentArea') {
                if (parent.tagName === 'DETAILS') {
                    parent.open = true;
                }
                parent = parent.parentElement;
            }
        });
        currentManualSearchIndex = 0;
        window.updateManualSearchUI();
    } else {
        document.getElementById('manualSearchCount').innerText = '0/0';
    }
}

window.navigateManualSearch = function(direction) {
    if (manualSearchMatches.length === 0) return;
    
    currentManualSearchIndex += direction;
    
    // Si llega al final, vuelve al principio y viceversa (Ciclo infinito)
    if (currentManualSearchIndex < 0) currentManualSearchIndex = manualSearchMatches.length - 1;
    if (currentManualSearchIndex >= manualSearchMatches.length) currentManualSearchIndex = 0;
    
    window.updateManualSearchUI();
}

window.updateManualSearchUI = function() {
    document.getElementById('manualSearchCount').innerText = `${currentManualSearchIndex + 1}/${manualSearchMatches.length}`;
    
    // Apagar resaltado de la palabra anterior
    manualSearchMatches.forEach(el => el.classList.remove('active'));
    
    // Prender resaltado naranja en la palabra actual y hacer scroll suave hacia ella
    const target = manualSearchMatches[currentManualSearchIndex];
    if (target) {
        target.classList.add('active');
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
}

window.clearManualSearch = function(clearInput = true) {
    if (clearInput) {
        const inputEl = document.getElementById('manualSearchInput');
        if(inputEl) inputEl.value = '';
        const countEl = document.getElementById('manualSearchCount');
        if(countEl) countEl.innerText = '0/0';
    }
    
    // Eliminar las marcas amarillas y restaurar el texto normal
    const marks = document.querySelectorAll('mark.manual-highlight');
    marks.forEach(mark => {
        const parent = mark.parentNode;
        parent.replaceChild(document.createTextNode(mark.textContent), mark);
        parent.normalize(); 
    });
    
    manualSearchMatches = [];
    currentManualSearchIndex = -1;
}

// --- FUNCIÓN PARA COPIAR AL PORTAPAPELES ---
window.copyToClipboard = function(text, type) {
    navigator.clipboard.writeText(text).then(() => {
        // Muestra un pequeño aviso de éxito usando SweetAlert
        Swal.fire({
            toast: true,
            position: 'top-end',
            icon: 'success',
            title: `${type} copiado correctamente`,
            showConfirmButton: false,
            timer: 2000,
            timerProgressBar: true
        });
    }).catch(err => {
        console.error('Error al copiar: ', err);
        Swal.fire({
            toast: true,
            position: 'top-end',
            icon: 'error',
            title: 'No se pudo copiar el texto',
            showConfirmButton: false,
            timer: 2000
        });
    });
};