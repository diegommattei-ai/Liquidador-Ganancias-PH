// js/import.js
import { db, ADMIN_EMAIL } from './firebase-config.js';
import { state } from './state.js';
import { round2 } from './utils.js';

// --- CARGAR CONFIGURACIÓN Y PRESETS ---
window.loadImportConfigUI = async function () {
    const select = document.getElementById('importPresetSelect');
    if (!select) return;

    // 1. Cargar la lista de formatos (Presets)
    await window.loadImportPresets();

    // 2. Si hay una configuración guardada en la empresa (Personalizado) y no hay preset seleccionado
    if (state.currentCompany && state.currentCompany.importConfig && !select.value) {
        applyConfigToInputs(state.currentCompany.importConfig);
    }
}

// Función auxiliar para llenar los inputs del formulario
function applyConfigToInputs(c) {
    if (!c) return;
    if (c.headerRow) document.getElementById('cfgHeaderRow').value = c.headerRow;
    if (c.date) document.getElementById('cfgDate').value = c.date;
    if (c.dateFormat) document.getElementById('cfgDateFormat').value = c.dateFormat || "DD/MM";
    if (c.vendor) document.getElementById('cfgVendor').value = c.vendor;
    if (c.cuit) document.getElementById('cfgCuit').value = c.cuit;
    if (c.typeCol) document.getElementById('cfgTypeCol').value = c.typeCol;
    if (c.letter) document.getElementById('cfgLetter').value = c.letter;
    if (c.pos) document.getElementById('cfgPos').value = c.pos;
    if (c.num) document.getElementById('cfgNum').value = c.num;
    if (c.baseCols) document.getElementById('cfgBase').value = c.baseCols;
    if (c.total) document.getElementById('cfgTotal').value = c.total;
    if (c.mult) document.getElementById('cfgMult').value = c.mult || 1;

    // Checkbox Unificado
    if (c.unified !== undefined) {
        document.getElementById('cfgUnified').checked = c.unified;
        if (window.toggleUnifiedConfig) window.toggleUnifiedConfig();
    }
}

// --- GESTIÓN DE PRESETS (FORMATOS) ---

window.loadImportPresets = async function () {
    const select = document.getElementById('importPresetSelect');
    const toolsDiv = document.getElementById('adminPresetTools');

    // A. SEGURIDAD: Mostrar herramientas solo si es ADMIN
    if (state.currentUser && state.currentUser.email === ADMIN_EMAIL) {
        if (toolsDiv) toolsDiv.style.display = 'flex';
    } else {
        if (toolsDiv) toolsDiv.style.display = 'none';
    }

    // B. CARGAR DATOS: Cargar desde caché o DB
    if (!state.presetsCache || state.presetsCache.length === 0) {
        try {
            const snap = await db.collection('import_presets').orderBy('name').get();
            state.presetsCache = [];
            snap.forEach(doc => state.presetsCache.push({ id: doc.id, ...doc.data() }));
        } catch (e) {
            console.error("Error loading presets", e);
            if (e.message && e.message.includes('index')) {
                const snap = await db.collection('import_presets').get();
                state.presetsCache = [];
                snap.forEach(doc => state.presetsCache.push({ id: doc.id, ...doc.data() }));
            }
        }
    }

    // C. RENDERIZAR SELECT
    const currentVal = select.value;
    select.innerHTML = '<option value="">Personalizado / Guardado en Empresa</option>';

    state.presetsCache.forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.innerText = p.name;
        select.appendChild(opt);
    });

    select.value = currentVal;
}

window.applyImportPreset = function () {
    const id = document.getElementById('importPresetSelect').value;
    const descP = document.getElementById('presetDescription');

    const btnEdit = document.getElementById('btnEditPreset');
    const btnDel = document.getElementById('btnDelPreset');

    if (!id) {
        if (descP) descP.style.display = 'none';
        if (btnEdit) btnEdit.style.display = 'none';
        if (btnDel) btnDel.style.display = 'none';

        if (state.currentCompany && state.currentCompany.importConfig) {
            applyConfigToInputs(state.currentCompany.importConfig);
        }
        return;
    }

    const preset = state.presetsCache.find(p => p.id === id);
    if (preset && preset.config) {
        applyConfigToInputs(preset.config);

        if (descP) {
            if (preset.description) {
                descP.innerText = "📝 Nota: " + preset.description;
                descP.style.display = 'block';
            } else {
                descP.style.display = 'none';
            }
        }

        if (state.currentUser && state.currentUser.email === ADMIN_EMAIL) {
            if (btnEdit) btnEdit.style.display = 'block';
            if (btnDel) btnDel.style.display = 'block';
        }

        const Toast = Swal.mixin({ toast: true, position: 'top-end', showConfirmButton: false, timer: 2000 });
        Toast.fire({ icon: 'success', title: `Cargado: ${preset.name}` });
    }
}

