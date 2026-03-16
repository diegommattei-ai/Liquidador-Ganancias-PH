import { db } from './firebase-config.js';
import { state } from './state.js';
import { round2, formatCurrency, formatDate } from './utils.js';
import { regimes, scaleTable, scaleTable119, GLOBAL_CONFIG } from './config.js';

// --- INICIALIZACIÓN (DROPDOWN BUSCABLE & EVENTOS UI) ---
document.addEventListener('DOMContentLoaded', () => {
    // Dropdown Proveedor
    const trigger = document.getElementById('propSupTrigger');
    if(trigger) {
        trigger.addEventListener('click', toggleProposalDropdown);
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.custom-select-wrapper')) {
                document.getElementById('propSupOptions').classList.remove('open');
            }
        });
    }
    
    // Setear fecha hoy por defecto
    const dateInput = document.getElementById('proposalDate');
    if(dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    // --- NUEVO: LISTENER PARA CAMBIO DE MODO (OCULTAR FECHA) ---
    const modeSelect = document.getElementById('proposalCalcMode');
    if(modeSelect) {
        modeSelect.addEventListener('change', function() {
            const dateContainer = document.getElementById('propDateContainer'); // Asegurate que el input tenga un div padre con este ID o usa el input directo
            const warning = document.getElementById('propDateWarning');
            
            // Si no tenés un container específico, ocultamos el input directo
            if (this.value === 'invoice') {
                if(dateInput) dateInput.style.display = 'none';
                if(warning) warning.style.display = 'block';
            } else {
                if(dateInput) dateInput.style.display = 'inline-block';
                if(warning) warning.style.display = 'none';
            }
            
            // Recargar propuesta al cambiar modo
            window.loadRetentionProposal();
        });
    }
});

window.toggleProposalDropdown = function() {
    document.getElementById('propSupOptions').classList.toggle('open');
}

window.filterProposalDropdown = function() {
    const input = document.getElementById('propSupSearch').value.toLowerCase();
    const options = document.querySelectorAll('#propSupList .custom-option');
    options.forEach(opt => {
        const txt = opt.innerText.toLowerCase();
        opt.style.display = txt.includes(input) ? 'block' : 'none';
    });
}

window.selectProposalSupplier = function(cuit, name) {
    const select = document.getElementById('propSupplier');
    select.innerHTML = `<option value="${cuit}" selected>${name}</option>`; 
    select.value = cuit;
    document.getElementById('propSupTrigger').innerText = name;
    document.getElementById('propSupOptions').classList.remove('open');
    loadRetentionProposal(); 
}

