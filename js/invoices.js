// js/invoices.js
import { db } from './firebase-config.js';
import { state } from './state.js';
import { round2, formatCurrency, formatDate } from './utils.js';

// --- INICIALIZACIÓN: SISTEMA DE COLUMNAS REDIMENSIONABLES ---
setTimeout(() => {
    initColumnResize();
}, 1000);

function initColumnResize() {
    const table = document.getElementById('pendingInvoicesTable');
    if(!table) return;

    const headers = table.querySelectorAll('th');
    
    // 1. CARGAR CONFIGURACIÓN
    const savedWidths = localStorage.getItem('retengan_col_widths');
    if (savedWidths) {
        const widths = JSON.parse(savedWidths);
        headers.forEach((th, index) => {
            if (widths[index]) th.style.width = widths[index];
        });
    }

    // 2. CREAR RESIZERS
    headers.forEach((th, index) => {
        if (index === headers.length - 1) return; 
        const resizer = document.createElement('div');
        resizer.classList.add('resizer');
        th.appendChild(resizer);
        createResizableColumn(th, resizer);
    });
}

function createResizableColumn(th, resizer) {
    let x = 0; let w = 0;
    const mouseDownHandler = function(e) {
        x = e.clientX;
        const styles = window.getComputedStyle(th);
        w = parseInt(styles.width, 10);
        document.addEventListener('mousemove', mouseMoveHandler);
        document.addEventListener('mouseup', mouseUpHandler);
        resizer.classList.add('resizing');
    };
    const mouseMoveHandler = function(e) {
        const dx = e.clientX - x;
        th.style.width = `${w + dx}px`;
    };
    const mouseUpHandler = function(e) {
        document.removeEventListener('mousemove', mouseMoveHandler);
        document.removeEventListener('mouseup', mouseUpHandler);
        resizer.classList.remove('resizing');
        saveColumnWidths();
    };
    resizer.addEventListener('mousedown', mouseDownHandler);
}

function saveColumnWidths() {
    const table = document.getElementById('pendingInvoicesTable');
    const headers = table.querySelectorAll('th');
    const widths = [];
    headers.forEach(th => widths.push(th.style.width));
    localStorage.setItem('retengan_col_widths', JSON.stringify(widths));
}

// --- CARGAR FACTURAS ---
window.loadPendingInvoices = async function() {
    if(!state.currentCompany) return;
    
    const tbody = document.querySelector('#pendingInvoicesTable tbody');
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Cargando comprobantes...</td></tr>';
    
    const statusFilter = document.getElementById('filtInvStatus') ? document.getElementById('filtInvStatus').value : 'pending';

    try {
        let query = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
        
        if (statusFilter === 'pending') {
            query = query.where('status', '==', 'pending');
        }
        
        const snap = await query.get();

        state.pendingInvoices = [];
        // Set para guardar lotes únicos
        const batches = new Set(); 

        snap.forEach(doc => {
            const d = doc.data();
            d.id = doc.id;
            state.pendingInvoices.push(d);
            
            // Recolectar ID de lote (si no es manual)
            if(d.batchId && d.batchId !== 'manual') {
                batches.add(d.batchId);
            }
        });

        state.pendingInvoices.sort((a,b) => new Date(b.date) - new Date(a.date));

        // --- LLENAR SELECTOR DE LOTES ---
        const selBatch = document.getElementById('filtInvBatch');
        if(selBatch) {
            const currentVal = selBatch.value;
            selBatch.innerHTML = '<option value="">Todos los Lotes</option>';
            
            // Ordenar lotes del más nuevo al más viejo (por timestamp aprox)
            const sortedBatches = Array.from(batches).sort().reverse();
            
            sortedBatches.forEach(bId => {
                const dateStr = new Date(parseInt(bId)).toLocaleString();
                const opt = document.createElement('option');
                opt.value = bId;
                opt.innerText = `Importación: ${dateStr}`;
                selBatch.appendChild(opt);
            });
            selBatch.value = currentVal; // Mantener selección si existe
        }
        // --------------------------------

        window.applyInvoiceFilters();

    } catch(e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:red;">Error al cargar facturas.</td></tr>';
    }
}

