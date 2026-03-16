import { db } from './firebase-config.js';
import { state } from './state.js';
import { INITIAL_HISTORY } from './config.js';

let adminHistory = [];
let currentHistoryIdx = 0;

// --- INICIO Y CARGA ---

window.renderAdminConfig = async function () {
    // 1. Cargar Configuración Global
    try {
        const doc = await db.collection('config').doc('global').get();
        if (doc.exists) {
            const data = doc.data();

            // Historial Normativas
            if (data.history) adminHistory = data.history;
            else adminHistory = JSON.parse(JSON.stringify(INITIAL_HISTORY));

            // Precios
            if (data.pricing) {
                document.getElementById('cfgPriceBase').value = data.pricing.base || 0;
                document.getElementById('cfgPriceExtra').value = data.pricing.extra || 0;
            } else {
                document.getElementById('cfgPriceBase').value = 22000;
                document.getElementById('cfgPriceExtra').value = 8000;
            }

            // Términos
            if (data.terms) {
                document.getElementById('admTermsVer').value = data.terms.version;
                document.getElementById('admTermsText').value = data.terms.text;
            } else {
                document.getElementById('admTermsVer').value = 1;
                document.getElementById('admTermsText').value = "Ingrese términos...";
            }

        } else {
            adminHistory = JSON.parse(JSON.stringify(INITIAL_HISTORY));
        }
    } catch (e) {
        console.error("Error cargando config", e);
        adminHistory = JSON.parse(JSON.stringify(INITIAL_HISTORY));
    }

    adminHistory.sort((a, b) => new Date(b.validFrom) - new Date(a.validFrom));
    currentHistoryIdx = 0;

    renderHistorySelector();
    loadCurrentPeriodIntoUI();
}

function renderHistorySelector() {
    const selectorContainer = document.getElementById('historySelectorArea');
    if (!selectorContainer) return;
    let options = '';
    adminHistory.forEach((h, index) => {
        const dateFmt = new Date(h.validFrom + 'T00:00:00').toLocaleDateString();
        options += `<option value="${index}">📅 Desde ${dateFmt} - ${h.regulation}</option>`;
    });
    selectorContainer.innerHTML = `
        <div style="background:#e3f2fd; padding:15px; border-radius:5px; margin-bottom:15px; border:1px solid #90caf9;">
            <label style="color:#0d47a1; font-weight:bold;">1. Seleccione Vigencia a Editar:</label>
            <div style="display:flex; gap:10px; margin-top:5px;">
                <select id="histSelect" class="swal2-input" style="margin:0; height:40px;" onchange="switchHistoryPeriod(this.value)">${options}</select>
                <button class="btn btn-success" onclick="openNewPeriodModal()">+ Nueva Normativa</button>
                <button class="btn btn-danger" onclick="deleteCurrentPeriod()" title="Borrar este período">🗑️</button>
            </div>
            <div style="margin-top:10px; display:flex; gap:10px; align-items:center;">
                <div style="flex:1;"><label style="font-size:0.8rem;">Normativa:</label><input id="editRegName" type="text" style="width:100%; padding:5px;" onchange="updateCurrentMeta()"></div>
                <div style="flex:0.5;"><label style="font-size:0.8rem;">Vigencia Desde:</label><input id="editRegDate" type="date" style="width:100%; padding:5px;" onchange="updateCurrentMeta()"></div>
            </div>
        </div>`;
    document.getElementById('histSelect').value = currentHistoryIdx;
}
window.switchHistoryPeriod = function (index) { currentHistoryIdx = parseInt(index); loadCurrentPeriodIntoUI(); }
function loadCurrentPeriodIntoUI() {
    const current = adminHistory[currentHistoryIdx];
    document.getElementById('editRegName').value = current.regulation;
    document.getElementById('editRegDate').value = current.validFrom;
    document.getElementById('cfgMinAmount').value = current.globalConfig.minRetentionAmount;
    renderRegimesTable();
    loadScaleTableEditor();
}
window.updateCurrentMeta = function () {
    const name = document.getElementById('editRegName').value;
    const date = document.getElementById('editRegDate').value;
    if (name) adminHistory[currentHistoryIdx].regulation = name;
    if (date) adminHistory[currentHistoryIdx].validFrom = date;
    const sel = document.getElementById('histSelect');
    const opt = sel.options[sel.selectedIndex];
    opt.text = `📅 Desde ${new Date(date + 'T00:00:00').toLocaleDateString()} - ${name}`;
}
window.openNewPeriodModal = async function () {
    const { value: formValues } = await Swal.fire({
        title: 'Nueva Normativa / Actualización',
        html: `<label>Nombre Normativa (Ej: RG 6000):</label><input id="swalNewReg" class="swal2-input"><label>Vigencia Desde:</label><input id="swalNewDate" type="date" class="swal2-input" value="${new Date().toISOString().split('T')[0]}">`,
        showCancelButton: true,
        preConfirm: () => { return { reg: document.getElementById('swalNewReg').value, date: document.getElementById('swalNewDate').value } }
    });
    if (formValues) {
        const base = JSON.parse(JSON.stringify(adminHistory[0]));
        base.id = 'hist_' + Date.now();
        base.regulation = formValues.reg;
        base.validFrom = formValues.date;
        adminHistory.unshift(base);
        adminHistory.sort((a, b) => new Date(b.validFrom) - new Date(a.validFrom));
        currentHistoryIdx = adminHistory.findIndex(x => x.id === base.id);
        renderHistorySelector();
        loadCurrentPeriodIntoUI();
        Swal.fire('Creado', 'Edite valores y presione GUARDAR.', 'info');
    }
}
window.deleteCurrentPeriod = async function () {
    if (adminHistory.length <= 1) return Swal.fire('Error', 'No puede borrar el único período base.', 'error');
    
    const result = await Swal.fire({
        title: '¿Borrar esta normativa?',
        text: "Se quitará esta vigencia de la lista. Recuerda que para que el borrado sea definitivo debes abrir 'Editar Tasas' y presionar el botón azul 'Guardar Normativa'.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: 'Sí, borrar',
        cancelButtonText: 'Cancelar'
    });

    if (result.isConfirmed) {
        adminHistory.splice(currentHistoryIdx, 1);
        currentHistoryIdx = 0;
        renderHistorySelector();
        loadCurrentPeriodIntoUI();
        
        Swal.fire({
            icon: 'success',
            title: 'Quitada',
            text: 'La normativa fue quitada de la vista actual.',
            timer: 2000,
            showConfirmButton: false
        });
    }
}