// --- CARGAR PROPUESTA ---
window.loadRetentionProposal = async function() {
    if(!state.currentCompany) return;

    // Encabezados de tabla
    const thead = document.querySelector('#proposalTable thead');
    if(thead) {
        thead.innerHTML = `
            <tr>
                <th style="width: 40px;"><input type="checkbox" id="chkAllProp" onclick="toggleSelectAllProposal(this)"></th>
                <th>Proveedor</th>
                <th>Régimen</th>
                <th style="text-align:right;">Total Deuda</th>
                <th style="text-align:center;">
                    Dif. Base<br>
                    <input type="checkbox" id="chkMasterAdj" onchange="toggleAllAdjustments(this)" title="Aplicar/Desaplicar todos los ajustes disponibles">
                </th>
                <th style="text-align:right;">Base Imp.</th>
                <th style="text-align:right;">Retención</th>
                <th style="text-align:right;">Neto a Pagar</th>
                <th style="width: 50px;">Detalle</th>
            </tr>
        `;
    }

    const tbody = document.querySelector('#proposalTable tbody');
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Cargando historial y calculando...</td></tr>';
    document.getElementById('btnBulkPay').style.display = 'none';
    
    // Resetear checkboxes
    const chkAll = document.getElementById('chkAllProp');
    if(chkAll) chkAll.checked = false;
    const chkMasterAdj = document.getElementById('chkMasterAdj');
    if(chkMasterAdj) chkMasterAdj.checked = false;

    // Leer Filtros
    const modeSelect = document.getElementById('proposalCalcMode');
    const calcMode = modeSelect ? modeSelect.value : 'today';
    
    const dateInput = document.getElementById('proposalDate');
    const selectedDate = dateInput ? dateInput.value : new Date().toISOString().split('T')[0];
    
    // Manejo visual de fecha (Redundancia por si no disparó el evento change)
    if(calcMode === 'invoice') dateInput.style.display = 'none';
    else dateInput.style.display = 'inline-block';

    // Determinar Mes Clave
    const dParts = selectedDate.split('-');
    const selectedMonthKey = `${parseInt(dParts[0])}-${parseInt(dParts[1])}`; 

    const specificCuit = document.getElementById('propSupplier').value;

    try {
        const payQuery = db.collection('companies').doc(state.currentCompany.id).collection('payments').where('status', '==', 'active'); 
        let invQuery = db.collection('companies').doc(state.currentCompany.id).collection('invoices').where('status', 'in', ['pending', 'partial']);
        
        if(specificCuit) invQuery = invQuery.where('cuit', '==', specificCuit);

        const [invSnap, supSnap, paySnap, creditSnap] = await Promise.all([
            invQuery.get(),
            db.collection('companies').doc(state.currentCompany.id).collection('suppliers').get(),
            payQuery.get(),
            db.collection('companies').doc(state.currentCompany.id).collection('payments').where('availableBalance', '>', 0).get()
        ]);

        const suppliersMap = {};
        const supListDiv = document.getElementById('propSupList');
        if(supListDiv) supListDiv.innerHTML = '<div class="custom-option" onclick="selectProposalSupplier(\'\', \'Todos\')">Todos</div>';
        
        supSnap.forEach(doc => { 
            const s = doc.data();
            s.id = doc.id; 
            suppliersMap[s.cuit] = s;
            if(supListDiv) supListDiv.innerHTML += `<div class="custom-option" onclick="selectProposalSupplier('${s.cuit}', '${s.name}')">${s.name}</div>`;
        });

        const creditsMap = {};
        creditSnap.forEach(doc => {
            const p = doc.data();
            if (p.status === 'active') { 
                if(!creditsMap[p.cuit]) creditsMap[p.cuit] = { totalAvailable: 0 };
                creditsMap[p.cuit].totalAvailable += p.availableBalance;
            }
        });

        // Historial
        const historyMap = {}; 
        paySnap.forEach(doc => {
            const p = doc.data();
            if(!p.cuit || !p.paymentDate) return;
            const mKeyRaw = p.monthKey || p.paymentDate.substring(0,7); 
            const parts = mKeyRaw.split('-'); 
            const normKey = `${parseInt(parts[0])}-${parseInt(parts[1])}`; 
            const reg = p.regime || 'GRAL';

            if(!historyMap[p.cuit]) historyMap[p.cuit] = {};
            if(!historyMap[p.cuit][reg]) historyMap[p.cuit][reg] = {};
            if(!historyMap[p.cuit][reg][normKey]) historyMap[p.cuit][reg][normKey] = { base: 0, ret: 0, ops: [] };
            
            let baseReal = (p.baseUsed != null && parseFloat(p.baseUsed) > 0) ? parseFloat(p.baseUsed) : parseFloat(p.paymentAmount || 0);
            
            historyMap[p.cuit][reg][normKey].base += baseReal;
            const retAmt = parseFloat(p.retentionAmount || 0);
            historyMap[p.cuit][reg][normKey].ret += retAmt;
            if(retAmt > 0 && p.opNumber) {
                historyMap[p.cuit][reg][normKey].ops.push(`OP ${p.opNumber}`);
            }
        });

        // Agrupar Facturas
        const grouped = {};
        invSnap.forEach(doc => {
            const inv = doc.data();
            inv.id = doc.id;
            if(specificCuit && inv.cuit !== specificCuit) return;

            if(!grouped[inv.cuit]) {
                grouped[inv.cuit] = {
                    cuit: inv.cuit,
                    vendor: inv.vendor,
                    invoices: [],
                    totalDebt: 0,
                    totalBase: 0
                };
            }
            grouped[inv.cuit].invoices.push(inv);
            grouped[inv.cuit].totalDebt += inv.balance;
            const prop = (inv.total > 0) ? (inv.balance / inv.total) : 1;
            grouped[inv.cuit].totalBase += (inv.taxBase * prop); 
        });

        // Renderizar
        tbody.innerHTML = '';
        const sortedCuits = Object.keys(grouped).sort((a,b) => grouped[a].vendor.localeCompare(grouped[b].vendor));
        state.proposalCache = {}; 

        if(sortedCuits.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">No hay comprobantes pendientes.</td></tr>';
            return;
        }

        for (const cuit of sortedCuits) {
            const g = grouped[cuit];
            const sup = suppliersMap[cuit];
            const creditInfo = creditsMap[cuit] || { totalAvailable: 0 };
            const netDebtToPay = Math.max(0, g.totalDebt - creditInfo.totalAvailable);

            const pendingAdj = sup ? (parseFloat(sup.baseAdjustment) || 0) : 0;
            const hasAdj = Math.abs(pendingAdj) > 0.05;
            const adjColor = pendingAdj > 0 ? 'text-danger' : 'text-success';
            const adjSign = pendingAdj > 0 ? '+' : '';

            let calcResult = { retentionAmount: 0 };
            let retStyle = "color:#ccc;";
            let noteText = "";
            let histBaseForAttr = 0;
            let histRetForAttr = 0;

            if (netDebtToPay > 0 && sup && sup.defaultRegime) {
                const regHist = (historyMap[cuit] && historyMap[cuit][sup.defaultRegime]) ? historyMap[cuit][sup.defaultRegime] : {};
                
                if (calcMode === 'invoice') {
                    const sim = simulateSplitRetention(g.invoices, regHist, sup.defaultRegime, sup.cond);
                    calcResult = { retentionAmount: sim.totalRet, details: sim.details };
                    if(sim.totalRet > 0) retStyle = "color:#d32f2f; font-weight:bold;";
                    noteText = `<br><small style="color:#1565c0; font-size:0.7rem;">(Desglose)</small>`;
                } else {
                    const hist = regHist[selectedMonthKey] || { base: 0, ret: 0, ops: [] };
                    histBaseForAttr = hist.base;
                    histRetForAttr = hist.ret;
                    calcResult = calculateRetentionForProposal(g.totalBase, hist.base, hist.ret, sup.defaultRegime, sup.cond, hist.ops);
                    if(calcResult.retentionAmount > 0) retStyle = "color:#d32f2f; font-weight:bold;";
                }
            }

            const supName = sup ? sup.name : (g.vendor || 'Desconocido');
            const regimeDesc = sup ? (sup.defaultRegime || 'Sin Régimen') : '-';
            
            let creditMsg = '';
            if(creditInfo.totalAvailable > 0) {
                creditMsg = `<div style="font-size:0.75rem; color:green;">(Anticipos: -$${formatCurrency(creditInfo.totalAvailable)})</div>`;
            }

            state.proposalCache[cuit] = {
                ...g, sup: sup, calc: calcResult, netDebtToPay: netDebtToPay,
                mode: calcMode, selectedDate: selectedDate, adjustmentApplied: 0 
            };

            tbody.innerHTML += `
                <tr id="row_${cuit}" 
                    data-base-facturas="${g.totalBase}" 
                    data-hist-base="${histBaseForAttr}" 
                    data-hist-ret="${histRetForAttr}"
                    data-regime="${sup ? sup.defaultRegime : ''}"
                    data-condition="${sup ? sup.cond : ''}"
                    data-total-debt="${netDebtToPay}">
                    
                    <td style="text-align:center;"><input type="checkbox" class="chk-prop" value="${cuit}" onclick="updateBulkButton()"></td>
                    
                    <td>${supName}<br><small style="color:#666;">${cuit}</small></td>
                    <td>${regimeDesc}</td>
                    
                    <td style="text-align:right;">
                        $${formatCurrency(g.totalDebt)}
                        ${creditMsg}
                    </td>

                    <td style="text-align:center;">
                        ${hasAdj ? `<small class="${adjColor} font-weight-bold">${adjSign}$${formatCurrency(pendingAdj)}</small><br>` : ''}
                        <input type="checkbox" class="chk-adj-proposal" 
                               data-cuit="${cuit}" 
                               data-amount="${pendingAdj}"
                               ${hasAdj ? '' : 'disabled'}
                               onchange="window.recalcProposalRow('${cuit}')">
                    </td>

                    <td class="cell-base-display" style="text-align:right;">$${formatCurrency(g.totalBase)}</td>
                    
                    <td class="cell-ret-display" style="${retStyle} text-align:right;">
                        $${formatCurrency(calcResult.retentionAmount)}
                        ${noteText}
                    </td>
                    
                    <td class="cell-net-display" style="font-weight:bold; text-align:right; background:#e8f5e9;">
                        $${formatCurrency(netDebtToPay - calcResult.retentionAmount)}
                    </td>
                    
                    <td style="text-align:center;">
                        <button class="btn-sm btn-sec" onclick="viewProposalDetail('${cuit}')">👁️</button>
                    </td>
                </tr>
            `;
        }

    } catch(e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:red;">Error: ' + e.message + '</td></tr>';
    }
}