// --- FILTROS (CORREGIDO PARA VER NEGATIVOS) ---
window.applyInvoiceFilters = function() {
    const txt = document.getElementById('filtInvSearch').value.toLowerCase();
    const prov = document.getElementById('filtInvProv').value.toLowerCase();
    
    const rawMin = document.getElementById('filtInvMin').value;
    const rawMax = document.getElementById('filtInvMax').value;
    
    const min = rawMin !== "" ? parseFloat(rawMin) : -999999999999; 
    const max = rawMax !== "" ? parseFloat(rawMax) : 999999999999;
    
    const status = document.getElementById('filtInvStatus').value;
    const batchId = document.getElementById('filtInvBatch') ? document.getElementById('filtInvBatch').value : '';

    const tbody = document.querySelector('#pendingInvoicesTable tbody');
    tbody.innerHTML = '';

    let sumBase = 0, sumTotal = 0, sumSaldo = 0;

    const filtered = state.pendingInvoices.filter(inv => {
        if(batchId && inv.batchId !== batchId) return false;
        if(txt && !inv.number.includes(txt) && !inv.fullNum.toLowerCase().includes(txt)) return false;
        if(prov && !inv.vendor.toLowerCase().includes(prov)) return false;
        if(inv.total < min || inv.total > max) return false;
        
        if(status === 'pending') { if(inv.status !== 'pending') return false; }
        else if(status === 'partial') { if(inv.status !== 'partial') return false; }
        else if(status === 'paid') { if(inv.status !== 'paid' && Math.abs(inv.balance) > 0.05) return false; }
        else if(status === 'financed') { if(inv.status === 'pending') return false; }
        return true;
    });

    // --- NUEVO: LÓGICA DE ORDENAMIENTO MÚLTIPLE ---
    if (window.invoiceSortRules && window.invoiceSortRules.length > 0) {
        filtered.sort((a, b) => {
            for (let i = 0; i < window.invoiceSortRules.length; i++) {
                const rule = window.invoiceSortRules[i];
                let valA = a[rule.column];
                let valB = b[rule.column];
                
                // Conversión de tipos para comparar matemáticamente perfecto
                if (rule.column === 'date') {
                    valA = new Date(valA || 0).getTime();
                    valB = new Date(valB || 0).getTime();
                } else if (['taxBase', 'total', 'balance'].includes(rule.column)) {
                    valA = parseFloat(valA) || 0;
                    valB = parseFloat(valB) || 0;
                } else if (rule.column === 'fullNum') {
                    valA = String(valA || a.number || '').toLowerCase();
                    valB = String(valB || b.number || '').toLowerCase();
                } else {
                    valA = String(valA || '').toLowerCase();
                    valB = String(valB || '').toLowerCase();
                }

                if (valA < valB) return rule.order === 'asc' ? -1 : 1;
                if (valA > valB) return rule.order === 'asc' ? 1 : -1;
            }
            return 0; // Si son iguales en todos los niveles, los deja como están
        });
    }
    // ----------------------------------------------

    state.filteredInvoices = filtered;

    if(filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">No se encontraron facturas.</td></tr>';
        updateFooters(0,0,0);
        return;
    }

    filtered.forEach(inv => {
        sumBase += inv.taxBase;
        sumTotal += inv.total;
        sumSaldo += inv.balance;

        let statusBadge = '', rowClass = '';
        
        const isNegative = inv.total < 0;
        const colorAmount = isNegative ? 'color:#d32f2f;' : ''; 

        if(inv.status === 'paid' || Math.abs(inv.balance) < 0.05) {
            statusBadge = '<span style="color:green; font-weight:bold;">Pagada</span>';
            rowClass = 'background:#f1f8e9;'; 
        } else if (inv.status === 'partial') {
            statusBadge = '<span style="color:#f57c00; font-weight:bold;">Parcial</span>';
        } else {
            statusBadge = '<span style="color:#d32f2f;">Pendiente</span>';
        }

        const userAlias = inv.createdBy ? inv.createdBy.split('@')[0] : '';
        const userTag = userAlias ? `<br><small style="color:#9e9e9e; font-size:0.75rem;" title="Cargado por: ${inv.createdBy}">👤 ${userAlias}</small>` : '';

        tbody.innerHTML += `
            <tr style="${rowClass}">
                <td>${formatDate(inv.date)}${userTag}</td>
                <td><small>${inv.vendor}</small></td>
                <td><small>${inv.cuit}</small></td>
                <td>${inv.type} ${inv.letter}</td>
                <td>${inv.fullNum || inv.number}</td>
                <td style="${colorAmount}">$${formatCurrency(inv.taxBase)}</td>
                <td style="${colorAmount}">$${formatCurrency(inv.total)}</td>
                <td style="font-weight:bold; ${colorAmount}">$${formatCurrency(inv.balance)}<br><small>${statusBadge}</small></td>
                <td style="text-align:center;">
                    <input type="checkbox" class="inv-chk" value="${inv.id}">
                    <button class="btn-sm btn-sec" onclick="openEditInvoice('${inv.id}')" title="Editar Comprobante">✏️</button>
                </td>
            </tr>
        `;
    });

    updateFooters(sumBase, sumTotal, sumSaldo);
}

function updateFooters(base, total, saldo) {
    document.getElementById('footBase').innerText = `$${formatCurrency(base)}`;
    document.getElementById('footTotal').innerText = `$${formatCurrency(total)}`;
    document.getElementById('footSaldo').innerText = `$${formatCurrency(saldo)}`;
}

// --- EDICIÓN Y ELIMINACIÓN ---
window.toggleSelectAllInvoices = function(source) {
    document.querySelectorAll('.inv-chk').forEach(c => c.checked = source.checked);
}

