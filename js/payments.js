import { db } from './firebase-config.js';
import { state } from './state.js';
import { round2, formatCurrency, formatDate } from './utils.js';
// Importación unificada correcta:
import { afipVoucherTypes, regimes, scaleTable, scaleTable119, afipProvinces } from './config.js';

const { jsPDF } = window.jspdf;

// --- UTILIDADES ---
async function getNextNumbers(retentionAmount, paymentDate) {
    let nextOp = 1; let nextRet = 1;
    try {
        const targetDate = paymentDate || new Date().toISOString().split('T')[0];
        const currentYear = parseInt(targetDate.split('-')[0], 10);
        
        // --- 1. LÓGICA ORDEN DE PAGO (NUEVO FORMATO ANUAL) ---
        const baseOpNum = currentYear * 1000000;
        nextOp = baseOpNum + 1;
        
        const opSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').orderBy('opNumber', 'desc').limit(1).get();
        if (!opSnap.empty) {
            let lastOpNumber = opSnap.docs[0].data().opNumber || 0;
            // Si agarra un número viejo (ej: 45), asume que es de este año para la transición
            if (lastOpNumber > 0 && lastOpNumber < 1000000) lastOpNumber += baseOpNum;
            
            const lastYearOp = Math.floor(lastOpNumber / 1000000);
            if (lastYearOp === currentYear) {
                nextOp = lastOpNumber + 1;
            } else if (lastYearOp < currentYear) {
                nextOp = baseOpNum + 1;
            } else {
                const yearSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').get();
                let maxInYear = baseOpNum;
                yearSnap.forEach(d => {
                    let on = d.data().opNumber || 0;
                    if (on > 0 && on < 1000000) on += baseOpNum;
                    if (on && Math.floor(on / 1000000) === currentYear && on > maxInYear) maxInYear = on;
                });
                nextOp = maxInYear + 1;
            }
        }

        // --- 2. LÓGICA RETENCIÓN ---
        if (retentionAmount > 0) {
            const baseRetNum = currentYear * 1000000;
            nextRet = baseRetNum + 1;

            const retSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').orderBy('retNumber', 'desc').limit(1).get();
            if (!retSnap.empty) {
                let lastRetNumber = retSnap.docs[0].data().retNumber || 0;
                if (lastRetNumber > 0 && lastRetNumber < 1000000) lastRetNumber += baseRetNum;

                const lastYearRet = Math.floor(lastRetNumber / 1000000);
                if (lastYearRet === currentYear) {
                    nextRet = lastRetNumber + 1;
                } else if (lastYearRet < currentYear) {
                    nextRet = baseRetNum + 1;
                } else {
                    const yearSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').get();
                    let maxInYear = baseRetNum;
                    yearSnap.forEach(d => {
                        let rn = d.data().retNumber || 0;
                        if (rn > 0 && rn < 1000000) rn += baseRetNum;
                        if (rn && Math.floor(rn / 1000000) === currentYear && rn > maxInYear) maxInYear = rn;
                    });
                    nextRet = maxInYear + 1;
                }
            }
        } else { 
            nextRet = 0; 
        }
    } catch (e) { console.error(e); }
    return { nextOp, nextRet };
}

// --- ESCUDO: RADAR DE BASES FUTURAS ---
window.hasFutureAdjustments = function (cuit, date, excludeOpId = null) {
    if (!state.paymentHistoryCache) return false;

    // Busca si hay OPs activas, del mismo proveedor, de fecha igual o posterior, 
    // que hayan utilizado ajuste de base (y que no sea la misma OP que estamos mirando)
    return state.paymentHistoryCache.some(p =>
        p.cuit === cuit &&
        p.status === 'active' &&
        p.date >= date &&
        p.id !== excludeOpId &&
        p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0
    );
}

async function checkDuplicateNumbers(opNum, retNum, excludeId = null) {
    const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
    if (opNum) {
        let qOp = paymentsRef.where('opNumber', '==', parseInt(opNum));
        const snapOp = await qOp.get();
        for (const doc of snapOp.docs) { if (doc.id !== excludeId) return `El N° de Orden de Pago ${opNum} ya existe.`; }
    }
    if (retNum > 0) {
        let qRet = paymentsRef.where('retNumber', '==', parseInt(retNum));
        const snapRet = await qRet.get();
        for (const doc of snapRet.docs) { if (doc.id !== excludeId) return `El N° de Constancia ${retNum} ya existe.`; }
    }
    return null;
}

// --- SUGERENCIA SICORE ---
function getSicoreSuggestions(items, opNumber, paymentDate, grossAmount) {
    let type = '06';
    let date = paymentDate || new Date().toISOString().split('T')[0];
    let numClean = String(opNumber || 0);
    let totalSum = 0;

    if (items && items.length > 0) {
        const refItem = items[items.length - 1];
        const txt = (refItem.fullNum || "").toUpperCase();

        if (txt.includes('NC') || txt.includes('NOTA DE CRÉDITO')) {
            type = '03';
        } else if (txt.includes('ND') || txt.includes('NOTA DE DÉBITO')) {
            type = '04';
        } else {
            type = '01';
        }

        const fullNum = refItem.fullNum || "";
        numClean = fullNum.replace(/[^0-9]/g, '');
        if (numClean.length > 16) numClean = numClean.substring(0, 16);

        totalSum = items.reduce((sum, item) => {
            const t = (item.fullNum || "").toUpperCase();
            let val = parseFloat(item.total !== undefined ? item.total : item.amount || 0);
            val = Math.abs(val);
            if (t.includes('NC') || t.includes('NOTA DE CRÉDITO')) return sum - val;
            else return sum + val;
        }, 0);
    } else {
        totalSum = grossAmount || 0;
    }
    return { type, date, num: numClean, amount: round2(totalSum) };
}

