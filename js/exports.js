// js/exports.js
import { db } from './firebase-config.js';
import { state } from './state.js';
import { formatDate, formatCurrency } from './utils.js'; // Asumimos que tienes estas utilidades
import { afipVoucherTypes } from './config.js';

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

// --- EXPORTAR PROVEEDORES ---
window.exportSuppliers = function() {
    if(!state.cacheSuppliers) return;
    
    // Recalcular saldos para el reporte
    const balances = {}; 
    if(state.pendingInvoices) {
        state.pendingInvoices.forEach(inv => { 
            if(!balances[inv.cuit]) balances[inv.cuit] = 0; 
            balances[inv.cuit] += inv.balance; 
        });
    }

    const data = state.cacheSuppliers.map(s => ({
        Razon_Social: s.name,
        CUIT: s.cuit,
        Condicion: s.cond,
        Regimen: s.defaultRegime || '',
        Calle: (s.address||{}).street || '',
        Ciudad: (s.address||{}).city || '',
        Saldo_Pendiente: balances[s.cuit] || 0
    }));

    const ws = XLSX.utils.json_to_sheet(data); 
    const wb = XLSX.utils.book_new(); 
    XLSX.utils.book_append_sheet(wb, ws, "Proveedores"); 
    XLSX.writeFile(wb, `Proveedores.xlsx`);
}

// --- EXPORTAR HISTORIAL (CON COMPENSACIONES NEGATIVAS) ---
window.exportHistory = function() {
    // 1. Usamos filteredHistory si existe (lo que ve el usuario), sino el cache completo
    const sourceData = state.filteredHistory || state.paymentHistoryCache || [];
    
    if(sourceData.length === 0) return Swal.fire('Atención', 'No hay datos en el historial para exportar.', 'warning');

    const data = [];
    const showDeleted = document.getElementById('chkShowDeleted') ? document.getElementById('chkShowDeleted').checked : false;

    // 2. Recorremos cada pago para generar las filas
    sourceData.forEach(p => {
        // A) FILA DEL PAGO PRINCIPAL (OP) - Positivo
        let retFormat = '';
        if (p.retNumber > 0) {
            let rn = p.retNumber;
            if (rn < 1000000) rn += 2026000000;
            retFormat = `0000-${String(rn).substring(0,4)}-${String(rn).substring(4)}`;
        }

        data.push({
            Fecha: formatDate(p.paymentDate),
            Tipo: 'Orden de Pago',
            Numero: p.opNumber,
            Retencion_Num: retFormat,
            Proveedor: p.supplierName,
            CUIT: p.cuit,
            Base_Calculo: p.baseUsed || 0,
            Total: p.paymentAmount,
            Retencion: p.retentionAmount,
            Estado: p.status === 'deleted' ? 'ELIMINADO' : 'Activo'
        });

        // B) FILAS DE COMPENSACIONES (si tiene)
        if (p.relatedCompensations && p.relatedCompensations.length > 0) {
            p.relatedCompensations.forEach(c => {
                // Respetar el filtro de eliminados visual
                const isCompDeleted = c.status === 'deleted';
                if (!showDeleted && isCompDeleted) return;

                // Calcular la Base de esta compensación (sumando items)
                const compBase = (c.items || []).reduce((sum, i) => sum + (i.baseCompensated || 0), 0);

                data.push({
                    Fecha: formatDate(c.date),
                    Tipo: 'Compensación',
                    Numero: '', 
                    Retencion_Num: '',
                    Proveedor: p.supplierName,
                    CUIT: p.cuit,
                    Base_Calculo: -compBase, // <--- CORREGIDO: Base en negativo
                    Total: -c.amount,        // Total en negativo
                    Retencion: 0,
                    Estado: isCompDeleted ? 'ELIMINADO' : 'Activo'
                });
            });
        }
    });

    const ws = XLSX.utils.json_to_sheet(data); 
    const wb = XLSX.utils.book_new(); 
    XLSX.utils.book_append_sheet(wb, ws, "Historial"); 
    
    const fileName = `Pagos_${state.currentCompany ? state.currentCompany.name : 'Export'}.xlsx`;
    XLSX.writeFile(wb, fileName);
}

