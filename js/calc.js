import { db } from './firebase-config.js';
import { state } from './state.js';
import { round2, formatCurrency, formatDate } from './utils.js';
import { INITIAL_HISTORY } from './config.js';

// --- LÓGICA DEL DESPLEGABLE PERSONALIZADO ---

window.toggleCalcDropdown = function () {
    const opts = document.getElementById('calcSupOptions');
    // Si no está cargada la lista, intentamos cargarla
    if (document.getElementById('calcSupList').children.length === 0) {
        window.loadCalcSuppliers();
    }

    // Alternar clase open y display
    if (opts.style.display === 'block') {
        opts.style.display = 'none';
        opts.classList.remove('open');
    } else {
        opts.style.display = 'block';
        opts.classList.add('open');
        // Poner foco en el buscador para escribir rápido
        setTimeout(() => {
            const searchInput = document.getElementById('calcSupSearch');
            if (searchInput) searchInput.focus();
        }, 100);
    }
}

// CERRAR EL DROPDOWN SI HAGO CLICK AFUERA (LÓGICA CORREGIDA)
window.addEventListener('click', function (e) {
    const opts = document.getElementById('calcSupOptions');
    if (!opts) return;

    // Buscamos el wrapper ESPECÍFICO de este dropdown (subiendo en el DOM desde las opciones)
    const wrapper = opts.closest('.custom-select-wrapper');

    // Si existe el wrapper y el click NO fue dentro de él
    if (wrapper && !wrapper.contains(e.target)) {
        if (opts.style.display === 'block') {
            opts.style.display = 'none';
            opts.classList.remove('open');
        }
    }
});

window.loadCalcSuppliers = async function () {
    if (!state.currentCompany) return;
    const listDiv = document.getElementById('calcSupList');
    listDiv.innerHTML = '<div style="padding:10px;">Cargando...</div>';

    // Usamos caché para no leer Firebase cada vez que abris el menú
    if (!state.suppliersCache || state.suppliersCache.length === 0) {
        try {
            const snap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').get();
            state.suppliersCache = [];
            snap.forEach(doc => {
                const d = doc.data();
                d.id = doc.id; // Agregamos ID para consistencia
                state.suppliersCache.push(d);
            });
            state.suppliersCache.sort((a, b) => a.name.localeCompare(b.name));
        } catch (e) {
            console.error(e);
            listDiv.innerHTML = '<div style="padding:10px; color:red;">Error de conexión</div>';
            return;
        }
    }
    window.renderCalcSupList(state.suppliersCache);
}

window.renderCalcSupList = function (list) {
    const listDiv = document.getElementById('calcSupList');
    listDiv.innerHTML = '';

    if (!list || list.length === 0) {
        listDiv.innerHTML = '<div style="padding:10px;">Sin resultados</div>';
        return;
    }

    list.forEach(sup => {
        const div = document.createElement('div');
        div.className = 'custom-option';
        div.innerText = sup.name;
        // Al hacer click, seleccionamos
        div.onclick = () => window.selectCalcSupplier(sup.cuit, sup.name);
        listDiv.appendChild(div);
    });
}

window.filterCalcDropdown = function () {
    const input = document.getElementById('calcSupSearch');
    if (!input) return;
    const txt = input.value.toLowerCase();

    if (!state.suppliersCache) return;

    const filtered = state.suppliersCache.filter(s =>
        s.name.toLowerCase().includes(txt) || s.cuit.includes(txt)
    );
    window.renderCalcSupList(filtered);
}

window.selectCalcSupplier = function (cuit, name) {
    // 1. Asignar valores a los inputs ocultos y visibles
    document.getElementById('calcSupplier').value = cuit;
    const trigger = document.getElementById('calcSupTrigger');
    if (trigger) trigger.innerText = name;

    // 2. Ocultar el dropdown
    const opts = document.getElementById('calcSupOptions');
    if (opts) {
        opts.style.display = 'none';
        opts.classList.remove('open');
    }

    // 3. Disparar la carga de datos
    window.loadPendingForSupplier();
}