// 1. GUARDAR NUEVO
window.saveImportPreset = async function () {
    const name = prompt("Nombre del Nuevo Formato (Ej: Sistema Tango):");
    if (!name) return;
    const desc = prompt("Comentario/Instrucción (Opcional):", "");

    const currentConfig = getCurrentConfigFromUI();

    try {
        await db.collection('import_presets').add({
            name: name,
            description: desc || "",
            config: currentConfig
        });

        state.presetsCache = [];
        await window.loadImportPresets();

        const newP = state.presetsCache.find(p => p.name === name);
        if (newP) {
            document.getElementById('importPresetSelect').value = newP.id;
            window.applyImportPreset();
        }

        Swal.fire('Creado', `Formato "${name}" guardado para todos.`, 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// 2. EDITAR EXISTENTE
window.editImportPreset = async function () {
    const id = document.getElementById('importPresetSelect').value;
    if (!id) return;
    const preset = state.presetsCache.find(p => p.id === id);

    if (!confirm(`¿Sobrescribir el formato "${preset.name}" con la configuración actual de la pantalla?`)) return;

    const newName = prompt("Editar Nombre:", preset.name);
    if (newName === null) return;
    const newDesc = prompt("Editar Comentario:", preset.description || "");
    if (newDesc === null) return;

    const currentConfig = getCurrentConfigFromUI();

    try {
        await db.collection('import_presets').doc(id).update({
            name: newName,
            description: newDesc,
            config: currentConfig
        });

        state.presetsCache = [];
        await window.loadImportPresets();

        document.getElementById('importPresetSelect').value = id;
        window.applyImportPreset();

        Swal.fire('Actualizado', 'El formato se ha modificado correctamente.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

// 3. ELIMINAR
window.deleteImportPreset = async function () {
    const id = document.getElementById('importPresetSelect').value;
    if (!id) return;
    const preset = state.presetsCache.find(p => p.id === id);

    if (!confirm(`⚠️ ¿Eliminar definitivamente el formato "${preset.name}"? Nadie podrá volver a usarlo.`)) return;

    try {
        await db.collection('import_presets').doc(id).delete();

        state.presetsCache = [];
        await window.loadImportPresets();
        window.applyImportPreset();

        Swal.fire('Eliminado', 'Formato borrado.', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}

function getCurrentConfigFromUI() {
    return {
        headerRow: parseInt(document.getElementById('cfgHeaderRow').value) || 1,
        date: document.getElementById('cfgDate').value,
        dateFormat: document.getElementById('cfgDateFormat').value,
        vendor: document.getElementById('cfgVendor').value,
        cuit: document.getElementById('cfgCuit').value,
        typeCol: document.getElementById('cfgTypeCol').value,
        letter: document.getElementById('cfgLetter').value,
        pos: document.getElementById('cfgPos').value,
        num: document.getElementById('cfgNum').value,
        baseCols: document.getElementById('cfgBase').value,
        total: document.getElementById('cfgTotal').value,
        unified: document.getElementById('cfgUnified').checked,
        mult: document.getElementById('cfgMult').value
    };
}

window.toggleUnifiedConfig = function () {
    const isUnified = document.getElementById('cfgUnified').checked;
    const inputs = ['cfgTypeCol', 'cfgLetter', 'cfgPos'];
    inputs.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.disabled = isUnified;
            el.style.backgroundColor = isUnified ? '#f0f0f0' : '#fff';
        }
    });
    const msg = document.getElementById('unifiedMsg');
    if (msg) msg.style.display = isUnified ? 'block' : 'none';
}

function parseImportMoney(valStr) {
    if (typeof valStr === 'number') return valStr;
    if (!valStr || typeof valStr !== 'string') return 0;
    let clean = valStr.trim();

    // NUEVO: Detectar negativo incluso si Excel lo puso entre paréntesis
    let isNegative = clean.includes('-') || (clean.startsWith('(') && clean.endsWith(')'));

    const lastComma = clean.lastIndexOf(',');
    const lastDot = clean.lastIndexOf('.');
    if (lastComma > lastDot) {
        clean = clean.replace(/\./g, '').replace(',', '.');
    } else if (lastComma < lastDot) {
        clean = clean.replace(/,/g, '');
    }
    clean = clean.replace(/[^0-9.]/g, ''); // Quitamos todo menos números y puntos

    let val = parseFloat(clean) || 0;
    return isNegative ? -val : val;
}

function parseImportDate(valStr) {
    if (!valStr) return "";
    if (valStr instanceof Date) return valStr.toISOString().split('T')[0];
    const s = String(valStr).trim();

    // Si ya viene en formato YYYY-MM-DD
    if (s.match(/^\d{4}-\d{2}-\d{2}$/)) return s;

    // Lee estricto tal cual viene
    const match = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (match) {
        let day = match[1].padStart(2, '0');
        let month = match[2].padStart(2, '0');
        let year = match[3];
        if (year.length === 2) year = "20" + year;

        return `${year}-${month}-${day}`;
    }
    return "";
}

window.processImport = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Su plan se encuentra vencido. No es posible importar comprobantes.', 'error');
    if (!state.currentCompany) return Swal.fire("Atención", "Seleccione una empresa primero.", "warning");
    const fileInput = document.getElementById('fileImport');
    const file = fileInput.files[0];
    if (!file) return Swal.fire("Atención", "Seleccione un archivo Excel.", "warning");

    // Obtener configuración UI
    const headerRowInput = parseInt(document.getElementById('cfgHeaderRow').value) || 1;
    const isUnified = document.getElementById('cfgUnified').checked;

    // Guardar Configuración
    db.collection('companies').doc(state.currentCompany.id).update({
        importConfig: {
            headerRow: headerRowInput,
            date: document.getElementById('cfgDate').value,
            vendor: document.getElementById('cfgVendor').value,
            cuit: document.getElementById('cfgCuit').value,
            typeCol: document.getElementById('cfgTypeCol').value,
            letter: document.getElementById('cfgLetter').value,
            pos: document.getElementById('cfgPos').value,
            num: document.getElementById('cfgNum').value,
            baseCols: document.getElementById('cfgBase').value,
            total: document.getElementById('cfgTotal').value,
            unified: isUnified,
            mult: document.getElementById('cfgMult').value
        }
    }).catch(e => console.log("Config save error", e));

    const reader = new FileReader();

    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const wb = XLSX.read(data, { type: 'array' });
            const json = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: "" });

            const hIdx = headerRowInput - 1;
            if (hIdx < 0 || hIdx >= json.length) {
                return Swal.fire('Error', `La fila de títulos indicada (${headerRowInput}) no existe.`, 'error');
            }

            const headerRowData = json[hIdx].map(c => String(c).toLowerCase());

            // Configuración del objeto de lectura
            const cfg = {
                date: document.getElementById('cfgDate').value.toLowerCase().trim(),
                vendor: document.getElementById('cfgVendor').value.toLowerCase().trim(),
                cuit: document.getElementById('cfgCuit').value.toLowerCase().trim(),
                type: document.getElementById('cfgTypeCol').value.toLowerCase().trim(),
                letter: document.getElementById('cfgLetter').value.toLowerCase().trim(),
                pos: document.getElementById('cfgPos').value.toLowerCase().trim(),
                num: document.getElementById('cfgNum').value.toLowerCase().trim(),
                baseCols: document.getElementById('cfgBase').value.toLowerCase().split(',').map(s => s.trim()),
                total: document.getElementById('cfgTotal').value.toLowerCase().trim()
            };

            let map = { date: -1, vendor: -1, cuit: -1, type: -1, letter: -1, pos: -1, number: -1, total: -1, baseIndices: [] };

            map.date = headerRowData.findIndex(c => c.includes(cfg.date));
            map.vendor = headerRowData.findIndex(c => c.includes(cfg.vendor));
            map.cuit = headerRowData.findIndex(c => c.includes(cfg.cuit));
            map.total = headerRowData.findIndex(c => c.includes(cfg.total));

            if (!isUnified) {
                map.type = headerRowData.findIndex(c => c.includes(cfg.type));
                map.letter = headerRowData.findIndex(c => c.includes(cfg.letter));
                map.pos = headerRowData.findIndex(c => c.includes(cfg.pos));
                map.number = headerRowData.findIndex(c => c.includes(cfg.num));
            } else {
                map.number = headerRowData.findIndex(c => c.includes(cfg.num));
            }

            cfg.baseCols.forEach(colName => {
                if (!colName) return;
                const idx = headerRowData.findIndex(c => c.includes(colName));
                if (idx > -1 && !map.baseIndices.includes(idx) && idx !== map.total) {
                    map.baseIndices.push(idx);
                }
            });

            if (map.date === -1 || map.total === -1) {
                return Swal.fire('Error de Mapeo', `No se encontraron las columnas clave en la fila ${headerRowInput}.`, 'error');
            }

            const invRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');
            const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');

            // --- LÓGICA DE DETECCIÓN DE DUPLICADOS ---
            const existingMap = {};
            (await invRef.get()).forEach(d => {
                const inv = d.data();
                const key = `${inv.cuit}_${inv.total}`; // Clave primaria: CUIT + Total
                if (!existingMap[key]) existingMap[key] = [];
                existingMap[key].push(inv);
            });

            const existingSuppliers = new Set();
            (await supRef.get()).forEach(d => existingSuppliers.add(d.id));

            const batchId = Date.now().toString();
            const batch = db.batch();

            // Contadores y arrays temporales para el proceso interactivo
            let countExactDup = 0;
            let countDiffDate = 0;
            let countDiffNum = 0;

            let diffDateDups = [];
            let diffNumDups = [];
            let validInvoices = [];
            const suppliersToCreate = new Map();

            // Leer datos desde la fila siguiente a los títulos
            const dataRows = json.slice(hIdx + 1);

            Swal.fire({
                title: 'Analizando comprobantes...',
                html: '<div style="margin-top:10px;">Revisando duplicados e inconsistencias...</div>',
                allowOutsideClick: false,
                showConfirmButton: false, // <-- NUEVO: Oculta el botón para que no se tranque el loader
                didOpen: () => Swal.showLoading()
            });

            // =========================================================
            // FASE 1: LECTURA Y CLASIFICACIÓN DE DUPLICADOS
            // =========================================================
            for (let i = 0; i < dataRows.length; i++) {
                const row = dataRows[i];
                if (!row[map.date] && !row[map.total]) continue;

                const finalDate = parseImportDate(row[map.date]);
                if (!finalDate) continue;

                let cuit = "0";
                if (map.cuit > -1 && row[map.cuit]) {
                    cuit = String(row[map.cuit]).replace(/[^0-9]/g, '');
                }
                if (!cuit || cuit.length < 6) cuit = "0";

                const vendor = (map.vendor > -1 && row[map.vendor]) ? String(row[map.vendor]).trim() : "Proveedor Desconocido";

                let type = "FC", letter = "A", pos = "00000", num = "00000000";
                if (isUnified && map.number > -1) {
                    const rawStr = String(row[map.number]).toUpperCase();
                    if (rawStr.includes('NC') || rawStr.includes('CREDITO')) type = "NC";
                    else if (rawStr.includes('ND') || rawStr.includes('DEBITO')) type = "ND";
                    else if (rawStr.includes('REC')) type = "REC";

                    const lMatch = rawStr.match(/\s([ABCEM])\s/);
                    if (lMatch) letter = lMatch[1];
                    else if (rawStr.includes(' A-') || rawStr.includes(' A ')) letter = 'A';
                    else if (rawStr.includes(' B-') || rawStr.includes(' B ')) letter = 'B';
                    else if (rawStr.includes(' C-') || rawStr.includes(' C ')) letter = 'C';
                    else if (rawStr.includes(' M-') || rawStr.includes(' M ')) letter = 'M';

                    const nums = rawStr.match(/\d+/g);
                    if (nums && nums.length >= 2) {
                        pos = nums[nums.length - 2].slice(-5).padStart(5, '0');
                        num = nums[nums.length - 1].slice(-8).padStart(8, '0');
                    } else if (nums) {
                        num = nums[0].padStart(8, '0');
                    }
                } else {
                    if (map.type > -1 && row[map.type]) {
                        const t = String(row[map.type]).toUpperCase();
                        if (t.includes('NC') || t.includes('CRED')) type = "NC";
                        else if (t.includes('ND') || t.includes('DEB')) type = "ND";
                        else if (t.includes('REC')) type = "REC";
                    }
                    if (map.letter > -1 && row[map.letter]) {
                        const l = String(row[map.letter]).toUpperCase().replace(/[^ABCEM]/g, '');
                        if (l.length > 0) letter = l[0];
                    }
                    if (map.pos > -1 && row[map.pos]) pos = String(row[map.pos]).replace(/\D/g, '').padStart(5, '0');
                    if (map.number > -1 && row[map.number]) num = String(row[map.number]).replace(/\D/g, '').padStart(8, '0');
                }

                const fullNum = `${type} ${letter}-${pos}-${num}`;
                const mult = parseFloat(document.getElementById('cfgMult').value) || 1;
                const total = round2(parseImportMoney(row[map.total]) * mult);
                if (Math.abs(total) < 0.01) continue;

                let taxBase = 0;
                if (map.baseIndices.length > 0) {
                    map.baseIndices.forEach(idx => {
                        taxBase += round2(parseImportMoney(row[idx]) * mult);
                    });
                } else {
                    taxBase = total;
                }
                taxBase = round2(taxBase);

                const currentKey = `${cuit}_${total}`;
                let isDuplicate = false;
                let matchType = 'none';
                let conflictingInv = null;

                if (existingMap[currentKey]) {
                    for (const oldInv of existingMap[currentKey]) {

                        // --- NUEVO: Tolerancia inteligente a fechas invertidas ---
                        let matchDate = (oldInv.date === finalDate);
                        if (!matchDate) {
                            const p = finalDate.split('-');
                            // Si la fecha está cruzada (ej: 2026-21-02 vs 2026-02-21), la damos por válida
                            if (p.length === 3) {
                                const invertedDate = `${p[0]}-${p[2]}-${p[1]}`;
                                if (oldInv.date === invertedDate) {
                                    matchDate = true;
                                }
                            }
                        }
                        // --------------------------------------------------------

                        const matchNum = (oldInv.type === type && oldInv.letter === letter && oldInv.pos === pos && oldInv.number === num);

                        if (matchDate && matchNum) {
                            isDuplicate = true;
                            matchType = 'exact';
                            break;
                        } else if (matchNum && !matchDate) {
                            isDuplicate = true;
                            matchType = 'diffDate';
                            conflictingInv = oldInv;
                        } else if (matchDate && !matchNum) {
                            isDuplicate = true;
                            matchType = 'diffNum';
                            conflictingInv = oldInv;
                        }
                    }
                }

                const invData = {
                    date: finalDate, vendor, cuit, type, letter, pos, number: num, fullNum,
                    total, taxBase, balance: total, status: 'pending', batchId: batchId,
                    createdBy: state.currentUser.email
                };

                if (isDuplicate) {
                    if (matchType === 'exact') {
                        countExactDup++; // Los exactos se descartan en silencio
                    } else if (matchType === 'diffDate') {
                        invData._oldDate = conflictingInv.date; // Le pegamos la fecha vieja
                        diffDateDups.push(invData);
                    } else if (matchType === 'diffNum') {
                        // Le pegamos el número viejo
                        invData._oldNum = conflictingInv.fullNum || `${conflictingInv.type} ${conflictingInv.letter}-${conflictingInv.pos}-${conflictingInv.number}`;
                        diffNumDups.push(invData);
                    }
                } else {
                    validInvoices.push(invData);
                    // Si es nuevo, lo agregamos al mapa temporal para no duplicarlo dentro del mismo Excel (AHORA INCLUIMOS FULLNUM)
                    if (!existingMap[currentKey]) existingMap[currentKey] = [];
                    existingMap[currentKey].push({ type: type, letter: letter, pos: pos, number: num, fullNum: fullNum, date: finalDate, total: total });
                }
            }

            Swal.hideLoading(); // <-- NUEVO: Apaga los círculos a la fuerza
            Swal.close();
            await new Promise(r => setTimeout(r, 150)); // <-- NUEVO: Micro-pausa para limpiar el HTML

            // =========================================================
            // FASE 2: PREGUNTAS INTERACTIVAS AL USUARIO
            // =========================================================

            // Formateadores rápidos para que el cartel se lea lindo
            const formatD = (dStr) => dStr.split('-').reverse().join('/');
            const formatC = (n) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

            // 2.1 Mismo Número, Distinta Fecha
            if (diffDateDups.length > 0) {
                const res = await Swal.fire({
                    title: 'Conflictos de Fecha',
                    html: `Se detectaron <b>${diffDateDups.length}</b> comprobantes que tienen el mismo CUIT, Monto y N° de Comprobante, pero con <b>DISTINTA FECHA</b>.<br><br>¿Desea revisarlos uno por uno para elegir cuáles importar, o prefiere descartar este grupo entero?`,
                    icon: 'warning',
                    showDenyButton: true,
                    confirmButtonText: 'Revisar uno por uno',
                    denyButtonText: 'Descartar todos',
                    allowOutsideClick: false
                });

                if (res.isConfirmed) {
                    for (let i = 0; i < diffDateDups.length; i++) {
                        const dup = diffDateDups[i];
                        const ans = await Swal.fire({
                            title: `Revisar Fecha [${i + 1}/${diffDateDups.length}]`,
                            html: `<b>Proveedor:</b> ${dup.vendor} (CUIT: ${dup.cuit})<br>
                                   <b>Comprobante:</b> ${dup.fullNum}<br>
                                   <b>Monto Total:</b> $${formatC(dup.total)}<br><br>
                                   <div style="background:#f1f8e9; padding:8px; border-radius:5px; margin-bottom:5px; border: 1px solid #c5e1a5; text-align:left;">
                                       <b>📅 Fecha ya registrada:</b> ${formatD(dup._oldDate)}
                                   </div>
                                   <div style="background:#fff3e0; padding:8px; border-radius:5px; border: 1px solid #ffe0b2; text-align:left;">
                                       <b>⚠️ Nueva Fecha a importar:</b> <span style="color:#e65100; font-weight:bold;">${formatD(dup.date)}</span>
                                   </div><br>
                                   ¿Desea FORZAR la importación de este comprobante?`,
                            icon: 'question',
                            showDenyButton: true,
                            confirmButtonColor: '#2e7d32',
                            confirmButtonText: '✔️ Sí, Importar',
                            denyButtonText: '✖️ No, Descartar',
                            allowOutsideClick: false
                        });

                        if (ans.isConfirmed) {
                            validInvoices.push(dup);
                            const currentKey = `${dup.cuit}_${dup.total}`;
                            if (!existingMap[currentKey]) existingMap[currentKey] = [];
                            existingMap[currentKey].push({ type: dup.type, letter: dup.letter, pos: dup.pos, number: dup.number, date: dup.date, total: dup.total });
                        } else {
                            countDiffDate++;
                        }
                    }
                } else {
                    countDiffDate += diffDateDups.length;
                }
            }

            // 2.2 Misma Fecha, Distinto Número
            if (diffNumDups.length > 0) {
                const res = await Swal.fire({
                    title: 'Conflictos de Número',
                    html: `Se detectaron <b>${diffNumDups.length}</b> comprobantes que tienen el mismo CUIT, Monto y Fecha, pero con <b>DISTINTO N° DE COMPROBANTE</b>.<br><br>¿Desea revisarlos uno por uno para elegir cuáles importar, o prefiere descartar este grupo entero?`,
                    icon: 'warning',
                    showDenyButton: true,
                    confirmButtonText: 'Revisar uno por uno',
                    denyButtonText: 'Descartar todos',
                    allowOutsideClick: false
                });

                if (res.isConfirmed) {
                    for (let i = 0; i < diffNumDups.length; i++) {
                        const dup = diffNumDups[i];
                        const ans = await Swal.fire({
                            title: `Revisar Número [${i + 1}/${diffNumDups.length}]`,
                            html: `<b>Proveedor:</b> ${dup.vendor} (CUIT: ${dup.cuit})<br>
                                   <b>Fecha:</b> ${formatD(dup.date)}<br>
                                   <b>Monto Total:</b> $${formatC(dup.total)}<br><br>
                                   <div style="background:#f1f8e9; padding:8px; border-radius:5px; margin-bottom:5px; border: 1px solid #c5e1a5; text-align:left;">
                                       <b>📄 Comp. ya registrado:</b> ${dup._oldNum}
                                   </div>
                                   <div style="background:#fff3e0; padding:8px; border-radius:5px; border: 1px solid #ffe0b2; text-align:left;">
                                       <b>⚠️ Nuevo Comp. a importar:</b> <span style="color:#e65100; font-weight:bold;">${dup.fullNum}</span>
                                   </div><br>
                                   ¿Desea FORZAR la importación de este comprobante?`,
                            icon: 'question',
                            showDenyButton: true,
                            confirmButtonColor: '#2e7d32',
                            confirmButtonText: '✔️ Sí, Importar',
                            denyButtonText: '✖️ No, Descartar',
                            allowOutsideClick: false
                        });

                        if (ans.isConfirmed) {
                            validInvoices.push(dup);
                            const currentKey = `${dup.cuit}_${dup.total}`;
                            if (!existingMap[currentKey]) existingMap[currentKey] = [];
                            existingMap[currentKey].push({ type: dup.type, letter: dup.letter, pos: dup.pos, number: dup.number, date: dup.date, total: dup.total });
                        } else {
                            countDiffNum++;
                        }
                    }
                } else {
                    countDiffNum += diffNumDups.length;
                }
            }

            // =========================================================
            // FASE 3: ESCRITURA EN BATCH DE LOS FINALMENTE APROBADOS
            // =========================================================
            let count = 0;
            let importTotalSum = 0;

            if (validInvoices.length > 0) {
                Swal.fire({ title: 'Guardando comprobantes...', showConfirmButton: false, didOpen: () => Swal.showLoading() });

                for (const inv of validInvoices) {
                    if (!existingSuppliers.has(inv.cuit) && !suppliersToCreate.has(inv.cuit)) {
                        let autoCond = 'RI';
                        if (inv.letter === 'C') autoCond = 'MX';
                        suppliersToCreate.set(inv.cuit, {
                            name: inv.vendor, cuit: inv.cuit, cond: autoCond,
                            subjectCategory: (autoCond === 'RI') ? 'c' : 'h',
                            defaultRegime: "", address: { street: "", city: "" },
                            createdAt: new Date().toISOString()
                        });
                    }

                    batch.set(invRef.doc(), inv);
                    count++;
                    importTotalSum += inv.total;
                }

                suppliersToCreate.forEach((data, id) => {
                    batch.set(supRef.doc(id), data);
                });

                batch.set(db.collection('companies').doc(state.currentCompany.id).collection('import_logs').doc(batchId), {
                    timestamp: new Date().toISOString(),
                    fileName: file.name,
                    count,
                    totalSum: importTotalSum,
                    batchId,
                    user: state.currentUser.email
                });

                await batch.commit();

                // --- REPORTE Y AVISOS FINALES ---
                let limitStatus = { exceeded: false };

                if (window.updateMonthlyUsage) {
                    limitStatus = await window.updateMonthlyUsage(count, 'import', state.currentCompany.name, true);
                }

                if (window.loadSuppliersView) await window.loadSuppliersView();
                if (window.loadPendingInvoices) await window.loadPendingInvoices();
                if (window.loadImportHistory) await window.loadImportHistory();

                let dupHtml = '';
                if (countExactDup > 0) dupHtml += `<p style="margin:5px 0;">⏭️ <b>Omitidos (Idénticos):</b> ${countExactDup}</p>`;
                if (countDiffDate > 0) dupHtml += `<p style="margin:5px 0; color:#e65100;">⚠️ <b>Omitidos (Distinta Fecha):</b> ${countDiffDate}<br><small><i>(Rechazados por el usuario)</i></small></p>`;
                if (countDiffNum > 0) dupHtml += `<p style="margin:5px 0; color:#e65100;">⚠️ <b>Omitidos (Distinto N°):</b> ${countDiffNum}<br><small><i>(Rechazados por el usuario)</i></small></p>`;

                await Swal.fire({
                    icon: 'success',
                    title: 'Resumen de Importación',
                    html: `
                        <div style="text-align: left; background: #f5f5f5; padding: 15px; border-radius: 5px;">
                            <p style="margin:0 0 10px 0; color:#2e7d32; font-size:1.1em;">✅ <b>Importados finalmente:</b> ${count}</p>
                            ${dupHtml}
                        </div>
                    `
                });

                if (limitStatus.exceeded) {
                    Swal.fire({
                        icon: 'warning',
                        title: '⚠️ Límite Sugerido Excedido',
                        html: `Atención: El consumo neto del mes es <b>${limitStatus.current}</b> comprobantes.<br>El límite del plan es aprox. <b>${limitStatus.limit}</b>.<br><br>Considere ampliar el plan.`
                    });
                }
            } else {
                // Si todo fue rechazado o era idéntico
                let dupHtml = '';
                if (countExactDup > 0) dupHtml += `<p style="margin:5px 0;">⏭️ <b>Omitidos (Idénticos):</b> ${countExactDup}</p>`;
                if (countDiffDate > 0) dupHtml += `<p style="margin:5px 0; color:#e65100;">⚠️ <b>Omitidos (Distinta Fecha):</b> ${countDiffDate}</p>`;
                if (countDiffNum > 0) dupHtml += `<p style="margin:5px 0; color:#e65100;">⚠️ <b>Omitidos (Distinto N°):</b> ${countDiffNum}</p>`;

                Swal.fire({
                    icon: 'info',
                    title: 'Sin nuevas importaciones',
                    html: `No se agregaron comprobantes nuevos a la base.<br><br>
                        <div style="text-align: left; background: #f5f5f5; padding: 15px; border-radius: 5px;">
                            ${dupHtml}
                        </div>`
                });
            }

        } catch (e) {
            console.error(e);
            Swal.fire('Error Crítico', 'Falló la lectura del archivo: ' + e.message, 'error');
        }
    };
    reader.readAsArrayBuffer(file);
}