// --- EXPORTAR QUINCENA ---
window.exportQuincenaCustom = async function() {
    const from = document.getElementById('qExportFrom').value; 
    const to = document.getElementById('qExportTo').value;
    
    if(!from || !to) return Swal.fire('Fechas', "Seleccione fecha desde y hasta", 'warning');
    
    try {
        Swal.fire({ title: 'Exportando...', didOpen: () => Swal.showLoading() });
        
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('payments')
            .where('paymentDate', '>=', from) // CORREGIDO: field suele ser paymentDate
            .where('paymentDate', '<=', to)
            .get();
            
        const data = []; 
        snap.forEach(d => { 
            const p = d.data(); 
            // Solo activos
            if(p.status === 'deleted') return;

            data.push({ 
                Fecha: formatDate(p.paymentDate), 
                Proveedor: p.supplierName, 
                CUIT: p.cuit, 
                OP: p.opNumber,
                Base: p.baseUsed || 0,
                Retencion: p.retentionAmount 
            }); 
        });
        
        Swal.close();
        
        if(data.length === 0) return Swal.fire('Vacio', 'No se encontraron pagos en ese rango.', 'info');

        const ws = XLSX.utils.json_to_sheet(data); 
        const wb = XLSX.utils.book_new(); 
        XLSX.utils.book_append_sheet(wb, ws, "Quincena"); 
        XLSX.writeFile(wb, `Quincena_${from}_${to}.xlsx`);
        
    } catch(e) {
        console.error(e);
        Swal.fire('Error', 'Error al exportar quincena', 'error');
    }
}

// --- AGREGAR AL FINAL DE js/exports.js ---

// --- GENERAR TXT SICORE (FORMATO AFIP) ---
// --- REEMPLAZA ESTO EN js/exports.js ---

