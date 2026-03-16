import { db, auth } from './firebase-config.js';
import { state } from './state.js';

// --- GESTIÓN DE MENSAJES DEL SISTEMA (CON POSPONER Y FILTROS) ---

window.checkSystemMessages = async function() {
    const container = document.getElementById('systemMessagesArea');
    if(!container) return;

    try {
        // 1. Obtener mensajes activos
        const snap = await db.collection('system_messages')
            .where('active', '==', true)
            .get();

        if (snap.empty) {
            container.style.display = 'none';
            return;
        }

        // 2. Leer memorias locales
        // Lista de IDs borrados permanentemente
        const dismissedIds = JSON.parse(localStorage.getItem('retengan_dismissed_msgs') || '[]');
        // Objeto de pospuestos: { 'msgID': timestamp_despertar }
        const snoozedMap = JSON.parse(localStorage.getItem('retengan_snoozed_msgs') || '{}');
        
        const now = Date.now();
        let html = '';
        let visibleCount = 0;
        const messages = [];

        const currentUserUid = auth.currentUser ? auth.currentUser.uid : null;
        const currentOwnerUid = state.currentCompany ? state.currentCompany.owner : null;

        snap.forEach(doc => {
            const msg = { id: doc.id, ...doc.data() };
            let shouldShow = false;
            
            // Validación ultra-estricta
            if (!msg.targetUid || msg.targetUid === "") {
                shouldShow = true; // Global (Sin destinatario específico)
            } else if (currentUserUid && msg.targetUid === currentUserUid) {
                shouldShow = true; // Directo al usuario logueado
            } else if (currentOwnerUid && msg.targetUid === currentOwnerUid && msg.includeCollaborators === true) {
                shouldShow = true; // Dueño de la empresa actual y la opción de colaboradores está activa
            }

            if (shouldShow) messages.push(msg);
        });

        messages.sort((a, b) => new Date(b.date) - new Date(a.date));

        // 3. Filtrar y Generar HTML
        messages.forEach(msg => {
            // Si está borrado permanente, lo saltamos
            if (dismissedIds.includes(msg.id)) return;

            // Si está pospuesto, verificamos si ya pasó el tiempo
            if (snoozedMap[msg.id] && now < snoozedMap[msg.id]) return;

            // Renderizar Tarjeta con Botones
            html += `
                <div id="msg-${msg.id}" style="
                    background: #fff; 
                    border-left: 5px solid #0288d1; 
                    box-shadow: 0 2px 5px rgba(0,0,0,0.1); 
                    margin-bottom: 10px; 
                    padding: 15px; 
                    position: relative;
                    border-radius: 4px;
                    display: flex;
                    flex-direction: column;
                ">
                    <button onclick="dismissSystemMessage('${msg.id}')" title="Descartar para siempre" style="
                        position: absolute; top: 5px; right: 5px; 
                        background: none; border: none; 
                        font-size: 1.2rem; color: #999; cursor: pointer;
                    ">×</button>
                    
                    <div style="padding-right: 20px;">
                        <h4 style="margin: 0 0 5px 0; color: #0288d1;">${msg.title || 'Aviso del Sistema'}</h4>
                        <div style="font-size: 0.95rem; color: #333; line-height: 1.4;">${msg.body}</div>
                        <small style="display:block; margin-top:5px; color:#999; font-size:0.75rem;">
                            ${new Date(msg.date).toLocaleDateString()}
                        </small>
                    </div>

                    <div style="margin-top: 10px; display: flex; gap: 10px; justify-content: flex-end;">
                        <button onclick="snoozeSystemMessage('${msg.id}', 60)" style="
                            background: #e3f2fd; border: 1px solid #bbdefb; color: #1565c0;
                            padding: 4px 10px; border-radius: 15px; font-size: 0.8rem; cursor: pointer;
                        ">⏰ 1 hora</button>
                        
                        <button onclick="snoozeSystemMessage('${msg.id}', 1440)" style="
                            background: #e3f2fd; border: 1px solid #bbdefb; color: #1565c0;
                            padding: 4px 10px; border-radius: 15px; font-size: 0.8rem; cursor: pointer;
                        ">📅 Mañana</button>
                        
                        <button onclick="dismissSystemMessage('${msg.id}')" style="
                            background: #ffebee; border: 1px solid #ffcdd2; color: #c62828;
                            padding: 4px 10px; border-radius: 15px; font-size: 0.8rem; cursor: pointer;
                        ">🗑️ Descartar</button>
                    </div>
                </div>
            `;
            visibleCount++;
        });

        if (visibleCount > 0) {
            container.innerHTML = html;
            container.style.display = 'block';
        } else {
            container.style.display = 'none';
        }

    } catch (e) {
        console.error("Error buscando mensajes:", e);
    }
}

// --- ACCIÓN: BORRAR PERMANENTE ---
window.dismissSystemMessage = function(msgId) {
    removeMsgElement(msgId); // Quitar visualmente

    const dismissedIds = JSON.parse(localStorage.getItem('retengan_dismissed_msgs') || '[]');
    if (!dismissedIds.includes(msgId)) {
        dismissedIds.push(msgId);
        localStorage.setItem('retengan_dismissed_msgs', JSON.stringify(dismissedIds));
    }
}

// --- ACCIÓN: POSPONER (SNOOZE) ---
window.snoozeSystemMessage = function(msgId, minutes) {
    removeMsgElement(msgId); // Quitar visualmente

    const snoozedMap = JSON.parse(localStorage.getItem('retengan_snoozed_msgs') || '{}');
    
    // Calcular momento de despertar (Ahora + minutos)
    const wakeUpTime = Date.now() + (minutes * 60 * 1000);
    
    snoozedMap[msgId] = wakeUpTime;
    localStorage.setItem('retengan_snoozed_msgs', JSON.stringify(snoozedMap));
    
    // Feedback visual opcional
    const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 1500 });
    Toast.fire({ icon: 'info', title: 'Mensaje pospuesto' });
}

// Auxiliar para quitar del DOM y ocultar contenedor si queda vacío
function removeMsgElement(msgId) {
    const el = document.getElementById(`msg-${msgId}`);
    if(el) el.remove();

    const container = document.getElementById('systemMessagesArea');
    if(container && container.children.length === 0) {
        container.style.display = 'none';
    }
}