// Funciones Auxiliares (Simulación y Logs)
async function runImportSimulation(newInvoices) {
    if (newInvoices.length === 0) return;
    const grouped = {};
    newInvoices.forEach(inv => {
        if (!grouped[inv.cuit]) grouped[inv.cuit] = { name: inv.vendor, newBase: 0, count: 0 };
        grouped[inv.cuit].newBase += inv.taxBase;
        grouped[inv.cuit].count++;
    });
    const tBody = document.querySelector('#simTable tbody');
    if (tBody) window.openModal('modalSimulation');
}

window.loadImportHistory = async function () {
    if (!state.currentCompany) return;
    const t = document.querySelector('#importLogTable tbody');
    if (!t) return;
    t.innerHTML = 'Cargando...';
    try {
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('import_logs').orderBy('timestamp', 'desc').limit(20).get();
        t.innerHTML = '';
        if (snap.empty) { t.innerHTML = '<tr><td colspan="6" style="text-align:center;">Sin importaciones.</td></tr>'; return; }

        snap.forEach(doc => {
            const d = doc.data();
            // Agregamos la columna faltante (Usuario) en la 2da posición
            t.innerHTML += `
                <tr>
                    <td>${new Date(d.timestamp).toLocaleString()}</td>
                    <td style="font-size:0.85em; color:#555;">${d.user || '-'}</td>
                    <td>${d.fileName}</td>
                    <td>${d.count}</td>
                    <td>$${d.totalSum.toLocaleString('es-AR')}</td>
                    <td><button class="btn-sm btn-danger" onclick="deleteImportBatch('${d.batchId}')">Revertir</button></td>
                </tr>`;
        });
    } catch (e) { console.error(e); t.innerHTML = 'Error al cargar historial.'; }
}