window.deleteFilteredInvoices = async function() {
    if(state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden eliminar facturas.', 'error');

    const checked = Array.from(document.querySelectorAll('.inv-chk:checked')).map(c => c.value);
    
    if(checked.length === 0) {
        return Swal.fire('Atención', 'Seleccione los casilleros de las facturas que desea eliminar.', 'info');
    }

    if(!confirm(`¿Eliminar ${checked.length} facturas seleccionadas?`)) return;

    Swal.fire({title:'Eliminando...', didOpen:()=>Swal.showLoading()});
    
    // --- NUEVO: GUARDAR ESTADO PARA DESHACER ---
    const previousStates = [];
    checked.forEach(id => {
        const inv = state.pendingInvoices.find(i => i.id === id);
        if (inv) previousStates.push(inv);
    });
    // -------------------------------------------

    const batch = db.batch();
    checked.forEach(id => {
        batch.delete(db.collection('companies').doc(state.currentCompany.id).collection('invoices').doc(id));
    });

    await batch.commit();
    
    // --- NUEVO: REGISTRAR ACCIÓN DE DESHACER ---
    if (!state.undoStack) state.undoStack = [];
    state.undoStack.push({
        description: 'Eliminar Facturas',
        revert: async () => {
            const revertBatch = db.batch();
            const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
            previousStates.forEach(inv => {
                revertBatch.set(invRef.doc(inv.id), inv);
            });
            await revertBatch.commit();
        }
    });
    window.updateUndoButton();
    // -------------------------------------------

    window.loadPendingInvoices();
    Swal.fire('Listo', 'Facturas eliminadas.', 'success');
}

// --- ABRIR EDICIÓN ---
window.openEditInvoice = function(id) {
    const inv = state.pendingInvoices.find(i => i.id === id);
    if(!inv) return;

    if (Math.abs(inv.total - inv.balance) > 0.05) {
        return Swal.fire({ icon: 'warning', title: 'No Editable', text: 'Esta factura tiene pagos asociados. Debe anular los pagos primero.' });
    }

    document.getElementById('editInvoiceId').value = id;
    document.getElementById('manDate').value = inv.date;
    document.getElementById('manCuit').value = inv.cuit;
    document.getElementById('manVendor').value = inv.vendor;
    
    const typeSelect = document.getElementById('manType');
    if ([...typeSelect.options].some(o => o.value === inv.type)) typeSelect.value = inv.type;
    else typeSelect.value = 'FC'; 

    document.getElementById('manLetter').value = inv.letter || 'A';
    document.getElementById('manPos').value = parseInt(inv.pos) || 1;
    document.getElementById('manNum').value = parseInt(inv.number) || 0;
    document.getElementById('manBase').value = inv.taxBase;
    document.getElementById('manTotal').value = inv.total;

    document.getElementById('btnSaveMan').innerText = 'Actualizar Factura';
    document.getElementById('btnCancelEdit').style.display = 'inline-block';
    
    const details = document.getElementById('detailsManualLoad');
    if(details) details.open = true;
    details.scrollIntoView({behavior: "smooth", block: "start"});
    
    document.getElementById('manualLoadCard').style.boxShadow = "0 0 10px #2e7d32";
    setTimeout(() => document.getElementById('manualLoadCard').style.boxShadow = "none", 1000);
}

window.cancelEditInvoice = function() {
    document.getElementById('editInvoiceId').value = '';
    document.getElementById('btnSaveMan').innerText = 'Guardar Factura';
    document.getElementById('btnCancelEdit').style.display = 'none';
    document.getElementById('manDate').value = '';
    document.getElementById('manCuit').value = '';
    document.getElementById('manVendor').value = '';
    document.getElementById('manBase').value = '';
    document.getElementById('manTotal').value = '';
    document.getElementById('manNum').value = '';
    document.getElementById('manPos').value = '';
}

window.saveManualInvoice = async function() {
    if(state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden guardar facturas.', 'error');

    const id = document.getElementById('editInvoiceId').value;
    const rawTotal = parseFloat(document.getElementById('manTotal').value) || 0;
    const rawBase = parseFloat(document.getElementById('manBase').value) || 0;
    
    // --- NUEVO: LIMPIEZA Y VALIDACIÓN DE CUIT ---
    const cuitRaw = document.getElementById('manCuit').value;
    const cuit = cuitRaw.replace(/[^0-9]/g, ''); // Quita guiones y letras
    
    if (cuit.length !== 11) return Swal.fire('Error', 'El CUIT debe tener exactamente 11 números.', 'error');
    // --------------------------------------------

    const data = {
        date: document.getElementById('manDate').value,
        cuit: cuit,
        vendor: document.getElementById('manVendor').value.toUpperCase(),
        type: document.getElementById('manType').value,
        letter: document.getElementById('manLetter').value,
        pos: document.getElementById('manPos').value.padStart(5,'0'),
        number: document.getElementById('manNum').value.padStart(8,'0'),
        taxBase: round2(rawBase),
        total: round2(rawTotal),
        createdBy: state.currentUser.email // <--- NUEVO: Registra el autor
    };
    
    data.fullNum = `${data.type} ${data.letter}-${data.pos}-${data.number}`;
    
    if(!data.date || !data.cuit || !data.total) return Swal.fire('Error', 'Complete fecha, CUIT y total.', 'error');

    // --- NUEVO: AUTO-CREAR PROVEEDOR SI NO EXISTE ---
    try {
        const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
        const supSnap = await supRef.where('cuit', '==', data.cuit).limit(1).get();
        if(supSnap.empty) {
            await supRef.add({
                name: data.vendor,
                cuit: data.cuit,
                createdAt: new Date().toISOString(),
                cond: '1', 
                subjectCategory: 'c', 
                defaultRegime: '' 
            });
        }
    } catch(err) {
        console.warn("No se pudo auto-crear el proveedor:", err);
    }
    // ------------------------------------------------

    if (id) {
        data.balance = data.total; 
        data.status = 'pending';
        await db.collection('companies').doc(state.currentCompany.id).collection('invoices').doc(id).update(data);
        Swal.fire('Actualizado', 'Factura modificada.', 'success');
    } else {
        data.balance = data.total;
        data.status = 'pending';
        data.batchId = 'manual';
        await db.collection('companies').doc(state.currentCompany.id).collection('invoices').add(data);
        
        // --- NUEVO: TRACKING MANUAL (Cuenta como Importación) ---
        if (window.updateMonthlyUsage) {
            // Pasamos 'import' y el nombre de la empresa
            await window.updateMonthlyUsage(1, 'import', state.currentCompany.name);
        }
        // ---------------------------------------------------------------------

        Swal.fire('Guardado', 'Factura creada.', 'success');
    }

    window.cancelEditInvoice();
    window.loadPendingInvoices();
}

// --- EXPORTAR FACTURAS (ESPEJO DE LA PANTALLA) ---
window.exportPendingInvoices = function() {
    // Usamos state.filteredInvoices que contiene exactamente lo que ves en la tabla
    const listToExport = state.filteredInvoices || state.pendingInvoices;

    if(!listToExport || listToExport.length === 0) return Swal.fire('Vacío', 'No hay facturas filtradas para exportar.', 'info');
    
    const data = listToExport.map(i => ({
        "Fecha": formatDate(i.date),
        "Proveedor": i.vendor,
        "CUIT": i.cuit,
        "Comprobante": i.fullNum || i.number,
        "Base Imponible": i.taxBase,
        "Total": i.total,
        "Saldo Pendiente": i.balance,
        "Estado": i.status === 'paid' ? 'Pagada' : (i.status === 'partial' ? 'Parcial' : 'Pendiente')
    }));

    if(typeof XLSX === 'undefined') return Swal.fire('Error', 'Librería XLSX no cargada', 'error');

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Facturas");
    
    // Obtenemos el nombre del filtro actual para ponerlo en el título del archivo
    const filterSelect = document.getElementById('filtInvStatus');
    const statusText = filterSelect ? filterSelect.options[filterSelect.selectedIndex].text.replace(/ /g, '_') : 'Filtradas';
    const coName = state.currentCompany ? state.currentCompany.name.replace(/ /g, '_') : 'Empresa';
    
    XLSX.writeFile(wb, `Facturas_${statusText}_${coName}.xlsx`);
}

// --- LÓGICA BOTÓN COMPENSAR ---

document.addEventListener('change', function(e) {
    if(e.target.classList.contains('inv-chk') || e.target.id === 'chkSelectAllInvoices') {
        checkCompensationAvailability();
    }
});

async function checkCompensationAvailability() {
    const checked = document.querySelectorAll('.inv-chk:checked');
    const btn = document.getElementById('btnCompensateTrigger');
    
    if(checked.length === 0) {
        btn.style.display = 'none';
        return;
    }

    const firstCuit = state.pendingInvoices.find(i => i.id === checked[0].value).cuit;
    const allSame = Array.from(checked).every(c => {
        const inv = state.pendingInvoices.find(i => i.id === c.value);
        return inv.cuit === firstCuit;
    });

    if(!allSame) {
        btn.style.display = 'none';
        return;
    }

    try {
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('availableBalance', '>', 0)
            .get();
        
        let hasCredit = false;
        snap.forEach(doc => {
            const p = doc.data();
            if(p.cuit === firstCuit && p.status === 'active') hasCredit = true;
        });
        
        if(hasCredit) {
            btn.style.display = 'inline-block';
            btn.innerText = `⚖️ Compensar (${checked.length})`;
        } else {
            btn.style.display = 'none';
        }
    } catch(e) { console.error(e); }
}

window.openCompensateModal = async function() {
    const checked = document.querySelectorAll('.inv-chk:checked');
    if(checked.length === 0) return;
    
    let totalDebt = 0;
    const firstId = checked[0].value;
    const cuit = state.pendingInvoices.find(i => i.id === firstId).cuit;
    
    checked.forEach(c => {
        const inv = state.pendingInvoices.find(i => i.id === c.value);
        totalDebt += inv.balance;
    });

    document.getElementById('compTotalDebt').innerText = `$${formatCurrency(totalDebt)}`;
    
    const tbody = document.querySelector('#compCreditsTable tbody');
    tbody.innerHTML = '<tr><td colspan="5">Buscando saldos...</td></tr>';
    
    window.openModal('modalCompensate');

    const snap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('availableBalance', '>', 0)
            .get();

    tbody.innerHTML = '';
    
    let credits = [];
    snap.forEach(doc => {
        const p = doc.data();
        if(p.cuit === cuit && p.status === 'active') {
            p.id = doc.id;
            credits.push(p);
        }
    });

    credits.sort((a, b) => new Date(a.paymentDate) - new Date(b.paymentDate));

    if(credits.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No hay saldos a favor para este proveedor.</td></tr>';
        return;
    }

    credits.forEach(p => {
        const originalAmount = p.initialAmount || p.paymentAmount || 0;
        
        tbody.innerHTML += `
            <tr>
                <td>
                    <input type="checkbox" class="chk-credit-comp" value="${p.id}" 
                           data-amount="${p.availableBalance}" 
                           data-date="${p.paymentDate}"> 
                </td>
                <td>${formatDate(p.paymentDate)}</td>
                <td>OP #${p.opNumber}</td>
                <td style="text-align:right; color:#666;">$${formatCurrency(originalAmount)}</td>
                <td style="text-align:right; color:green; font-weight:bold;">$${formatCurrency(p.availableBalance)}</td>
            </tr>
        `;
    });
}

window.confirmCompensation = async function() {
    const checkedInvoices = Array.from(document.querySelectorAll('.inv-chk:checked')).map(c => c.value);
    const checkedCreditsElements = document.querySelectorAll('.chk-credit-comp:checked');

    if(checkedInvoices.length === 0 || checkedCreditsElements.length === 0) {
        return Swal.fire('Atención', 'Seleccione facturas y saldos para compensar.', 'warning');
    }

    let invoices = state.pendingInvoices
        .filter(i => checkedInvoices.includes(i.id))
        .sort((a, b) => new Date(a.date) - new Date(b.date));

    let credits = [];
    checkedCreditsElements.forEach(el => {
        credits.push({
            id: el.value,
            currentBalance: parseFloat(el.dataset.amount), 
            originalId: el.value,
            opNumber: el.closest('tr').cells[2].innerText 
        });
    });
    
    credits.sort((a, b) => {
        const dateA = document.querySelector(`.chk-credit-comp[value="${a.id}"]`).dataset.date;
        const dateB = document.querySelector(`.chk-credit-comp[value="${b.id}"]`).dataset.date;
        return new Date(dateA) - new Date(dateB);
    });

    Swal.fire({title: 'Compensando...', text: 'Aplicando saldos por antigüedad', didOpen: () => Swal.showLoading()});

    const batch = db.batch();
    const companyRef = db.collection('companies').doc(state.currentCompany.id);
    let operationsLog = 0;

    let creditIdx = 0;

    for (let inv of invoices) {
        let invoiceDebt = inv.balance;

        while (invoiceDebt > 0.01 && creditIdx < credits.length) {
            let cred = credits[creditIdx];

            if (cred.currentBalance <= 0.01) {
                creditIdx++; 
                continue;
            }

            const amount = Math.min(invoiceDebt, cred.currentBalance);

            const moveRef = companyRef.collection('payments').doc();
            batch.set(moveRef, {
                date: new Date().toISOString(),
                paymentDate: new Date().toISOString().split('T')[0],
                cuit: inv.cuit,
                vendor: inv.vendor,
                amount: round2(amount),
                type: 'compensation',
                status: 'active',
                relatedInvoiceId: inv.id,
                relatedCreditId: cred.id,
                description: `Compensación: ${inv.fullNum} con Saldo OP ${cred.opNumber}`
            });

            invoiceDebt -= amount;
            cred.currentBalance -= amount;
            operationsLog++;
        }

        const finalInvBalance = round2(invoiceDebt);
        const invStatus = finalInvBalance <= 0.05 ? 'paid' : 'partial';
        
        batch.update(companyRef.collection('invoices').doc(inv.id), {
            balance: finalInvBalance,
            status: invStatus
        });
    }

    credits.forEach(c => {
        batch.update(companyRef.collection('payments').doc(c.id), {
            availableBalance: round2(c.currentBalance)
        });
    });

    if (operationsLog === 0) {
        return Swal.fire('Info', 'No se pudo realizar ninguna compensación (saldos insuficientes o error de cálculo).', 'info');
    }

    try {
        await batch.commit();
        window.closeModal('modalCompensate');
        window.loadPendingInvoices(); 
        Swal.fire('Éxito', `Se compensaron facturas correctamente.`, 'success');
    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo guardar la compensación.', 'error');
    }
}

window.swapInvoiceDates = async function() {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden modificar facturas.', 'error');
    
    const checkboxes = document.querySelectorAll('.inv-chk:checked');
    
    if(checkboxes.length === 0) return Swal.fire('Atención', 'Seleccione al menos una factura para corregir.', 'warning');

    const result = await Swal.fire({
        title: '¿Invertir Día y Mes?',
        text: `Se procesarán ${checkboxes.length} facturas. Ejemplo: 12/05 pasará a ser 05/12.`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonText: 'Sí, corregir',
        cancelButtonText: 'Cancelar'
    });

    if (!result.isConfirmed) return;

    Swal.fire({ title: 'Corrigiendo...', didOpen: () => Swal.showLoading() });

    try {
        const batch = db.batch();
        const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
        let count = 0;
        let errors = 0;

        // --- NUEVO: GUARDAR ESTADO PARA DESHACER ---
        const previousStates = []; 
        // -------------------------------------------

        for (const chk of checkboxes) {
            const inv = state.pendingInvoices.find(i => i.id === chk.value);
            if (!inv || !inv.date) continue;

            const parts = inv.date.split('-'); 
            
            if (parts.length === 3) {
                const year = parts[0];
                const oldMonth = parts[1];
                const oldDay = parts[2];

                const newMonth = oldDay; 
                const newDay = oldMonth;

                if (parseInt(newMonth) > 12) {
                    errors++;
                    console.warn(`No se puede invertir ${inv.date}: El día ${oldDay} no es un mes válido.`);
                    continue; 
                }

                const newDateIso = `${year}-${newMonth}-${newDay}`;

                previousStates.push({ id: inv.id, date: inv.date }); // Guardamos la fecha vieja
                batch.update(invRef.doc(inv.id), { date: newDateIso });
                count++;
            }
        }

        if (count > 0) {
            await batch.commit();

            // --- NUEVO: REGISTRAR ACCIÓN DE DESHACER ---
            if (!state.undoStack) state.undoStack = [];
            state.undoStack.push({
                description: 'Invertir Día/Mes',
                revert: async () => {
                    const revertBatch = db.batch();
                    const iRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
                    previousStates.forEach(s => revertBatch.update(iRef.doc(s.id), { date: s.date }));
                    await revertBatch.commit();
                }
            });
            window.updateUndoButton();
            // -------------------------------------------

            await window.loadPendingInvoices(); 
            
            let msg = `Se corrigieron ${count} fechas.`;
            if (errors > 0) msg += `\n(Se omitieron ${errors} porque el resultado no era una fecha válida).`;
            
            Swal.fire('Éxito', msg, 'success');
        } else {
            Swal.fire('Error', 'No se pudieron corregir las fechas. Verifique que el "Día" actual sea menor a 12 para poder convertirlo en "Mes".', 'error');
        }

    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// =====================================================================
// --- NUEVO: RESUMEN FLOTANTE DE FACTURAS SELECCIONADAS EN VIVO ---
// =====================================================================

// Estado global del widget
window.summaryWidgetState = window.summaryWidgetState || {
    closed: false,
    minimized: false
};

// 1. Escuchador Global
document.addEventListener('change', function(e) {
    if (e.target && e.target.type === 'checkbox') {
        setTimeout(window.updateInvoiceSummary, 50);
    }
});

// 2. Función Principal
window.updateInvoiceSummary = function() {
    const checkboxes = document.querySelectorAll('.inv-chk:checked');
    
    // Si se destilda todo, reseteamos el estado de cerrado para la próxima vez
    if (checkboxes.length === 0) {
        window.summaryWidgetState.closed = false;
    }

    let sumTotal = 0;
    let sumBase = 0;
    let sumBalance = 0;

    const listToSearch = state.filteredInvoices || state.pendingInvoices || [];

    checkboxes.forEach(chk => {
        const invId = chk.value;
        const inv = listToSearch.find(i => i.id === invId);
        if (inv) {
            sumTotal += parseFloat(inv.total) || 0;
            sumBase += parseFloat(inv.taxBase) || 0;
            sumBalance += parseFloat(inv.balance) || 0;
        }
    });

    let summaryBox = document.getElementById('inv-selection-summary');
    if (!summaryBox) {
        summaryBox = document.createElement('div');
        summaryBox.id = 'inv-selection-summary';
        
        // CSS Súper moderno con Resize nativo y límites para celular
        summaryBox.style.cssText = `
            position: fixed; 
            background-color: #1e293b; 
            color: white; 
            border-radius: 12px; 
            box-shadow: 0 10px 25px rgba(0,0,0,0.5); 
            z-index: 9999; 
            display: none; 
            font-family: sans-serif; 
            border: 1px solid #334155; 
            min-width: 260px;
            max-width: 90vw;
            resize: both; 
            overflow: hidden;
        `;
        
        // Posición inicial
        summaryBox.style.bottom = '30px';
        summaryBox.style.right = '30px';

        document.body.appendChild(summaryBox);

        // --- LÓGICA DE ARRASTRE (Para Mouse y Táctil) ---
        let isDragging = false;
        let startX, startY, initialLeft, initialTop;

        const dragHeader = (e) => {
            if(e.target.tagName.toLowerCase() === 'button') return; 
            isDragging = true;
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            
            const rect = summaryBox.getBoundingClientRect();
            startX = clientX;
            startY = clientY;
            initialLeft = rect.left;
            initialTop = rect.top;
            
            // Cambiamos de alineación relativa a absoluta para mover con precisión
            summaryBox.style.bottom = 'auto';
            summaryBox.style.right = 'auto';
            summaryBox.style.left = initialLeft + 'px';
            summaryBox.style.top = initialTop + 'px';
        };

        const doDrag = (e) => {
            if (!isDragging) return;
            e.preventDefault(); 
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            
            const dx = clientX - startX;
            const dy = clientY - startY;
            
            // Límites para que no se escape de la pantalla
            let newLeft = Math.max(0, Math.min(initialLeft + dx, window.innerWidth - summaryBox.offsetWidth));
            let newTop = Math.max(0, Math.min(initialTop + dy, window.innerHeight - summaryBox.offsetHeight));

            summaryBox.style.left = newLeft + 'px';
            summaryBox.style.top = newTop + 'px';
        };

        const stopDrag = () => { isDragging = false; };

        // Mouse (PC)
        summaryBox.addEventListener('mousedown', (e) => { if (e.target.closest('#inv-sum-header')) dragHeader(e); });
        document.addEventListener('mousemove', doDrag);
        document.addEventListener('mouseup', stopDrag);
        
        // Touch (Celular)
        summaryBox.addEventListener('touchstart', (e) => { if (e.target.closest('#inv-sum-header')) dragHeader(e); }, {passive: false});
        document.addEventListener('touchmove', doDrag, {passive: false});
        document.addEventListener('touchend', stopDrag);
    }

    // Validamos si debe verse
    const isVisible = checkboxes.length > 0 && 
                      checkboxes[0].closest('table').offsetParent !== null && 
                      !window.summaryWidgetState.closed;
    
    if (isVisible) {
        summaryBox.style.display = 'block';
        const isMin = window.summaryWidgetState.minimized;
        
        // Renderizamos el interior. El div 'inv-sum-header' es el área que se puede agarrar.
        summaryBox.innerHTML = `
            <div id="inv-sum-header" style="cursor: grab; display: flex; justify-content: space-between; align-items: center; padding: 12px 15px; border-bottom: ${isMin ? 'none' : '1px solid #475569'}; background-color: #0f172a; border-radius: ${isMin ? '12px' : '12px 12px 0 0'};">
                <div style="font-size: 14px; font-weight: bold; color: #e2e8f0; pointer-events: none;">
                    📑 ${checkboxes.length} Factura(s)
                </div>
                <div style="display: flex; gap: 10px;">
                    <button onclick="window.toggleMinSummary(event)" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 0;">
                        ${isMin ? '⬜' : '➖'}
                    </button>
                    <button onclick="window.closeSummary(event)" style="background: none; border: none; color: #ef4444; font-size: 14px; cursor: pointer; padding: 0;">
                        ✖
                    </button>
                </div>
            </div>
            
            <div style="display: ${isMin ? 'none' : 'flex'}; flex-direction: column; gap: 8px; font-size: 14px; padding: 15px;">
                <div style="display: flex; justify-content: space-between; gap: 30px;">
                    <span style="color: #94a3b8;">Suma Total:</span>
                    <strong style="color: #f8fafc;">$${formatCurrency(sumTotal)}</strong>
                </div>
                <div style="display: flex; justify-content: space-between; gap: 30px;">
                    <span style="color: #94a3b8;">Suma Bases:</span>
                    <strong style="color: #f8fafc;">$${formatCurrency(sumBase)}</strong>
                </div>
                <div style="display: flex; justify-content: space-between; gap: 30px; margin-top: 4px; padding-top: 8px; border-top: 1px dashed #475569;">
                    <span style="color: #38bdf8; font-weight: bold;">Saldo Pendiente:</span>
                    <strong style="color: #38bdf8; font-size: 15px;">$${formatCurrency(sumBalance)}</strong>
                </div>
            </div>
        `;
    } else {
        summaryBox.style.display = 'none';
    }
}

// 3. Botones de Acción
window.toggleMinSummary = function(e) {
    if(e) e.stopPropagation();
    window.summaryWidgetState.minimized = !window.summaryWidgetState.minimized;
    window.updateInvoiceSummary();
}

window.closeSummary = function(e) {
    if(e) e.stopPropagation();
    window.summaryWidgetState.closed = true;
    document.getElementById('inv-selection-summary').style.display = 'none';
}

// =====================================================================
// --- NUEVO: SISTEMA DE ORDENAMIENTO MÚLTIPLE (TIPO EXCEL) ---
// =====================================================================

window.invoiceSortRules = [];

window.openInvoiceSortModal = function() {
    const container = document.getElementById('sortCriteriaContainer');
    // Si no hay reglas, agregamos una por defecto vacía para que el usuario empiece
    if (window.invoiceSortRules.length === 0) {
        container.innerHTML = '';
        window.addSortCriterion('vendor', 'asc'); // Empieza sugiriendo ordenar por proveedor
    } else {
        // Reconstruimos la ventana con los niveles que ya tenía elegidos
        container.innerHTML = '';
        window.invoiceSortRules.forEach(rule => {
            window.addSortCriterion(rule.column, rule.order);
        });
    }
    window.openModal('modalInvoiceSort');
}

window.addSortCriterion = function(defCol = 'date', defOrd = 'asc') {
    const container = document.getElementById('sortCriteriaContainer');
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
            <option value="date" ${defCol === 'date' ? 'selected' : ''}>Fecha</option>
            <option value="vendor" ${defCol === 'vendor' ? 'selected' : ''}>Proveedor</option>
            <option value="cuit" ${defCol === 'cuit' ? 'selected' : ''}>CUIT</option>
            <option value="type" ${defCol === 'type' ? 'selected' : ''}>Tipo Comp.</option>
            <option value="fullNum" ${defCol === 'fullNum' ? 'selected' : ''}>Comprobante</option>
            <option value="taxBase" ${defCol === 'taxBase' ? 'selected' : ''}>Base Imponible</option>
            <option value="total" ${defCol === 'total' ? 'selected' : ''}>Total</option>
            <option value="balance" ${defCol === 'balance' ? 'selected' : ''}>Saldo Pendiente</option>
        </select>
        <select class="sort-ord" style="flex:1.5; margin:0; padding:5px;">
            <option value="asc" ${defOrd === 'asc' ? 'selected' : ''}>Ascendente (A-Z, 0-9)</option>
            <option value="desc" ${defOrd === 'desc' ? 'selected' : ''}>Descendente (Z-A, 9-0)</option>
        </select>
        <button class="btn btn-sm btn-danger" onclick="this.parentElement.remove(); window.reindexSortRows();" style="width:auto; padding:5px 10px; margin:0;" title="Eliminar Nivel">✖</button>
    `;
    container.appendChild(row);
}

window.reindexSortRows = function() {
    const rows = document.querySelectorAll('#sortCriteriaContainer .sort-row');
    rows.forEach((row, index) => {
        row.querySelector('.level-label').innerText = 'Nivel ' + (index + 1);
    });
}

window.applyInvoiceSort = function() {
    const rows = document.querySelectorAll('#sortCriteriaContainer .sort-row');
    window.invoiceSortRules = [];
    
    // Leemos todo lo que el usuario eligió y lo guardamos en la memoria
    rows.forEach(row => {
        const col = row.querySelector('.sort-col').value;
        const ord = row.querySelector('.sort-ord').value;
        window.invoiceSortRules.push({ column: col, order: ord });
    });

    window.closeModal('modalInvoiceSort');
    window.applyInvoiceFilters(); // Al disparar esto, la tabla se dibuja ordenada automáticamente
}

window.clearInvoiceSort = function() {
    window.invoiceSortRules = [];
    document.getElementById('sortCriteriaContainer').innerHTML = '';
    window.closeModal('modalInvoiceSort');
    window.applyInvoiceFilters(); // Vuelve al orden por defecto (Fecha descendente)
}

window.bulkEditInvoiceNumbers = async function() {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden modificar comprobantes.', 'error');
    
    const tbody = document.querySelector('#pendingInvoicesTable tbody');
    if (!tbody) return;
    
    const checkboxes = tbody.querySelectorAll('input[type="checkbox"]:checked');
    
    if (checkboxes.length === 0) {
        return Swal.fire('Atención', 'Seleccione al menos una factura tildando la casilla de la derecha.', 'warning');
    }

    const { value: textToRemove } = await Swal.fire({
        title: '✂️ Limpiar Números',
        html: 'Ingrese el texto exacto que desea <b>ELIMINAR</b> de los comprobantes seleccionados.<br><br><small>(Ej: "FC A-00000-" o "000060")</small>',
        input: 'text',
        inputPlaceholder: 'Texto a borrar...',
        showCancelButton: true,
        confirmButtonColor: '#0d47a1',
        confirmButtonText: 'Aplicar a seleccionadas',
        cancelButtonText: 'Cancelar'
    });

    if (!textToRemove) return;

    Swal.fire({ title: 'Actualizando...', didOpen: () => Swal.showLoading() });

    try {
        const batch = db.batch();
        let count = 0;
        
        // --- NUEVO: GUARDAR ESTADO PARA DESHACER ---
        const previousStates = [];
        // -------------------------------------------

        for (const chk of checkboxes) {
            const invId = chk.value;
            if (!invId || invId === "on") continue; 
            
            const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices').doc(invId);
            const invData = state.pendingInvoices.find(i => i.id === invId);
            
            if (invData) {
                let newFullNum = (invData.fullNum || "").split(textToRemove).join("");
                let newNumber = (invData.number || "").split(textToRemove).join("");
                
                if (newFullNum !== invData.fullNum || newNumber !== invData.number) {
                    previousStates.push({ id: invId, fullNum: invData.fullNum, number: invData.number }); // Guardamos el texto viejo
                    batch.update(invRef, {
                        fullNum: newFullNum,
                        number: newNumber
                    });
                    count++;
                }
            }
        }

        if (count > 0) {
            await batch.commit();

            // --- NUEVO: REGISTRAR ACCIÓN DE DESHACER ---
            if (!state.undoStack) state.undoStack = [];
            state.undoStack.push({
                description: `Limpiar Números ("${textToRemove}")`,
                revert: async () => {
                    const revertBatch = db.batch();
                    const iRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
                    previousStates.forEach(s => revertBatch.update(iRef.doc(s.id), { fullNum: s.fullNum, number: s.number }));
                    await revertBatch.commit();
                }
            });
            window.updateUndoButton();
            // -------------------------------------------

            if (window.loadPendingInvoices) await window.loadPendingInvoices();
            Swal.fire('Listo', `Se limpiaron ${count} comprobantes correctamente.`, 'success');
        } else {
            Swal.fire('Sin cambios', `No se encontró el texto "${textToRemove}" en las facturas marcadas. Asegúrese de respetar mayúsculas y espacios.`, 'info');
        }

    } catch (error) {
        console.error(error);
        Swal.fire('Error', 'Hubo un problema al actualizar: ' + error.message, 'error');
    }
};

// =====================================================================
// --- NUEVO: SISTEMA DE DESHACER (UNDO) ---
// =====================================================================

window.updateUndoButton = function() {
    const btn = document.getElementById('btnUndoInvoice');
    if (!btn) return;
    
    if (state.undoStack && state.undoStack.length > 0) {
        const lastAction = state.undoStack[state.undoStack.length - 1];
        btn.style.display = 'inline-block';
        btn.title = `Deshacer: ${lastAction.description}`;
    } else {
        btn.style.display = 'none';
    }
};

window.undoLastInvoiceAction = async function() {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden deshacer acciones.', 'error');
    if (!state.undoStack || state.undoStack.length === 0) return;
    
    // Sacamos la última acción de la pila
    const action = state.undoStack.pop();

    Swal.fire({ title: `Deshaciendo...`, text: action.description, didOpen: () => Swal.showLoading() });
    
    try {
        await action.revert(); // Ejecutamos la lógica inversa
        await window.loadPendingInvoices();
        window.updateUndoButton(); // Ocultamos el botón si ya no hay más cosas para deshacer
        Swal.fire('Deshecho', `Se revirtió la acción con éxito.`, 'success');
    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo deshacer la acción: ' + e.message, 'error');
        // Si falló, devolvemos la acción a la pila para no perderla
        state.undoStack.push(action);
    }
};