// --- GUARDAR CONFIGURACIONES ---
window.saveGlobalConfig = async function () {
    const current = adminHistory[currentHistoryIdx];
    current.globalConfig.minRetentionAmount = parseFloat(document.getElementById('cfgMinAmount').value);

    try {
        await db.collection('config').doc('global').set({ history: adminHistory }, { merge: true });
        Swal.fire('Guardado', 'Normativa y Tasas actualizadas.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

window.savePricingConfig = async function () {
    const priceBase = parseFloat(document.getElementById('cfgPriceBase').value);
    const priceExtra = parseFloat(document.getElementById('cfgPriceExtra').value);

    if (!priceBase || !priceExtra) return Swal.fire('Error', 'Ingrese montos válidos.', 'error');

    try {
        await db.collection('config').doc('global').set({ pricing: { base: priceBase, extra: priceExtra } }, { merge: true });
        state.pricing = { base: priceBase, extra: priceExtra };
        Swal.fire('Precios Actualizados', 'Los usuarios verán los nuevos importes inmediatamente.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

window.saveTermsConfig = async function () {
    const ver = parseInt(document.getElementById('admTermsVer').value);
    const text = document.getElementById('admTermsText').value;

    if (!text) return Swal.fire('Error', 'El texto no puede estar vacío.', 'error');
    if (!confirm(`⚠️ ¿Está seguro de publicar la versión ${ver}?\n\nEsto obligará a TODOS los usuarios a aceptar estos términos en su próximo inicio de sesión.`)) return;

    try {
        await db.collection('config').doc('global').set({ terms: { version: ver, text: text } }, { merge: true });
        state.terms = { version: ver, text: text };
        Swal.fire('Publicado', 'Los nuevos Términos y Condiciones están activos.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

function renderRegimesTable() {
    const t = document.querySelector('#regimesTable tbody');
    t.innerHTML = '';
    const currentRegimes = adminHistory[currentHistoryIdx].regimes;
    currentRegimes.sort((a, b) => parseInt(a.code) - parseInt(b.code)).forEach(r => {
        t.innerHTML += `<tr>
            <td>${r.code}</td>
            <td>${r.desc}</td>
            <td>$${r.mni}</td>
            <td>${r.isScale ? 'Escala' : r.rate + '%'} / ${r.rateUnreg}%</td>
            <td style="display:flex; gap:5px;">
                <button class="btn-sm btn-sec" onclick="editRegimeUI('${r.code}')">✏️</button>
                <button class="btn-sm btn-danger" onclick="deleteRegime('${r.code}')">X</button>
            </td>
        </tr>`;
    });
}
window.editRegimeUI = function (code) {
    const currentRegimes = adminHistory[currentHistoryIdx].regimes;
    const r = currentRegimes.find(x => x.code === code);
    if (!r) return;
    document.getElementById('newRegCode').value = r.code;
    document.getElementById('newRegDesc').value = r.desc;
    document.getElementById('newRegMNI').value = r.mni;
    document.getElementById('newRegRate').value = r.rate;
    document.getElementById('newRegRateUnreg').value = r.rateUnreg;
    document.getElementById('newRegIsScale').checked = r.isScale;
    document.getElementById('newRegCode').scrollIntoView({ behavior: 'smooth', block: 'center' });
    const btn = document.querySelector('button[onclick="saveRegime()"]');
    if (btn) btn.innerText = "Actualizar (En este período)";
}
window.saveRegime = async function () {
    const currentRegimes = adminHistory[currentHistoryIdx].regimes;
    const code = document.getElementById('newRegCode').value;
    const desc = document.getElementById('newRegDesc').value;
    const mni = parseFloat(document.getElementById('newRegMNI').value);
    const rate = parseFloat(document.getElementById('newRegRate').value);
    const rateUnreg = parseFloat(document.getElementById('newRegRateUnreg').value);
    const isScale = document.getElementById('newRegIsScale').checked;
    if (code && desc) {
        const existing = currentRegimes.find(r => r.code === code);
        if (existing) {
            existing.desc = desc;
            existing.mni = mni;
            existing.rate = rate;
            existing.rateUnreg = rateUnreg;
            existing.isScale = isScale;
            Swal.fire('Actualizado', `Régimen modificado SOLO para la vigencia actual.`, 'success');
        } else {
            currentRegimes.push({ code, desc, mni, rate, rateUnreg, isScale });
            Swal.fire('Creado', `Nuevo régimen agregado a la vigencia actual.`, 'success');
        }
        renderRegimesTable();
        document.getElementById('newRegCode').value = '';
        document.getElementById('newRegDesc').value = '';
        document.getElementById('newRegMNI').value = '';
        document.getElementById('newRegRate').value = '';
        document.getElementById('newRegRateUnreg').value = '';
        document.getElementById('newRegIsScale').checked = false;
        const btn = document.querySelector('button[onclick="saveRegime()"]');
        if (btn) btn.innerText = "Guardar";
    }
}
window.deleteRegime = async function (code) {
    if (!confirm('¿Borrar régimen de ESTA vigencia?')) return;
    const currentRegimes = adminHistory[currentHistoryIdx].regimes;
    const idx = currentRegimes.findIndex(r => r.code === code);
    if (idx > -1) {
        currentRegimes.splice(idx, 1);
        renderRegimesTable();
    }
}
function loadScaleTableEditor() {
    const t = document.querySelector('#scaleTableEditor tbody');
    t.innerHTML = '';
    const currentScale = adminHistory[currentHistoryIdx].scaleTable;
    currentScale.forEach((row, index) => {
        t.innerHTML += `<tr>
            <td><input type="number" value="${row.from}" onchange="updateScaleRow(${index}, 'from', this.value)" style="width:100px;"></td>
            <td><input type="number" value="${row.to}" onchange="updateScaleRow(${index}, 'to', this.value)" style="width:100px;"></td>
            <td><input type="number" value="${row.fixed}" onchange="updateScaleRow(${index}, 'fixed', this.value)" style="width:80px;"></td>
            <td><input type="number" value="${row.rate}" onchange="updateScaleRow(${index}, 'rate', this.value)" style="width:50px;"></td>
            <td><button class="btn-sm btn-danger" onclick="removeScaleRow(${index})">X</button></td>
        </tr>`;
    });
}
window.addScaleRow = function () { adminHistory[currentHistoryIdx].scaleTable.push({ from: 0, to: 0, fixed: 0, rate: 0 }); loadScaleTableEditor(); }
window.removeScaleRow = function (index) { adminHistory[currentHistoryIdx].scaleTable.splice(index, 1); loadScaleTableEditor(); }
window.updateScaleRow = function (index, field, value) { adminHistory[currentHistoryIdx].scaleTable[index][field] = parseFloat(value); }
window.saveScaleTable = async function () { Swal.fire('Tabla en Memoria', 'Recuerde presionar "Guardar Normativa" para aplicar los cambios.', 'info'); }

// --- ADMINISTRACIÓN DE USUARIOS (NUEVO: MONITOREO DETALLADO Y CONTADOR EMPRESAS) ---

window.loadAdminData = async function () {
    const list = document.getElementById('adminUserList');
    list.innerHTML = 'Cargando...';

    try {
        const snap = await db.collection('users').limit(50).get();
        
        let html = `
            <table class="compact-table" style="width:100%; text-align:left;">
                <thead>
                    <tr>
                        <th>Usuario</th>
                        <th>Plan Actual</th>
                        <th>Historial Consumo</th>
                        <th>Estado</th> <th>Vence</th>  <th>Acción</th>
                    </tr>
                </thead>
                <tbody>`;
        
        // CORRECCIÓN: Usamos un for...of en lugar de forEach para poder consultar las empresas de cada uno
        for (const doc of snap.docs) {
            const d = doc.data();
            
            // --- NUEVO: CONTADOR DE EMPRESAS DADAS DE ALTA ---
            const userCompaniesSnap = await db.collection('companies').where('owner', '==', doc.id).get();
            const currentCompaniesCount = userCompaniesSnap.size;
            // -------------------------------------------------

            // 1. LÓGICA DEL PLAN
            const limit = parseInt(d.companyLimit) || parseInt(d.maxCompanies) || 1;
            let planText = 'Gratis';
            let isExpired = false;

            if (d.validUntil && new Date(d.validUntil) < new Date()) isExpired = true;
            if (d.planExpiration && new Date(d.planExpiration) < new Date()) isExpired = true;

            if (limit > 1) {
                planText = `Plan ${limit} Emp.`;
            }

            if (isExpired) {
                planText += ' <span style="color:red; font-size:0.8em;">(Vencido)</span>';
            }

            // NUEVO: Agregamos el contador visual al plan
            let countColor = currentCompaniesCount >= limit ? 'red' : '#0288d1';
            planText += `<br><small style="color:${countColor}; font-weight:bold;">Alta: ${currentCompaniesCount} / ${limit} emp.</small>`;

            // 2. BOTONES Y ESTADO
            let statusBadge = '<span class="badge badge-success" style="background:#e8f5e9; color:green; padding:2px 5px; border-radius:4px; font-size:0.8em;">Activo</span>';
            let actionBtn = `<button class="btn-sm btn-danger" onclick="toggleUserSuspension('${doc.id}', true)" title="Suspender Cuenta" style="margin-left:5px;">⛔</button>`;

            if (d.accountStatus === 'suspended') {
                statusBadge = '<span class="badge badge-danger" style="background:#ffebee; color:red; padding:2px 5px; border-radius:4px; font-size:0.8em;">SUSPENDIDO</span>';
                actionBtn = `<button class="btn-sm btn-success" onclick="toggleUserSuspension('${doc.id}', false)" title="Habilitar Cuenta" style="margin-left:5px;">✅</button>`;
            }

            // 3. HISTORIAL DE CONSUMO
            let usageHtml = '<span style="color:#999; font-size:0.8em;">- Sin datos -</span>';
            const history = d.usageHistory || {}; 
            const months = Object.keys(history).sort().reverse(); 
            const maxComprobantes = limit * 300;

            if (months.length > 0) {
                const currentMonth = months[0];
                const currentData = history[currentMonth];
                let currentNet = 0;
                let companiesHtml = '';

                if (typeof currentData === 'number') {
                    currentNet = currentData;
                    companiesHtml = '<tr><td colspan="3" style="color:#999;">Sin detalle</td></tr>';
                } else {
                    currentNet = currentData.totalNet || 0;
                    if (currentData.companies) {
                        for (const [compName, stats] of Object.entries(currentData.companies)) {
                            if(stats.imported > 0 || stats.reversed > 0) {
                                companiesHtml += `
                                    <tr style="border-bottom:1px dashed #eee;">
                                        <td style="padding:4px; font-size:0.75rem;">${compName.substring(0, 15)}</td>
                                        <td style="padding:4px; text-align:center;">
                                            <span style="color:green;">⬆${stats.imported}</span> 
                                            ${stats.reversed > 0 ? `<span style="color:red; font-size:0.7rem;">(${stats.reversed})</span>` : ''}
                                        </td>
                                        <td style="padding:4px; text-align:right; font-weight:bold;">${stats.net}</td>
                                    </tr>`;
                            }
                        }
                    }
                }
                
                const color = currentNet > maxComprobantes ? '#d32f2f' : '#2e7d32';
                const weight = currentNet > maxComprobantes ? 'bold' : 'normal';

                usageHtml = `
                    <details style="position:relative; display:inline-block;">
                        <summary style="cursor:pointer; outline:none; list-style:none;" title="Límite mensual: ${maxComprobantes} comprobantes">
                            <span style="color:${color}; font-weight:${weight};">${currentNet} / ${maxComprobantes}</span> 
                            <small style="color:#666; font-size:0.8em;">(${currentMonth}) ▼</small>
                        </summary>
                        <div style="background:white; padding:10px; border:1px solid #ccc; position:absolute; top:20px; left:0; z-index:100; border-radius:4px; box-shadow:3px 3px 10px rgba(0,0,0,0.2); min-width:280px; max-height:300px; overflow-y:auto;">
                            <table style="width:100%; font-size:0.8rem;">
                                <thead><tr style="background:#f5f5f5;"><th style="text-align:left;">Emp.</th><th>Imp(Rev)</th><th>Neto</th></tr></thead>
                                <tbody>${companiesHtml || '<tr><td colspan="3">Sin mov.</td></tr>'}</tbody>
                            </table>
                        </div>
                    </details>
                `;
            } else if (d.usageCount !== undefined) {
                 usageHtml = `${d.usageCount} / ${maxComprobantes} <small>(${d.usageMonth || '?'})</small>`;
            }

            html += `
                <tr>
                    <td>${d.email} <br> <small style="color:#888; font-size:0.7em;">${doc.id}</small></td>
                    <td>${planText}</td>
                    <td>${usageHtml}</td>
                    <td>${statusBadge}</td> <td>${d.validUntil ? new Date(d.validUntil).toLocaleDateString() : '-'}</td> <td><div style="display:flex;">
                        <button class="btn-sm btn-sec" onclick="inspectUser('${doc.id}', '${d.email}')">🔍</button>
                        ${actionBtn} </div></td>
                </tr>`;
        }
        
        html += '</tbody></table>';
        list.innerHTML = html;

    } catch (e) { list.innerText = "Error: " + e.message; }

    if (window.loadActiveSystemMessages) window.loadActiveSystemMessages();
}

// --- FUNCIÓN SUSPENDER / HABILITAR ---
window.toggleUserSuspension = async function(uid, shouldSuspend) {
    if (shouldSuspend) {
        const { value: message } = await Swal.fire({
            title: 'Suspender Cuenta',
            input: 'textarea',
            inputLabel: 'Mensaje de Bloqueo',
            inputPlaceholder: 'Razón de la suspensión...',
            inputValue: 'Su cuenta ha sido suspendida temporalmente. Contacte a administración cymaplicaiones@gmail.com.',
            showCancelButton: true,
            confirmButtonText: 'Suspender',
            confirmButtonColor: '#d33'
        });

        if (!message) return;

        await db.collection('users').doc(uid).update({
            accountStatus: 'suspended',
            suspensionMessage: message,
            suspensionDate: new Date().toISOString()
        });
        
        Swal.fire('Suspendido', 'El usuario ya no podrá acceder.', 'warning');

    } else {
        await db.collection('users').doc(uid).update({
            accountStatus: 'active',
            suspensionMessage: firebase.firestore.FieldValue.delete()
        });
        Swal.fire('Habilitado', 'Acceso restaurado.', 'success');
    }
    window.loadAdminData(); // Recargar tabla para ver cambios
}

window.inspectUser = async function (uid, email) {
    state.inspectingUserUid = uid;
    document.getElementById('inspectUserTitle').innerText = email;

    // Limpiar campos de pago y poner fecha de hoy por defecto
    document.getElementById('adminPaymentDate').value = new Date().toISOString().split('T')[0];
    document.getElementById('adminPaymentAmount').value = '';
    document.getElementById('adminPaymentNote').value = '';

    // Cargar fecha de vencimiento y plan actual del usuario
    const userDoc = await db.collection('users').doc(uid).get();
    if (userDoc.exists) {
        const data = userDoc.data();
        if (data.validUntil) {
            document.getElementById('adminEditValidUntil').value = data.validUntil.split('T')[0];
        } else {
            document.getElementById('adminEditValidUntil').value = '';
        }
        document.getElementById('adminEditPlanLimit').value = data.companyLimit || data.maxCompanies || 1;
        
        // Renderizar Historial de Pagos
        let payHtml = '';
        if (data.paymentHistory && data.paymentHistory.length > 0) {
            // Ordenar del más nuevo al más viejo
            const sortedPayments = [...data.paymentHistory].sort((a,b) => new Date(b.date) - new Date(a.date));
            sortedPayments.forEach(p => {
                // Sumamos 12 horas para evitar desfasajes de zona horaria al mostrar la fecha
                const d = new Date(p.date);
                payHtml += `
                    <tr>
                        <td style="font-size:0.8rem;">${d.toLocaleDateString()}</td>
                        <td>${p.note || '-'}</td>
                        <td style="color:#0d47a1;">${p.extendedTo ? new Date(p.extendedTo).toLocaleDateString() : '-'}</td>
                        <td style="text-align:right; font-weight:bold; color:#2e7d32;">$${p.amount}</td>
                        <td style="text-align:center;"><button class="btn-sm btn-danger" onclick="adminDeletePayment('${p.id}')" title="Eliminar Registro">🗑️</button></td>
                    </tr>
                `;
            });
        } else {
            payHtml = '<tr><td colspan="5" style="text-align:center;">No hay pagos registrados.</td></tr>';
        }
        document.querySelector('#tblAdminPayments tbody').innerHTML = payHtml;
    }

    // TABLA PROPIAS
    const ownSnap = await db.collection('companies').where('owner', '==', uid).get();
    let ownHtml = '';
    let ownCount = 0; // NUEVO: Contador de empresas propias

    ownSnap.forEach(d => {
        ownCount++;
        const co = d.data();
        ownHtml += `
            <tr>
                <td><b>${ownCount}.</b> ${co.name}</td>
                <td>${co.cuit}</td>
                <td><small style="font-size:0.7em; color:#666;">${d.id}</small></td>
                <td style="display:flex; gap:5px;">
                    <button class="btn-sm btn-warning" onclick="adminTransferCompany('${d.id}', '${co.name}')" title="Transferir Propiedad">🤝</button>
                    <button class="btn-sm btn-sec" onclick="adminExportCompany('${d.id}', '${co.name}')" title="Descargar Backup JSON">💾</button>
                </td>
            </tr>`;
    });
    document.querySelector('#tblOwned tbody').innerHTML = ownHtml || '<tr><td colspan="4">Sin empresas propias</td></tr>';

    // TABLA COMPARTIDAS
    const memSnap = await db.collection('companies').where('members', 'array-contains', uid).get();
    let memHtml = '';
    let sharedCount = 0; // NUEVO: Contador de empresas compartidas
    
    memSnap.forEach(d => { 
        if (d.data().owner !== uid) {
            sharedCount++;
            memHtml += `
            <tr>
                <td><b>${sharedCount}.</b> ${d.data().name}</td>
                <td><small style="font-size:0.7em; color:#666;">Dueño: ${d.data().owner}</small></td>
                <td>
                    <button class="btn-sm btn-danger" onclick="adminRemoveSharedAccess('${d.id}', '${d.data().name}', '${uid}')" title="Quitar acceso a este usuario">Desvincular</button>
                </td>
            </tr>`; 
        }
    });
    document.querySelector('#tblShared tbody').innerHTML = memHtml || '<tr><td colspan="3">Sin empresas compartidas</td></tr>';
    window.openModal('modalAdminInspect');
}

window.adminUpdateSubscription = async function () {
    const uid = state.inspectingUserUid;
    const newDateStr = document.getElementById('adminEditValidUntil').value;
    const newLimit = parseInt(document.getElementById('adminEditPlanLimit').value) || 1;
    
    const payDateInput = document.getElementById('adminPaymentDate').value;
    const payAmount = parseFloat(document.getElementById('adminPaymentAmount').value) || 0;
    const payNote = document.getElementById('adminPaymentNote').value.trim();
    
    if (!uid || !newDateStr) return Swal.fire('Atención', 'Seleccione una fecha válida.', 'warning');

    // Forzamos la hora a las 23:59:59 para que le dure todo ese día completo
    const newDateIso = new Date(newDateStr + 'T23:59:59').toISOString();

    Swal.fire({ title: 'Actualizando...', didOpen: () => Swal.showLoading() });

    try {
        // --- BLOQUEO: Validar cantidad de empresas actuales ---
        const ownSnap = await db.collection('companies').where('owner', '==', uid).get();
        const currentCount = ownSnap.size;
        
        if (newLimit < currentCount) {
            return Swal.fire({
                icon: 'error',
                title: 'Límite Inválido',
                text: `El usuario ya tiene ${currentCount} empresa(s) creada(s). No puedes asignarle un límite menor a esa cantidad.`
            });
        }
        // -----------------------------------------------------------

        let updateData = {
            validUntil: newDateIso,
            maxCompanies: newLimit,
            companyLimit: newLimit
        };

        // Si ingresaste un monto, creamos el recibo y lo adjuntamos
        if (payAmount > 0) {
            // Forzamos la hora al mediodía para evitar problemas de zona horaria con la fecha elegida
            const finalPayDate = payDateInput ? new Date(payDateInput + 'T12:00:00').toISOString() : new Date().toISOString();

            const newPayment = {
                id: 'pay_' + Date.now(),
                date: finalPayDate,
                amount: payAmount,
                note: payNote,
                extendedTo: newDateIso
            };
            // arrayUnion agrega el objeto a la lista sin borrar los anteriores
            updateData.paymentHistory = firebase.firestore.FieldValue.arrayUnion(newPayment);
        }

        await db.collection('users').doc(uid).update(updateData);
        
        Swal.fire('Éxito', 'Suscripción actualizada correctamente.', 'success');
        
        // Recargar la vista actual para ver el pago recién agregado en la tabla
        const currentUserEmail = document.getElementById('inspectUserTitle').innerText;
        window.inspectUser(uid, currentUserEmail);
        window.loadAdminData(); 
        
    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo actualizar: ' + e.message, 'error');
    }
}

window.adminDeletePayment = async function(paymentId) {
    if(!confirm("¿Borrar este registro de pago de la cuenta corriente? (No afectará la fecha de vencimiento del plan)")) return;
    
    const uid = state.inspectingUserUid;
    if(!uid) return;

    try {
        const userDoc = await db.collection('users').doc(uid).get();
        if(!userDoc.exists) return;
        
        const data = userDoc.data();
        const history = data.paymentHistory || [];
        
        // Filtramos para quitar el que queremos borrar
        const updatedHistory = history.filter(p => p.id !== paymentId);
        
        await db.collection('users').doc(uid).update({ paymentHistory: updatedHistory });
        
        // Refrescar modal
        const currentUserEmail = document.getElementById('inspectUserTitle').innerText;
        window.inspectUser(uid, currentUserEmail);
        
    } catch(e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

window.adminTransferCompany = async function (companyId, companyName) {
    const { value: targetEmail } = await Swal.fire({
        title: 'Transferir Propiedad',
        html: `<p>Estás por transferir la empresa <b>${companyName}</b>.</p>
               <p style="font-size:0.9rem; color:red;">El dueño actual perderá el control total.</p>
               <label>Email del Nuevo Dueño:</label>
               <input id="swalTransferEmail" class="swal2-input" placeholder="usuario@email.com">`,
        showCancelButton: true,
        preConfirm: () => document.getElementById('swalTransferEmail').value
    });

    if (!targetEmail) return;

    Swal.fire({ title: 'Verificando...', didOpen: () => Swal.showLoading() });

    try {
        const userQuery = await db.collection('users').where('email', '==', targetEmail).limit(1).get();
        if (userQuery.empty) return Swal.fire('Error', 'El usuario destino no existe en la App.', 'error');

        const newUserDoc = userQuery.docs[0];
        const newOwnerUid = newUserDoc.id;
        const newUserData = newUserDoc.data();

        const companiesSnap = await db.collection('companies').where('owner', '==', newOwnerUid).get();
        const currentCount = companiesSnap.size;
        const maxLimit = newUserData.maxCompanies || 1;

        if (currentCount >= maxLimit) {
            return Swal.fire({ icon: 'error', title: 'Cupo Lleno', text: `El usuario ya tiene ${currentCount}/${maxLimit} empresas.` });
        }

        await db.collection('companies').doc(companyId).update({
            owner: newOwnerUid,
            members: firebase.firestore.FieldValue.arrayUnion(newOwnerUid)
        });

        Swal.fire('Éxito', `Empresa transferida a ${targetEmail}`, 'success');
        const currentUserEmail = document.getElementById('inspectUserTitle').innerText;
        window.inspectUser(state.inspectingUserUid, currentUserEmail);

    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

window.adminExportCompany = async function (coId, coName) {
    Swal.fire({ title: 'Generando Backup...', html: 'Recopilando datos...', didOpen: () => Swal.showLoading() });

    try {
        const doc = await db.collection('companies').doc(coId).get();
        if (!doc.exists) throw new Error("Empresa no encontrada");
        const coData = doc.data();

        const backup = {
            metadata: {
                name: coData.name,
                cuit: coData.cuit,
                agentCategory: coData.agentCategory || 'c',
                address: coData.address || '',
                importConfig: coData.importConfig || null,
                exportedAt: new Date().toISOString()
            },
            suppliers: [],
            invoices: [],
            payments: []
        };

        const [supSnap, invSnap, paySnap] = await Promise.all([
            db.collection('companies').doc(coId).collection('suppliers').get(),
            db.collection('companies').doc(coId).collection('invoices').get(),
            db.collection('companies').doc(coId).collection('payments').get()
        ]);

        supSnap.forEach(doc => backup.suppliers.push(doc.data()));
        invSnap.forEach(doc => backup.invoices.push(doc.data()));
        paySnap.forEach(doc => backup.payments.push(doc.data()));

        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backup));
        const downloadAnchorNode = document.createElement('a');
        downloadAnchorNode.setAttribute("href", dataStr);
        downloadAnchorNode.setAttribute("download", `BACKUP_ADMIN_${coName.replace(/ /g, '_')}.json`);
        document.body.appendChild(downloadAnchorNode);
        downloadAnchorNode.click();
        downloadAnchorNode.remove();

        Swal.fire('Backup Listo', 'Se descargó el archivo JSON.', 'success');

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'Falló la exportación: ' + e.message, 'error');
    }
}

window.adminRestoreBackup = async function (input) {
    const file = input.files[0];
    if (!file) return;

    const { value: targetEmail } = await Swal.fire({
        title: 'Restaurar Backup',
        text: 'Ingrese el email del usuario donde se creará esta empresa:',
        input: 'text',
        placeholder: 'usuario@email.com',
        showCancelButton: true
    });

    if (!targetEmail) { input.value = ''; return; }

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const backup = JSON.parse(e.target.result);
            if (!backup.metadata || !backup.metadata.name) throw new Error("Archivo inválido.");

            Swal.fire({ title: 'Restaurando...', html: 'Buscando usuario y creando datos...', didOpen: () => Swal.showLoading() });

            const userQuery = await db.collection('users').where('email', '==', targetEmail).limit(1).get();
            if (userQuery.empty) throw new Error('El usuario destino no existe.');
            const targetUid = userQuery.docs[0].id;

            const batch = db.batch();

            const newCoRef = db.collection('companies').doc();
            batch.set(newCoRef, {
                name: backup.metadata.name + " (Restaurada)",
                cuit: backup.metadata.cuit,
                agentCategory: backup.metadata.agentCategory,
                address: backup.metadata.address,
                importConfig: backup.metadata.importConfig,
                owner: targetUid,
                members: [targetUid],
                createdAt: new Date().toISOString()
            });

            if (backup.suppliers) backup.suppliers.forEach(d => batch.set(newCoRef.collection('suppliers').doc(), d));
            if (backup.invoices) backup.invoices.forEach(d => batch.set(newCoRef.collection('invoices').doc(), d));
            if (backup.payments) backup.payments.forEach(d => batch.set(newCoRef.collection('payments').doc(), d));

            await batch.commit();
            input.value = '';
            Swal.fire('Restauración Exitosa', `Empresa creada en la cuenta de ${targetEmail}.`, 'success');

        } catch (err) {
            console.error(err);
            input.value = '';
            Swal.fire('Error', err.message, 'error');
        }
    };
    reader.readAsText(file);
}

window.adminAssignUser = async function () {
    const coId = document.getElementById('adminAssignCoId').value;
    if (!coId || !state.inspectingUserUid) return;
    try {
        await db.collection('companies').doc(coId).update({ members: firebase.firestore.FieldValue.arrayUnion(state.inspectingUserUid) });
        alert("Usuario asignado a la empresa."); window.closeModal('modalAdminInspect');
    } catch (e) { alert(e.message); }
}

// --- NUEVO: ADMINISTRADOR QUITA ACCESO A EMPRESA COMPARTIDA ---
window.adminRemoveSharedAccess = async function (companyId, companyName, userUid) {
    const result = await Swal.fire({
        title: '¿Quitar Acceso?',
        html: `¿Estás seguro de quitar a este usuario de la empresa <b>${companyName}</b>?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: 'Sí, desvincular'
    });

    if (!result.isConfirmed) return;

    Swal.fire({ title: 'Desvinculando...', didOpen: () => Swal.showLoading() });

    try {
        // Ejecuta el borrado del array de members
        await db.collection('companies').doc(companyId).update({ 
            members: firebase.firestore.FieldValue.arrayRemove(userUid) 
        });
        
        Swal.fire('Listo', 'El usuario ya no tiene acceso a esta empresa.', 'success');
        
        // Recargar la tabla de inspección automáticamente para ver que desapareció
        const currentUserEmail = document.getElementById('inspectUserTitle').innerText;
        window.inspectUser(userUid, currentUserEmail);

    } catch (e) { 
        console.error(e); 
        Swal.fire('Error', 'No se pudo desvincular: ' + e.message, 'error'); 
    }
}

// --- MENSAJES DEL SISTEMA (BROADCAST) ---

window.loadActiveSystemMessages = async function () {
    const container = document.getElementById('activeMessagesList');
    if (!container) return;

    container.innerHTML = '<small>Cargando mensajes...</small>';

    try {
        const snap = await db.collection('system_messages').get();

        if (snap.empty) {
            container.innerHTML = '<small style="color:#888;">No hay mensajes publicados.</small>';
            return;
        }

        let messages = [];
        snap.forEach(doc => {
            const d = doc.data();
            d.id = doc.id;
            d.finalDate = d.date || d.createdAt || new Date().toISOString();
            messages.push(d);
        });

        messages.sort((a, b) => new Date(b.finalDate) - new Date(a.finalDate));

        let html = '<ul style="list-style:none; padding:0; margin:0;">';

        messages.forEach(m => {
            const dateStr = new Date(m.finalDate).toLocaleDateString() + ' ' + new Date(m.finalDate).toLocaleTimeString();
            
            let targetBadge = m.targetUid 
                ? `<span style="background:#e3f2fd; color:#0d47a1; padding:2px 5px; border-radius:3px; font-size:0.7rem; margin-left:5px;">👤 Para: ${m.targetEmail}</span>` 
                : `<span style="background:#e8f5e9; color:#2e7d32; padding:2px 5px; border-radius:3px; font-size:0.7rem; margin-left:5px;">🌍 Global</span>`;
            if (m.targetUid && m.includeCollaborators) targetBadge += `<span style="background:#fff3e0; color:#e65100; padding:2px 5px; border-radius:3px; font-size:0.7rem; margin-left:5px;">👥 +Colaboradores</span>`;

            html += `
                <li style="background:white; border:1px solid #ddd; padding:10px; margin-bottom:5px; border-radius:5px; display:flex; justify-content:space-between; align-items:center;">
                    <div style="text-align:left;">
                        <strong style="color:#c2185b;">${m.title || 'Sin Título'}</strong> ${targetBadge}
                        <div style="font-size:0.9rem; color:#333; margin-top:2px; white-space:pre-wrap;">${m.body || ''}</div>
                        <small style="color:#999; font-size:0.75rem;">${dateStr}</small>
                    </div>
                    <button class="btn btn-sm btn-danger" onclick="window.deleteSystemMessage('${m.id}')" title="Eliminar" style="margin-left:10px;">🗑️</button>
                </li>
            `;
        });
        html += '</ul>';
        container.innerHTML = html;

    } catch (e) {
        console.error("Error cargando mensajes:", e);
        container.innerHTML = '<small style="color:red;">Error al cargar lista: ' + e.message + '</small>';
    }
}

window.publishSystemMessage = async function () {
    const title = document.getElementById('sysMsgTitle').value.trim();
    const body = document.getElementById('sysMsgBody').value.trim();
    const targetEmail = document.getElementById('sysMsgTarget').value.trim().toLowerCase();
    
    // Forzamos que sea un booleano estricto
    const includeCollab = document.getElementById('sysMsgCollab').checked === true;

    if (!title || !body) return Swal.fire('Faltan datos', 'Complete título y cuerpo.', 'warning');

    Swal.fire({ title: 'Publicando...', didOpen: () => Swal.showLoading() });

    try {
        let targetUid = null;

        // Validación estricta para que no procese correos en blanco como válidos
        if (targetEmail !== "") {
            const userQuery = await db.collection('users').where('email', '==', targetEmail).limit(1).get();
            if (userQuery.empty) {
                Swal.close();
                return Swal.fire('Error', 'No se encontró usuario con ese email.', 'error');
            }
            targetUid = userQuery.docs[0].id;
        }

        await db.collection('system_messages').add({
            title: title,
            body: body,
            date: new Date().toISOString(),
            active: true,
            targetUid: targetUid,
            targetEmail: targetEmail || null,
            includeCollaborators: includeCollab
        });

        document.getElementById('sysMsgTitle').value = '';
        document.getElementById('sysMsgBody').value = '';
        document.getElementById('sysMsgTarget').value = '';
        document.getElementById('sysMsgCollab').checked = false;

        await window.loadActiveSystemMessages();
        Swal.fire('Publicado', 'El mensaje ya es visible.', 'success');

    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

window.deleteSystemMessage = async function (msgId) {
    const result = await Swal.fire({
        title: '¿Eliminar mensaje?',
        text: "Dejará de aparecer a todos los usuarios.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: 'Sí, borrar'
    });

    if (!result.isConfirmed) return;

    try {
        await db.collection('system_messages').doc(msgId).delete();
        const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
        Toast.fire({ icon: 'success', title: 'Mensaje eliminado' });
        await window.loadActiveSystemMessages();
    } catch (e) { console.error(e); Swal.fire('Error', 'No se pudo eliminar: ' + e.message, 'error'); }
}