// --- REVERTIR IMPORTACIÓN (ESTRICTO Y DEVOLUCIÓN DE CUPO) ---
window.deleteImportBatch = async function (batchId) {
    // 1. Confirmación inicial
    if (!confirm("¿Eliminar importación? Esta acción borrará todas las facturas de este lote.")) return;

    // Bloqueo por plan vencido
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden eliminar importaciones.', 'error');

    Swal.fire({ title: 'Verificando vinculaciones...', text: 'Analizando pagos y compensaciones...', didOpen: () => Swal.showLoading() });

    try {
        const invoicesRef = db.collection('companies').doc(state.currentCompany.id).collection('invoices');

        // 2. Obtener todas las facturas del lote
        const batchSnap = await invoicesRef.where('batchId', '==', batchId).get();
        const countToRestore = batchSnap.size; // Cantidad a devolver (para estadísticas)

        if (batchSnap.empty) {
            await db.collection('companies').doc(state.currentCompany.id).collection('import_logs').doc(batchId).delete();
            return Swal.fire('Listo', 'Log eliminado.', 'success');
        }

        // Creamos un Set con los IDs de las facturas para búsqueda rápida
        const invoiceIds = new Set();
        batchSnap.forEach(doc => invoiceIds.add(doc.id));

        // 3. CHEQUEO ESTRICTO: Escanear TODOS los Pagos
        const paymentsRef = db.collection('companies').doc(state.currentCompany.id).collection('payments');
        const paySnap = await paymentsRef.get();

        for (const doc of paySnap.docs) {
            const p = doc.data();
            if (p.items && Array.isArray(p.items)) {
                for (const item of p.items) {
                    if (invoiceIds.has(item.id)) {
                        const statusText = p.status === 'deleted' ? '(EN PAPELERA)' : '(ACTIVA)';
                        return Swal.fire({
                            icon: 'error',
                            title: 'Bloqueado',
                            html: `La factura <b>${item.fullNum || 'S/D'}</b> está vinculada a la Orden de Pago <b>#${p.opNumber}</b> ${statusText}.<br><br>
                                   Para revertir la importación, debe eliminar <b>DEFINITIVAMENTE</b> esa Orden de Pago desde el historial.`
                        });
                    }
                }
            }
        }

        // 4. CHEQUEO ESTRICTO: Escanear Compensaciones
        const compRef = db.collection('companies').doc(state.currentCompany.id).collection('compensations');
        const compSnap = await compRef.get();

        for (const doc of compSnap.docs) {
            const c = doc.data();
            if (c.invoicesPaid && Array.isArray(c.invoicesPaid)) {
                for (const item of c.invoicesPaid) {
                    if (invoiceIds.has(item.id)) {
                        return Swal.fire({
                            icon: 'error',
                            title: 'Bloqueado',
                            html: `La factura <b>${item.num || 'S/D'}</b> fue utilizada en una Compensación.<br><br>
                                   Debe eliminar esa compensación antes de revertir la importación.`
                        });
                    }
                }
            }
        }

        // 5. Si pasamos todos los controles, procedemos a BORRAR
        Swal.fire({ title: 'Eliminando...', didOpen: () => Swal.showLoading() });

        const batch = db.batch();
        batchSnap.forEach(doc => batch.delete(doc.ref));
        batch.delete(db.collection('companies').doc(state.currentCompany.id).collection('import_logs').doc(batchId));

        await batch.commit();

        // --- NUEVO: REGISTRAR REVERSIÓN Y RESTAURAR CUPO ---
        if (window.updateMonthlyUsage) {
            // Pasamos 'revert' para que la lógica interna descuente
            await window.updateMonthlyUsage(countToRestore, 'revert', state.currentCompany.name, true);
        }
        // ---------------------------------------------------

        if (window.loadPendingInvoices) window.loadPendingInvoices();
        if (window.loadImportHistory) window.loadImportHistory();

        Swal.fire('Listo', 'Importación eliminada correctamente.', 'success');

    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// --- NUEVO: FUNCIÓN DE MONITOREO DETALLADO (Agregado al final del archivo) ---
// --- CONTROL DE CONSUMO DETALLADO (POR EMPRESA Y TIPO) ---
// Modificado: Soporta Owner Attribution y Silencio
window.updateMonthlyUsage = async function (count, type, companyName, silent = false) {
    // type: 'import' o 'revert'
    try {
        // 1. Detección del UID a descontar (Dueño de la empresa o usuario actual)
        let targetUid = firebase.auth().currentUser.uid;
        if (state.currentCompany && state.currentCompany.owner) {
            targetUid = state.currentCompany.owner;
        }

        const userRef = db.collection('users').doc(targetUid);
        const now = new Date();
        const currentMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;

        await db.runTransaction(async (t) => {
            const doc = await t.get(userRef);
            if (!doc.exists) return; // Si no existe el dueño, salimos

            const data = doc.data();
            let history = data.usageHistory || {};

            // Inicializar estructura mes
            if (!history[currentMonthKey] || typeof history[currentMonthKey] === 'number') {
                const oldVal = (typeof history[currentMonthKey] === 'number') ? history[currentMonthKey] : 0;
                history[currentMonthKey] = { totalNet: oldVal, companies: {} };
            }

            const monthData = history[currentMonthKey];
            const compName = companyName || 'Desconocida';

            if (!monthData.companies[compName]) monthData.companies[compName] = { imported: 0, reversed: 0, net: 0 };
            const compStats = monthData.companies[compName];

            if (type === 'import') {
                compStats.imported += count;
                compStats.net += count;
                monthData.totalNet += count;
            } else if (type === 'revert') {
                compStats.reversed += count;
                compStats.net = Math.max(0, compStats.net - count);
                monthData.totalNet = Math.max(0, monthData.totalNet - count);
            }

            t.update(userRef, {
                usageHistory: history,
                usageCount: monthData.totalNet,
                usageMonth: currentMonthKey
            });
        });

        // 2. Retornar estado de límite (Sin mostrar alerta si silent=true)
        if (type === 'import') {
            const userSnap = await userRef.get();
            const userData = userSnap.data();
            const limit = (parseInt(userData.companyLimit) || parseInt(userData.maxCompanies) || 5) * 300;
            const currentTotal = userData.usageCount;

            if (currentTotal > limit) {
                if (!silent) {
                    Swal.fire({
                        icon: 'warning',
                        title: '⚠️ Límite Sugerido Excedido',
                        html: `El dueño de la cuenta lleva <b>${currentTotal}</b> comprobantes netos.<br>El plan incluye aprox. <b>${limit}</b>.`
                    });
                }
                return { exceeded: true, current: currentTotal, limit: limit };
            }
        }
        return { exceeded: false };

    } catch (e) {
        console.error("Error updating usage stats:", e);
        return { exceeded: false };
    }
}

// =====================================================================
// --- CONEXIÓN CON AGENTE LOCAL (PYTHON) ---
// =====================================================================
window.importFromArca = async function() {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Su plan se encuentra vencido. No es posible conectar con ARCA.', 'error');
    if (!state.currentCompany) return Swal.fire("Atención", "Seleccione una empresa primero.", "warning");
    
    const cuitObj = state.currentCompany.cuit.replace(/[^0-9]/g, '');
    const companyName = state.currentCompany.name; // <--- NUEVO: Capturamos el nombre

    // Calcular fechas por defecto (Mes anterior)
    const hoy = new Date();
    const primerDiaMesPasado = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
    const ultimoDiaMesPasado = new Date(hoy.getFullYear(), hoy.getMonth(), 0);

    const formatD = (d) => {
        let month = '' + (d.getMonth() + 1), day = '' + d.getDate(), year = d.getFullYear();
        if (month.length < 2) month = '0' + month;
        if (day.length < 2) day = '0' + day;
        return [day, month, year].join('/');
    };

    const defDesde = formatD(primerDiaMesPasado);
    const defHasta = formatD(ultimoDiaMesPasado);

    // 1. Preguntar fechas con SweetAlert
    const { value: formValues } = await Swal.fire({
        title: '📅 Periodo a Descargar',
        html: `
            <p style="font-size:0.9rem; color:#555; margin-bottom:15px;">Seleccione el rango de fechas que el Agente buscará en ARCA.</p>
            <div style="display:flex; justify-content:space-around; align-items:center;">
                <div>
                    <label style="display:block; font-weight:bold; font-size:0.8rem;">Desde:</label>
                    <input id="swal-fecha-desde" class="swal2-input" placeholder="DD/MM/AAAA" value="${defDesde}" style="width: 150px; text-align:center;">
                </div>
                <span style="font-weight:bold;">-</span>
                <div>
                    <label style="display:block; font-weight:bold; font-size:0.8rem;">Hasta:</label>
                    <input id="swal-fecha-hasta" class="swal2-input" placeholder="DD/MM/AAAA" value="${defHasta}" style="width: 150px; text-align:center;">
                </div>
            </div>
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonColor: '#2e7d32',
        confirmButtonText: '🚀 Iniciar Descarga',
        cancelButtonText: 'Cancelar',
        preConfirm: () => {
            const desde = document.getElementById('swal-fecha-desde').value;
            const hasta = document.getElementById('swal-fecha-hasta').value;
            if (!desde || !hasta) {
                Swal.showValidationMessage('Debe ingresar ambas fechas');
            }
            return { desde, hasta };
        }
    });

    if (!formValues) return; // Si canceló la operación

    Swal.fire({
        title: 'Conectando con Agente Local...',
        html: `Por favor aguarde. El agente está ingresando a ARCA para el CUIT <b>${cuitObj}</b>...<br><br><span style="color:#e65100; font-size:0.9rem;">⚠️ No cierre esta ventana ni el navegador.</span>`,
        allowOutsideClick: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        try {
            await fetch('http://localhost:5050/api/status');
        } catch (e) {
            return Swal.fire('Error de Conexión', '⚠️ No pudimos conectar con el Agente. Asegúrese de tener el archivo del Agente Local abierto en su computadora antes de importar.', 'error');
        }

        // 2. Pedirle al agente que baje los comprobantes con las fechas elegidas
        const response = await fetch('http://localhost:5050/api/descargar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                cuit: cuitObj,
                fechaDesde: formValues.desde,
                fechaHasta: formValues.hasta,
                nombre: companyName // <--- NUEVO: Lo enviamos a Python
            })
        });

        if (!response.ok) {
            const errData = await response.json();
            return Swal.fire('Error del Agente', errData.error || 'Ocurrió un error en la descarga.', 'error');
        }

        // 3. Recibir y procesar el Excel
        const blob = await response.blob();
        const file = new File([blob], `Comprobantes_${cuitObj}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(file);
        document.getElementById('fileImport').files = dataTransfer.files;

        if (!state.presetsCache || state.presetsCache.length === 0) {
            await window.loadImportPresets();
        }
        const afipPreset = state.presetsCache.find(p => p.name.toLowerCase().includes('mis comprobantes'));
        if (afipPreset) {
            document.getElementById('importPresetSelect').value = afipPreset.id;
            window.applyImportPreset();
        }

        Swal.close();

        setTimeout(() => {
            window.processImport();
        }, 100);

    } catch (e) {
        console.error(e);
        Swal.fire('Error Inesperado', 'Falló la comunicación con el Agente: ' + e.message, 'error');
    }
}