// --- SIMULADOR SPLIT ---
function simulateSplitRetention(invoices, historyMapAllMonths, regCode, condition) {
    const groups = {};
    invoices.forEach(inv => {
        const d = inv.date;
        if(!groups[d]) groups[d] = { base: 0, debt: 0 };
        const prop = (inv.total > 0) ? (inv.balance / inv.total) : 1;
        groups[d].base += (inv.taxBase * prop);
        groups[d].debt += inv.balance;
    });

    const sortedDates = Object.keys(groups).sort();
    const volatileAccum = JSON.parse(JSON.stringify(historyMapAllMonths)); 
    let totalRetGlobal = 0;
    const details = [];

    for (const date of sortedDates) {
        const g = groups[date];
        const parts = date.split('-'); 
        const mKey = `${parseInt(parts[0])}-${parseInt(parts[1])}`; 

        if(!volatileAccum[mKey]) volatileAccum[mKey] = { base: 0, ret: 0, ops: [] };
        const acc = volatileAccum[mKey];

        const res = calculateRetentionForProposal(g.base, acc.base, acc.ret, regCode, condition, acc.ops);
        totalRetGlobal += res.retentionAmount;
        
        acc.base += g.base;
        acc.ret += res.retentionAmount;

        details.push({
            date: date, base: g.base, totalBase: res.totalBase, mni: res.mni,
            taxableBase: res.taxableBase, rateText: res.rateText, retention: res.retentionAmount,
            accumBase: res.accumBase, accumRet: res.accumRet, prevOps: res.prevOps
        });
    }
    return { totalRet: totalRetGlobal, details: details };
}