// ----------------------------------------------------------------------
// FUNCIÓN PRINCIPAL DE CARGA DE DATOS (FACTURAS + CREDITOS)
// ----------------------------------------------------------------------
// --- REEMPLAZA TU FUNCIÓN loadPendingForSupplier ACTUAL POR ESTA ---
window.loadPendingForSupplier = async function () {
    const cuit = document.getElementById('calcSupplier').value;
    const statusDisplay = document.getElementById('supplierStatusDisplay');
    if (statusDisplay) statusDisplay.innerText = '';

    state.currentCalculation = null;

    // UI RESET
    const creditsPanel = document.getElementById('creditsPanel');
    if (creditsPanel) creditsPanel.style.display = 'none';
    const tbodyCred = document.querySelector('#creditsTable tbody');
    if (tbodyCred) tbodyCred.innerHTML = '';
    const advanceSection = document.getElementById('advancePaymentSection');
    if (advanceSection) advanceSection.style.display = 'none';
    const advInput = document.getElementById('advAmount');
    if (advInput) advInput.value = '';
    const advBaseInput = document.getElementById('advBase');
    if (advBaseInput) advBaseInput.value = '';
    const preview = document.getElementById('calcPreview');
    if (preview) preview.style.display = 'none';

    // Eliminar contenedor de ajuste si existía de antes
    const oldAdj = document.getElementById('baseAdjustmentUI');
    if (oldAdj) oldAdj.remove();

    if (!cuit) return;

    // 1. OBTENER PROVEEDOR (Con actualización en tiempo real)
    let sup = state.suppliersCache.find(s => s.cuit === cuit);

    // --- REFRESCAR DATOS (IMPORTANTE) ---
    try {
        const supSnap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers')
            .where('cuit', '==', cuit).limit(1).get();

        if (!supSnap.empty) {
            const freshData = supSnap.docs[0].data();
            freshData.id = supSnap.docs[0].id;

            if (sup) {
                sup.baseAdjustment = freshData.baseAdjustment || 0;
                sup.name = freshData.name;
                sup.cond = freshData.cond;
                sup.defaultRegime = freshData.defaultRegime;
                sup.id = freshData.id;
            } else {
                sup = freshData;
                state.suppliersCache.push(sup);
            }
        }
    } catch (e) { console.log("No se pudo refrescar proveedor", e); }
    // -------------------------------------

    if (sup) {
        let info = `${sup.name}`;
        if (sup.cond) info += ` (${sup.cond})`;

        if (sup.defaultRegime) {
            info += ` - Régimen Default: ${sup.defaultRegime}`;
            const regSelect = document.getElementById('calcRegime');
            if (regSelect) regSelect.value = sup.defaultRegime;
            const msgPreload = document.getElementById('msgRegimePreloaded');
            if (msgPreload) msgPreload.style.display = 'block';
        } else {
            const msgPreload = document.getElementById('msgRegimePreloaded');
            if (msgPreload) msgPreload.style.display = 'none';
        }
        if (statusDisplay) statusDisplay.innerText = info;

        // --- VISUALIZAR AJUSTE DE BASE ---
        const pendingAdj = parseFloat(sup.baseAdjustment) || 0;

        if (Math.abs(pendingAdj) > 0.05) {
            let adjContainer = document.createElement('div');
            adjContainer.id = 'baseAdjustmentUI';
            adjContainer.style.marginTop = '5px';
            adjContainer.style.marginBottom = '10px';
            adjContainer.style.padding = '8px';
            adjContainer.style.borderRadius = '4px';

            const color = pendingAdj > 0 ? '#e65100' : '#2e7d32';
            const label = pendingAdj > 0 ? 'Ajuste positivo (Base no tributada)' : 'Ajuste negativo (Exceso de base)';

            adjContainer.style.backgroundColor = pendingAdj > 0 ? '#fff3e0' : '#e8f5e9';
            adjContainer.style.border = `1px solid ${color}`;

            // AGREGADO: Botón de "Descartar" a la derecha
            // AGREGADO: Botones múltiples de descarte
            adjContainer.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                    <div>
                        <label style="color:${color}; font-weight:bold; cursor:pointer; display:flex; align-items:center; gap:5px;">
                            <input type="checkbox" id="chkApplyAdj" value="${pendingAdj}" onchange="performCalculation(true)"> 
                            Aplicar ${label}: $${formatCurrency(Math.abs(pendingAdj))}
                        </label>
                        <small style="color:#666; display:block; margin-top:2px;">Diferencia de compensaciones anteriores.</small>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:5px; align-items:flex-end; margin-left:10px;">
                        <button type="button" onclick="openCtaCteBases('${sup.cuit}', '${sup.name.replace(/'/g, "\\'")}')" style="border:1px solid #1565c0; background:white; color:#1565c0; border-radius:4px; padding:2px 8px; font-size:0.75rem; cursor:pointer; width:100%;" title="Ver Cuenta Corriente de Bases">
                            🔍 Ver Detalle
                        </button>
                        <div style="display:flex; gap:5px;">
                            <button type="button" onclick="hideBaseAdjustmentUI()" style="border:1px solid #999; background:white; color:#555; border-radius:4px; padding:2px 8px; font-size:0.75rem; cursor:pointer;" title="Ocultar solo por este pago (Aparecerá la próxima vez)">
                                👁️ Ocultar en este pago
                            </button>
                            <button type="button" onclick="permanentDismissBaseAdjustment('${sup.id}', ${pendingAdj})" style="border:1px solid #d32f2f; background:#ffebee; color:#d32f2f; border-radius:4px; padding:2px 8px; font-size:0.75rem; cursor:pointer;" title="Eliminar para siempre y registrar en Cta Cte">
                                ✖ Descartar para siempre
                            </button>
                        </div>
                    </div>
                </div>
            `;

            const dateInput = document.getElementById('calcPayDate');
            if (dateInput && dateInput.parentElement && dateInput.parentElement.parentElement) {
                dateInput.parentElement.parentElement.after(adjContainer);
            }
        }
    }

    // 2. CARGAR CREDITOS (Solo info visual)
    try {
        const paySnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('cuit', '==', cuit)
            .get();

        const credits = [];
        paySnap.forEach(d => {
            const p = d.data();
            const saldo = parseFloat(p.availableBalance) || 0;
            if (p.status === 'active' && saldo > 0.05) {
                credits.push({ id: d.id, ...p, availableBalance: saldo });
            }
        });

        if (credits.length > 0 && tbodyCred) {
            credits.forEach(c => {
                tbodyCred.innerHTML += `
                    <tr>
                        <td style="text-align:center; color:#1565c0; font-size:1.2rem;">ℹ️</td>
                        <td>${formatDate(c.paymentDate)}</td>
                        <td>OP #${c.opNumber}</td>
                        <td style="text-align:right; font-weight:bold; color:green;">$${formatCurrency(c.availableBalance)}</td>
                    </tr>
                `;
            });
            if (creditsPanel) {
                creditsPanel.style.display = 'block';
                let hint = document.getElementById('creditHintMsg');
                if (!hint) {
                    hint = document.createElement('div');
                    hint.id = 'creditHintMsg';
                    hint.style.fontSize = '0.8rem';
                    hint.style.color = '#555';
                    hint.style.marginTop = '5px';
                    hint.style.fontStyle = 'italic';
                    hint.innerHTML = '💡 <b>Nota:</b> Tiene saldo a favor. Para <u>compensar</u> hágalo desde la pestaña <b>Facturas</b>.';
                    creditsPanel.appendChild(hint);
                }
            }
        }
    } catch (e) { console.error("Error cargando créditos:", e); }

    // 3. CARGAR FACTURAS PENDIENTES
    const tbody = document.getElementById('tblCalcInvoices').querySelector('tbody');
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Buscando facturas...</td></tr>';

    try {
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('invoices')
            .where('cuit', '==', cuit)
            .where('status', 'in', ['pending', 'partial'])
            .get();

        const invoices = [];
        snap.forEach(d => {
            const inv = d.data();
            inv.id = d.id;
            invoices.push(inv);
        });
        invoices.sort((a, b) => new Date(a.date) - new Date(b.date));

        tbody.innerHTML = '';
        if (advanceSection) advanceSection.style.display = 'block';

        if (invoices.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; font-style:italic;">No hay deuda pendiente.</td></tr>';
        } else {
            invoices.forEach(inv => {
                const safeBalance = parseFloat(inv.balance) || 0;
                const safeTotal = parseFloat(inv.total) || 1; // Para evitar división por cero
                const safeBase = parseFloat(inv.taxBase) || 0;

                // Cálculo de base residual (Proporción del saldo restante)
                let trueProp = 1;
                if (safeTotal !== 0) trueProp = safeBalance / safeTotal;
                const residualBase = safeBase * trueProp;
                
                let rowClass = ''; // Agregamos esto para evitar el error de variable indefinida

                tbody.innerHTML += `
                <tr style="${rowClass}">
                    <td style="text-align:center;">
                        <input type="checkbox" class="chk-pay" value="${inv.id}" data-base="${inv.taxBase}" data-total="${inv.total}" onchange="calculateSelectionTotal()">
                    </td>
                    <td>${formatDate(inv.date)}</td>
                    <td>${inv.fullNum || inv.number}</td>
                    <td style="text-align:right;">$${formatCurrency(inv.taxBase)}</td>
                    <td style="text-align:right;">$${formatCurrency(residualBase)}</td>
                    <td style="text-align:right;">$${formatCurrency(inv.total)}</td>
                    <td style="text-align:right;">$${formatCurrency(inv.balance)}</td>
                    <td style="text-align:center;">
                        <input type="number" id="pay_${inv.id}" class="calc-pay-input" data-id="${inv.id}" 
                               value="${inv.balance}" max="${inv.balance}" step="0.01" 
                               style="width:90px; text-align:right; margin:0;"
                               onchange="calculateSelectionTotal()">
                    </td>
                </tr>`;
      
            });
        }
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:red;">Error cargando facturas.</td></tr>';
    }
}

// ----------------------------------------------------------------------
// LÓGICA DE SELECCIÓN Y TOTALIZADORES
// ----------------------------------------------------------------------

window.toggleAllCalc = function (source) {
    document.querySelectorAll('.chk-pay').forEach(c => c.checked = source.checked);
    window.calculateSelectionTotal();
}

// Wrapper simple
window.calculateSelectionTotal = function () {
    // Habilitar siempre inputs de anticipo si no hay facturas seleccionadas
    const checkboxes = document.querySelectorAll('.chk-pay:checked');
    const inpAdv = document.getElementById('advAmount');
    const inpBase = document.getElementById('advBase');

    if (checkboxes.length > 0) {
        // Si selecciono facturas, deshabilito carga manual de anticipo para evitar doble imputación
        if (inpAdv) { inpAdv.value = ''; inpAdv.disabled = true; }
        if (inpBase) { inpBase.value = ''; inpBase.disabled = true; }
    } else {
        if (inpAdv) inpAdv.disabled = false;
        if (inpBase) inpBase.disabled = false;
    }

    // Aseguramos que el botón de confirmación sea el normal
    const btnMain = document.querySelector('#calcPreview .btn-primary');
    if (btnMain) {
        btnMain.innerText = "✅ Confirmar Pago";
        btnMain.onclick = window.confirmPayment;
    }
    const triggerComp = document.getElementById('btnCompensateTrigger');
    if (triggerComp) triggerComp.style.display = 'none';

    window.performCalculation(true);

    // NUEVO: Llamar al cuadrito flotante
    if (typeof window.updateCalcSummary === 'function') {
        window.updateCalcSummary();
    }
}

// ----------------------------------------------------------------------
// CÁLCULO CORE (IMPUESTOS)
// ----------------------------------------------------------------------

// Helper para obtener configuración histórica
function getConfigForDate(dateStr) {
    const targetDate = dateStr ? dateStr : new Date().toISOString().split('T')[0];
    let fullHistory = [...(state.fiscalHistory || []), ...INITIAL_HISTORY];
    fullHistory.sort((a, b) => new Date(b.validFrom) - new Date(a.validFrom));
    const activeConfig = fullHistory.find(cfg => targetDate >= cfg.validFrom);
    return activeConfig || INITIAL_HISTORY[0];
}

// --- REEMPLAZA TU FUNCIÓN performCalculation ACTUAL POR ESTA ---
window.performCalculation = async function (isPreview = true) {
    if (!state.currentCompany) return;
    state.currentCalculation = null;

    const regSelect = document.getElementById('calcRegime');
    const cuitInput = document.getElementById('calcSupplier');
    const payDateInput = document.getElementById('calcPayDate');

    if (!regSelect || !cuitInput || !payDateInput) return;

    const regCode = regSelect.value;
    const cuit = cuitInput.value;
    const payDate = payDateInput.value;
    const previewDiv = document.getElementById('calcPreview');

    if (!regCode || !cuit || !payDate) {
        if (previewDiv) previewDiv.style.display = 'none';
        if (!payDate && cuit) Swal.fire('Atención', 'Debe seleccionar una fecha de pago.', 'warning');
        return;
    }

    const fiscalConfig = getConfigForDate(payDate);
    const currentRegimes = fiscalConfig.regimes;
    const currentGlobal = fiscalConfig.globalConfig;
    const currentScale = fiscalConfig.scaleTable;
    const currentScale119 = fiscalConfig.scaleTable119 || fiscalConfig.scaleTable;

    let paymentTotal = 0;
    let baseTotal = 0;
    const itemsToPay = [];
    let isAdvance = false;

    // 1. REVISAR FACTURAS
    const checkboxes = document.querySelectorAll('.chk-pay:checked');
    if (checkboxes.length > 0) {
        checkboxes.forEach(chk => {
            const id = chk.value;
            const inputAmount = document.getElementById(`pay_${id}`);
            const amountToPay = inputAmount ? (parseFloat(inputAmount.value) || 0) : 0;
            const originalBase = parseFloat(chk.dataset.base) || 0;
            const originalTotal = parseFloat(chk.dataset.total) || 0;

            let trueProp = 1;
            if (originalTotal !== 0) trueProp = amountToPay / originalTotal;

            const baseUsed = originalBase * trueProp;
            baseTotal += baseUsed;
            paymentTotal += amountToPay;

            const row = chk.closest('tr');
            const fullNum = row ? row.cells[2].innerText : '---';

            itemsToPay.push({
                id: id,
                amount: amountToPay,
                baseUsed: baseUsed,
                fullNum: fullNum,
                total: originalTotal
            });
        });
    } else {
        // 2. MODO ANTICIPO
        const advInput = document.getElementById('advAmount');
        const advBaseInput = document.getElementById('advBase');
        const advAmount = advInput ? (parseFloat(advInput.value) || 0) : 0;
        const advBase = advBaseInput ? (parseFloat(advBaseInput.value) || 0) : 0;

        if (advAmount > 0) {
            isAdvance = true;
            paymentTotal = advAmount;
            baseTotal = advBase; // <-- CORRECCIÓN: Toma estrictamente el valor cargado (incluso si es 0 o vacío)
        } else {
            if (previewDiv) previewDiv.style.display = 'none';
            return;
        }
    }

    // --- APLICAR AJUSTE DE BASE SI ESTÁ TILDADO ---
    const chkAdj = document.getElementById('chkApplyAdj');
    let adjustmentApplied = 0;

    if (chkAdj && chkAdj.checked) {
        adjustmentApplied = parseFloat(chkAdj.value) || 0;
        baseTotal += adjustmentApplied;
    }

    baseTotal = round2(baseTotal);
    paymentTotal = round2(paymentTotal);

    // --- LÓGICA DE HISTORIAL (ACUMULADO MENSUAL) ---
    // CORRECCIÓN 1: Extraemos mes y año directamente del texto, sin usar la hora UTC
    let monthKey;
    if (payDate) {
        const parts = payDate.split('-');
        monthKey = `${parts[0]}-${parseInt(parts[1], 10)}`;
    } else {
        const d = new Date();
        monthKey = `${d.getFullYear()}-${d.getMonth() + 1}`;
    }

    let accumulatedBase = 0;
    let accumulatedRet = 0;
    let opsWithRet = []; // Matriz para guardar los números de OP

    try {
        const histSnap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('cuit', '==', cuit)
            .get();

        histSnap.forEach(doc => {
            const p = doc.data();
            if (p.status !== 'deleted' && p.monthKey === monthKey && String(p.regime) === String(regCode)) {
                let thisBase = 0;
                if (p.baseUsed !== undefined) thisBase = parseFloat(p.baseUsed);
                else if (p.isAdvance) thisBase = parseFloat(p.paymentAmount);

                accumulatedBase += (thisBase || 0);

                const retAmt = parseFloat(p.retentionAmount) || 0;
                accumulatedRet += retAmt;

                // Si este pago anterior tuvo retención, guardamos su número de OP
                if (retAmt > 0 && p.opNumber) {
                    opsWithRet.push(`OP ${p.opNumber}`);
                }
            }
        });
    } catch (e) { console.error("Error leyendo historial acumulado", e); }

    const regime = currentRegimes.find(r => r.code === regCode);
    const sup = state.suppliersCache.find(s => s.cuit === cuit);

    if (!regime) return;

    const registeredCodes = ['1', '6', '7', '8', '10', '11', '12', '13', '14', '18', 'RI'];
    const supCond = sup ? String(sup.cond) : '1';
    const isRegistered = registeredCodes.includes(supCond);

    const totalBaseCheck = accumulatedBase + baseTotal;

    let mni = 0;
    if (isRegistered || regCode === '112' || regCode === '113') mni = regime.mni;

    const taxableBase = Math.max(0, totalBaseCheck - mni);
    let taxAmount = 0;
    let mathLog = "";

    if (isRegistered) {
        if (regime.isScale) {
            const tableToUse = regime.useSpecialScale ? currentScale119 : currentScale;
            let row = tableToUse.find(r => taxableBase > r.from && taxableBase <= r.to);
            if (!row) row = tableToUse[tableToUse.length - 1];

            if (taxableBase > 0) {
                taxAmount = row.fixed + ((taxableBase - row.from) * (row.rate / 100));
                mathLog = `Escala: Fijo $${row.fixed} + ${row.rate}% s/ excedente`;
            }
        } else {
            taxAmount = taxableBase * (regime.rate / 100);
            mathLog = `${regime.rate}% sobre (Base Acum. - MNI)`;
        }
    } else {
        taxAmount = taxableBase * (regime.rateUnreg / 100);
        mathLog = `Tasa No Insc. ${regime.rateUnreg}% directo`;
    }

    taxAmount = round2(taxAmount);

    let retentionToApply = taxAmount - accumulatedRet;
    const minArt29 = (regCode === '31' || regCode === '32') ? currentGlobal.minRetentionRent : currentGlobal.minRetentionAmount;
    let finalRetention = 0;
    let art29Msg = false;

    if (retentionToApply >= minArt29) {
        finalRetention = retentionToApply;
    } else {
        finalRetention = 0;
        art29Msg = true;
    }

    // Guardamos estado
    state.currentCalculation = {
        cuit: cuit,
        supplierName: sup ? sup.name : 'Desconocido',
        supplierId: sup ? sup.id : null,
        // CORRECCIÓN 3: Guardamos la fecha exacta sin procesarla por UTC
        paymentDate: payDate,
        monthKey: monthKey,
        regime: regCode,
        regimeDesc: regime.desc,
        condition: supCond,

        items: itemsToPay,
        isAdvance: isAdvance,

        baseUsed: baseTotal,
        adjustmentApplied: adjustmentApplied,

        accumulatedBase: accumulatedBase,
        totalBaseCheck: totalBaseCheck,
        mni: mni,
        taxAmount: taxAmount,
        accumulatedRet: accumulatedRet,
        prevOps: (typeof opsWithRet !== 'undefined' && opsWithRet.length > 0) ? opsWithRet.join(', ') : '',

        retentionAmount: finalRetention,
        paymentAmount: paymentTotal,
        netToPay: round2(paymentTotal - finalRetention),

        appliedRegulation: fiscalConfig.regulation
    };

    if (previewDiv) {
        previewDiv.style.display = 'block';

        const elBaseTotal = document.getElementById('simBaseTotal');
        const elMNI = document.getElementById('simMNI');
        const elBaseNet = document.getElementById('simBaseNet');
        const elRate = document.getElementById('simRate');
        const elPrev = document.getElementById('simPrev');
        const elPrevOps = document.getElementById('simPrevOps');
        const elMath = document.getElementById('simMathDetail');
        const elTax = document.getElementById('simTax');
        const elMin = document.getElementById('simMin');
        const elRet = document.getElementById('simRet');
        const elArt29 = document.getElementById('simArt29Msg');
        const elNet = document.getElementById('simNet');
        const elGrossFinal = document.getElementById('simGrossFinal');
        const elRetFinal = document.getElementById('simRetFinal');

        let baseLog = `$${formatCurrency(totalBaseCheck)}`;
        if (adjustmentApplied !== 0) {
            baseLog += ` <span style="font-size:0.7em; color:${adjustmentApplied > 0 ? 'red' : 'green'}">(${adjustmentApplied > 0 ? '+' : ''}${formatCurrency(adjustmentApplied)} aj)</span>`;
        }
        if (elBaseTotal) elBaseTotal.innerHTML = baseLog;

        if (elMNI) elMNI.innerText = `-$${formatCurrency(mni)}`;
        if (elBaseNet) elBaseNet.innerText = `$${formatCurrency(taxableBase)}`;

        let rateText = isRegistered ? (regime.isScale ? 'Escala' : `${regime.rate}%`) : `${regime.rateUnreg}% (No Insc)`;
        if (elRate) elRate.innerText = rateText;
        if (elPrev) elPrev.innerText = `-$${formatCurrency(accumulatedRet)}`;
        if (elPrevOps) {
            elPrevOps.innerText = opsWithRet.length > 0 ? `(${opsWithRet.join(', ')})` : '';
        }
        if (elMath) elMath.innerHTML = `<strong>Normativa: ${fiscalConfig.regulation}</strong><br>${mathLog}`;

        if (elTax) elTax.innerText = `$${formatCurrency(taxAmount)}`;
        if (elMin) elMin.innerText = `$${formatCurrency(minArt29)}`;
        if (elRet) elRet.innerText = `$${formatCurrency(finalRetention)}`;

        if (elArt29) {
            elArt29.style.display = art29Msg ? 'inline-block' : 'none';
            if (art29Msg && retentionToApply < 0) elArt29.innerText = "Cubierto por anticipos";
            else elArt29.innerText = "No supera mínimo";
        }

        const netValue = paymentTotal - finalRetention;
        if (elNet) elNet.innerText = `$${formatCurrency(netValue)}`;
        if (elGrossFinal) elGrossFinal.innerText = `$${formatCurrency(paymentTotal)}`;
        if (elRetFinal) elRetFinal.innerText = `-$${formatCurrency(finalRetention)}`;

        const btnMain = document.querySelector('#calcPreview .btn-primary');
        if (btnMain) {
            btnMain.innerText = "✅ Confirmar Pago";
            btnMain.onclick = window.confirmPayment;
        }
    }
}

// --- NUEVOS BOTONES DE DESCARTE DE BASE ---
window.hideBaseAdjustmentUI = function () {
    const ui = document.getElementById('baseAdjustmentUI');
    if (ui) ui.style.display = 'none';
    const chk = document.getElementById('chkApplyAdj');
    if (chk) chk.checked = false; // Nos aseguramos de destildarlo
    window.performCalculation(true);
}

window.permanentDismissBaseAdjustment = async function (supplierId, amount) {
    if (!confirm("¿Está seguro de DESCARTAR para siempre este ajuste?\n\nSe dejará en cero y se registrará un movimiento compensatorio en la Cuenta Corriente de Bases para mantener la auditoría.")) return;

    try {
        const batch = db.batch();
        
        // 1. Poner en 0 en el proveedor
        const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers').doc(supplierId);
        batch.update(supRef, { baseAdjustment: 0 });

        // 2. Registrar el descarte en el historial (Nueva tabla)
        const discardRef = db.collection('companies').doc(state.currentCompany.id).collection('baseDiscards').doc();
        const cuit = document.getElementById('calcSupplier').value;
        batch.set(discardRef, {
            cuit: cuit,
            amount: amount,
            date: new Date().toISOString()
        });

        await batch.commit();

        // Actualizamos en memoria local
        const s = state.suppliersCache.find(x => x.id === supplierId);
        if (s) s.baseAdjustment = 0;

        // Ocultamos y recalculamos
        window.hideBaseAdjustmentUI();
        
        Swal.fire('Descartado', 'El ajuste ha sido eliminado y registrado en la cuenta corriente de bases.', 'success');

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo descartar: ' + e.message, 'error');
    }
}


// =====================================================================
// --- NUEVO: RESUMEN FLOTANTE DE RETENCIÓN MANUAL ---
// =====================================================================

window.summaryCalcWidgetState = window.summaryCalcWidgetState || {
    closed: false,
    minimized: false
};

window.updateCalcSummary = function () {
    const checkboxes = document.querySelectorAll('.chk-pay:checked');

    if (checkboxes.length === 0) {
        window.summaryCalcWidgetState.closed = false;
    }

    let sumTotal = 0;
    let sumBase = 0;

    checkboxes.forEach(chk => {
        const id = chk.value;
        const inputAmount = document.getElementById(`pay_${id}`);
        const amountToPay = inputAmount ? (parseFloat(inputAmount.value) || 0) : 0;
        const originalBase = parseFloat(chk.dataset.base) || 0;
        const originalTotal = parseFloat(chk.dataset.total) || 1;

        let trueProp = 1;
        if (originalTotal !== 0) trueProp = amountToPay / originalTotal;

        sumBase += originalBase * trueProp;
        sumTotal += amountToPay;
    });

    let summaryBox = document.getElementById('calc-selection-summary');
    if (!summaryBox) {
        summaryBox = document.createElement('div');
        summaryBox.id = 'calc-selection-summary';

        summaryBox.style.cssText = `
            position: fixed; background-color: #0f172a; color: white; border-radius: 12px; 
            box-shadow: 0 10px 25px rgba(0,0,0,0.5); z-index: 9999; display: none; 
            font-family: sans-serif; border: 1px solid #1e293b; min-width: 260px; max-width: 90vw;
            resize: both; overflow: hidden; bottom: 30px; right: 30px;
        `;
        document.body.appendChild(summaryBox);

        let isDragging = false;
        let startX, startY, initialLeft, initialTop;

        const dragHeader = (e) => {
            if (e.target.tagName.toLowerCase() === 'button') return;
            isDragging = true;
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            const rect = summaryBox.getBoundingClientRect();
            startX = clientX; startY = clientY;
            initialLeft = rect.left; initialTop = rect.top;

            summaryBox.style.bottom = 'auto'; summaryBox.style.right = 'auto';
            summaryBox.style.left = initialLeft + 'px'; summaryBox.style.top = initialTop + 'px';
        };

        const doDrag = (e) => {
            if (!isDragging) return;
            e.preventDefault();
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            const dx = clientX - startX; const dy = clientY - startY;

            let newLeft = Math.max(0, Math.min(initialLeft + dx, window.innerWidth - summaryBox.offsetWidth));
            let newTop = Math.max(0, Math.min(initialTop + dy, window.innerHeight - summaryBox.offsetHeight));
            summaryBox.style.left = newLeft + 'px'; summaryBox.style.top = newTop + 'px';
        };

        const stopDrag = () => { isDragging = false; };

        summaryBox.addEventListener('mousedown', (e) => { if (e.target.closest('#calc-sum-header')) dragHeader(e); });
        document.addEventListener('mousemove', doDrag);
        document.addEventListener('mouseup', stopDrag);
        summaryBox.addEventListener('touchstart', (e) => { if (e.target.closest('#calc-sum-header')) dragHeader(e); }, { passive: false });
        document.addEventListener('touchmove', doDrag, { passive: false });
        document.addEventListener('touchend', stopDrag);
    }

    const isVisible = checkboxes.length > 0 &&
        checkboxes[0].closest('table').offsetParent !== null &&
        !window.summaryCalcWidgetState.closed;

    if (isVisible) {
        summaryBox.style.display = 'block';
        const isMin = window.summaryCalcWidgetState.minimized;

        summaryBox.innerHTML = `
            <div id="calc-sum-header" style="cursor: grab; display: flex; justify-content: space-between; align-items: center; padding: 12px 15px; border-bottom: ${isMin ? 'none' : '1px solid #334155'}; background-color: #020617; border-radius: ${isMin ? '12px' : '12px 12px 0 0'};">
                <div style="font-size: 14px; font-weight: bold; color: #10b981; pointer-events: none;">
                    💰 ${checkboxes.length} Factura(s) a Pagar
                </div>
                <div style="display: flex; gap: 10px;">
                    <button onclick="window.toggleMinCalcSummary(event)" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 0;">${isMin ? '⬜' : '➖'}</button>
                    <button onclick="window.closeCalcSummary(event)" style="background: none; border: none; color: #ef4444; font-size: 14px; cursor: pointer; padding: 0;">✖</button>
                </div>
            </div>
            
            <div style="display: ${isMin ? 'none' : 'flex'}; flex-direction: column; gap: 8px; font-size: 14px; padding: 15px;">
                <div style="display: flex; justify-content: space-between; gap: 30px;">
                    <span style="color: #94a3b8;">Bases a aplicar:</span>
                    <strong style="color: #f8fafc;">$${formatCurrency(sumBase)}</strong>
                </div>
                <div style="display: flex; justify-content: space-between; gap: 30px; margin-top: 4px; padding-top: 8px; border-top: 1px dashed #334155;">
                    <span style="color: #10b981; font-weight: bold;">Monto a Pagar:</span>
                    <strong style="color: #10b981; font-size: 15px;">$${formatCurrency(sumTotal)}</strong>
                </div>
            </div>
        `;
    } else {
        summaryBox.style.display = 'none';
    }
}

window.toggleMinCalcSummary = function (e) {
    if (e) e.stopPropagation();
    window.summaryCalcWidgetState.minimized = !window.summaryCalcWidgetState.minimized;
    window.updateCalcSummary();
}

window.closeCalcSummary = function (e) {
    if (e) e.stopPropagation();
    window.summaryCalcWidgetState.closed = true;
    document.getElementById('calc-selection-summary').style.display = 'none';
}