// --- CONFIRMAR PAGO ---
window.confirmPayment = async function () {
    if (!state.currentCompany) return Swal.fire('Error', 'No hay empresa activa.', 'error');
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');
    if (!state.currentCalculation) return Swal.fire({ icon: 'warning', title: 'Recalcule', text: 'Realice cambios para refrescar el cálculo.' });

    const calc = state.currentCalculation;

    // NUEVO BLOQUEO: Obligar a tener fecha
    if (!calc.paymentDate) {
        return Swal.fire('Atención', 'Es obligatorio ingresar la Fecha de Pago para registrar la retención.', 'warning');
    }

    // --- VALIDACIÓN DE SEGURIDAD ---
    if (calc.accumulatedBase === undefined && !calc.isAdvance) {
        return Swal.fire({
            icon: 'warning',
            title: 'Espere un momento...',
            text: 'El sistema aún está calculando el historial del proveedor. Intente de nuevo en 2 segundos.'
        });
    }

    // --- NUEVA ADVERTENCIA: BASE MAYOR A BRUTO EN ANTICIPOS ---
    if (calc.isAdvance && (calc.baseUsed > calc.paymentAmount)) {
        const proceed = await Swal.fire({
            title: 'Atención: Base elevada',
            html: `Está declarando una <b>Base Imponible ($${formatCurrency(calc.baseUsed)})</b> que es superior al <b>Monto Bruto a Pagar ($${formatCurrency(calc.paymentAmount)})</b>.<br><br>¿Está seguro de que los importes son correctos?`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#e65100', // Naranja advertencia
            cancelButtonColor: '#6c757d',  // Gris cancelar
            confirmButtonText: 'Sí, continuar',
            cancelButtonText: 'Revisar'
        });
        
        if (!proceed.isConfirmed) {
            return; // Se detiene el proceso de guardado y vuelve a la pantalla
        }
    }

    Swal.fire({ title: 'Preparando...', didOpen: () => Swal.showLoading() });
    const { nextOp, nextRet } = await getNextNumbers(calc.retentionAmount, calc.paymentDate);

    const sicoreSugg = getSicoreSuggestions(calc.items, nextOp, calc.paymentDate, calc.paymentAmount);

    let typeOptions = '';
    afipVoucherTypes.forEach(t => {
        const sel = t.id === sicoreSugg.type ? 'selected' : '';
        typeOptions += `<option value="${t.id}" ${sel}>${t.label}</option>`;
    });
    Swal.close();

    const retInputHtml = calc.retentionAmount > 0 ?
        `<div style="margin-bottom:5px;"><label>Constancia Retención #:</label><input id="swalRetNum" type="number" class="swal2-input" value="${nextRet}"></div>` :
        `<input id="swalRetNum" type="hidden" value="0">`;

    const htmlContent = `
        <div style="text-align:left; font-size:0.9rem;">
            <div style="background:#e3f2fd; padding:10px; border-radius:5px; margin-bottom:10px;">
                <p><strong>Total Pago:</strong> $${formatCurrency(calc.paymentAmount)}</p>
                <p><strong>Retención:</strong> $${formatCurrency(calc.retentionAmount)}</p>
                <p><strong>Neto a Pagar:</strong> $${formatCurrency(calc.netToPay)}</p>
            </div>
            <div style="display:flex; gap:10px;">
                <div style="flex:1"><label>Orden de Pago #:</label><input id="swalOpNum" type="number" class="swal2-input" value="${nextOp}" style="margin:0;"></div>
            </div>
            ${retInputHtml}
            <hr style="margin:10px 0;">
            <h4 style="margin:0 0 5px 0; color:#2e7d32;">Datos para SIAP / SICORE</h4>
            <label style="font-size:0.8rem;">Comprobante Principal:</label>
            <select id="swalSicType" class="swal2-input" style="margin:0 0 5px 0; font-size:0.85rem;">${typeOptions}</select>
            <div style="display:flex; gap:5px;">
                <div style="flex:1"><label style="font-size:0.8rem;">Fecha Comp:</label><input id="swalSicDate" type="date" class="swal2-input" value="${sicoreSugg.date}" style="margin:0; font-size:0.85rem;"></div>
                <div style="flex:1"><label style="font-size:0.8rem;">Número (16 d):</label><input id="swalSicNum" class="swal2-input" value="${sicoreSugg.num}" maxlength="16" style="margin:0; font-size:0.85rem;"></div>
            </div>
            <div style="margin-top:5px;"><label style="font-size:0.8rem;">Importe Comprobantes:</label><input id="swalSicAmount" type="number" class="swal2-input" value="${sicoreSugg.amount}" style="margin:0;"></div>
        </div>
    `;

    const result = await Swal.fire({
        title: 'Registrar Pago', html: htmlContent, width: '600px',
        showCancelButton: true, confirmButtonText: 'Guardar', cancelButtonText: 'Cancelar',
        preConfirm: async () => {
            const op = document.getElementById('swalOpNum').value;
            const ret = document.getElementById('swalRetNum').value;
            if (!op) return Swal.showValidationMessage('El número de OP es obligatorio');
            const error = await checkDuplicateNumbers(op, ret);
            if (error) return Swal.showValidationMessage(error);
            return {
                op: parseInt(op), ret: parseInt(ret),
                sicType: document.getElementById('swalSicType').value,
                sicDate: document.getElementById('swalSicDate').value,
                sicNum: document.getElementById('swalSicNum').value,
                sicAmount: document.getElementById('swalSicAmount').value
            };
        }
    });

    if (!result.isConfirmed) return;
    const form = result.value;

    Swal.fire({ title: 'Guardando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    const batch = db.batch();
    const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
    const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
    // ID del proveedor para descontar el ajuste
    // Aseguramos que calc tenga supplierId (agregado en calc.js) o lo buscamos si falla (raro)
    let supId = calc.supplierId;
    if (!supId) {
        // Fallback de emergencia si no vino el ID
        const supSnap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').where('cuit', '==', calc.cuit).limit(1).get();
        if (!supSnap.empty) supId = supSnap.docs[0].id;
    }

    try {
        const paymentId = paymentsRef.doc().id;
        const availableBal = calc.isAdvance ? calc.paymentAmount : 0;

        batch.set(paymentsRef.doc(paymentId), {
            status: 'active',
            opNumber: parseInt(form.op),
            retNumber: parseInt(form.ret),
            date: new Date().toISOString(),
            paymentDate: calc.paymentDate,
            monthKey: calc.monthKey,
            cuit: calc.cuit,
            supplierName: calc.supplierName,
            regime: calc.regime,
            condition: calc.condition,
            baseUsed: calc.baseUsed,
            retentionAmount: calc.retentionAmount,
            paymentAmount: calc.paymentAmount,
            netPaid: calc.netToPay,
            isAdvance: calc.isAdvance || false,
            availableBalance: availableBal,
            initialAmount: calc.paymentAmount,

            // GUARDAMOS EL AJUSTE USADO PARA PODER RESTAURARLO SI SE BORRA EL PAGO
            adjustmentUsed: calc.adjustmentApplied || 0,

            sicoreData: { voucherType: form.sicType, voucherDate: form.sicDate, voucherNum: form.sicNum, voucherAmount: parseFloat(form.sicAmount) || 0 },
            items: calc.items,

            // --- GUARDADO SEGURO (Evita error undefined) ---
            audit: {
                accumBase: calc.accumulatedBase || 0,
                mni: calc.mni || 0,
                taxTotal: calc.taxAmount || 0,
                accumRet: calc.accumulatedRet || 0,
                prevOps: calc.prevOps || []  // <-- NUEVO: Guardar las OPs anteriores para la impresión
            },
            isAdvance: !!calc.isAdvance,
            createdBy: state.currentUser.email
        });

        if (!calc.isAdvance && calc.items.length > 0) {
            for (const item of calc.items) {
                const invDoc = await invoicesRef.doc(item.id).get();
                if (!invDoc.exists) continue;
                const invData = invDoc.data();

                let newBalance = round2(invData.balance - item.amount);
                if (newBalance < 0.05) newBalance = 0;
                let newStatus = (newBalance === 0) ? 'paid' : 'partial';
                batch.update(invoicesRef.doc(item.id), { balance: newBalance, status: newStatus });
            }
        }

        // CONSUMIR AJUSTE DE BASE
        if (supId && calc.adjustmentApplied && Math.abs(calc.adjustmentApplied) > 0) {
            // Restamos lo que se usó
            const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers').doc(supId);
            batch.update(supplierRef, {
                baseAdjustment: firebase.firestore.FieldValue.increment(-calc.adjustmentApplied)
            });
        }

        await batch.commit();
        Swal.fire('Guardado', `Pago registrado OP #${form.op}`, 'success');

        // Reset UI
        state.currentCalculation = null;
        document.getElementById('calcPreview').style.display = 'none';
        document.getElementById('calcSupplier').value = '';
        document.getElementById('calcSupTrigger').innerText = 'Seleccione Proveedor...';
        document.getElementById('tblCalcInvoices').querySelector('tbody').innerHTML = '';
        document.getElementById('advAmount').value = '';
        document.getElementById('advBase').value = '';
        document.getElementById('advancePaymentSection').style.display = 'none';
        
        // ---> LÍNEA NUEVA A AGREGAR <---
        document.getElementById('calcPayDate').value = ''; 

        const adjUi = document.getElementById('baseAdjustmentUI');
        if (adjUi) adjUi.style.display = 'none';

        if (document.getElementById('view-history').style.display === 'block') window.loadPaymentHistory();

    } catch (e) { console.error(e); Swal.fire('Error al guardar', e.message, 'error'); }
}

// --- EDITAR PAGO ---
window.editPayment = async function (paymentId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden editar pagos.', 'error');
    if (!state.currentCompany) return;
    const p = state.paymentHistoryCache.find(x => x.id === paymentId);
    if (!p) return;

    const sic = p.sicoreData || {};
    let typeOptions = '';
    afipVoucherTypes.forEach(t => {
        const sel = t.id === sic.voucherType ? 'selected' : '';
        typeOptions += `<option value="${t.id}" ${sel}>${t.label}</option>`;
    });

    const htmlContent = `
        <div style="text-align:left; font-size:0.9rem;">
            <p style="color:#666; font-size:0.8rem;">Editando OP para: <strong>${p.supplierName}</strong></p>
            <div style="display:flex; gap:10px;">
                <div style="flex:1;">
                    <label>Orden de Pago #:</label>
                    <input id="swalOpNum" type="number" class="swal2-input" value="${p.opNumber}" style="margin:0;">
                </div>
                <div style="flex:1;">
                    <label>Constancia Retención #:</label>
                    <input id="swalRetNum" type="number" class="swal2-input" value="${p.retNumber}" style="margin:0;">
                </div>
            </div>
            <hr style="margin:10px 0;">
            <h4 style="margin:0 0 5px 0; color:#2e7d32;">Datos SIAP / SICORE</h4>
            <label style="font-size:0.8rem;">Comprobante Principal:</label>
            <select id="swalSicType" class="swal2-input" style="margin:0 0 5px 0; font-size:0.85rem;">${typeOptions}</select>
            <div style="display:flex; gap:5px;">
                <div style="flex:1"><label style="font-size:0.8rem;">Fecha Comp:</label><input id="swalSicDate" type="date" class="swal2-input" value="${sic.voucherDate || ''}" style="margin:0; font-size:0.85rem;"></div>
                <div style="flex:1"><label style="font-size:0.8rem;">Número (16d):</label><input id="swalSicNum" class="swal2-input" value="${sic.voucherNum || ''}" maxlength="16" style="margin:0; font-size:0.85rem;"></div>
            </div>
            <label style="font-size:0.8rem; margin-top:5px;">Importe Comprobante:</label>
            <input id="swalSicAmount" type="number" class="swal2-input" value="${sic.voucherAmount || 0}" style="margin:0;">
        </div>
    `;

    const result = await Swal.fire({
        title: 'Editar Datos del Pago', html: htmlContent, width: '500px',
        showCancelButton: true, confirmButtonText: 'Actualizar', cancelButtonText: 'Cancelar',
        preConfirm: async () => {
            return {
                op: parseInt(document.getElementById('swalOpNum').value),
                ret: parseInt(document.getElementById('swalRetNum').value),
                sicType: document.getElementById('swalSicType').value,
                sicDate: document.getElementById('swalSicDate').value,
                sicNum: document.getElementById('swalSicNum').value,
                sicAmount: parseFloat(document.getElementById('swalSicAmount').value)
            };
        }
    });

    if (!result.isConfirmed) return;
    const form = result.value;

    try {
        await db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId).update({
            opNumber: form.op,
            retNumber: form.ret,
            sicoreData: { voucherType: form.sicType, voucherDate: form.sicDate, voucherNum: form.sicNum, voucherAmount: form.sicAmount }
        });
        Swal.fire('Actualizado', 'Datos del pago modificados.', 'success');
        window.loadPaymentHistory();
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// --- HISTORIAL (CON PAGOS Y COMPENSACIONES) ---

window.loadPaymentHistory = async function () {
    if (!state.currentCompany) return;
    const tbody = document.querySelector('#fullHistoryTable tbody');
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Cargando pagos y compensaciones...</td></tr>';
    const showDeleted = document.getElementById('chkShowDeleted').checked;

    document.getElementById('chkHistoryAll').checked = false;
    window.toggleDeleteButton();

    try {
        let queryPay = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        if (!showDeleted) queryPay = queryPay.where('status', '==', 'active');
        const snapPay = await queryPay.limit(100).get();

        let queryComp = db.collection('companies').doc(state.currentCompany.id).collection('compensations');
        const snapComp = await queryComp.get();

        const compensations = [];
        snapComp.forEach(doc => {
            const d = doc.data();
            d.id = doc.id;
            if (!d.status) d.status = 'active';
            if (!showDeleted && d.status === 'deleted') return;
            compensations.push(d);
        });

        if (snapPay.empty) { tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Sin datos.</td></tr>'; return; }

        state.paymentHistoryCache = [];
        snapPay.forEach(doc => {
            const d = doc.data();
            d.id = doc.id;
            if (!d.status) d.status = 'active';
            d.relatedCompensations = compensations.filter(c => c.paymentIdSource === d.id);
            d.relatedCompensations.sort((a, b) => new Date(b.date) - new Date(a.date));
            state.paymentHistoryCache.push(d);
        });

        state.paymentHistoryCache.sort((a, b) => (b.opNumber || 0) - (a.opNumber || 0));
        window.applyPaymentFilters();
    } catch (e) { console.error(e); tbody.innerHTML = 'Error cargando historial.'; }
}

window.applyPaymentFilters = function () {
    const txt = document.getElementById('filtHistSearch').value.toLowerCase();
    const prov = document.getElementById('filtHistProv').value.toLowerCase();
    const showDeleted = document.getElementById('chkShowDeleted').checked;

    const tbody = document.querySelector('#fullHistoryTable tbody');
    tbody.innerHTML = '';

    const filtered = state.paymentHistoryCache.filter(p => {
        if (txt && !p.cuit.includes(txt) && !p.supplierName.toLowerCase().includes(txt)) return false;
        if (prov && !p.supplierName.toLowerCase().includes(prov)) return false;
        return true;
    });

    // --- NUEVO: LÓGICA DE ORDENAMIENTO MÚLTIPLE (HISTORIAL) ---
    if (window.historySortRules && window.historySortRules.length > 0) {
        filtered.sort((a, b) => {
            for (let i = 0; i < window.historySortRules.length; i++) {
                const rule = window.historySortRules[i];
                let valA = a[rule.column];
                let valB = b[rule.column];

                // Conversión de tipos para comparación exacta
                if (rule.column === 'paymentDate') {
                    valA = new Date(valA || 0).getTime();
                    valB = new Date(valB || 0).getTime();
                } else if (['opNumber', 'retNumber', 'baseUsed', 'paymentAmount', 'retentionAmount'].includes(rule.column)) {
                    valA = parseFloat(valA) || 0;
                    valB = parseFloat(valB) || 0;
                } else {
                    valA = String(valA || '').toLowerCase();
                    valB = String(valB || '').toLowerCase();
                }

                if (valA < valB) return rule.order === 'asc' ? -1 : 1;
                if (valA > valB) return rule.order === 'asc' ? 1 : -1;
            }
            return 0; // Si son idénticos, no cambia
        });
    } else {
        // Por defecto, lo dejamos ordenado por OP más alta a más baja
        filtered.sort((a, b) => (b.opNumber || 0) - (a.opNumber || 0));
    }
    // ----------------------------------------------------------

    state.filteredHistory = filtered;

    if (filtered.length === 0) { tbody.innerHTML = '<tr><td colspan="10" style="text-align:center;">...</td></tr>'; return; }

    filtered.forEach(p => {
        const isDeleted = p.status === 'deleted';
        const rowStyle = isDeleted ? 'background-color: #ffebee; color: #b71c1c;' : '';
        const statusLabel = isDeleted ? '<br><span style="background:red; color:white; padding:1px 4px; font-size:0.7rem; border-radius:3px;">ELIMINADO</span>' : '';

        let retDisplay = '-';
        if (p.retNumber > 0) {
            let rn = p.retNumber;
            if (rn < 1000000) rn += 2026000000;
            const branch = state.currentCompany.branch || '0000';
            retDisplay = `<strong>#${branch}-${String(rn).substring(0, 4)}-${String(rn).substring(4)}</strong>`;
        }

        const chkBox = `<input type="checkbox" class="chk-history-item" value="${p.id}" data-deleted="${isDeleted}" onchange="toggleDeleteButton()">`;

        let buttons = '';
        if (isDeleted) {
            buttons = `
                <button class="btn-sm btn-success" onclick="restorePayment('${p.id}')" title="Restaurar">♻️</button>
                <button class="btn-sm btn-danger" onclick="hardDeletePayment('${p.id}')" title="Eliminar Definitivamente">🗑️✖️</button>
            `;
        } else {
            let btnRet = '';
            if (p.retentionAmount > 0) {
                btnRet = `<button class="btn-sm btn-sec" onclick="printRetentionCert('${p.id}')" title="Imprimir Cert. Retención" style="background:#fff3e0; color:#e65100; border:1px solid #e65100;">📄 Ret</button>`;
            }
            buttons = `
                <button class="btn-sm btn-sec" onclick="printPaymentOrder('${p.id}')" title="Imprimir Orden de Pago" style="background:#e3f2fd; color:#0d47a1; border:1px solid #0d47a1;">🖨️ OP</button>
                ${btnRet}
                <button class="btn-sm btn-sec" onclick="editPayment('${p.id}')" title="Editar">✏️</button>
                <button class="btn-sm btn-danger" onclick="deletePayment('${p.id}')" title="Papelera">🗑️</button>
            `;
        }

        let opDisplay = '-';
        if (p.opNumber > 0) {
            let on = p.opNumber;
            if (on < 1000000 && p.paymentDate) on += (parseInt(p.paymentDate.split('-')[0], 10) * 1000000);
            const branch = state.currentCompany.branch || '0000';
            opDisplay = `<strong>#${branch}-${String(on).substring(0, 4)}-${String(on).substring(4)}</strong>`;
        }

        const opUserAlias = p.createdBy ? p.createdBy.split('@')[0] : '';
        const opUserTag = opUserAlias ? `<br><small style="color:#9e9e9e; font-size:0.75rem;" title="Operador OP: ${p.createdBy}">👤 ${opUserAlias}</small>` : '';

        tbody.innerHTML += `
            <tr style="${rowStyle}">
                <td style="text-align:center;">${chkBox}</td>
                <td>${opDisplay}${statusLabel}</td>
                <td>${retDisplay}</td>
                <td>${formatDate(p.paymentDate)}${opUserTag}</td>
                <td><small>${p.supplierName}</small></td>
                <td><small>${p.cuit}</small></td>
                <td style="text-align:right;">$${formatCurrency(p.baseUsed || 0)}</td>
                <td style="text-align:right;">$${formatCurrency(p.paymentAmount)}</td>
                <td style="text-align:right;">$${formatCurrency(p.retentionAmount)}</td>
                <td style="display:flex; gap:3px; justify-content:center;">${buttons}</td>
            </tr>`;

        let accumulatedCompBase = 0; // Base de las facturas compensadas
        let accumulatedAdvanceBaseUsed = 0; // Base del anticipo realmente consumida
        let accumulatedDiff = 0; // Diferencia generada

        const initialPayAmount = p.initialAmount || p.paymentAmount || 1;
        const initialPayBase = parseFloat(p.baseUsed) || 0;

        if (p.relatedCompensations && p.relatedCompensations.length > 0) {
            p.relatedCompensations.forEach(c => {
                const isCompDeleted = c.status === 'deleted';
                if (!showDeleted && isCompDeleted) return;

                const compBase = (c.items || []).reduce((sum, i) => sum + (i.baseCompensated || 0), 0);

                // CALCULAR PROPORCIÓN CONSUMIDA DEL ANTICIPO Y LA DIFERENCIA
                let compAdvanceBase = 0;
                (c.items || []).forEach(i => {
                    compAdvanceBase += (initialPayBase * ((i.amountCompensated || 0) / initialPayAmount));
                });

                if (!isCompDeleted) {
                    accumulatedCompBase += compBase;
                    accumulatedAdvanceBaseUsed += compAdvanceBase;
                    accumulatedDiff += (compBase - compAdvanceBase);
                }

                const compStyle = isCompDeleted ? 'background-color: #ffebee; color: #b71c1c;' : 'background-color: #f1f8e9; color: #33691e;';
                const compLabel = isCompDeleted ? '(ELIMINADA)' : '';

                let compBtns = '';
                if (isCompDeleted) {
                    compBtns = `
                        <button class="btn-sm btn-success" onclick="restoreCompensation('${c.id}')" title="Restaurar Compensación">♻️</button>
                        <button class="btn-sm btn-danger" onclick="hardDeleteCompensation('${c.id}')" title="Eliminar Definitivamente">🗑️✖️</button>
                    `;
                } else {
                    compBtns = `
                        <button class="btn-sm btn-sec" onclick="printCompensationCertFromHistory('${c.id}')" title="Reimprimir Constancia" style="background:white; border:1px solid #33691e; color:#33691e;">🖨️ Constancia</button>
                        <button class="btn-sm btn-danger" onclick="deleteCompensation('${c.id}')" title="Eliminar Compensación">🗑️</button>
                    `;
                }

                const compUserAlias = c.createdBy ? c.createdBy.split('@')[0] : '';
                const compUserTag = compUserAlias ? ` <small style="color:#9e9e9e; font-size:0.75rem;" title="Compensado por: ${c.createdBy}">👤 ${compUserAlias}</small>` : '';

                tbody.innerHTML += `
                    <tr style="${compStyle}">
                        <td></td>
                        <td colspan="2" style="text-align:right;">↳ Compensación ${compLabel}${compUserTag}</td>
                        <td>${formatDate(c.date)}</td>
                        <td colspan="2"><small>Aplicada a deuda</small></td>
                        <td style="text-align:right;">-$${formatCurrency(compBase)}</td> <td style="text-align:right;">-$${formatCurrency(c.amount)}</td> <td></td>
                        <td style="display:flex; gap:3px; justify-content:center;">${compBtns}</td>
                    </tr>
                `;
            });
        }

        // 1. LÍNEA DE ESTADO FINANCIERO Y BASE (SEPARADOS PARA MAYOR CLARIDAD)
        if (!isDeleted && (p.isAdvance || (p.availableBalance !== undefined && p.availableBalance > 0))) {

            // --- A. SALDO FINANCIERO (DINERO) ---
            let textLabelMoney = "↳ Saldo Financiero (A Favor Empresa):";
            let moneyRowColor = "#1b5e20"; // Verde oscuro
            let moneyBgColor = "#e8f5e9";  // Verde claro fondo

            if (p.availableBalance <= 0) {
                textLabelMoney = "↳ Saldo Financiero (Totalmente Aplicado):";
                moneyRowColor = "#555";    // Gris oscuro
                moneyBgColor = "#f5f5f5";  // Gris claro fondo
            }

            // Borde según si hay diferencia de base
            const moneyBorder = (Math.abs(accumulatedDiff) < 0.05 && p.availableBalance <= 0) ? '2px solid #ccc;' : '1px dashed #ccc;';
            const moneyStyle = `background-color: ${moneyBgColor}; color: ${moneyRowColor}; font-weight:bold; border-bottom: ${moneyBorder}`;

            tbody.innerHTML += `
                <tr style="${moneyStyle}">
                    <td></td>
                    <td colspan="5" style="text-align:right;">${textLabelMoney}</td>
                    <td style="text-align:right;"></td> 
                    <td style="text-align:right;">$${formatCurrency(p.availableBalance || 0)}</td>
                    <td colspan="2"></td>
                </tr>
             `;

            // --- B. SALDO IMPOSITIVO (BASE) ---
            if (Math.abs(accumulatedDiff) > 0.05) {
                const diffColor = accumulatedDiff > 0 ? '#e65100' : '#2e7d32';
                const diffLabel = accumulatedDiff > 0 ? '↳ Diferencia de Base (para adicionar en próximo pago):' : '↳ Exceso de Base (para disminuir en próximo pago):';
                const diffStyle = `background-color: #fff3e0; color: ${diffColor}; font-weight:bold; border-bottom: 2px solid #ccc; font-size: 0.85rem;`;

                tbody.innerHTML += `
                    <tr style="${diffStyle}">
                        <td></td>
                        <td colspan="5" style="text-align:right;">${diffLabel}</td>
                        <td style="text-align:right;">$${formatCurrency(Math.abs(accumulatedDiff))}</td>
                        <td colspan="3" style="text-align:left;"><small style="color:#666;">* Pendiente p/ próximos pagos</small></td>
                    </tr>
                 `;
            } else if (p.availableBalance > 0) {
                const remainingBase = round2(initialPayBase - accumulatedAdvanceBaseUsed);
                const baseStyle = 'background-color: #e8f5e9; color: #1b5e20; font-weight:bold; border-bottom: 2px solid #ccc; font-size: 0.85rem;';

                tbody.innerHTML += `
                    <tr style="${baseStyle}">
                        <td></td>
                        <td colspan="5" style="text-align:right;">↳ Base Imponible Restante (A Favor Empresa):</td>
                        <td style="text-align:right;">$${formatCurrency(Math.max(0, remainingBase))}</td>
                        <td colspan="3"></td>
                    </tr>
                 `;
            }
        }

        // 2. NUEVA LÍNEA: AJUSTE DE BASE UTILIZADO
        if (!isDeleted && p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0.01) {
            const adjStyle = 'background-color: #fff8e1; color: #f57f17; font-weight:bold; border-bottom: 2px solid #ccc;';
            tbody.innerHTML += `
                <tr style="${adjStyle}">
                    <td></td>
                    <td colspan="5" style="text-align:right;">↳ Ajuste de Base Utilizado:</td>
                    <td style="text-align:right;">$${formatCurrency(p.adjustmentUsed)}</td>
                    <td colspan="3"></td>
                </tr>
             `;
        }
    });
}

window.toggleAllHistory = function (source) {
    const checkboxes = document.querySelectorAll('.chk-history-item');
    // Solo tildamos/destildamos los que NO estén bloqueados (en gris)
    checkboxes.forEach(chk => {
        if (!chk.disabled) {
            chk.checked = source.checked;
        }
    });
    window.toggleDeleteButton();
}

window.toggleDeleteButton = function () {
    const allCheckboxes = document.querySelectorAll('.chk-history-item');
    const checkedBoxes = Array.from(allCheckboxes).filter(chk => chk.checked);
    const btnDelete = document.getElementById('btnDeleteHistory');
    
    // Inyectamos el botón de Restaurar Dinámicamente si no existe
    let btnRestore = document.getElementById('btnRestoreHistory');
    if (!btnRestore && btnDelete) {
        btnRestore = document.createElement('button');
        btnRestore.id = 'btnRestoreHistory';
        btnRestore.className = 'btn btn-sm btn-success';
        btnRestore.style.marginLeft = '5px';
        btnRestore.onclick = window.restoreSelectedPayments;
        btnDelete.parentNode.insertBefore(btnRestore, btnDelete.nextSibling);
    }

    // Botones de impresión masiva
    const btnBulkOP = document.getElementById('btnBulkPrintOP');
    const btnBulkRet = document.getElementById('btnBulkPrintRet');

    // --- LÓGICA DE BLOQUEO MUTUO ---
    if (checkedBoxes.length > 0) {
        const isTrashSelected = checkedBoxes[0].getAttribute('data-deleted') === 'true';
        allCheckboxes.forEach(chk => {
            if (chk.getAttribute('data-deleted') !== String(isTrashSelected)) {
                chk.disabled = true;
                chk.checked = false;
            } else {
                chk.disabled = false;
            }
        });
    } else {
        allCheckboxes.forEach(chk => chk.disabled = false);
    }

    // --- VISIBILIDAD DE BOTONES ---
    if (btnDelete) {
        if (checkedBoxes.length > 0) {
            const isTrashSelected = checkedBoxes[0].getAttribute('data-deleted') === 'true';
            
            // Botones de Borrado/Restaurado
            btnDelete.style.display = 'inline-block';
            const actionText = isTrashSelected ? 'Destruir' : 'Papelera';
            btnDelete.innerText = `🗑️ ${actionText} (${checkedBoxes.length})`;

            if (isTrashSelected && btnRestore) {
                btnRestore.style.display = 'inline-block';
                btnRestore.innerText = `♻️ Restaurar (${checkedBoxes.length})`;
            } else if (btnRestore) {
                btnRestore.style.display = 'none';
            }

            // Botones de Impresión (Solo si no estamos en papelera)
            if (!isTrashSelected) {
                if(btnBulkOP) { btnBulkOP.style.display = 'inline-block'; btnBulkOP.innerText = `🖨️ OPs (${checkedBoxes.length})`; }
                if(btnBulkRet) { btnBulkRet.style.display = 'inline-block'; btnBulkRet.innerText = `📄 Retenciones (${checkedBoxes.length})`; }
            } else {
                if(btnBulkOP) btnBulkOP.style.display = 'none';
                if(btnBulkRet) btnBulkRet.style.display = 'none';
            }

        } else {
            btnDelete.style.display = 'none';
            if (btnRestore) btnRestore.style.display = 'none';
            if(btnBulkOP) btnBulkOP.style.display = 'none';
            if(btnBulkRet) btnBulkRet.style.display = 'none';
        }
    }
}

// --- GESTIÓN DE PAGO (BORRADO/RESTAURACIÓN) ---

window.deleteSelectedPayments = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');

    // Agarramos solo los tildados y que no estén bloqueados
    const checkboxes = Array.from(document.querySelectorAll('.chk-history-item:checked')).filter(c => !c.disabled);
    if (checkboxes.length === 0) return;

    const isTrashMode = checkboxes[0].getAttribute('data-deleted') === 'true';
    const actionText = isTrashMode ? "ELIMINAR DEFINITIVAMENTE" : "Mover a Papelera";

    const hasMixed = checkboxes.some(chk => chk.getAttribute('data-deleted') !== String(isTrashMode));
    if (hasMixed) return Swal.fire('Error', 'No se pueden mezclar OPs activas y eliminadas.', 'error');

    let compsToSoftDelete = [];

    // --- NUEVO: BLOQUEO POR BASES FUTURAS ---
    if (!isTrashMode) {
        for (const chk of checkboxes) {
            const p = state.paymentHistoryCache.find(x => x.id === chk.value);
            if (p && window.hasFutureAdjustments(p.cuit, p.date, p.id)) {
                return Swal.fire('Operación Bloqueada', `La OP ${p.opNumber} no se puede eliminar porque existen pagos posteriores de este proveedor que ya utilizaron su diferencia de base.<br><br>Debe eliminar primero los pagos más recientes de este proveedor.`, 'error');
            }
        }
    }

    // --- NUEVO: ESCUDO INTELIGENTE (Auto-Limpieza de Compensaciones) ---
    if (!isTrashMode) {
        Swal.fire({ title: 'Verificando...', didOpen: () => Swal.showLoading() });
        const compensationsRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations');

        for (const chk of checkboxes) {
            const compSnap = await compensationsRef.where('paymentIdSource', '==', chk.value).where('status', '==', 'active').get();
            compSnap.forEach(doc => {
                compsToSoftDelete.push({ id: doc.id, data: doc.data() });
            });
        }

        if (compsToSoftDelete.length > 0) {
            const res = await Swal.fire({
                title: 'Atención: OPs con Compensaciones',
                html: `Las OPs seleccionadas tienen <b>${compsToSoftDelete.length} compensación(es) activa(s)</b> asociadas.<br><br>Para enviar la OP a la papelera, el sistema enviará primero sus compensaciones a la papelera automáticamente para devolver las deudas a las facturas de forma segura.<br><br>¿Desea continuar?`,
                icon: 'warning', showCancelButton: true, confirmButtonText: 'Sí, mover todo a papelera'
            });
            if (!res.isConfirmed) return;
        }
    }

    // Si no había compensaciones, hacemos la pregunta normal
    if (compsToSoftDelete.length === 0) {
        const result = await Swal.fire({
            title: `¿${actionText}?`,
            text: `Se procesarán ${checkboxes.length} OPs seleccionadas.`,
            icon: 'warning', showCancelButton: true, confirmButtonColor: '#d33',
            confirmButtonText: 'Sí, confirmar', cancelButtonText: 'Cancelar'
        });
        if (!result.isConfirmed) return;
    }

    Swal.fire({ title: 'Procesando...', didOpen: () => Swal.showLoading() });

    try {
        let count = 0;
        let cascadedComps = 0;
        const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        const compensationsRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations');
        const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
        const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');

        // 1. SI ESTAMOS ENVIANDO A PAPELERA Y HAY COMPENSACIONES, LAS AUTO-LIMPIAMOS PRIMERO
        if (!isTrashMode && compsToSoftDelete.length > 0) {
            for (const comp of compsToSoftDelete) {
                const c = comp.data;
                const batch = db.batch();

                // Devolver saldo al OP padre
                batch.update(paymentsRef.doc(c.paymentIdSource), { availableBalance: firebase.firestore.FieldValue.increment(c.amount) });

                // Revertir Ajuste Base
                const payDoc = await paymentsRef.doc(c.paymentIdSource).get();
                let reverseAdjustment = 0;
                if (payDoc.exists) {
                    const payData = payDoc.data();
                    const initialPayAmount = payData.initialAmount || payData.paymentAmount || 1;
                    const initialPayBase = parseFloat(payData.baseUsed) || parseFloat(payData.paymentAmount) || 0;

                    if (c.items && c.items.length > 0) {
                        c.items.forEach(item => {
                            const propInvoiceBase = item.baseCompensated || 0;
                            const propAdvanceBase = (initialPayBase * (item.amountCompensated / initialPayAmount));
                            reverseAdjustment += (propInvoiceBase - propAdvanceBase);
                        });
                    }
                }

                if (Math.abs(reverseAdjustment) > 0.05) {
                    const supSnap = await supplierRef.where('cuit', '==', c.cuit).limit(1).get();
                    if (!supSnap.empty) {
                        batch.update(supSnap.docs[0].ref, {
                            baseAdjustment: firebase.firestore.FieldValue.increment(-round2(reverseAdjustment))
                        });
                    }
                }

                // Devolver deuda facturas
                if (c.items && c.items.length > 0) {
                    for (const item of c.items) {
                        const iRef = invRef.doc(item.invId);
                        const iDoc = await iRef.get();
                        if (iDoc.exists) {
                            const curBal = iDoc.data().balance;
                            const newBal = round2(curBal + item.amountCompensated);
                            const total = iDoc.data().total;
                            const newStat = (Math.abs(newBal - total) < 0.05) ? 'pending' : 'partial';
                            batch.update(iRef, { balance: newBal, status: newStat });
                        }
                    }
                }

                batch.update(compensationsRef.doc(comp.id), { status: 'deleted' });
                await batch.commit();
                cascadedComps++;
            }
        }

        // 2. PROCESAMOS LAS OPs SELECCIONADAS
        for (const chk of checkboxes) {
            const pid = chk.value;

            if (isTrashMode) {
                // HARD DELETE
                const compSnap = await compensationsRef.where('paymentIdSource', '==', pid).get();
                const batch = db.batch();

                compSnap.forEach(doc => {
                    batch.delete(doc.ref);
                    cascadedComps++;
                });

                batch.delete(paymentsRef.doc(pid));
                await batch.commit();
            } else {
                // SOFT DELETE 
                await softDeletePaymentInternal(pid);
            }
            count++;
        }

        let msg = `${count} pagos procesados correctamente.`;
        if (cascadedComps > 0) {
            msg += `<br><small>(Se procesaron ${cascadedComps} compensaciones asociadas automáticamente).</small>`;
        }

        Swal.fire({ title: 'Listo', html: msg, icon: 'success' });
        window.loadPaymentHistory();

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'Ocurrió un error al procesar algunos pagos.', 'error');
    }
}

// --- NUEVO: RESTAURACIÓN MASIVA ---
window.restoreSelectedPayments = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');

    const checkboxes = Array.from(document.querySelectorAll('.chk-history-item:checked')).filter(c => !c.disabled);
    if (checkboxes.length === 0) return;

    const isTrashMode = checkboxes[0].getAttribute('data-deleted') === 'true';
    if (!isTrashMode) return;

    if (!confirm(`¿Desea intentar restaurar estas ${checkboxes.length} OPs?\n\n(El sistema verificará que los números de OP no estén duplicados y que las facturas no hayan sido pagadas por otro medio).`)) return;

    Swal.fire({ title: 'Restaurando...', text: 'Validando integridad de los pagos...', didOpen: () => Swal.showLoading() });

    try {
        let successCount = 0;
        let failCount = 0;

        for (const chk of checkboxes) {
            const paymentId = chk.value;

            const docRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId);
            const doc = await docRef.get();
            const p = doc.data();

            let canRestore = true;

            // 1. Validar facturas (que sigan con saldo)
            const items = p.items || [];
            if (items.length > 0) {
                const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
                for (const item of items) {
                    const invDoc = await invoicesRef.doc(item.id).get();
                    if (invDoc.exists) {
                        if (invDoc.data().balance < (item.amount - 0.05)) canRestore = false;
                    }
                }
            }

            // 2. Validar Nros Duplicados (Si hay, se salta en la masiva)
            const errorNum = await checkDuplicateNumbers(p.opNumber, p.retNumber, paymentId);
            if (errorNum) canRestore = false;

            if (canRestore) {
                const batch = db.batch();

                if (items.length > 0) {
                    const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
                    for (const item of items) {
                        const invDoc = await invoicesRef.doc(item.id).get();
                        if (invDoc.exists) {
                            const currentBal = invDoc.data().balance;
                            let newBal = round2(currentBal - item.amount);
                            if (newBal < 0.05) newBal = 0;
                            batch.update(invoicesRef.doc(item.id), { balance: newBal, status: (newBal === 0) ? 'paid' : 'partial' });
                        }
                    }
                }

                if (p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0) {
                    const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
                    const supSnap = await supRef.where('cuit', '==', p.cuit).limit(1).get();
                    if (!supSnap.empty) {
                        batch.update(supSnap.docs[0].ref, {
                            baseAdjustment: firebase.firestore.FieldValue.increment(-p.adjustmentUsed)
                        });
                    }
                }

                batch.update(docRef, { status: 'active' });
                await batch.commit();
                successCount++;
            } else {
                failCount++;
            }

            // 3. Validar si usa Ajuste de Base (PROHIBIDO RESTAURAR)
            if (p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0) {
                canRestore = false;
            }
        }

        let msg = `Se restauraron ${successCount} pagos con éxito.`;
        if (failCount > 0) {
            msg += `<br><br><span style="color:#d32f2f;"><b>${failCount} pagos no pudieron restaurarse</b> por tener números duplicados o facturas ya pagadas por otra OP. Restáurelos de a uno con el botón verde individual para resolver el conflicto.</span>`;
        }

        Swal.fire({ title: 'Proceso Terminado', html: msg, icon: failCount > 0 ? 'warning' : 'success' });
        window.loadPaymentHistory();
        if (typeof window.loadPendingInvoices === 'function') window.loadPendingInvoices();

    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

async function softDeletePaymentInternal(paymentId) {
    const docRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId);
    const doc = await docRef.get();
    if (!doc.exists) return;
    const p = doc.data();

    const batch = db.batch();
    const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
    const items = p.items || [];

    // 1. Restaurar facturas
    if (items.length > 0) {
        for (const item of items) {
            const invDoc = await invoicesRef.doc(item.id).get();
            if (invDoc.exists) {
                const currentBal = invDoc.data().balance;
                const newBal = round2(currentBal + item.amount);
                batch.update(invoicesRef.doc(item.id), { balance: newBal, status: (Math.abs(newBal - invDoc.data().total) < 0.05) ? 'pending' : 'partial' });
            }
        }
    }

    // 2. Restaurar Ajuste de Base (Si se usó en este pago)
    if (p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0) {
        // Necesitamos el ID del proveedor. Lo buscamos por CUIT si no está guardado (los pagos viejos no guardan supplierId, usamos cuit)
        const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
        const supSnap = await supRef.where('cuit', '==', p.cuit).limit(1).get();
        if (!supSnap.empty) {
            // Devolvemos el ajuste (sumamos lo que habíamos restado)
            batch.update(supSnap.docs[0].ref, {
                baseAdjustment: firebase.firestore.FieldValue.increment(p.adjustmentUsed)
            });
        }
    }

    batch.update(docRef, { status: 'deleted' });
    await batch.commit();
}

// --- REEMPLAZA TU FUNCIÓN deletePayment POR ESTA VERSIÓN SIN ÍNDICES ---
window.deletePayment = async function (paymentId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se puede eliminar.', 'error');

    Swal.fire({ title: 'Verificando dependencias...', didOpen: () => Swal.showLoading() });

    try {
        const payDoc = await db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId).get();
        if (!payDoc.exists) return;
        const p = payDoc.data();

        // --- NUEVO: BLOQUEO POR BASES FUTURAS (INDIVIDUAL) ---
        if (window.hasFutureAdjustments(p.cuit, p.date, p.id)) {
            return Swal.fire('Operación Bloqueada', `La OP ${p.opNumber} no se puede eliminar porque existen pagos posteriores de este proveedor que ya utilizaron su diferencia de base.\n\nDebe eliminar primero los pagos más recientes de este proveedor.`, 'error');
        }

        // 1. VERIFICAR SI TIENE COMPENSACIONES HIJAS ACTIVAS
        const compSnap = await db.collection('companies').doc(state.currentCompany.id).collection('compensations')
            .where('paymentIdSource', '==', paymentId)
            .where('status', '==', 'active')
            .get();

        if (!compSnap.empty) {
            return Swal.fire({
                icon: 'error',
                title: 'No se puede eliminar',
                text: `Esta OP tiene ${compSnap.size} compensación(es) activa(s) asociada(s). Debe eliminar las compensaciones primero.`
            });
        }

        // 2. VERIFICAR SI EXISTEN PAGOS POSTERIORES (Filtrado en Memoria)
        if (p.regime && p.monthKey) {
            // Traemos todos los pagos activos del mismo mes/régimen (consulta simple)
            const monthSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
                .where('cuit', '==', p.cuit)
                .where('regime', '==', p.regime)
                .where('monthKey', '==', p.monthKey)
                .where('status', '==', 'active')
                .get();

            let futureOp = null;
            // Recorremos en JS para encontrar si hay uno posterior
            monthSnap.forEach(doc => {
                const d = doc.data();
                if (d.date > p.date) {
                    futureOp = d;
                }
            });

            if (futureOp) {
                return Swal.fire({
                    icon: 'error',
                    title: 'Bloqueo Cronológico',
                    html: `No puede eliminar esta OP (Fecha: ${formatDate(p.paymentDate)}) porque existe un pago posterior (OP #${futureOp.opNumber} del ${formatDate(futureOp.paymentDate)}) que utilizó esta base para su cálculo.<br><br><b>Debe eliminar los pagos en orden cronológico inverso (del más nuevo al más viejo).</b>`
                });
            }
        }

    } catch (e) { console.error(e); return Swal.fire('Error', 'Fallo al verificar dependencias: ' + e.message, 'error'); }

    if (!confirm("¿Eliminar a la papelera? (Se anularán saldos de facturas y ajustes de base)")) return;

    Swal.fire({ title: 'Eliminando...', didOpen: () => Swal.showLoading() });
    try {
        await softDeletePaymentInternal(paymentId);
        window.loadPaymentHistory();
        if (typeof window.loadPendingInvoices === 'function') window.loadPendingInvoices();
        Swal.fire('Eliminado', 'Pago movido a papelera.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// --- REEMPLAZA TU FUNCIÓN hardDeletePayment ACTUAL POR ESTA ---
window.hardDeletePayment = async function (paymentId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');

    // AVISO DE CASCADA
    const confirmMsg = "⚠️ ¿ESTÁ SEGURO?\n\nEsta acción borrará el registro DE FORMA PERMANENTE.\n\n❗ IMPORTANTE: Si existen compensaciones (activas o borradas) asociadas a este anticipo, TAMBIÉN SERÁN ELIMINADAS para mantener la consistencia.";

    if (!confirm(confirmMsg)) return;

    Swal.fire({ title: 'Destruyendo registros...', didOpen: () => Swal.showLoading() });

    try {
        const batch = db.batch();
        const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        const compensationsRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations');

        // 1. Buscar todas las compensaciones hijas (activas o borradas)
        const compSnap = await compensationsRef.where('paymentIdSource', '==', paymentId).get();

        let deletedCount = 0;
        compSnap.forEach(doc => {
            batch.delete(doc.ref);
            deletedCount++;
        });

        // 2. Borrar la OP padre
        batch.delete(paymentsRef.doc(paymentId));

        await batch.commit();

        window.loadPaymentHistory();
        Swal.fire('Destruido', `Registro borrado definitivamente.\n(Se eliminaron también ${deletedCount} compensaciones asociadas)`, 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// --- REEMPLAZA TU FUNCIÓN restorePayment POR ESTA VERSIÓN SIN ÍNDICES ---
window.restorePayment = async function (paymentId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');

    Swal.fire({ title: 'Verificando integridad histórica...', didOpen: () => Swal.showLoading() });

    try {
        const docRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId);
        const doc = await docRef.get();
        const p = doc.data();

        // --- NUEVO: PROHIBIDO RESTAURAR SI USÓ AJUSTE DE BASE ---
        if (p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0) {
            return Swal.fire('Bloqueado', 'No se puede restaurar una OP que utilizó Ajustes de Base. Por seguridad matemática, debe volver a cargar la OP manualmente para que el sistema recalcule la base real al día de hoy.', 'error');
        }

        // 1. VALIDACIÓN CRONOLÓGICA INVERSA (Filtrado en Memoria)
        if (p.regime && p.monthKey) {
            // Buscamos pagos borrados del mismo mes (Consulta simple)
            const monthDeletedSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
                .where('cuit', '==', p.cuit)
                .where('regime', '==', p.regime)
                .where('monthKey', '==', p.monthKey)
                .where('status', '==', 'deleted')
                .get();

            let prevDeletedOp = null;
            monthDeletedSnap.forEach(doc => {
                const d = doc.data();
                // Buscamos si hay alguno ANTERIOR
                if (d.date < p.date) {
                    // Nos quedamos con el más cercano (fecha mayor entre los menores)
                    if (!prevDeletedOp || d.date > prevDeletedOp.date) {
                        prevDeletedOp = d;
                    }
                }
            });

            if (prevDeletedOp) {
                return Swal.fire({
                    icon: 'error',
                    title: 'Secuencia Rota',
                    html: `No puede restaurar esta OP porque falta un pago anterior del mismo mes que está eliminado.<br><br>OP faltante: <b>#${prevDeletedOp.opNumber}</b> (${formatDate(prevDeletedOp.paymentDate)}).<br><br>Debe restaurar los pagos en orden cronológico (del más viejo al más nuevo).`
                });
            }
        }

        // --- SI PASA, PROCESAR ---
        const items = p.items || [];
        if (items.length > 0) {
            const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
            let canRestore = true;
            for (const item of items) {
                const invDoc = await invoicesRef.doc(item.id).get();
                if (invDoc.exists) {
                    const currentBal = invDoc.data().balance;
                    if (currentBal < (item.amount - 0.05)) canRestore = false;
                }
            }
            if (!canRestore) return Swal.fire('Imposible Restaurar', 'Las facturas ya fueron pagadas por otro medio mientras esta OP estaba borrada.', 'error');
        }

        const errorNum = await checkDuplicateNumbers(p.opNumber, p.retNumber, paymentId);
        let finalOp = p.opNumber; let finalRet = p.retNumber;
        if (errorNum) {
            const { value: formValues } = await Swal.fire({
                title: 'Conflicto', html: `<p style="color:red;">${errorNum}</p><p>Nuevos números:</p><label>OP #:</label><input id="restOp" type="number" class="swal2-input" value="${p.opNumber || 0}"><label>Ret #:</label><input id="restRet" type="number" class="swal2-input" value="${p.retNumber || 0}">`,
                preConfirm: async () => { return { op: document.getElementById('restOp').value, ret: document.getElementById('restRet').value } }
            });
            if (!formValues) return;
            finalOp = parseInt(formValues.op); finalRet = parseInt(formValues.ret);
        } else { if (!confirm("¿Restaurar este pago?")) return; }

        const batch = db.batch();

        // Restaurar Facturas
        if (items.length > 0) {
            const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
            for (const item of items) {
                const invDoc = await invoicesRef.doc(item.id).get();
                if (invDoc.exists) {
                    const currentBal = invDoc.data().balance;
                    let newBal = round2(currentBal - item.amount);
                    if (newBal < 0.05) newBal = 0;
                    batch.update(invoicesRef.doc(item.id), { balance: newBal, status: (newBal === 0) ? 'paid' : 'partial' });
                }
            }
        }

        // Restaurar Ajuste de Base
        if (p.adjustmentUsed && Math.abs(p.adjustmentUsed) > 0) {
            const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
            const supSnap = await supRef.where('cuit', '==', p.cuit).limit(1).get();
            if (!supSnap.empty) {
                batch.update(supSnap.docs[0].ref, {
                    baseAdjustment: firebase.firestore.FieldValue.increment(-p.adjustmentUsed)
                });
            }
        }

        batch.update(docRef, { status: 'active', opNumber: finalOp, retNumber: finalRet });
        await batch.commit();
        window.loadPaymentHistory();
        if (typeof window.loadPendingInvoices === 'function') window.loadPendingInvoices();
        Swal.fire('Restaurado', 'Pago activo nuevamente.', 'success');

    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// --- GESTIÓN DE COMPENSACIONES (NUEVO) ---

// 1. Borrado Lógico (Papelera)
// --- REEMPLAZA TU FUNCIÓN deleteCompensation POR ESTA (SIN ÍNDICES) ---
// 1. Borrado Lógico (Papelera)
window.deleteCompensation = async function (compId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden eliminar compensaciones.', 'error');

    Swal.fire({ title: 'Verificando dependencias...', didOpen: () => Swal.showLoading() });

    try {
        const compRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations').doc(compId);
        const compDoc = await compRef.get();
        if (!compDoc.exists) throw new Error("Compensación no encontrada");
        const c = compDoc.data();

        // --- NUEVO: BLOQUEO POR BASES FUTURAS (CORREGIDO PARA INDIVIDUAL) ---
        if (window.hasFutureAdjustments(c.cuit, c.date, c.paymentIdSource)) {
            return Swal.fire('Operación Bloqueada', `No se puede eliminar esta compensación porque existen pagos posteriores de este proveedor que ya utilizaron la diferencia de base generada.\n\nDebe eliminar primero los pagos más recientes de este proveedor.`, 'error');
        }

        // 1. VALIDACIÓN CRONOLÓGICA (OPs Posteriores) - FILTRADO EN MEMORIA
        // Evitamos el error de índice trayendo todo lo del mes y filtrando en JS
        const dateObj = new Date(c.date);
        const monthKey = `${dateObj.getFullYear()}-${dateObj.getMonth() + 1}`;

        const monthOpsSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('cuit', '==', c.cuit)
            .where('monthKey', '==', monthKey)
            .where('status', '==', 'active')
            .get();

        let futureOp = null;
        monthOpsSnap.forEach(doc => {
            const d = doc.data();
            // Filtro manual: Si la fecha es mayor a la de la compensación
            if (d.date > c.date) {
                futureOp = d;
            }
        });

        if (futureOp) {
            return Swal.fire({
                icon: 'error',
                title: 'Bloqueo Cronológico',
                html: `No puede eliminar esta Compensación porque existe una Orden de Pago posterior (OP #${futureOp.opNumber} del ${formatDate(futureOp.paymentDate)}) que ya consideró este saldo/ajuste.<br><br><b>Debe eliminar primero los pagos posteriores.</b>`
            });
        }

        // 2. VALIDACIÓN CASCADA (Compensaciones Posteriores) - FILTRADO EN MEMORIA
        const relatedCompsSnap = await db.collection('companies').doc(state.currentCompany.id).collection('compensations')
            .where('paymentIdSource', '==', c.paymentIdSource)
            .where('status', '==', 'active')
            .get();

        let hasFutureComp = false;
        relatedCompsSnap.forEach(doc => {
            const d = doc.data();
            if (d.date > c.date) {
                hasFutureComp = true;
            }
        });

        if (hasFutureComp) {
            return Swal.fire({
                icon: 'error',
                title: 'Orden Incorrecto',
                text: `Existen compensaciones posteriores sobre este mismo anticipo. Elimine desde la más nueva hacia la más vieja.`
            });
        }

        // --- SI PASA, CONFIRMAR ---
        if (!confirm("¿Enviar compensación a papelera?\nSe devolverá el saldo al anticipo y la deuda a las facturas.")) return;

        Swal.fire({ title: 'Procesando...', didOpen: () => Swal.showLoading() });

        const batch = db.batch();
        const payRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(c.paymentIdSource);
        const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
        const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');

        // Devolver saldo
        const increment = firebase.firestore.FieldValue.increment(c.amount);
        batch.update(payRef, { availableBalance: increment });

        // Revertir Ajuste Base
        const payDoc = await payRef.get();
        let reverseAdjustment = 0;
        if (payDoc.exists) {
            const payData = payDoc.data();
            const initialPayAmount = payData.initialAmount || payData.paymentAmount || 1;
            const initialPayBase = parseFloat(payData.baseUsed) || parseFloat(payData.paymentAmount) || 0;

            if (c.items && c.items.length > 0) {
                c.items.forEach(item => {
                    const propInvoiceBase = item.baseCompensated || 0;
                    const propAdvanceBase = (initialPayBase * (item.amountCompensated / initialPayAmount));
                    reverseAdjustment += (propInvoiceBase - propAdvanceBase);
                });
            }
        }

        if (Math.abs(reverseAdjustment) > 0.05) {
            const supSnap = await supplierRef.where('cuit', '==', c.cuit).limit(1).get();
            if (!supSnap.empty) {
                batch.update(supSnap.docs[0].ref, {
                    baseAdjustment: firebase.firestore.FieldValue.increment(-round2(reverseAdjustment))
                });
            }
        }

        // Devolver deuda facturas
        if (c.items && c.items.length > 0) {
            for (const item of c.items) {
                const iRef = invRef.doc(item.invId);
                const iDoc = await iRef.get();
                if (iDoc.exists) {
                    const curBal = iDoc.data().balance;
                    const newBal = round2(curBal + item.amountCompensated);
                    const total = iDoc.data().total;
                    const newStat = (Math.abs(newBal - total) < 0.05) ? 'pending' : 'partial';
                    batch.update(iRef, { balance: newBal, status: newStat });
                }
            }
        }

        batch.update(compRef, { status: 'deleted' });

        await batch.commit();
        Swal.fire('Éxito', 'Compensación eliminada. Saldos y bases restaurados.', 'success');
        window.loadPaymentHistory();
        if (typeof window.loadPendingInvoices === 'function') window.loadPendingInvoices();

    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// 2. Restaurar
window.restoreCompensation = async function (compId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden restaurar compensaciones.', 'error');

    Swal.fire({ title: 'Verificando integridad...', didOpen: () => Swal.showLoading() });

    try {
        const compRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations').doc(compId);
        const compDoc = await compRef.get();
        const c = compDoc.data();

        // 1. VERIFICAR LA OP DE ORIGEN
        const payRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(c.paymentIdSource);
        const payDoc = await payRef.get();
        if (!payDoc.exists) throw new Error("El anticipo original no existe.");
        const payData = payDoc.data();

        if (payData.status === 'deleted') {
            return Swal.fire('Bloqueado', 'No se puede restaurar esta compensación porque la <b>Orden de Pago (Anticipo)</b> de origen está en la papelera.<br>Restaure la OP primero.', 'error');
        }

        if (payData.availableBalance < c.amount) throw new Error("El anticipo no tiene saldo suficiente para restaurar esta compensación.");

        // 2. VERIFICAR COMPENSACIONES ANTERIORES ELIMINADAS
        // (Modificado para filtrar en memoria y evitar error de Índice en Firebase)
        const deletedSnap = await db.collection('companies').doc(state.currentCompany.id).collection('compensations')
            .where('paymentIdSource', '==', c.paymentIdSource)
            .where('status', '==', 'deleted')
            .get();

        let prevDeletedFound = null;

        deletedSnap.forEach(doc => {
            const d = doc.data();
            // Si encontramos una fecha MENOR (anterior) a la actual
            if (d.date < c.date) {
                // Nos quedamos con la más reciente de las viejas para el mensaje
                if (!prevDeletedFound || d.date > prevDeletedFound.date) {
                    prevDeletedFound = d;
                }
            }
        });

        if (prevDeletedFound) {
            return Swal.fire('Bloqueado', `Integridad Cronológica:<br>Existe una compensación anterior (${formatDate(prevDeletedFound.date)}) que está eliminada.<br>Debe restaurar las compensaciones en orden cronológico (de la más vieja a la más nueva).`, 'warning');
        }

        // --- SI PASA LAS VALIDACIONES, CONFIRMAR ---
        if (!confirm("Validaciones exitosas.\n¿Restaurar compensación?")) return;

        const batch = db.batch();
        const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
        const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');

        // Restar saldo al Anticipo
        const decrement = firebase.firestore.FieldValue.increment(-c.amount);
        batch.update(payRef, { availableBalance: decrement });

        // Re-aplicar Ajuste de Base
        let reapplyAdjustment = 0;
        const initialPayAmount = payData.initialAmount || payData.paymentAmount || 1;
        const initialPayBase = parseFloat(payData.baseUsed) || parseFloat(payData.paymentAmount) || 0;

        if (c.items && c.items.length > 0) {
            for (const item of c.items) {
                const iRef = invRef.doc(item.invId);
                const iDoc = await iRef.get();
                if (iDoc.exists) {
                    const curBal = iDoc.data().balance;
                    let newBal = round2(curBal - item.amountCompensated);
                    if (newBal < -0.05) throw new Error(`La factura ${item.fullNum} ya fue pagada por otro lado. No se puede restaurar.`);
                    if (newBal < 0) newBal = 0;
                    const newStat = (newBal === 0) ? 'paid' : 'partial';
                    batch.update(iRef, { balance: newBal, status: newStat });
                }
                const propInvoiceBase = item.baseCompensated || 0;
                const propAdvanceBase = (initialPayBase * (item.amountCompensated / initialPayAmount));
                reapplyAdjustment += (propInvoiceBase - propAdvanceBase);
            }
        }

        if (Math.abs(reapplyAdjustment) > 0.05) {
            const supSnap = await supplierRef.where('cuit', '==', c.cuit).limit(1).get();
            if (!supSnap.empty) {
                batch.update(supSnap.docs[0].ref, {
                    baseAdjustment: firebase.firestore.FieldValue.increment(round2(reapplyAdjustment))
                });
            }
        }

        batch.update(compRef, { status: 'active' });

        await batch.commit();
        Swal.fire('Restaurado', 'Compensación activa nuevamente.', 'success');
        window.loadPaymentHistory();

    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// 3. Borrado Permanente
window.hardDeleteCompensation = async function (compId) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden eliminar registros.', 'error');

    if (!confirm("⚠️ ¿Eliminar DEFINITIVAMENTE?\n\nSe eliminarán también TODAS las compensaciones POSTERIORES de este mismo anticipo para mantener el orden cronológico.")) return;

    Swal.fire({ title: 'Limpiando cadena...', didOpen: () => Swal.showLoading() });

    try {
        const compRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations').doc(compId);
        const compDoc = await compRef.get();
        if (!compDoc.exists) throw new Error("No encontrado");

        const c = compDoc.data();
        const batch = db.batch();
        const compensationsRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations');

        // 1. Buscar compensaciones POSTERIORES (Mismo anticipo, fecha mayor)
        const futureSnap = await compensationsRef
            .where('paymentIdSource', '==', c.paymentIdSource)
            .where('date', '>', c.date)
            .get();

        let cascadeCount = 0;
        futureSnap.forEach(doc => {
            batch.delete(doc.ref);
            cascadeCount++;
        });

        // 2. Borrar la actual
        batch.delete(compRef);

        await batch.commit();

        window.loadPaymentHistory();
        let msg = 'Registro eliminado permanentemente.';
        if (cascadeCount > 0) msg += `\n(Se eliminaron ${cascadeCount} compensaciones posteriores por seguridad).`;

        Swal.fire('Borrado', msg, 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// --- IMPRESIÓN ---

// Función Auxiliar para Dibujar OP (Permite reutilizar en impresión simple o masiva)
async function drawOpOnDoc(doc, p, co) {
    const pageHeight = doc.internal.pageSize.height;

    doc.setFontSize(18);
    doc.text(co.name, 105, 15, { align: 'center' });
    doc.setFontSize(10);
    doc.text(`CUIT: ${co.cuit}`, 105, 20, { align: 'center' });

    doc.setLineWidth(0.5);
    doc.rect(140, 25, 60, 15);
    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text(`ORDEN DE PAGO`, 170, 30, { align: 'center' });
    doc.setFontSize(14);
    let opPDF = p.opNumber;
    // Adaptación visual por si la OP aún no fue migrada
    if (opPDF < 1000000 && p.paymentDate) opPDF += (parseInt(p.paymentDate.split('-')[0], 10) * 1000000); 
    const branch = co.branch || '0000';
    let opNumFormatted = `${branch}-${String(opPDF).substring(0, 4)}-${String(opPDF).substring(4)}`;
    doc.text(`N° ${opNumFormatted}`, 170, 37, { align: 'center' });

    doc.setFont(undefined, 'normal');
    doc.setFontSize(10);
    doc.text(`Fecha: ${formatDate(p.paymentDate)}`, 15, 30);
    const addressStr = `Lugar: ${co.address || 'Mendoza'}`;
    const splitAddr = doc.splitTextToSize(addressStr, 120);
    doc.text(splitAddr, 15, 36);

    doc.setFillColor(240, 240, 240);
    doc.rect(10, 45, 190, 7, 'F');
    doc.setFont(undefined, 'bold');
    doc.text("DATOS DEL BENEFICIARIO", 15, 50);
    doc.setFont(undefined, 'normal');
    doc.text(`Razón Social: ${p.supplierName}`, 15, 60);
    doc.text(`CUIT: ${p.cuit}`, 140, 60);

    const items = p.items || [];
    let bodyData = [];
    let sumBase = 0;
    let sumAmount = 0;

    if (items.length > 0) {
        items.forEach(i => {
            const base = i.baseUsed !== undefined ? parseFloat(i.baseUsed) : 0;
            const amt = i.amount !== undefined ? parseFloat(i.amount) : 0;
            sumBase += base;
            sumAmount += amt;
            bodyData.push([
                formatDate(i.date || p.paymentDate),
                i.fullNum || i.number || 'S/D',
                `$ ${formatCurrency(base)}`,
                `$ ${formatCurrency(amt)}`
            ]);
        });
    } else {
        const base = (p.baseUsed !== undefined) ? parseFloat(p.baseUsed) - parseFloat(p.adjustmentUsed || 0) : parseFloat(p.paymentAmount || 0);
        sumBase += base;
        sumAmount += parseFloat(p.paymentAmount || 0);
        bodyData.push([
            formatDate(p.paymentDate),
            'ANTICIPO / PAGO A CUENTA',
            `$ ${formatCurrency(base)}`,
            `$ ${formatCurrency(p.paymentAmount)}`
        ]);
    }

    bodyData.push([
        '',
        'TOTALES:',
        `$ ${formatCurrency(sumBase)}`,
        `$ ${formatCurrency(sumAmount)}`
    ]);

    doc.autoTable({
        startY: 70,
        head: [['Fecha', 'Comprobante', 'Base Imponible', 'Importe Cancelado']],
        body: bodyData,
        theme: 'grid',
        headStyles: { fillColor: [41, 128, 185] },
        columnStyles: {
            2: { halign: 'right' },
            3: { halign: 'right' }
        },
        didParseCell: function (data) {
            if (data.row.index === bodyData.length - 1) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.fillColor = [240, 240, 240];
            }
        }
    });

    let finalY = doc.lastAutoTable.finalY + 10;
    if (finalY > (pageHeight - 90)) {
        doc.addPage();
        finalY = 20;
    }

    const baseUsed = parseFloat(p.baseUsed) || 0;
    const hasDetail = (p.retentionAmount > 0 || baseUsed > 0);
    let startRetentionY = finalY;

    if (hasDetail) {
        doc.setFontSize(9);
        doc.setFont(undefined, 'bold');
        doc.text("DETERMINACIÓN DE RETENCIÓN:", 15, finalY);
        let offsetY = finalY + 6;
        doc.setFont(undefined, 'normal');

        const audit = p.audit || {};
        const accumBase = parseFloat(audit.accumBase) || 0;
        const totalBase = baseUsed + accumBase;

        let mni = parseFloat(audit.mni);
        const regCode = String(p.regime || '');
        const regimeObj = regimes.find(r => r.code === regCode);

        if (isNaN(mni)) {
            mni = 0;
            if (regimeObj) {
                const condition = String(p.condition || '');
                const registeredCodes = ['1', '6', '7', '8', '10', '11', '12', '13', '14', '18', 'RI'];
                if (registeredCodes.includes(condition) || regCode === '112' || regCode === '113') {
                    mni = regimeObj.mni;
                }
            }
        }

        const taxableBase = Math.max(0, totalBase - mni);
        const accumRet = parseFloat(audit.accumRet) || 0;

        let totalTax = parseFloat(audit.taxTotal) || 0;
        if (totalTax === 0 && p.retentionAmount > 0) {
            totalTax = p.retentionAmount + accumRet;
        }

        let rateDetailText = "";

        if (regimeObj && regimeObj.isScale) {
            const tableToUse = regimeObj.useSpecialScale ? scaleTable119 : scaleTable;
            let row = tableToUse.find(r => taxableBase > r.from && taxableBase <= r.to);
            if (!row) row = tableToUse[tableToUse.length - 1];
            rateDetailText = `Escala: ${row.rate}% s/Exc. $${formatCurrency(row.from)} + Fijo $${formatCurrency(row.fixed)}`;
        } else {
            if (taxableBase > 0) {
                if (totalTax > 0) {
                    const impliedRate = (totalTax / taxableBase) * 100;
                    if (Math.abs(impliedRate % 1) < 0.01) rateDetailText = `${Math.round(impliedRate)}% Directo`;
                    else rateDetailText = `${impliedRate.toFixed(2)}% Var`;
                } else if (regimeObj) {
                    rateDetailText = `${regimeObj.rate}% (No alcanzó mínimo)`;
                } else {
                    rateDetailText = "0%";
                }
            } else {
                rateDetailText = "-";
            }
        }

        const adj = parseFloat(p.adjustmentUsed) || 0;
        const actualBase = baseUsed - adj;

        if (Math.abs(adj) > 0.01) {
            doc.text("Base Imp. Facturas / Anticipo:", 20, offsetY);
            doc.text(`$ ${formatCurrency(actualBase)}`, 105, offsetY, { align: 'right' });
            offsetY += 5;

            doc.text("Ajuste de Base Aplicado:", 20, offsetY);
            doc.text(`${adj > 0 ? '+' : ''}$ ${formatCurrency(adj)}`, 105, offsetY, { align: 'right' });
            offsetY += 5;

            doc.setFont(undefined, 'bold');
            doc.text("(=) Base Imponible Total del Pago:", 20, offsetY);
            doc.text(`$ ${formatCurrency(baseUsed)}`, 105, offsetY, { align: 'right' });
            doc.setFont(undefined, 'normal');
            offsetY += 5;
        } else {
            doc.text("Base Imponible del Pago:", 20, offsetY);
            doc.text(`$ ${formatCurrency(baseUsed)}`, 105, offsetY, { align: 'right' });
            offsetY += 5;
        }

        doc.text("Base Acumulada Mes:", 20, offsetY);
        doc.text(`$ ${formatCurrency(accumBase)}`, 105, offsetY, { align: 'right' });
        offsetY += 5;

        doc.setFont(undefined, 'bold');
        doc.text("(=) BASE SUJETA A IMPUESTO (Bruta):", 20, offsetY);
        doc.text(`$ ${formatCurrency(totalBase)}`, 105, offsetY, { align: 'right' });
        offsetY += 5;

        doc.setFont(undefined, 'normal');
        doc.text("(-) Mínimo No Imponible:", 25, offsetY);
        doc.text(`- $ ${formatCurrency(mni)}`, 105, offsetY, { align: 'right' });
        offsetY += 5;

        doc.text("(=) Base Neta Sujeta a Escala/Alícuota:", 25, offsetY);
        doc.text(`$ ${formatCurrency(taxableBase)}`, 105, offsetY, { align: 'right' });
        offsetY += 5;

        doc.text(`(x) Alícuota Aplicada (${rateDetailText}):`, 25, offsetY);
        doc.text(`--`, 105, offsetY, { align: 'right' });
        offsetY += 7;

        doc.text("(=) Impuesto Determinado:", 20, offsetY);
        doc.text(`$ ${formatCurrency(totalTax)}`, 105, offsetY, { align: 'right' });
        offsetY += 5;

        let prevOpsText = '';
        if (audit.prevOps) {
            const opsStr = Array.isArray(audit.prevOps) ? audit.prevOps.join(', ') : String(audit.prevOps);
            if (opsStr.trim() !== '') {
                prevOpsText = ` (${opsStr})`;
            }
        }
        
        const fullRetText = `(-) Retenciones Anteriores${prevOpsText}:`;
        const splitRetText = doc.splitTextToSize(fullRetText, 60); 
        doc.text(splitRetText, 20, offsetY);
        doc.text(`- $ ${formatCurrency(accumRet)}`, 105, offsetY, { align: 'right' });
        offsetY += (splitRetText.length * 4) + 3;

        doc.setFont(undefined, 'bold');
        doc.text("(=) RETENCIÓN A PRACTICAR:", 20, offsetY);
        doc.text(`$ ${formatCurrency(p.retentionAmount)}`, 105, offsetY, { align: 'right' });

        finalY = offsetY;
    }

    const totalsY = startRetentionY;
    const labelX = 115;
    const valueX = 195;

    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text("Total Bruto:", labelX, totalsY);
    doc.text(`$ ${formatCurrency(p.paymentAmount)}`, valueX, totalsY, { align: 'right' });

    if (p.retentionAmount > 0) {
        doc.text("Ret. Ganancias:", labelX, totalsY + 10);
        doc.text(`- $ ${formatCurrency(p.retentionAmount)}`, valueX, totalsY + 10, { align: 'right' });

        doc.text("NETO A PAGAR:", labelX, totalsY + 25);
        doc.setFontSize(14);
        doc.text(`$ ${formatCurrency(p.netPaid || (p.paymentAmount - p.retentionAmount))}`, valueX, totalsY + 25, { align: 'right' });
    } else {
        doc.text("NETO A PAGAR:", labelX, totalsY + 15);
        doc.setFontSize(14);
        doc.text(`$ ${formatCurrency(p.paymentAmount)}`, valueX, totalsY + 15, { align: 'right' });
    }

    let bottomOfText = Math.max(finalY, totalsY + 30);
    finalY = bottomOfText + 35;

    if (finalY > (pageHeight - 25)) {
        doc.addPage();
        finalY = 40;
    }

    doc.setLineWidth(0.2);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.line(15, finalY, 65, finalY);
    doc.text("Confeccionó", 40, finalY + 5, { align: 'center' });
    doc.line(75, finalY, 125, finalY);
    doc.text("Autorizó", 100, finalY + 5, { align: 'center' });
    doc.line(135, finalY, 195, finalY);
    doc.text("Recibí Conforme", 165, finalY + 5, { align: 'center' });
}

// Función Auxiliar para Dibujar Retención
async function drawRetOnDoc(doc, p, co) {
    let supAddress = "Domicilio no registrado";
        try {
            const supSnap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').where('cuit', '==', p.cuit).limit(1).get();
            if (!supSnap.empty) { 
                const s = supSnap.docs[0].data(); 
                
                // 1. Extraer variables (soportando formatos viejos y nuevos de tu Base de Datos)
                const street = typeof s.address === 'object' ? (s.address.street || '') : (s.address || '');
                const num = s.addressNum || s.num || (s.address && s.address.num) || '';
                const floor = s.floor || (s.address && s.address.floor) || '';
                const unit = s.unit || (s.address && s.address.unit) || '';
                const city = s.city || (s.address && s.address.city) || '';
                const zip = s.zip || (s.address && s.address.zip) || '';
                const provCode = s.province || (s.address && s.address.province) || '';

                // 2. Traducir el código de provincia de AFIP a su nombre real
                let provName = provCode;
                if (provCode && !isNaN(provCode)) {
                    const pObj = afipProvinces.find(p => p.id === String(provCode).padStart(2, '0'));
                    if (pObj) provName = pObj.label;
                }

                // 3. Armar el string con el formato exacto de SICORE
                let addrParts = [];
                if (street) addrParts.push(street);
                if (num) addrParts.push(num);
                if (floor) addrParts.push(`PISO ${floor}`);
                if (unit) addrParts.push(`DPTO ${unit}`);

                let finalAddr = addrParts.join(' ');
                if (city) finalAddr += ` Localidad: ${city}`;
                if (provName) finalAddr += ` Provincia: ${provName}`;
                if (zip) finalAddr += ` C.P.: ${zip}`;

                supAddress = finalAddr.trim() || "Domicilio no registrado";
            }
        } catch (e) { console.log(e); }

    const sic = p.sicoreData || {};

    doc.setFontSize(14); doc.setFont(undefined, 'bold'); doc.text("ARCA", 10, 15);
    doc.setFontSize(9); doc.text("AGENCIA DE RECAUDACIÓN", 10, 20); doc.text("Y CONTROL ADUANERO", 10, 24);
    doc.setFontSize(11); doc.text("SI.CO.RE. - Sistema de Control", 120, 15); doc.text("de Retenciones", 120, 20);

    doc.setLineWidth(0.3); doc.rect(120, 25, 80, 15);

    let rnPDF = p.retNumber;
    if (rnPDF < 1000000) rnPDF += 2026000000;
    const branch = state.currentCompany.branch || '0000';
    let certNumFormatted = `${branch}-${String(rnPDF).substring(0, 4)}-${String(rnPDF).substring(4)}`;

    doc.setFontSize(10); doc.text(`Certificado N°: ${certNumFormatted}`, 122, 31);
    doc.text(`Fecha: ${formatDate(p.paymentDate)}`, 122, 37);

    doc.setFont(undefined, 'bold'); doc.text("A. - Datos del Agente de Retención", 10, 50); doc.line(10, 51, 200, 51);
    doc.setFont(undefined, 'normal'); doc.text(`Apellido y Nombre o Denominación: ${co.name}`, 10, 58);
    doc.text(`C.U.I.T. N°: ${co.cuit}`, 10, 64); doc.text(`Domicilio: ${co.address || ''}`, 10, 70);

    doc.setFont(undefined, 'bold'); doc.text("B. - Datos del Sujeto Retenido", 10, 85); doc.line(10, 86, 200, 86);
    doc.setFont(undefined, 'normal'); doc.text(`Apellido y Nombre o Denominación: ${p.supplierName}`, 10, 93);
    doc.text(`C.U.I.T. N°: ${p.cuit}`, 10, 99); 
    doc.text(doc.splitTextToSize(`Domicilio: ${supAddress}`, 190), 10, 105);

    doc.setFont(undefined, 'bold'); doc.text("C. - Datos de la Retención Practicada", 10, 120); doc.line(10, 121, 200, 121);
    doc.setFont(undefined, 'normal'); doc.text("Impuesto:", 10, 128); doc.text("Impto. a las Ganancias", 60, 128);

    let fullRegimeText = "";
    const regObj = regimes.find(r => r.code === String(p.regime));
    if (regObj) fullRegimeText = `${regObj.code} - ${regObj.desc}`; else fullRegimeText = `${p.regime} - ${p.regimeDesc || 'Régimen General'}`;

    doc.text("Régimen:", 10, 134); doc.text(doc.splitTextToSize(fullRegimeText, 140), 60, 134);

    let comprobanteDisplay = "S/D";
    let comprobanteAmount = p.paymentAmount;

    if (p.sicoreData && p.sicoreData.voucherNum) {
        const rawNum = p.sicoreData.voucherNum;
        const typeObj = afipVoucherTypes.find(t => t.id === p.sicoreData.voucherType);
        const typeName = typeObj ? typeObj.label : `Tipo ${p.sicoreData.voucherType}`;

        comprobanteDisplay = `${typeName} N° ${rawNum}`;
        comprobanteAmount = p.sicoreData.voucherAmount || p.paymentAmount;

    } else if (p.items && p.items.length > 0) {
        const refItem = p.items.find(i => i.fullNum && !String(i.fullNum).toUpperCase().includes('NC'));
        if (refItem) comprobanteDisplay = refItem.fullNum;
        else if (p.items[0].fullNum) comprobanteDisplay = p.items[0].fullNum;
    }

    doc.text("Comprobante que origina la Retención:", 10, 144);
    doc.text(`${comprobanteDisplay}`, 80, 144);

    doc.rect(10, 150, 190, 25);
    doc.text("Monto del Comprobante que origina la Retención:", 12, 156);
    doc.text(`$ ${formatCurrency(comprobanteAmount)}`, 150, 156, { align: 'right' });

    doc.text("Imposibilidad de Retención:", 12, 162); doc.text("NO", 150, 162, { align: 'right' });
    doc.setFont(undefined, 'bold'); doc.text("Monto de la Retención:", 12, 170); doc.setFontSize(12); doc.text(`$ ${formatCurrency(p.retentionAmount)}`, 150, 170, { align: 'right' });

    doc.setFontSize(10); doc.setFont(undefined, 'normal');
    doc.line(120, 220, 180, 220); doc.text("Firma del Agente de Retención", 130, 225);
    doc.text("Aclaración: .....................................................", 120, 235); doc.text("Cargo: ..............................................................", 120, 242);
    const disclaimerText = "Declaro que los datos consignados en este Formulario son correctos y completos y que ha sido confeccionado sin omitir ni falsear dato alguno que deba contener, siendo fiel expresión de la verdad.";
    doc.setLineWidth(0.2); doc.rect(10, 255, 190, 12); doc.setFontSize(8); doc.text(doc.splitTextToSize(disclaimerText, 180), 105, 260, { align: 'center' });
}

// --- IMPRESIÓN INDIVIDUAL ---
window.printPaymentOrder = async function (paymentId) {
    const p = state.paymentHistoryCache.find(x => x.id === paymentId);
    if (!p) return;
    const doc = new window.jspdf.jsPDF();
    await drawOpOnDoc(doc, p, state.currentCompany);
    doc.save(`OP_${p.opNumber}_${p.supplierName}.pdf`);
}

window.printRetentionCert = async function (paymentId) {
    const p = state.paymentHistoryCache.find(x => x.id === paymentId);
    if (!p) return;
    const doc = new window.jspdf.jsPDF();
    await drawRetOnDoc(doc, p, state.currentCompany);
    doc.save(`Cert_Ret_${p.retNumber}_${p.supplierName}.pdf`);
}

// --- IMPRESIÓN MASIVA (NUEVO) ---
window.printSelectedOPs = async function () {
    const checkboxes = Array.from(document.querySelectorAll('.chk-history-item:checked')).filter(c => !c.disabled && c.getAttribute('data-deleted') === 'false');
    if (checkboxes.length === 0) return;

    Swal.fire({ title: 'Generando PDF...', text: `Procesando ${checkboxes.length} OPs...`, didOpen: () => Swal.showLoading() });

    const doc = new window.jspdf.jsPDF();
    let isFirstPage = true;

    for (const chk of checkboxes) {
        const p = state.paymentHistoryCache.find(x => x.id === chk.value);
        if (!p) continue;

        if (!isFirstPage) doc.addPage();
        isFirstPage = false;

        await drawOpOnDoc(doc, p, state.currentCompany);
    }

    if (!isFirstPage) doc.save(`OPs_Seleccionadas.pdf`);
    Swal.close();
}

window.printSelectedRets = async function () {
    const checkboxes = Array.from(document.querySelectorAll('.chk-history-item:checked')).filter(c => !c.disabled && c.getAttribute('data-deleted') === 'false');
    if (checkboxes.length === 0) return;

    const paymentsWithRet = checkboxes.map(chk => state.paymentHistoryCache.find(x => x.id === chk.value)).filter(p => p && p.retentionAmount > 0);

    if (paymentsWithRet.length === 0) {
        return Swal.fire('Aviso', 'Ninguna de las OPs seleccionadas generó retención (Importe $0).', 'info');
    }

    Swal.fire({ title: 'Generando PDF...', text: `Procesando ${paymentsWithRet.length} constancias...`, didOpen: () => Swal.showLoading() });

    const doc = new window.jspdf.jsPDF();
    let isFirstPage = true;

    for (const p of paymentsWithRet) {
        if (!isFirstPage) doc.addPage();
        isFirstPage = false;
        await drawRetOnDoc(doc, p, state.currentCompany);
    }

    if (!isFirstPage) doc.save(`Retenciones_Seleccionadas.pdf`);
    Swal.close();
}

// --- CREACIÓN MANUAL DE COMPENSACIÓN ---
window.confirmManualCompensation = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden aplicar compensaciones.', 'error');
    
    const checkboxes = document.querySelectorAll('.inv-chk:checked');
    if (checkboxes.length === 0) return Swal.fire('Error', 'No hay facturas seleccionadas', 'error');

    const checkedCredits = Array.from(document.querySelectorAll('.chk-credit-comp:checked'));
    const radioCredit = document.querySelector('input[name="compCredit"]:checked');

    let creditsToUse = [];

    if (checkedCredits.length > 0) {
        checkedCredits.forEach(el => {
            creditsToUse.push({
                id: el.value,
                amount: parseFloat(el.dataset.amount),
                date: el.dataset.date || new Date().toISOString()
            });
        });
    } else if (radioCredit) {
        creditsToUse.push({
            id: radioCredit.value,
            amount: parseFloat(radioCredit.dataset.amount),
            date: new Date().toISOString()
        });
    } else {
        return Swal.fire('Error', 'Seleccione al menos un Saldo a Favor', 'error');
    }

    const invIds = Array.from(checkboxes).map(c => c.value);
    const invoicesToCompensate = state.pendingInvoices.filter(i => invIds.includes(i.id));

    invoicesToCompensate.sort((a, b) => new Date(a.date) - new Date(b.date));
    creditsToUse.sort((a, b) => new Date(a.date) - new Date(b.date));

    let totalDebt = invoicesToCompensate.reduce((sum, i) => sum + i.balance, 0);
    let totalCredit = creditsToUse.reduce((sum, c) => sum + c.amount, 0);
    let usedAmount = Math.min(totalDebt, totalCredit);

    const confirmMsg = `Se compensarán facturas por $${formatCurrency(usedAmount)} usando ${creditsToUse.length} anticipo(s).\n\nOrden: Primero lo más antiguo.\n\n¿Confirmar?`;
    if (!confirm(confirmMsg)) return;

    Swal.fire({ title: 'Procesando...', didOpen: () => Swal.showLoading() });

    try {
        const batch = db.batch();
        const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
        const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');

        const cuitTarget = invoicesToCompensate[0].cuit;
        let supplierDocId = null;
        if (state.suppliersCache) {
            const cachedSup = state.suppliersCache.find(s => s.cuit === cuitTarget);
            if (cachedSup) supplierDocId = cachedSup.id;
        }

        if (!supplierDocId) {
            const supSnap = await supplierRef.where('cuit', '==', cuitTarget).limit(1).get();
            if (!supSnap.empty) supplierDocId = supSnap.docs[0].id;
        }

        let createdCompensations = [];
        let creditIdx = 0;
        let totalBaseAdjustment = 0;

        const fullCredits = [];
        for (let c of creditsToUse) {
            const doc = await db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(c.id).get();
            if (doc.exists) fullCredits.push({ ...doc.data(), id: doc.id, currentAvailable: c.amount });
        }

        for (const inv of invoicesToCompensate) {
            let invoiceDebt = inv.balance;

            while (invoiceDebt > 0.005 && creditIdx < fullCredits.length) {
                let cred = fullCredits[creditIdx];

                if (cred.currentAvailable <= 0.005) {
                    creditIdx++;
                    continue;
                }

                const amountForThis = Math.min(invoiceDebt, cred.currentAvailable);
                const propInvoiceBase = round2(inv.taxBase * (amountForThis / (inv.total || 1)));
                const initialPayAmount = cred.initialAmount || cred.paymentAmount || 1;
                const initialPayBase = parseFloat(cred.baseUsed) || parseFloat(cred.paymentAmount) || 0;
                const propAdvanceBase = round2(initialPayBase * (amountForThis / initialPayAmount));
                const diff = propInvoiceBase - propAdvanceBase;

                totalBaseAdjustment += diff;

                let compEntry = createdCompensations.find(c => c.paymentIdSource === cred.id);
                if (!compEntry) {
                    compEntry = {
                        paymentIdSource: cred.id,
                        amount: 0,
                        items: [],
                        vendor: inv.vendor,
                        cuit: inv.cuit
                    };
                    createdCompensations.push(compEntry);
                }

                compEntry.amount += amountForThis;
                compEntry.items.push({
                    invId: inv.id,
                    date: inv.date,
                    fullNum: inv.fullNum || inv.number,
                    amountCompensated: amountForThis,
                    baseCompensated: propInvoiceBase
                });

                cred.currentAvailable -= amountForThis;
                invoiceDebt -= amountForThis;
            }

            const newBal = round2(invoiceDebt);
            const newStat = (newBal < 0.05) ? 'paid' : 'partial';
            batch.update(invRef.doc(inv.id), { balance: newBal, status: newStat });
        }

        for (const comp of createdCompensations) {
            const compRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations').doc();
            const payRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(comp.paymentIdSource);

            batch.set(compRef, {
                date: new Date().toISOString(),
                paymentIdSource: comp.paymentIdSource,
                amount: round2(comp.amount),
                items: comp.items,
                cuit: comp.cuit,
                vendor: comp.vendor,
                status: 'active',
                createdBy: state.currentUser.email
            });

            batch.update(payRef, {
                availableBalance: firebase.firestore.FieldValue.increment(-round2(comp.amount))
            });

            comp.docId = compRef.id;
        }

        if (supplierDocId && Math.abs(totalBaseAdjustment) > 0.05) {
            batch.update(supplierRef.doc(supplierDocId), {
                baseAdjustment: firebase.firestore.FieldValue.increment(round2(totalBaseAdjustment))
            });
        }

        await batch.commit();
        window.closeModal('modalCompensate');

        if (typeof window.loadPendingInvoices === 'function') window.loadPendingInvoices();
        if (document.getElementById('view-history').style.display === 'block') window.loadPaymentHistory();

        let msg = `Operación realizada correctamente.`;
        if (Math.abs(totalBaseAdjustment) > 0.05) {
            const color = totalBaseAdjustment > 0 ? '#e65100' : 'green';
            msg += `<br><br><b>Ajuste de Base Generado:</b> <span style="color:${color};">$${formatCurrency(totalBaseAdjustment)}</span><br><small>Se aplicará como opción en el próximo pago.</small>`;
        }

        Swal.fire({
            title: 'Compensación Exitosa',
            html: msg,
            icon: 'success',
            showCancelButton: true,
            confirmButtonText: 'Imprimir Constancia(s)',
            cancelButtonText: 'Cerrar'
        }).then((res) => {
            if (res.isConfirmed && createdCompensations.length > 0) {
                const c = createdCompensations[0];
                printCompensationCert(c.docId, c.items, c.amount, c.vendor, c.paymentIdSource);
            }
        });

    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// --- PDF DE COMPENSACIÓN (VERSIÓN DEFINITIVA INTELIGENTE) ---
window.printCompensationCert = async function (compId, items, total, vendor, paymentId) {
    const doc = new window.jspdf.jsPDF();
    const co = state.currentCompany;
    let paymentInfo = { date: '-', original: 0, balance: 0, op: '-', initialAmount: 1, initialBase: 0 };

    if (paymentId) {
        try {
            const payDoc = await db.collection('companies').doc(state.currentCompany.id).collection('payments').doc(paymentId).get();
            if (payDoc.exists) {
                const p = payDoc.data();
                paymentInfo = {
                    date: formatDate(p.paymentDate),
                    original: p.initialAmount || p.paymentAmount,
                    balance: p.availableBalance,
                    op: p.opNumber,
                    initialAmount: p.initialAmount || p.paymentAmount || 1,
                    initialBase: parseFloat(p.baseUsed) || parseFloat(p.paymentAmount) || 0
                };
            }
        } catch (e) { }
    }

    doc.setFontSize(16); doc.text("CONSTANCIA DE COMPENSACIÓN", 105, 20, { align: 'center' });
    doc.setFontSize(10); doc.text(co.name, 105, 28, { align: 'center' });
    doc.text(`Fecha Emisión: ${new Date().toLocaleDateString()}`, 15, 40); doc.text(`Proveedor: ${vendor}`, 15, 46);

    doc.setLineWidth(0.1); doc.setFillColor(240, 240, 240); doc.rect(10, 52, 190, 7, 'F');
    doc.setFont(undefined, 'bold'); doc.text("ORIGEN DE FONDOS (ANTICIPO / SALDO A FAVOR)", 15, 57);
    doc.setFont(undefined, 'normal');
    doc.text(`Orden de Pago N°: ${paymentInfo.op}`, 15, 65);
    doc.text(`Fecha Anticipo: ${paymentInfo.date}`, 80, 65);
    doc.text(`Importe Original: $ ${formatCurrency(paymentInfo.original)}`, 140, 65);

    doc.setFont(undefined, 'bold'); doc.text("COMPROBANTES COMPENSADOS Y BASES APLICADAS", 15, 75);

    let totalInvoiceBase = 0;
    let totalOpBase = 0;

    const bodyData = items.map(i => {
        let propInvoiceBase = i.baseCompensated !== undefined ? i.baseCompensated : i.amountCompensated;
        let propOpBase = round2(paymentInfo.initialBase * (i.amountCompensated / paymentInfo.initialAmount));
        let diff = round2(propInvoiceBase - propOpBase);

        totalInvoiceBase += propInvoiceBase;
        totalOpBase += propOpBase;

        return [
            formatDate(i.date),
            i.fullNum,
            `$ ${formatCurrency(propInvoiceBase)}`,
            `$ ${formatCurrency(propOpBase)}`,
            `$ ${formatCurrency(diff)}`,
            `$ ${formatCurrency(i.amountCompensated)}`
        ];
    });

    doc.autoTable({
        startY: 80,
        head: [['Fecha', 'Factura', 'Base Imp. Factura', 'Base Imp. OP', 'Dif. de Base', 'Monto Comp.']],
        body: bodyData,
        theme: 'striped',
        headStyles: { fillColor: [46, 125, 50], fontSize: 9 },
        styles: { fontSize: 8 },
        columnStyles: {
            0: { cellWidth: 20 },
            1: { cellWidth: 26 },
            2: { halign: 'right' },
            3: { halign: 'right' },
            4: { halign: 'right' },
            5: { halign: 'right' }
        }
    });

    const finalY = doc.lastAutoTable.finalY + 10;
    const totalDiff = round2(totalInvoiceBase - totalOpBase);

    doc.setFont(undefined, 'normal');
    doc.text(`Total Base Imponible Facturas: $ ${formatCurrency(totalInvoiceBase)}`, 15, finalY);
    doc.text(`Total Base Imponible OPs: $ ${formatCurrency(totalOpBase)}`, 15, finalY + 6);

    doc.setFont(undefined, 'bold');
    if (totalDiff > 0) doc.setTextColor(211, 47, 47);
    else if (totalDiff < 0) doc.setTextColor(56, 142, 60);

    doc.text(`Diferencia de Base para próximo pago: $ ${formatCurrency(totalDiff)}`, 15, finalY + 12);
    doc.setTextColor(0, 0, 0);

    doc.setFont(undefined, 'bold');
    doc.text(`TOTAL COMPENSADO: $ ${formatCurrency(total)}`, 195, finalY, { align: 'right' });
    doc.setFont(undefined, 'normal');
    doc.text(`Saldo Restante OP: $ ${formatCurrency(paymentInfo.balance)}`, 195, finalY + 8, { align: 'right' });

    doc.line(130, finalY + 30, 190, finalY + 30);
    doc.setFontSize(8);
    doc.text("Firma Responsable", 160, finalY + 35, { align: 'center' });

    doc.save(`Compensacion_${vendor}.pdf`);
}

// --- REIMPRESIÓN DESDE EL HISTORIAL ---
window.printCompensationCertFromHistory = function (compId) {
    if (!state.paymentHistoryCache) return;

    for (const p of state.paymentHistoryCache) {
        if (p.relatedCompensations) {
            const c = p.relatedCompensations.find(comp => comp.id === compId);
            if (c) {
                window.printCompensationCert(c.id, c.items, c.amount, c.vendor || p.supplierName, c.paymentIdSource);
                return;
            }
        }
    }
    Swal.fire('Error', 'No se encontró la compensación en la memoria.', 'error');
}

// --- LÓGICA DE PESTAÑA QUINCENA (VISUALIZACIÓN) ---
window.loadQuincenas = function () {
    const d = new Date();
    const elYear = document.getElementById('qYear');
    const elMonth = document.getElementById('qMonth');

    if (elYear && !elYear.value) elYear.value = d.getFullYear();
    if (elMonth && !elMonth.value) elMonth.value = d.getMonth() + 1;

    const tbody = document.querySelector('#quincenaTable tbody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#666;">Seleccione período y presione "Ver"</td></tr>';
}

window.viewQuincenaResults = async function () {
    const year = document.getElementById('qYear').value;
    const month = document.getElementById('qMonth').value;
    const period = document.getElementById('qPeriod').value;

    if (!year || !month) return Swal.fire('Faltan datos', 'Seleccione Mes y Año', 'warning');

    const tbody = document.querySelector('#quincenaTable tbody');
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Cargando...</td></tr>';

    let dStart, dEnd;
    const lastDay = new Date(year, month, 0).getDate();

    if (period === '1') {
        dStart = `${year}-${String(month).padStart(2, '0')}-01`;
        dEnd = `${year}-${String(month).padStart(2, '0')}-15`;
    } else if (period === '2') {
        dStart = `${year}-${String(month).padStart(2, '0')}-16`;
        dEnd = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
    } else {
        dStart = `${year}-${String(month).padStart(2, '0')}-01`;
        dEnd = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
    }

    try {
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('paymentDate', '>=', dStart)
            .where('paymentDate', '<=', dEnd)
            .get();

        const payments = [];
        snap.forEach(doc => {
            const p = doc.data();
            if (p.status === 'active') payments.push(p);
        });

        payments.sort((a, b) => new Date(a.paymentDate) - new Date(b.paymentDate));

        tbody.innerHTML = '';

        if (payments.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">No hay movimientos en este período.</td></tr>';
            return;
        }

        const renderRow = (p) => {
            const sic = p.sicoreData || {};
            const comprobante = sic.voucherNum || `OP #${p.opNumber}`;
            
            const typeObj = afipVoucherTypes.find(t => t.id === sic.voucherType);
            const typeName = typeObj ? typeObj.label : (sic.voucherType || '-');

            let retDisplay = '-';
            if (p.retentionAmount > 0 && p.retNumber > 0) {
                let rn = p.retNumber;
                if (rn < 1000000) rn += 2026000000;
                const branch = state.currentCompany ? (state.currentCompany.branch || '0000') : '0000';
                retDisplay = `${branch}-${String(rn).substring(0, 4)}-${String(rn).substring(4)}`;
            }

            return `
                <tr>
                    <td>${formatDate(p.paymentDate)}</td>
                    <td>${p.supplierName}<br><small>${p.cuit}</small></td>
                    <td><small style="color:#0d47a1; font-weight:bold;">${retDisplay}</small></td>
                    <td><small>${typeName}</small></td>
                    <td>${comprobante}</td>
                    <td>${p.regime || '-'}</td>
                    <td style="text-align:right;">$${formatCurrency(p.baseUsed || 0)}</td>
                    <td style="text-align:right;">$${formatCurrency(p.paymentAmount)}</td>
                    <td style="text-align:right; font-weight:bold;">$${formatCurrency(p.retentionAmount)}</td>
                </tr>
            `;
        };

        if (period === '0') {
            const q1 = payments.filter(p => parseInt(p.paymentDate.split('-')[2], 10) <= 15);
            const q2 = payments.filter(p => parseInt(p.paymentDate.split('-')[2], 10) > 15);

            const t1Base = q1.reduce((acc, p) => acc + (p.baseUsed || 0), 0);
            const t1Ret = q1.reduce((acc, p) => acc + (p.retentionAmount || 0), 0);

            const t2Base = q2.reduce((acc, p) => acc + (p.baseUsed || 0), 0);
            const t2Ret = q2.reduce((acc, p) => acc + (p.retentionAmount || 0), 0);

            const tTotalBase = t1Base + t2Base;
            const tTotalRet = t1Ret + t2Ret;

            tbody.innerHTML += `<tr style="background:#fff3e0; font-weight:bold;"><td colspan="9" style="text-align:center; color:#e65100; letter-spacing:1px;">--- 1ra QUINCENA ---</td></tr>`;
            if (q1.length > 0) {
                q1.forEach(p => tbody.innerHTML += renderRow(p));
            } else {
                tbody.innerHTML += `<tr><td colspan="9" style="text-align:center; font-style:italic; color:#999;">Sin movimientos</td></tr>`;
            }
            tbody.innerHTML += `
                <tr style="background:#ffe0b2; font-weight:bold; border-bottom:2px solid #ff9800;">
                    <td colspan="6" style="text-align:right; color:#e65100;">SUBTOTAL 1ra QUINCENA:</td>
                    <td style="text-align:right;">$${formatCurrency(t1Base)}</td>
                    <td style="text-align:right;">-</td>
                    <td style="text-align:right;">$${formatCurrency(t1Ret)}</td>
                </tr>
            `;

            tbody.innerHTML += `<tr style="background:#e3f2fd; font-weight:bold;"><td colspan="9" style="text-align:center; color:#1565c0; letter-spacing:1px;">--- 2da QUINCENA ---</td></tr>`;
            if (q2.length > 0) {
                q2.forEach(p => tbody.innerHTML += renderRow(p));
            } else {
                tbody.innerHTML += `<tr><td colspan="9" style="text-align:center; font-style:italic; color:#999;">Sin movimientos</td></tr>`;
            }
            tbody.innerHTML += `
                <tr style="background:#bbdefb; font-weight:bold; border-bottom:2px solid #2196f3;">
                    <td colspan="6" style="text-align:right; color:#0d47a1;">SUBTOTAL 2da QUINCENA:</td>
                    <td style="text-align:right;">$${formatCurrency(t2Base)}</td>
                    <td style="text-align:right;">-</td>
                    <td style="text-align:right;">$${formatCurrency(t2Ret)}</td>
                </tr>
            `;

            tbody.innerHTML += `
                <tr style="background:#37474f; color:white; font-weight:bold; font-size:1.1em;">
                    <td colspan="6" style="text-align:right;">TOTAL MES COMPLETO:</td>
                    <td style="text-align:right;">$${formatCurrency(tTotalBase)}</td>
                    <td style="text-align:right;">-</td>
                    <td style="text-align:right;">$${formatCurrency(tTotalRet)}</td>
                </tr>
            `;

        } else {
            let totalBase = 0;
            let totalRet = 0;

            payments.forEach(p => {
                totalBase += (p.baseUsed || 0);
                totalRet += (p.retentionAmount || 0);
                tbody.innerHTML += renderRow(p);
            });

            tbody.innerHTML += `
                <tr style="background:#e3f2fd; font-weight:bold;">
                    <td colspan="6" style="text-align:right;">TOTALES:</td>
                    <td style="text-align:right;">$${formatCurrency(totalBase)}</td>
                    <td style="text-align:right;">-</td>
                    <td style="text-align:right;">$${formatCurrency(totalRet)}</td>
                </tr>
            `;
        }

        state.quincenaCache = { payments, period: { year, month, period } };

    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:red;">Error al cargar datos.</td></tr>';
    }
}

// =====================================================================
// --- NUEVO: ORDENAMIENTO MÚLTIPLE PARA EL HISTORIAL ---
// =====================================================================

window.historySortRules = [];

window.openHistorySortModal = function () {
    const container = document.getElementById('historySortCriteriaContainer');
    if (window.historySortRules.length === 0) {
        container.innerHTML = '';
        window.addHistorySortCriterion('opNumber', 'desc'); // Por defecto propone N° de OP
    } else {
        container.innerHTML = '';
        window.historySortRules.forEach(rule => {
            window.addHistorySortCriterion(rule.column, rule.order);
        });
    }
    window.openModal('modalHistorySort');
}

window.addHistorySortCriterion = function (defCol = 'paymentDate', defOrd = 'desc') {
    const container = document.getElementById('historySortCriteriaContainer');
    const level = container.children.length + 1;

    const row = document.createElement('div');
    row.className = 'sort-row';
    row.style.display = 'flex';
    row.style.gap = '10px';
    row.style.alignItems = 'center';
    row.style.background = '#f5f5f5';
    row.style.padding = '10px';
    row.style.borderRadius = '5px';

    row.innerHTML = `
        <span class="level-label" style="font-weight:bold; color:#0d47a1; width:60px; font-size:0.9rem;">Nivel ${level}</span>
        <select class="sort-col" style="flex:2; margin:0; padding:5px;">
            <option value="opNumber" ${defCol === 'opNumber' ? 'selected' : ''}>OP #</option>
            <option value="retNumber" ${defCol === 'retNumber' ? 'selected' : ''}>Retención #</option>
            <option value="paymentDate" ${defCol === 'paymentDate' ? 'selected' : ''}>Fecha de Pago</option>
            <option value="supplierName" ${defCol === 'supplierName' ? 'selected' : ''}>Proveedor</option>
            <option value="cuit" ${defCol === 'cuit' ? 'selected' : ''}>CUIT</option>
            <option value="baseUsed" ${defCol === 'baseUsed' ? 'selected' : ''}>Base de Cálc.</option>
            <option value="paymentAmount" ${defCol === 'paymentAmount' ? 'selected' : ''}>Total Bruto</option>
            <option value="retentionAmount" ${defCol === 'retentionAmount' ? 'selected' : ''}>Retención</option>
        </select>
        <select class="sort-ord" style="flex:1.5; margin:0; padding:5px;">
            <option value="asc" ${defOrd === 'asc' ? 'selected' : ''}>Ascendente (A-Z, Menor a Mayor)</option>
            <option value="desc" ${defOrd === 'desc' ? 'selected' : ''}>Descendente (Z-A, Mayor a Menor)</option>
        </select>
        <button class="btn btn-sm btn-danger" onclick="this.parentElement.remove(); window.reindexHistorySortRows();" style="width:auto; padding:5px 10px; margin:0;" title="Eliminar Nivel">✖</button>
    `;
    container.appendChild(row);
}

window.reindexHistorySortRows = function () {
    const rows = document.querySelectorAll('#historySortCriteriaContainer .sort-row');
    rows.forEach((row, index) => {
        row.querySelector('.level-label').innerText = 'Nivel ' + (index + 1);
    });
}

window.applyHistorySort = function () {
    const rows = document.querySelectorAll('#historySortCriteriaContainer .sort-row');
    window.historySortRules = [];

    rows.forEach(row => {
        const col = row.querySelector('.sort-col').value;
        const ord = row.querySelector('.sort-ord').value;
        window.historySortRules.push({ column: col, order: ord });
    });

    window.closeModal('modalHistorySort');
    window.applyPaymentFilters();
}

window.clearHistorySort = function () {
    window.historySortRules = [];
    document.getElementById('historySortCriteriaContainer').innerHTML = '';
    window.closeModal('modalHistorySort');
    window.applyPaymentFilters();
}

// --- HERRAMIENTA TEMPORAL PARA REPARAR OPs VIEJAS ---
window.repararOPsViejas = async function() {
    if (!state.currentCompany) return Swal.fire('Error', 'Seleccione una empresa primero.', 'error');
    
    Swal.fire({ title: 'Reparando historial...', html: 'Esto puede demorar unos segundos.', didOpen: () => Swal.showLoading() });
    
    try {
        const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        const snap = await paymentsRef.where('status', '==', 'active').get();
        
        const payments = [];
        snap.forEach(doc => payments.push({ id: doc.id, ...doc.data() }));
        
        // 1. Agrupar por mes, proveedor y régimen
        const groups = {};
        payments.forEach(p => {
            if (!p.monthKey || !p.regime || !p.cuit) return;
            const key = `${p.monthKey}_${p.cuit}_${p.regime}`;
            if (!groups[key]) groups[key] = [];
            groups[key].push(p);
        });
        
        let updatesCount = 0;
        
        // 2. Recorrer cada grupo ordenado cronológicamente
        for (const key in groups) {
            const group = groups[key];
            // Ordenar del más viejo al más nuevo
            group.sort((a, b) => new Date(a.date) - new Date(b.date));
            
            let accumulatedOps = [];
            
            for (const p of group) {
                // Si la OP tiene retenciones/bases previas, le grabamos el historial de lo que pasó antes
                if (p.audit && (parseFloat(p.audit.accumRet || 0) > 0 || parseFloat(p.audit.accumBase || 0) > 0)) {
                    if (accumulatedOps.length > 0) {
                        await paymentsRef.doc(p.id).update({
                            'audit.prevOps': [...accumulatedOps] // Guardamos el array de OPs previas
                        });
                        updatesCount++;
                    }
                }
                
                // Agregamos esta OP a la lista para las próximas facturas de este mismo mes
                if (p.opNumber) {
                    accumulatedOps.push(p.opNumber);
                }
            }
        }
        
        Swal.fire('¡Éxito!', `Se actualizaron ${updatesCount} OPs antiguas correctamente. Ya puedes reimprimirlas.`, 'success');
        
    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// --- MIGRAR OPs VIEJAS AL NUEVO FORMATO ---
window.migrarNumeracionOPs = async function() {
    if (!state.currentCompany) return Swal.fire('Error', 'Seleccione una empresa primero.', 'error');
    if (!confirm("⚠️ ATENCIÓN: Esta acción reescribirá TODOS los números de Orden de Pago históricos para aplicar el nuevo formato (Año-Secuencia).\n\n¿Desea continuar?")) return;
    
    Swal.fire({ title: 'Migrando numeración...', html: 'No cierre esta ventana.', didOpen: () => Swal.showLoading(), allowOutsideClick: false });
    
    try {
        const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        const snap = await paymentsRef.get();
        
        const payments = [];
        snap.forEach(doc => payments.push({ id: doc.id, ...doc.data() }));
        
        // Agrupar por año
        const byYear = {};
        payments.forEach(p => {
            if (!p.paymentDate) return;
            const year = p.paymentDate.split('-')[0];
            if (!byYear[year]) byYear[year] = [];
            byYear[year].push(p);
        });
        
        let totalUpdated = 0;
        const batch = db.batch();
        let batchCount = 0;
        
        for (const year in byYear) {
            // Ordenar cronológicamente para asignar números secuenciales lógicos
            byYear[year].sort((a, b) => new Date(a.paymentDate) - new Date(b.paymentDate));
            
            let nextOpNum = parseInt(year) * 1000000 + 1;
            
            for (const p of byYear[year]) {
                batch.update(paymentsRef.doc(p.id), { opNumber: nextOpNum });
                nextOpNum++;
                totalUpdated++;
                batchCount++;
                
                // Firestore soporta hasta 500 operaciones por lote
                if (batchCount === 450) {
                    await batch.commit();
                    batchCount = 0;
                }
            }
        }
        
        if (batchCount > 0) await batch.commit();
        
        Swal.fire('¡Éxito!', `Se migró la numeración de ${totalUpdated} Órdenes de Pago al formato anual.`, 'success');
        window.loadPaymentHistory();
        
    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}