// --- UTILIDADES UI (ACTUALIZADO PARA CONTAR OPs) ---
window.updateBulkButton = function() {
    const checkboxes = document.querySelectorAll('.chk-prop:checked');
    let totalOPs = 0;

    checkboxes.forEach(chk => {
        const cuit = chk.value;
        const data = state.proposalCache[cuit];
        if (data) {
            if (data.mode === 'invoice') {
                // Modo Split: 1 OP por cada fecha/factura distinta.
                // Usamos un Set de fechas para ser precisos (si hay 2 facturas mismo día, es 1 OP)
                const uniqueDates = new Set(data.invoices.map(i => i.date));
                totalOPs += uniqueDates.size;
            } else {
                // Modo Al Día: 1 OP por proveedor
                totalOPs += 1;
            }
        }
    });

    const btn = document.getElementById('btnBulkPay');
    if(checkboxes.length > 0) {
        btn.style.display = 'block';
        btn.innerText = `💸 Generar (${totalOPs}) Pagos Seleccionados`; // Texto corregido
    } else {
        btn.style.display = 'none';
    }
}

window.toggleSelectAllProposal = function(source) {
    document.querySelectorAll('.chk-prop:not(:disabled)').forEach(c => c.checked = source.checked);
    window.updateBulkButton();
}