window.generateSicoreTxt = function() {
    if (!state.quincenaCache || !state.quincenaCache.payments || state.quincenaCache.payments.length === 0) {
        return Swal.fire('Atención', 'Primero presione "VER" para cargar los datos de la quincena.', 'warning');
    }

    const payments = state.quincenaCache.payments;
    let txtContent = "";

    // Helper: Formato Número (Relleno ceros izq, con coma decimal)
    const fmtNum = (num, len) => {
        const n = Number(num || 0).toFixed(2).replace('.', ',');
        // SICORE suele pedir coma. Si el diseño pidiera sin coma, usaríamos replace('.','').
        // Ajustamos al largo total (incluyendo la coma)
        return n.padStart(len, '0');
    };

    // Helper: Formato Fecha (dd/mm/aaaa)
    const fmtDate = (isoDate) => {
        if(!isoDate) return "00/00/0000";
        const parts = isoDate.split('-'); 
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
    };

    payments.forEach(p => {
        const sic = p.sicoreData || {};
        
        // 1. Código Comprobante (2) - Pos: 1-2
        const codComp = String(sic.voucherType || '06').padStart(2, '0');

        // 2. Fecha Emisión Comprobante (10) - Pos: 3-12
        const fecComp = fmtDate(sic.voucherDate || p.paymentDate);

        // 3. Número Comprobante (16) - Pos: 13-28
        // El PDF dice "Texto", pero SICORE suele requerir numérico limpio para OP.
        // Limpiamos no-números para evitar rechazo por guiones.
        const rawNum = String(sic.voucherNum || p.opNumber).replace(/\D/g, '');
        const numComp = rawNum.padStart(16, '0');

        // 4. Importe Comprobante (16) - Pos: 29-44
        const impComp = fmtNum(sic.voucherAmount || p.paymentAmount, 16);

        // 5. Código Impuesto (4) - Pos: 45-48
        const codImp = "0217"; // Ganancias

        // 6. Código Régimen (3) - Pos: 49-51
        const codReg = String(p.regime || '000').padStart(3, '0');

        // 7. Código Operación (1) - Pos: 52
        const codOp = "1"; // Retención

        // 8. Base de Cálculo (14) - Pos: 53-66
        const baseCalc = fmtNum(p.baseUsed, 14);

        // 9. Fecha Emisión Retención (10) - Pos: 67-76
        const fecRet = fmtDate(p.paymentDate);

        // 10. Código Condición (2) - Pos: 77-78
        let cond = "01"; // Inscripto
        if (['12','13','14'].includes(String(p.condition))) cond = "02"; // No inscripto
        const codCond = cond.padStart(2, '0');

        // 11. Retención a Sujetos Suspendidos (1) - Pos: 79 [FALTABA ESTE]
        const sujSusp = "0"; // 0=No

        // 12. Importe Retención (14) - Pos: 80-93
        const impRet = fmtNum(p.retentionAmount, 14);

        // 13. Porcentaje Exclusión (6) - Pos: 94-99
        const porcExc = "000,00";

        // 14. Fecha Boletín (10) - Pos: 100-109
        const fecBol = "          "; // 10 espacios

        // 15. Tipo Doc Retenido (2) - Pos: 110-111
        const tipoDoc = "80"; // CUIT

        // 16. Número Doc Retenido (20) - Pos: 112-131
        const cuitClean = String(p.cuit).replace(/\D/g, '');
        const numDoc = cuitClean.padEnd(20, ' ');

        // 17. Número Certificado Original (14) - Pos: 132-145
        // En caso de retenciones (codOp 1) suele ir en ceros, pero el Número de Comprobante de Retención real (nuestro formato AFIP) debe ir acá si el sistema lo requiere, o en la posición 13.
        // OJO: En la AFIP, el número de certificado (14 posiciones) para OP = 1 va en el campo "Número Comprobante" (pos 13-28).
        // Vamos a inyectarle la sucursal al TXT de Sicore si es Retención.
        
        let numCompFinal = numComp;
        if (codOp === "1" && p.retNumber > 0) {
             let rnSicore = p.retNumber || 0;
             if (rnSicore > 0 && rnSicore < 1000000) rnSicore += 2026000000;
             const branch = state.currentCompany.branch || '0000';
             numCompFinal = (branch + String(rnSicore)).padStart(16, '0'); // SICORE espera 16 dígitos para este campo
        }

        const certOrig = "0".repeat(14);

        // Concatenación final
        const line = `${codComp}${fecComp}${numCompFinal}${impComp}${codImp}${codReg}${codOp}${baseCalc}${fecRet}${codCond}${sujSusp}${impRet}${porcExc}${fecBol}${tipoDoc}${numDoc}${certOrig}`;
        
        txtContent += line + "\r\n";
    });

    // Descarga del archivo
    const blob = new Blob([txtContent], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `SICORE_${state.quincenaCache.period.year}_${state.quincenaCache.period.month}_Q${state.quincenaCache.period.period}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// --- PEGAR AL FINAL DE js/exports.js ---

window.exportQuincenaExcel = function() {
    if (!state.quincenaCache || !state.quincenaCache.payments || state.quincenaCache.payments.length === 0) {
        return Swal.fire('Atención', 'Primero presione "Ver Resultados" para cargar los datos.', 'warning');
    }

    const payments = state.quincenaCache.payments;
    
    const data = payments.map(p => {
        const sic = p.sicoreData || {};
        const typeObj = afipVoucherTypes.find(t => t.id === sic.voucherType);
        const typeName = typeObj ? typeObj.label : (sic.voucherType || '-');

        let retDisplay = '-';
        if (p.retentionAmount > 0 && p.retNumber > 0) {
            let rn = p.retNumber;
            if (rn < 1000000) rn += 2026000000;
            const branch = state.currentCompany ? (state.currentCompany.branch || '0000') : '0000';
            retDisplay = `${branch}-${String(rn).substring(0, 4)}-${String(rn).substring(4)}`;
        }

        return {
            'Fecha Pago': formatDate(p.paymentDate),
            'Proveedor': p.supplierName,
            'CUIT': p.cuit,
            'Retención #': retDisplay,
            'Tipo Comp.': typeName,
            'Comprobante': sic.voucherNum || `OP #${p.opNumber}`,
            'Régimen': p.regime || '-',
            'Condición': p.condition || '-',
            'Base Imponible': p.baseUsed || 0,
            'Importe Bruto': p.paymentAmount || 0,
            'Retención': p.retentionAmount || 0
        };
    });

    const totalBase = data.reduce((sum, item) => sum + item['Base Imponible'], 0);
    const totalRet = data.reduce((sum, item) => sum + item['Retención'], 0);

    data.push({
        'Fecha Pago': '',
        'Proveedor': 'TOTALES',
        'CUIT': '',
        'Retención #': '',
        'Tipo Comp.': '',
        'Comprobante': '',
        'Régimen': '',
        'Condición': '',
        'Base Imponible': totalBase,
        'Importe Bruto': '',
        'Retención': totalRet
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    
    const pInfo = state.quincenaCache.period;
    const mPadded = String(pInfo.month).padStart(2, '0');
    
    let suffix = "Mes_Completo";
    if (pInfo.period === '1') suffix = "1ra_Quincena";
    else if (pInfo.period === '2') suffix = "2da_Quincena";

    XLSX.utils.book_append_sheet(wb, ws, "Retenciones");
    XLSX.writeFile(wb, `Reporte_${pInfo.year}-${mPadded}_-_${suffix}.xlsx`);
}

// --- EXPORTAR QUINCENA A PDF ---
window.exportQuincenaPDF = function() {
    // 1. Validaciones
    const table = document.getElementById('quincenaTable');
    if (!table) return;
    
    // Ver si hay datos (si tiene menos de 2 filas o dice "Seleccione", no exportamos)
    const rows = table.querySelectorAll('tbody tr');
    if (rows.length === 0 || (rows.length === 1 && rows[0].innerText.includes('Seleccione'))) {
        return Swal.fire('Atención', 'No hay datos en pantalla para exportar. Presione "Ver Resultados" primero.', 'warning');
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    // 2. Datos del Encabezado
    const co = state.currentCompany || { name: 'Empresa', cuit: '' };
    const monthNames = ["", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    
    const m = document.getElementById('qMonth').value;
    const y = document.getElementById('qYear').value;
    const p = document.getElementById('qPeriod').value;
    
    let periodText = `${monthNames[m]} ${y}`;
    if (p === '1') periodText += " - 1ra Quincena";
    else if (p === '2') periodText += " - 2da Quincena";
    else periodText += " - Mes Completo";

    // 3. Dibujar Encabezado
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text(co.name, 14, 15);
    
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`CUIT: ${co.cuit}`, 14, 20);
    doc.text(`Reporte de Retenciones - ${periodText}`, 14, 26);
    
    doc.text(`Fecha de Emisión: ${new Date().toLocaleDateString()}`, 195, 20, { align: 'right' });

    // 4. Generar Tabla desde HTML
    doc.autoTable({
        html: '#quincenaTable',
        startY: 32,
        theme: 'grid',
        styles: { 
            fontSize: 8,
            cellPadding: 2,
            overflow: 'linebreak'
        },
        headStyles: { 
            fillColor: [41, 128, 185], // Azul corporativo
            textColor: 255,
            fontStyle: 'bold',
            halign: 'center'
        },
        columnStyles: {
            0: { cellWidth: 16 }, // Fecha
            1: { cellWidth: 'auto' }, // Proveedor
            2: { cellWidth: 22 }, // Retención #
            3: { cellWidth: 18 }, // Tipo
            4: { cellWidth: 22 }, // Comp
            5: { cellWidth: 10 }, // Reg
            6: { halign: 'right' }, // Base
            7: { halign: 'right' }, // Bruto
            8: { halign: 'right', fontStyle: 'bold' }  // Retención
        },
        // Pie de página de la tabla (Totales)
        footStyles: {
            fillColor: [240, 240, 240],
            textColor: 0,
            fontStyle: 'bold',
            halign: 'right'
        },
        didParseCell: function(data) {
            // Ajuste visual para filas de "Subtotales" si usas Mes Completo
            if (data.row.raw && data.row.raw.innerText && data.row.raw.innerText.includes('SUBTOTAL')) {
                data.cell.styles.fillColor = [255, 243, 224]; // Naranja suave
                data.cell.styles.fontStyle = 'bold';
            }
        }
    });

    // 5. Descargar
    const mPadded = String(m).padStart(2, '0');
    let suffix = "Mes_Completo";
    if (p === '1') suffix = "1ra_Quincena";
    else if (p === '2') suffix = "2da_Quincena";
    
    const fileName = `Reporte_${y}-${mPadded}_-_${suffix}.pdf`;
    doc.save(fileName);
}

// --- EXPORTAR PROPUESTA A EXCEL (Movido a exports.js) ---
window.exportProposalToExcel = function() {
    // Intentamos obtener datos de diferentes fuentes posibles en el estado
    let dataToExport = [];

    // 1. Si existe cache estructurado (lo ideal)
    if (state.proposalCache && Object.keys(state.proposalCache).length > 0) {
        const cuits = Object.keys(state.proposalCache);
        cuits.forEach(cuit => {
            const item = state.proposalCache[cuit];
            // Solo exportamos si hay algo relevante (deuda o retención)
            if (item.totalDebt > 0 || item.calc.retentionAmount > 0) {
                dataToExport.push({
                    "Proveedor": item.vendor,
                    "CUIT": item.cuit,
                    "Régimen": item.sup ? item.sup.defaultRegime : '-',
                    "Deuda Total": item.totalDebt,
                    "Base Imponible": item.totalBase,
                    "Retención Calc.": item.calc.retentionAmount,
                    "Neto a Pagar": Math.max(0, item.netDebtToPay - item.calc.retentionAmount),
                    "Modo": item.mode === 'invoice' ? 'Por Factura' : 'Al Día'
                });
            }
        });
    } 
    // 2. Fallback: Si no hay cache pero la tabla está visible (intentamos leer del DOM o estado simple)
    else if (state.lastProposalList && state.lastProposalList.length > 0) {
         // Si guardaste la lista simple en algún momento
         dataToExport = state.lastProposalList;
    }

    if (dataToExport.length === 0) {
        return Swal.fire('Info', 'No hay datos de propuesta para exportar. Genere una primero.', 'info');
    }

    try {
        if(typeof XLSX === 'undefined') return Swal.fire('Error', 'Librería XLSX no cargada.', 'error');

        const ws = XLSX.utils.json_to_sheet(dataToExport);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Propuesta Pago");
        
        const dateStr = new Date().toISOString().slice(0,10);
        const coName = state.currentCompany ? state.currentCompany.name : 'Empresa';
        XLSX.writeFile(wb, `Propuesta_${coName}_${dateStr}.xlsx`);
        
    } catch(e) {
        console.error("Error exportando propuesta:", e);
        Swal.fire('Error', 'Falló la generación del Excel: ' + e.message, 'error');
    }
}

// --- GENERAR TXT SUJETOS RETENIDOS (SICORE) ---
window.exportSicoreSuppliersTxt = async function() { // <-- CAMBIO A ASYNC
    // 1. Obtener los IDs de los proveedores seleccionados (tildados en la grilla)
    const selectedIds = Array.from(document.querySelectorAll('.sup-chk:checked')).map(c => c.value);

    // 2. Validar que haya al menos uno tildado
    if (selectedIds.length === 0) {
        return Swal.fire('Atención', 'Seleccione al menos un proveedor tildando la casilla correspondiente en la tabla.', 'warning');
    }

    // 3. Obtener los datos reales buscando en la caché correcta (state.suppliersCache)
    const suppliersToExport = state.suppliersCache.filter(s => selectedIds.includes(s.id));

    if (!suppliersToExport || suppliersToExport.length === 0) {
        return Swal.fire('Atención', 'No se encontraron los datos de los proveedores seleccionados.', 'warning');
    }

    let txtContent = "";

    // Función auxiliar para quitar tildes y caracteres especiales (SIAP no los soporta)
    const cleanAfipText = (str) => {
        return String(str || '')
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Quita tildes (ó -> o)
            .replace(/[^a-zA-Z0-9\s-]/g, "") // Deja solo letras, números, espacios y guiones
            .toUpperCase(); // SIAP prefiere mayúsculas
    };

    suppliersToExport.forEach(s => {
        // 1. Número de Documento (11) - Limpiamos guiones
        const cuit = String(s.cuit || '').replace(/\D/g, '').padEnd(11, ' ').substring(0, 11);
        
        // 2. Razón Social (20) - Truncamos y rellenamos a la derecha
        const name = cleanAfipText(s.name).padEnd(20, ' ').substring(0, 20);
        
        // 3. Domicilio Fiscal (20)
        const street = cleanAfipText((s.address || {}).street || s.address).padEnd(20, ' ').substring(0, 20);
        
        // 4. Localidad (20)
        const city = cleanAfipText((s.address || {}).city || s.city).padEnd(20, ' ').substring(0, 20);
        
        // 5. Provincia (2) - Ya tenemos el selector numérico de AFIP
        let prov = String(s.province || '00');
        // Por si había un dato viejo escrito en texto que no se actualizó manual, intentamos mapearlo rápido
        if(isNaN(prov)) {
             if(prov.toLowerCase().includes('mendoza')) prov = '07';
             else if(prov.toLowerCase().includes('buenos aires')) prov = '01';
             else if(prov.toLowerCase().includes('cordoba')) prov = '03';
             else prov = '00';
        }
        prov = prov.padStart(2, '0').substring(0, 2);
        
        // 6. Código Postal (8)
        const cp = String((s.address || {}).zip || s.zip || '0000').padEnd(8, ' ').substring(0, 8);
        
        // 7. Tipo de Documento (2) - 80 = CUIT
        const tipoDoc = "80";

        // Unimos la línea respetando el diseño exacto
        const line = `${cuit}${name}${street}${city}${prov}${cp}${tipoDoc}`;
        txtContent += line + "\r\n";
    });

    // 4. Descargar el archivo
    const blob = new Blob([txtContent], { type: "text/plain;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    const coName = state.currentCompany ? state.currentCompany.name.replace(/ /g, '_') : 'Empresa';
    link.download = `Sujetos_Retenidos_SICORE_${coName}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // --- NUEVO: PREGUNTAR SI SE MARCAN COMO SUBIDOS AL SICORE ---
    const res = await Swal.fire({
        title: 'Exportación Exitosa',
        text: `¿Desea marcar a estos ${suppliersToExport.length} proveedores como "Subidos al SICORE"?`,
        icon: 'question',
        showCancelButton: true,
        confirmButtonColor: '#0288d1',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Sí, marcarlos',
        cancelButtonText: 'No'
    });

    if (res.isConfirmed) {
        try {
            Swal.fire({ title: 'Marcando...', didOpen: () => Swal.showLoading() });
            const batch = db.batch();
            const colRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
            
            selectedIds.forEach(id => {
                // Actualizamos Firebase
                batch.update(colRef.doc(id), { uploadedToSicore: true });
                // Actualizamos caché en memoria al instante
                const sup = state.suppliersCache.find(s => s.id === id);
                if (sup) sup.uploadedToSicore = true;
            });
            
            await batch.commit();
            Swal.fire('Marcados', 'Los proveedores fueron marcados exitosamente.', 'success');
            // Refrescamos la pantalla para que aparezca la etiqueta azul
            if (typeof window.filterSuppliersUI === 'function') window.filterSuppliersUI();
        } catch (error) {
            console.error("Error marcando proveedores:", error);
            Swal.fire('Error', 'Hubo un problema al guardar la marca.', 'error');
        }
    }
}

// =====================================================================
// --- EXPORTAR CUENTAS CORRIENTES (TOTALES Y BASES) ---
// =====================================================================

window.exportCtaCteTotalesExcel = function() {
    if (!window.currentCtaCteData || window.currentCtaCteData.type !== 'totales') return;
    const data = window.currentCtaCteData.entries.map(e => ({
        'Fecha': formatDate(e.date),
        'Concepto': e.concept,
        'Debe (+)': e.debe,
        'Haber (-)': e.haber,
        'Saldo Neto': e.saldo
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "CtaCte_Dinero");
    XLSX.writeFile(wb, `CtaCte_Dinero_${window.currentCtaCteData.cuit}.xlsx`);
}

window.exportCtaCteTotalesPDF = function() {
    if (!window.currentCtaCteData || window.currentCtaCteData.type !== 'totales') return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    
    doc.setFontSize(16); doc.setFont(undefined, 'bold');
    doc.text(`Cuenta Corriente (Dinero)`, 14, 15);
    doc.setFontSize(11); doc.setFont(undefined, 'normal');
    doc.text(`Proveedor: ${window.currentCtaCteData.name}`, 14, 22);
    doc.text(`CUIT: ${window.currentCtaCteData.cuit}`, 14, 28);

    const bodyData = window.currentCtaCteData.entries.map(e => [
        formatDate(e.date), e.concept,
        e.debe > 0 ? `$ ${formatCurrency(e.debe)}` : '',
        e.haber > 0 ? `$ ${formatCurrency(e.haber)}` : '',
        `$ ${formatCurrency(e.saldo)}`
    ]);

    doc.autoTable({
        startY: 34,
        head: [['Fecha', 'Concepto', 'Debe (+)', 'Haber (-)', 'Saldo Neto']],
        body: bodyData,
        theme: 'grid',
        headStyles: { fillColor: [13, 71, 161] }, // Azul
        columnStyles: { 
            0: {cellWidth: 20}, 
            2: {halign: 'right'}, 
            3: {halign: 'right'}, 
            4: {halign: 'right', fontStyle: 'bold'} 
        }
    });
    doc.save(`CtaCte_Dinero_${window.currentCtaCteData.cuit}.pdf`);
}

window.exportCtaCteBasesExcel = function() {
    if (!window.currentCtaCteData || window.currentCtaCteData.type !== 'bases') return;
    const data = window.currentCtaCteData.entries.map(e => ({
        'Fecha': formatDate(e.date),
        'Concepto': e.concept,
        'A Favor Empresa (+)': e.aFavorEmpresa,
        'A Favor ARCA (-)': e.aFavorArca,
        'Saldo Acum.': e.saldo
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "CtaCte_Bases");
    XLSX.writeFile(wb, `CtaCte_Bases_${window.currentCtaCteData.cuit}.xlsx`);
}

window.exportCtaCteBasesPDF = function() {
    if (!window.currentCtaCteData || window.currentCtaCteData.type !== 'bases') return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    
    doc.setFontSize(16); doc.setFont(undefined, 'bold');
    doc.text(`Cuenta Corriente de Bases`, 14, 15);
    doc.setFontSize(11); doc.setFont(undefined, 'normal');
    doc.text(`Proveedor: ${window.currentCtaCteData.name}`, 14, 22);
    doc.text(`CUIT: ${window.currentCtaCteData.cuit}`, 14, 28);

    const bodyData = window.currentCtaCteData.entries.map(e => [
        formatDate(e.date), e.concept,
        e.aFavorEmpresa > 0 ? `+ $ ${formatCurrency(e.aFavorEmpresa)}` : '',
        e.aFavorArca > 0 ? `- $ ${formatCurrency(e.aFavorArca)}` : '',
        `$ ${formatCurrency(e.saldo)}`
    ]);

    doc.autoTable({
        startY: 34,
        head: [['Fecha', 'Concepto', 'A Favor Empresa (+)', 'A Favor ARCA (-)', 'Saldo Acum.']],
        body: bodyData,
        theme: 'grid',
        headStyles: { fillColor: [230, 81, 0] }, // Naranja
        columnStyles: { 
            0: {cellWidth: 20},
            2: {halign: 'right', textColor: [230, 81, 0]}, 
            3: {halign: 'right', textColor: [46, 125, 50]}, 
            4: {halign: 'right', fontStyle: 'bold'} 
        }
    });
    doc.save(`CtaCte_Bases_${window.currentCtaCteData.cuit}.pdf`);
}