// --- PROCESO DE PAGO MASIVO (CORREGIDO: CANCELAR & REGIME) ---
window.processBulkPayments = async function() {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden generar pagos desde la propuesta.', 'error');

    const selected = Array.from(document.querySelectorAll('.chk-prop:checked')).map(c => c.value);
    if(selected.length === 0) return;

    const sample = state.proposalCache[selected[0]];
    const modeDesc = (sample.mode === 'invoice') ? 'Por Fecha Factura (Múltiples OP)' : 'Al Día (1 OP)';
    const dateUsed = (sample.mode === 'today') ? formatDate(sample.selectedDate) : '(Según Factura)';

    // 1. CORRECCIÓN: CAPTURAR RESULTADO SWAL
    const result = await Swal.fire({
        title: `Generar Pagos`,
        html: `
            <div style="text-align:left; font-size:0.9rem;">
                <p><strong>Proveedores:</strong> ${selected.length}</p>
                <p><strong>Modo:</strong> ${modeDesc}</p>
                <p><strong>Fecha Pago:</strong> ${dateUsed}</p>
                <hr>
                <label>Próxima OP Sugerida:</label>
                <input id="bulkOp" type="number" class="swal2-input" placeholder="Autocalcular">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '🚀 Confirmar y Generar',
        cancelButtonText: 'Cancelar'
    });

    // 2. CORRECCIÓN: SI NO ESTÁ CONFIRMADO, SALIR
    if (!result.isConfirmed) return;

    Swal.fire({ title: 'Procesando...', html: 'Generando registros...', didOpen: () => Swal.showLoading() });

    try {
        const currentYear = parseInt(sample.selectedDate.split('-')[0], 10) || new Date().getFullYear();
        
        // --- NUEVA LÓGICA OP MASIVA ---
        const baseOpNum = currentYear * 1000000;
        let nextOp = baseOpNum + 1;
        
        const opSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').orderBy('opNumber', 'desc').limit(1).get();
        if(!opSnap.empty) {
            let lastOpNumber = opSnap.docs[0].data().opNumber || 0;
            if (lastOpNumber > 0 && lastOpNumber < 1000000) lastOpNumber += baseOpNum;
            const lastYearOp = Math.floor(lastOpNumber / 1000000);
            
            if (lastYearOp === currentYear) nextOp = lastOpNumber + 1;
            else if (lastYearOp < currentYear) nextOp = baseOpNum + 1;
            else {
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
        
        // Sobreescritura manual si puso algo en el input
        const manualOp = document.getElementById('bulkOp') ? document.getElementById('bulkOp').value : '';
        if(manualOp) nextOp = parseInt(manualOp);

        const baseRetNum = currentYear * 1000000;
        let nextRet = baseRetNum + 1;

        const retSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').orderBy('retNumber', 'desc').limit(1).get();
        if(!retSnap.empty) {
            let lastRetNumber = retSnap.docs[0].data().retNumber || 0;
            if (lastRetNumber > 0 && lastRetNumber < 1000000) lastRetNumber += 2026000000;
            
            const lastYear = Math.floor(lastRetNumber / 1000000);
            if (lastYear === currentYear) {
                nextRet = lastRetNumber + 1;
            } else if (lastYear < currentYear) {
                nextRet = baseRetNum + 1;
            } else {
                const yearSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments').get();
                let maxInYear = baseRetNum;
                yearSnap.forEach(d => {
                    let rn = d.data().retNumber || 0;
                    if (rn > 0 && rn < 1000000) rn += 2026000000;
                    if (rn && Math.floor(rn / 1000000) === currentYear && rn > maxInYear) maxInYear = rn;
                });
                nextRet = maxInYear + 1;
            }
        }

        let paymentQueue = [];

        for (const cuit of selected) {
            const data = state.proposalCache[cuit];
            if(!data) continue;

            const adjustmentApplied = data.adjustmentApplied || 0;

            if (data.mode === 'invoice') {
                const groups = {};
                data.invoices.forEach(inv => {
                    if(!groups[inv.date]) groups[inv.date] = { invoices: [], total: 0, base: 0 };
                    groups[inv.date].invoices.push(inv);
                    groups[inv.date].total += inv.balance;
                    const prop = (inv.total > 0) ? (inv.balance / inv.total) : 1;
                    groups[inv.date].base += (inv.taxBase * prop);
                });

                const detailsMap = {};
                if(data.calc.details) data.calc.details.forEach(d => detailsMap[d.date] = d);

                Object.keys(groups).forEach(date => {
                    const g = groups[date];
                    const det = detailsMap[date] || { retention: 0 };
                    paymentQueue.push({
                        cuit: cuit,
                        vendor: data.vendor,
                        sup: data.sup,
                        date: date, 
                        amount: g.total,
                        base: g.base,
                        retention: det.retention,
                        invoices: g.invoices,
                        audit: det,
                        adjustmentUsed: 0
                    });
                });

            } else {
                paymentQueue.push({
                    cuit: cuit,
                    vendor: data.vendor,
                    sup: data.sup,
                    date: data.selectedDate,
                    amount: data.totalDebt,
                    base: data.totalBase + adjustmentApplied, 
                    retention: data.calc.retentionAmount,
                    invoices: data.invoices,
                    audit: data.calc,
                    adjustmentUsed: adjustmentApplied 
                });
            }
        }

        paymentQueue.sort((a, b) => new Date(a.date) - new Date(b.date));

        const batch = db.batch();
        let processedCount = 0;
        const supplierRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');

        for (const p of paymentQueue) {
            const opNum = nextOp++;
            let retNum = 0;
            if (p.retention > 0) retNum = nextRet++;

            const payRef = db.collection('companies').doc(state.currentCompany.id).collection('payments').doc();
            
            const items = p.invoices.map(i => ({
                id: i.id, amount: i.balance, fullNum: i.fullNum||i.number, date: i.date,
                baseUsed: i.taxBase * ((i.total>0)?(i.balance/i.total):1)
            }));
            const sicore = getSicoreDataForBulk(items, p.date);

            const dParts = p.date.split('-');
            const mKey = `${parseInt(dParts[0])}-${parseInt(dParts[1])}`;

            // 3. CORRECCIÓN: BLINDAJE DE CAMPO REGIME
            const safeRegime = (p.sup && p.sup.defaultRegime) ? p.sup.defaultRegime : '';
            const safeCondition = (p.sup && p.sup.cond) ? p.sup.cond : '';

            batch.set(payRef, {
                status: 'active',
                opNumber: opNum,
                retNumber: retNum,
                date: new Date().toISOString(),
                paymentDate: p.date,
                monthKey: mKey,
                
                cuit: p.cuit,
                supplierName: p.vendor,
                regime: safeRegime, // USANDO VARIABLE SEGURA
                condition: safeCondition,
                
                baseUsed: p.base,
                retentionAmount: p.retention,
                paymentAmount: p.amount,
                netPaid: round2(p.amount - p.retention),
                
                adjustmentUsed: p.adjustmentUsed || 0,

                items: items,
                sicoreData: sicore,
                audit: { 
                    accumBase: (p.audit.accumBase || 0), 
                    accumRet: (p.audit.accumRet || 0),
                    prevOps: (p.audit.prevOps || '')
                },
                createdBy: state.currentUser.email
            });

            const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
            items.forEach(i => {
                batch.update(invRef.doc(i.id), { balance: 0, status: 'paid' });
            });

            if (p.sup && p.sup.id && Math.abs(p.adjustmentUsed) > 0.05) {
                batch.update(supplierRef.doc(p.sup.id), {
                    baseAdjustment: firebase.firestore.FieldValue.increment(-p.adjustmentUsed)
                });
            }

            processedCount++;
        }

        await batch.commit();
        
        Swal.fire('Éxito', `Se generaron ${processedCount} pagos.`, 'success');
        loadRetentionProposal(); 
        if(window.loadPaymentHistory) window.loadPaymentHistory();

    } catch(e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// --- CÁLCULO CORE ---
function calculateRetentionForProposal(baseToPay, accumBase, accumRet, regCode, conditionCode, prevOpsArray) {
    const regime = regimes.find(r => r.code === regCode);
    if (!regime) return { retentionAmount: 0 };

    const registeredCodes = ['1', '6', '7', '8', '10', '11', '12', '13', '14', '18', 'RI'];
    const isRegistered = registeredCodes.includes(String(conditionCode));

    const totalBaseCheck = round2(accumBase + baseToPay);
    
    let mni = 0;
    if (isRegistered || regCode === '112' || regCode === '113') {
        mni = regime.mni;
    }

    const taxableBase = Math.max(0, totalBaseCheck - mni);
    let taxAmount = 0;
    let rateText = "0%";

    if (isRegistered) {
        if (regime.isScale) {
            rateText = "Escala";
            const tableToUse = regime.useSpecialScale ? scaleTable119 : scaleTable;
            let row = tableToUse.find(r => taxableBase > r.from && taxableBase <= r.to);
            if(!row) row = tableToUse[tableToUse.length - 1];
            if(taxableBase > 0) {
                taxAmount = row.fixed + ((taxableBase - row.from) * (row.rate / 100));
            }
        } else {
            rateText = `${regime.rate}%`;
            taxAmount = taxableBase * (regime.rate / 100);
        }
    } else {
        rateText = `${regime.rateUnreg}% (NI)`;
        taxAmount = taxableBase * (regime.rateUnreg / 100);
    }

    taxAmount = round2(taxAmount);
    let retentionToApply = taxAmount - accumRet;
    
    const minArt29 = (regCode === '31' || regCode === '32') ? GLOBAL_CONFIG.minRetentionRent : GLOBAL_CONFIG.minRetentionAmount;
    
    if (retentionToApply < minArt29) retentionToApply = 0;

    return {
        retentionAmount: Math.max(0, retentionToApply),
        accumBase: accumBase,
        accumRet: accumRet,
        prevOps: (prevOpsArray && prevOpsArray.length > 0) ? prevOpsArray.join(', ') : '',
        mni: mni,
        taxTotal: taxAmount,
        min: minArt29,
        totalBase: totalBaseCheck,
        taxableBase: taxableBase,
        rateText: rateText
    };
}

// --- HELPERS Y EXPORTS ---
function getSicoreDataForBulk(items, payDate) {
    let type = '06'; 
    let numClean = ''; 
    let totalSum = items.reduce((sum, i) => sum + i.amount, 0);

    if (items.length > 0) {
        const refItem = items[0]; 
        const fullNum = (refItem.fullNum || "").toUpperCase();
        if(fullNum.includes('FC A')) type = '01';
        else if(fullNum.includes('FC B')) type = '06';
        else if(fullNum.includes('FC C')) type = '11';
        else if(fullNum.includes('FC M')) type = '51';
        else type = '06'; 
        numClean = fullNum.replace(/[^0-9]/g, '').substring(0,16);
    }
    return { voucherType: type, voucherDate: payDate, voucherNum: numClean, voucherAmount: round2(totalSum) };
}

// ... (Las funciones viewProposalDetail, toggleAllAdjustments, recalcProposalRow se mantienen igual, solo copia el archivo completo para estar seguro)
window.viewProposalDetail = function(cuit) {
    const data = state.proposalCache[cuit];
    if(!data) return;
    const container = document.getElementById('propDetailCalc');
    const title = document.getElementById('propDetailTitle');
    const list = document.getElementById('propDetailList'); 
    
    let regimeDisplay = "Sin Régimen Asignado";
    if (data.sup && data.sup.defaultRegime) {
        const r = regimes.find(x => x.code === data.sup.defaultRegime);
        regimeDisplay = r ? `<strong>${r.code}</strong> - ${r.desc}` : `Código: <strong>${data.sup.defaultRegime}</strong>`;
    }
    
    title.innerHTML = `${data.vendor}<div style="font-size: 0.85rem; color: #555; margin-top: 4px; font-weight: normal;">Régimen: ${regimeDisplay}</div>`;

    list.innerHTML = '';
    if(data.invoices && data.invoices.length > 0) {
        data.invoices.forEach(inv => {
            list.innerHTML += `<tr><td>${formatDate(inv.date)}</td><td>${inv.fullNum || inv.number}</td><td style="text-align:right;">$${formatCurrency(inv.balance)}</td></tr>`;
        });
    } else {
        list.innerHTML = `<tr><td colspan="3" style="text-align:center; color:#999;">Sin comprobantes</td></tr>`;
    }

    if (container) {
        if (data.mode === 'invoice' && data.calc.details) {
            let html = `<h4 style="margin:15px 0 5px 0; color:#1565c0; border-top:1px solid #ddd; padding-top:10px;">📊 Cálculo Cronológico (Día a Día)</h4>`;
            html += `<div class="table-container" style="max-height:250px; overflow-y:auto; border:1px solid #eee; border-radius:4px;"><table class="compact-table" style="width:100%; font-size:0.85rem;"><thead style="position:sticky; top:0; background:#e3f2fd; z-index:1;"><tr><th style="padding:4px;">Fecha</th><th style="text-align:right; padding:4px;">Base Acum</th><th style="text-align:right; padding:4px;">Base Imp</th><th style="text-align:center; padding:4px;">Tasa</th><th style="text-align:right; padding:4px;">Retención</th></tr></thead><tbody>`;
            data.calc.details.forEach(det => {
                 const color = det.retention > 0 ? 'color:#d32f2f; font-weight:bold;' : 'color:#999;';
                 html += `<tr><td style="padding:4px; border-bottom:1px solid #eee;">${formatDate(det.date)}</td><td style="text-align:right; padding:4px; border-bottom:1px solid #eee; color:#666;">$${formatCurrency(det.totalBase)}</td><td style="text-align:right; padding:4px; border-bottom:1px solid #eee;">$${formatCurrency(det.taxableBase)}</td><td style="text-align:center; padding:4px; border-bottom:1px solid #eee;">${det.rateText || '-'}</td><td style="text-align:right; padding:4px; border-bottom:1px solid #eee; ${color}">$${formatCurrency(det.retention)}</td></tr>`;
            });
            html += `</tbody></table></div>`;
            html += `<div style="display:flex; justify-content:flex-end; align-items:center; margin-top:10px; gap:10px;"><span style="font-size:0.9rem;">Total a Retener:</span><span style="font-size:1.2rem; font-weight:bold; color:#d32f2f; background:#ffebee; padding:2px 8px; border-radius:4px;">$${formatCurrency(data.calc.retentionAmount)}</span></div>`;
            container.innerHTML = html;
        } else {
            const calc = data.calc;
            const rateInfo = calc.rateText || "Variable";
            let baseLabel = "Base Nueva (Facturas)";
            if (data.adjustmentApplied && data.adjustmentApplied !== 0) baseLabel = `Base Nueva <span style="font-size:0.8em; color:${data.adjustmentApplied>0?'red':'green'}">(${data.adjustmentApplied>0?'+':''}${formatCurrency(data.adjustmentApplied)} aj)</span>`;

            container.innerHTML = `<div style="background:#f9f9f9; padding:10px; border-radius:6px; border:1px solid #eee; margin-top:10px;"><div class="sim-grid" style="display:grid; grid-template-columns: 1fr 1fr; gap:10px; font-size:0.9rem;"><div class="sim-item" style="border-bottom:1px dashed #ccc; padding-bottom:5px;"><span style="color:#666; display:block;">Base Acum. (Mes)</span><strong>$${formatCurrency(calc.accumBase)}</strong></div><div class="sim-item" style="border-bottom:1px dashed #ccc; padding-bottom:5px;"><span style="color:#666; display:block;">+ ${baseLabel}</span><strong>$${formatCurrency(data.totalBase + (data.adjustmentApplied||0) - calc.accumBase)}</strong> </div><div class="sim-item"><span style="color:#666; display:block;">= Base Total</span><strong>$${formatCurrency(calc.totalBase)}</strong></div><div class="sim-item"><span style="color:#d32f2f; display:block;">- MNI (No Imp.)</span><strong style="color:#d32f2f;">$${formatCurrency(calc.mni)}</strong></div><div class="sim-item" style="grid-column:span 2; background:white; padding:5px; border:1px solid #eee;"><span style="color:#666;">Base Sujeta a Impuesto:</span><strong style="float:right;">$${formatCurrency(calc.taxableBase)}</strong></div><div class="sim-item" style="display:flex; flex-direction:column; justify-content:center;"><span style="color:#666;">Alícuota / Escala</span><strong style="color:#1565c0; font-size:1.1rem;">${rateInfo}</strong></div><div class="sim-item" style="background:#e8f5e9; padding:8px; border-radius:4px; text-align:center; border:1px solid #c8e6c9;"><span style="color:#2e7d32; display:block; font-size:0.8rem;">RETENCIÓN A PAGAR</span><strong style="color:#2e7d32; font-size:1.3rem;">$${formatCurrency(calc.retentionAmount)}</strong></div></div>${calc.accumRet > 0 ? `<div style="text-align:right; font-size:0.8rem; color:#888; margin-top:5px;">(Se descontaron $${formatCurrency(calc.accumRet)} de retenciones previas)</div>` : ''}</div>`;
        }
    }
    window.openModal('modalProposalDetail');
}

window.toggleAllAdjustments = function(source) {
    const checkboxes = document.querySelectorAll('.chk-adj-proposal');
    checkboxes.forEach(chk => {
        if(!chk.disabled) {
            chk.checked = source.checked;
            const cuit = chk.dataset.cuit;
            window.recalcProposalRow(cuit);
        }
    });
}

window.recalcProposalRow = function(cuit) {
    const row = document.getElementById(`row_${cuit}`);
    if(!row) return;
    const baseFacturas = parseFloat(row.dataset.baseFacturas) || 0;
    const histBase = parseFloat(row.dataset.histBase) || 0;
    const histRet = parseFloat(row.dataset.histRet) || 0;
    const regCode = row.dataset.regime;
    const condition = row.dataset.condition;
    const totalDebt = parseFloat(row.dataset.totalDebt);
    
    const chkAdj = row.querySelector('.chk-adj-proposal');
    let adjustment = 0;
    if (chkAdj && chkAdj.checked) adjustment = parseFloat(chkAdj.dataset.amount) || 0;

    const baseToCalc = baseFacturas + adjustment;
    const calc = calculateRetentionForProposal(baseToCalc, histBase, histRet, regCode, condition);
    
    const cellBase = row.querySelector('.cell-base-display');
    if(cellBase) {
        cellBase.innerHTML = `$${formatCurrency(baseToCalc)}`;
        if(adjustment !== 0) {
            const color = adjustment > 0 ? 'text-danger' : 'text-success';
            const sign = adjustment > 0 ? '+' : '';
            cellBase.innerHTML += `<br><small class="${color}">(${sign}${formatCurrency(adjustment)})</small>`;
        }
    }

    const cellRet = row.querySelector('.cell-ret-display');
    if(cellRet) {
        const style = calc.retentionAmount > 0 ? "color:#d32f2f; font-weight:bold;" : "color:#ccc;";
        cellRet.innerHTML = `$${formatCurrency(calc.retentionAmount)}`;
        cellRet.style.cssText = style + " text-align:right;";
    }

    const cellNet = row.querySelector('.cell-net-display');
    if(cellNet) {
        const net = Math.max(0, totalDebt - calc.retentionAmount); 
        cellNet.innerHTML = `$${formatCurrency(net)}`;
    }

    if(state.proposalCache && state.proposalCache[cuit]) {
        state.proposalCache[cuit].calc = calc;
        state.proposalCache[cuit].adjustmentApplied = adjustment; 
    }
}
