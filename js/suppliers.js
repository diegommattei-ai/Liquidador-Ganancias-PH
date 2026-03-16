import { db } from './firebase-config.js';
import { state } from './state.js';
import { formatDate, formatCurrency } from './utils.js';
// Importamos las configuraciones para armar la ayuda
import { subjectTypes, agentCategories, regimes, afipProvinces } from './config.js';

let currentSupFilter = 'all';

window.loadSuppliersView = async function () {
    if (!state.currentCompany) return;
    const tbody = document.querySelector('#suppliersTable tbody');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Cargando proveedores...</td></tr>';

    try {
        const snap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').get();
        state.suppliersCache = [];
        snap.forEach(doc => {
            const d = doc.data();
            d.id = doc.id;
            state.suppliersCache.push(d);
        });

        state.suppliersCache.sort((a, b) => a.name.localeCompare(b.name));
        currentSupFilter = 'all';
        document.getElementById('supFilterText').value = '';
        document.getElementById('supFilterDate').value = '';
        window.filterSuppliersUI();
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:red;">Error cargando datos.</td></tr>';
    }
}

window.setSupFilter = function (filterType) {
    currentSupFilter = filterType;
    if (filterType === 'all') {
        document.getElementById('supFilterText').value = '';
        document.getElementById('supFilterDate').value = '';
    }
    window.filterSuppliersUI();
}

// --- NUEVO: ESTADO Y FUNCIÓN DE ORDENAMIENTO DE PROVEEDORES ---
let currentSupSort = { column: 'name', dir: 'asc' };

window.sortSuppliersBy = function (column) {
    if (currentSupSort.column === column) {
        // Si clickea la misma columna, invierte el orden
        currentSupSort.dir = currentSupSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        // Si clickea una nueva columna, arranca en orden ascendente
        currentSupSort.column = column;
        currentSupSort.dir = 'asc';
    }

    // Dibujar las flechitas en los títulos
    ['name', 'cuit', 'createdAt'].forEach(col => {
        const el = document.getElementById(`sort-sup-${col}`);
        if (el) {
            if (col === currentSupSort.column) {
                el.innerText = currentSupSort.dir === 'asc' ? ' 🔼' : ' 🔽';
            } else {
                el.innerText = '';
            }
        }
    });

    window.filterSuppliersUI();
}
// -------------------------------------------------------------

window.filterSuppliersUI = function () {
    const txt = document.getElementById('supFilterText').value.toLowerCase();
    const dateFilter = document.getElementById('supFilterDate').value;
    const tbody = document.querySelector('#suppliersTable tbody');
    tbody.innerHTML = '';
    if (!state.suppliersCache) return;

    const filtered = state.suppliersCache.filter(s => {
        if (txt && !s.name.toLowerCase().includes(txt) && !s.cuit.includes(txt)) return false;
        if (dateFilter && s.createdAt && !s.createdAt.startsWith(dateFilter)) return false;

        const hasAddress = (s.address && s.address.length > 3 && s.address.toString() !== '[object Object]');

        if (currentSupFilter === 'incomplete_address') {
            if (hasAddress) return false;
        }
        if (currentSupFilter === 'missing_config') { if (s.defaultRegime && s.cond) return false; }

        // --- NUEVO: FILTRO DE CUMPLIDOS ---
        if (currentSupFilter === 'complete') {
            if (!s.defaultRegime || !s.cond || !hasAddress) return false;
        }

        // --- NUEVO: FILTRO PENDIENTES SICORE ---
        if (currentSupFilter === 'pending_sicore') {
            if (!s.defaultRegime || !s.cond || !hasAddress) return false; // Debe estar completo
            if (s.uploadedToSicore) return false; // Y NO debe estar subido al SICORE
        }

        return true;
    });

    // --- NUEVO: APLICAR EL ORDENAMIENTO ANTES DE DIBUJAR ---
    filtered.sort((a, b) => {
        let valA = a[currentSupSort.column] || '';
        let valB = b[currentSupSort.column] || '';

        if (currentSupSort.column === 'createdAt') {
            valA = new Date(valA).getTime();
            valB = new Date(valB).getTime();
        } else {
            valA = String(valA).toLowerCase();
            valB = String(valB).toLowerCase();
        }

        if (valA < valB) return currentSupSort.dir === 'asc' ? -1 : 1;
        if (valA > valB) return currentSupSort.dir === 'asc' ? 1 : -1;
        return 0;
    });
    // -------------------------------------------------------

    if (filtered.length === 0) { tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">No se encontraron proveedores.</td></tr>'; return; }

    filtered.forEach(s => {
        let missingHtml = '';
        const hasAddress = (s.address && s.address.length > 3 && s.address.toString() !== '[object Object]');

        if (!s.defaultRegime || !s.cond) missingHtml = `<span style="color:red; font-weight:bold; font-size:0.8rem;">⚠️ Falta Fiscal</span>`;
        else if (!hasAddress) missingHtml = `<span style="color:#e65100; font-size:0.8rem;">Falta Domicilio</span>`;
        else {
            missingHtml = `<span style="color:green; font-weight:bold; font-size:0.8rem;">✓ Completo</span>`;
            if (s.uploadedToSicore) {
                missingHtml += `<br><span style="background:#0288d1; color:white; padding:2px 4px; border-radius:3px; font-size:0.7rem; font-weight:bold; display:inline-block; margin-top:2px;">SICORE</span>`;
            }
        }

        const safeName = (s.name || 'Sin Nombre').replace(/'/g, "\\'");
        tbody.innerHTML += `<tr><td style="text-align:center;"><input type="checkbox" class="sup-chk" value="${s.id}"></td><td>${s.name || 'Sin Nombre'}</td><td>${s.cuit}</td><td>${formatDate(s.createdAt)}</td><td>${missingHtml}</td><td style="display:flex; gap:3px;"><button class="btn-sm btn-sec" onclick="openCtaCteTotales('${s.cuit}', '${safeName}')" title="Cta Cte Totales">💵</button><button class="btn-sm btn-sec" onclick="openCtaCteBases('${s.cuit}', '${safeName}')" title="Cta Cte Bases">⚖️</button><button class="btn-sm btn-sec" onclick="editSupplier('${s.id}')" title="Editar Proveedor">✏️</button></td></tr>`;
    });
}

// --- EXPORTAR PARA ACTUALIZACIÓN (FORMATO SOLICITADO) ---
window.exportSuppliersForUpdate = async function () {
    if (!state.suppliersCache || state.suppliersCache.length === 0) {
        await window.loadSuppliersView();
        if (!state.suppliersCache || state.suppliersCache.length === 0) return Swal.fire('Atención', 'No hay proveedores para exportar.', 'warning');
    }

    const data = state.suppliersCache.map(s => {
        // Manejo de dirección simple o compuesta
        let addr = '';
        if (s.address && typeof s.address === 'object') addr = ''; // Si era objeto viejo, lo ignoramos para limpieza
        else addr = s.address || '';

        return {
            "CUIT": s.cuit || '',
            "RAZON_SOCIAL": s.name || '',
            "COD_CONDICION": s.cond || '',         // Para completar con la tabla (1, RI, etc)
            "CAT_SUJETO": s.subjectCategory || '', // Para completar con a, b, c
            "COD_REGIMEN": s.defaultRegime || '',  // Para completar con 94, 19, etc
            "DIRECCION": addr,
            "CIUDAD": s.city || '',
            "PROVINCIA": s.province || '',
            "FECHA_ALTA": s.createdAt ? formatDate(s.createdAt) : '-'
        };
    });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Proveedores_Update");
    XLSX.writeFile(wb, `Proveedores_Update_${state.currentCompany.name}.xlsx`);
}

// --- IMPORTAR / ACTUALIZAR DESDE EXCEL ---
window.importSuppliersUpdate = async function (input) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido.', 'error');
    if (!state.currentCompany) return;

    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const wb = XLSX.read(data, { type: 'array' });
            const json = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" });

            if (json.length === 0) return Swal.fire('Vacío', 'El archivo no tiene datos.', 'warning');

            // Validar cabeceras mínimas
            const row0 = json[0];
            if (!('CUIT' in row0) || !('COD_REGIMEN' in row0)) {
                return Swal.fire('Formato Incorrecto', 'El Excel no tiene las columnas requeridas (CUIT, COD_REGIMEN, etc). Use la opción "Exportar" primero.', 'error');
            }

            Swal.fire({ title: 'Actualizando...', html: 'Procesando archivo...', didOpen: () => Swal.showLoading() });

            const batch = db.batch();
            const colRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
            let updatedCount = 0;

            // Mapeo rápido de CUIT a ID de Firebase para no hacer mil lecturas
            // Usamos el cache actual
            const mapCuitToId = {};
            state.suppliersCache.forEach(s => mapCuitToId[s.cuit] = s.id);

            for (const row of json) {
                // Limpieza de CUIT
                let rawCuit = String(row['CUIT']).replace(/[^0-9]/g, '');
                if (!rawCuit || rawCuit.length < 6) continue;

                const id = mapCuitToId[rawCuit];

                // Preparamos datos a actualizar (solo si tienen valor en el excel)
                const updateData = {};

                // CONDICION
                if (row['COD_CONDICION']) updateData.cond = String(row['COD_CONDICION']).trim();

                // SUJETO (Categoría Agente)
                if (row['CAT_SUJETO']) updateData.subjectCategory = String(row['CAT_SUJETO']).trim().toLowerCase(); // a, b, c

                // REGIMEN
                if (row['COD_REGIMEN']) updateData.defaultRegime = String(row['COD_REGIMEN']).trim();

                // DOMICILIO
                if (row['DIRECCION']) updateData.address = String(row['DIRECCION']).trim();
                if (row['CIUDAD']) updateData.city = String(row['CIUDAD']).trim();
                if (row['PROVINCIA']) updateData.province = String(row['PROVINCIA']).trim();
                if (row['RAZON_SOCIAL']) updateData.name = String(row['RAZON_SOCIAL']).trim();

                if (Object.keys(updateData).length > 0) {
                    if (id) {
                        // Existe: Actualizamos
                        batch.update(colRef.doc(id), updateData);
                        updatedCount++;
                    } else {
                        // No existe: Creamos nuevo (Opcional, si quieres que también cree)
                        updateData.cuit = rawCuit;
                        updateData.createdAt = new Date().toISOString();
                        if (!updateData.name) updateData.name = "Nuevo Importado";
                        batch.set(colRef.doc(), updateData);
                        updatedCount++;
                    }
                }
            }

            await batch.commit();
            input.value = ''; // Limpiar input

            await window.loadSuppliersView(); // Recargar tabla
            Swal.fire('Éxito', `Se procesaron <b>${updatedCount}</b> proveedores correctamente.`, 'success');

        } catch (e) {
            console.error(e);
            input.value = '';
            Swal.fire('Error', 'Hubo un problema al leer el archivo: ' + e.message, 'error');
        }
    };
    reader.readAsArrayBuffer(file);
}

// --- IMPORTAR DESDE TXT SICORE (Sujetos Retenidos) ---
window.importSujetosTXT = async function (input) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden importar proveedores.', 'error');
    if (!state.currentCompany) return;

    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const text = e.target.result;
            const lines = text.split(/\r?\n/);
            
            if (lines.length === 0) return Swal.fire('Vacío', 'El archivo no tiene datos.', 'warning');

            Swal.fire({ title: 'Importando...', html: 'Procesando TXT SICORE...', didOpen: () => Swal.showLoading() });

            let batch = db.batch();
            const colRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers');
            let addedCount = 0;
            let dupCount = 0;
            let batchCounter = 0;

            // Mapa rápido de CUITs existentes para evitar sobreescribir/duplicar
            const existingCuits = new Set();
            state.suppliersCache.forEach(s => existingCuits.add(s.cuit));

            for (let line of lines) {
                if (line.trim().length < 80) continue; // Ignorar líneas cortas o vacías

                const cuit = line.substring(0, 11).trim();
                const razonSocial = line.substring(11, 31).trim();
                const domicilio = line.substring(31, 51).trim();
                const localidad = line.substring(51, 71).trim();
                const codProvincia = line.substring(71, 73).trim(); 
                const cp = line.substring(73, 77).trim();

                // Validar CUIT
                if (!cuit || cuit.length !== 11) continue;

                if (existingCuits.has(cuit)) {
                    dupCount++;
                    continue; // Si ya existe en tu base, no lo pisa
                }

                const newDoc = colRef.doc();
                batch.set(newDoc, {
                    cuit: cuit,
                    name: razonSocial || 'SIN NOMBRE',
                    address: domicilio,
                    city: localidad,
                    province: codProvincia,
                    zip: cp,
                    cond: '1', // Por defecto asume RI (código 1), el usuario puede editar después
                    createdAt: new Date().toISOString()
                });
                
                existingCuits.add(cuit);
                addedCount++;
                batchCounter++;

                // Firestore limita a 500 operaciones por batch, cortamos en 450 por seguridad
                if (batchCounter >= 450) {
                    await batch.commit();
                    batch = db.batch();
                    batchCounter = 0;
                }
            }

            // Commitear el resto
            if (batchCounter > 0) {
                await batch.commit();
            }
            
            input.value = ''; // Limpiar input para permitir re-selección

            await window.loadSuppliersView(); // Recargar la tabla
            
            let msg = `Se importaron <b>${addedCount}</b> proveedores nuevos.`;
            if (dupCount > 0) msg += `<br><span style="color:#e65100; font-size:0.9rem;">Se omitieron ${dupCount} porque su CUIT ya existía en la base.</span>`;
            
            Swal.fire('Importación Completa', msg, 'success');

        } catch (error) {
            console.error(error);
            input.value = '';
            Swal.fire('Error', 'Hubo un problema al leer el TXT: ' + error.message, 'error');
        }
    };
    // Leemos en ISO-8859-1 porque el aplicativo de AFIP/SICORE suele exportar con esa codificación (para que ande la Ñ)
    reader.readAsText(file, 'ISO-8859-1'); 
}

// --- MOSTRAR AYUDA (TABLAS DINÁMICAS) ---
window.showSupplierHelp = function () {
    // 1. Tabla Condiciones (SubjectTypes)
    const tCond = document.getElementById('helpTableCond');
    tCond.innerHTML = '';
    subjectTypes.forEach(t => {
        // Extraemos ID y texto limpio
        // Ej: id="1", label="1 - Inscripto (RI)" -> Mostramos 1 | Inscripto (RI)
        tCond.innerHTML += `<tr><td style="font-weight:bold;">${t.id}</td><td>${t.label}</td></tr>`;
    });

    // 2. Tabla Sujetos (AgentCategories)
    const tCat = document.getElementById('helpTableCat');
    tCat.innerHTML = '';
    agentCategories.forEach(c => {
        tCat.innerHTML += `<tr><td style="font-weight:bold; text-transform:uppercase;">${c.id}</td><td>${c.label}</td></tr>`;
    });

    // 3. Tabla Regímenes
    const tReg = document.getElementById('helpTableReg');
    tReg.innerHTML = '';
    // Ordenamos por código numérico
    const sortedRegimes = [...regimes].sort((a, b) => parseInt(a.code) - parseInt(b.code));
    sortedRegimes.forEach(r => {
        tReg.innerHTML += `<tr><td style="font-weight:bold;">${r.code}</td><td style="font-size:0.8rem;">${r.desc}</td></tr>`;
    });

    window.openModal('modalSupplierHelp');
}

// --- FUNCIONES EXISTENTES (SIN CAMBIOS MAYORES) ---

window.openNewSupplierModal = function () {
    const provSelect = document.getElementById('supProv');
    if (provSelect.options.length === 0) {
        provSelect.innerHTML = '<option value="00">Seleccione Provincia...</option>';
        afipProvinces.forEach(p => provSelect.innerHTML += `<option value="${p.id}">${p.label} (${p.id})</option>`);
    }

    document.getElementById('newSupName').value = '';
    document.getElementById('newSupCuit').value = '';
    document.getElementById('newSupCond').value = '1';
    document.getElementById('newSupSubjectCat').value = '';
    document.getElementById('newSupDefaultRegime').value = '';
    document.getElementById('supStreet').value = '';
    document.getElementById('supNum').value = '';
    document.getElementById('supFloor').value = '';
    document.getElementById('supUnit').value = '';
    document.getElementById('supZip').value = '';
    document.getElementById('supCity').value = '';
    document.getElementById('supProv').value = '00';
    state.editingSupplierId = null;
    window.openModal('modalNewSupplier');
}

window.editSupplier = function (id) {
    const s = state.suppliersCache.find(x => x.id === id);
    if (!s) return;
    state.editingSupplierId = id;
    document.getElementById('newSupName').value = s.name;
    document.getElementById('newSupCuit').value = s.cuit;
    document.getElementById('newSupCond').value = s.cond || '1';
    document.getElementById('newSupSubjectCat').value = s.subjectCategory || ''; // Ojo: key en firebase suele ser subjectCategory
    document.getElementById('newSupDefaultRegime').value = s.defaultRegime || '';

    // Tratamiento simple de dirección si está separada o junta
    let cleanAddress = s.address || '';
    if (cleanAddress.toString() === '[object Object]') cleanAddress = '';
    document.getElementById('supStreet').value = cleanAddress;

    document.getElementById('supNum').value = s.addressNum || '';
    document.getElementById('supFloor').value = s.floor || '';
    document.getElementById('supUnit').value = s.unit || '';
    document.getElementById('supZip').value = s.zip || '';
    document.getElementById('supCity').value = s.city || '';

    // Llenar provincias si es la primera vez que se abre
    const provSelect = document.getElementById('supProv');
    if (provSelect.options.length === 0) {
        provSelect.innerHTML = '<option value="00">Seleccione Provincia...</option>';
        afipProvinces.forEach(p => provSelect.innerHTML += `<option value="${p.id}">${p.label} (${p.id})</option>`);
    }

    // Mapeo inteligente si la provincia vieja estaba escrita en texto (ej: "Mendoza" -> "07")
    let provValue = s.province || '00';
    if (provValue && isNaN(provValue)) {
        const matched = afipProvinces.find(p => p.label.toLowerCase().includes(provValue.toLowerCase()));
        if (matched) provValue = matched.id;
        else provValue = '00';
    } else if (!provValue) {
        provValue = '00';
    }

    provSelect.value = provValue;

    window.openModal('modalNewSupplier');
}

window.addManualSupplier = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden guardar proveedores.', 'error');

    const name = document.getElementById('newSupName').value.trim().toUpperCase();

    // --- NUEVO: LIMPIEZA Y VALIDACIÓN DE CUIT ---
    const cuitRaw = document.getElementById('newSupCuit').value.trim();
    const cuit = cuitRaw.replace(/[^0-9]/g, '');

    if (!name || !cuit) return Swal.fire('Error', 'Nombre y CUIT son obligatorios', 'error');
    if (cuit.length !== 11) return Swal.fire('Error', 'El CUIT debe tener exactamente 11 números.', 'error');
    // --------------------------------------------

    const data = {
        name: name, cuit: cuit, cond: document.getElementById('newSupCond').value,
        subjectCategory: document.getElementById('newSupSubjectCat').value, // Standardize key
        defaultRegime: document.getElementById('newSupDefaultRegime').value,
        address: document.getElementById('supStreet').value, addressNum: document.getElementById('supNum').value,
        floor: document.getElementById('supFloor').value, unit: document.getElementById('supUnit').value,
        zip: document.getElementById('supZip').value, city: document.getElementById('supCity').value,
        province: document.getElementById('supProv').value, updatedAt: new Date().toISOString()
    };

    try {
        if (state.editingSupplierId) {
            await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').doc(state.editingSupplierId).update(data);
            Swal.fire('Actualizado', 'Proveedor modificado correctamente', 'success');
        } else {
            data.createdAt = new Date().toISOString();
            const dup = state.suppliersCache.find(s => s.cuit === cuit);
            if (dup) return Swal.fire('Duplicado', 'Ya existe un proveedor con ese CUIT', 'warning');
            await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').add(data);
            Swal.fire('Guardado', 'Proveedor agregado', 'success');
        }
        window.closeModal('modalNewSupplier');
        window.loadSuppliersView();
    } catch (e) { console.error(e); Swal.fire('Error', 'No se pudo guardar', 'error'); }
}

window.toggleAllSuppliers = function (source) {
    document.querySelectorAll('.sup-chk').forEach(c => c.checked = source.checked);
}

// --- NUEVO: FILTRO DE PROVEEDORES SIN MOVIMIENTOS ---
window.filterNoMovements = async function () {
    if (!state.suppliersCache || state.suppliersCache.length === 0) return;

    Swal.fire({ title: 'Buscando...', text: 'Analizando historial de facturas y pagos. Esto puede demorar unos segundos...', didOpen: () => Swal.showLoading(), allowOutsideClick: false });

    try {
        const dbRef = db.collection('companies').doc(state.currentCompany.id);
        const suppliersWithNoMovements = [];

        // Consultamos en bloques de 20 para no saturar la red ni bloquear la pantalla
        for (let i = 0; i < state.suppliersCache.length; i += 20) {
            const chunk = state.suppliersCache.slice(i, i + 20);
            const promises = chunk.map(async (s) => {
                const invSnap = await dbRef.collection('invoices').where('cuit', '==', s.cuit).limit(1).get();
                if (!invSnap.empty) return null;
                const paySnap = await dbRef.collection('payments').where('cuit', '==', s.cuit).limit(1).get();
                if (!paySnap.empty) return null;
                return s;
            });
            const results = await Promise.all(promises);
            results.forEach(res => { if (res) suppliersWithNoMovements.push(res) });
        }

        Swal.close();

        // Limpiamos los filtros de texto y dibujamos la tabla
        currentSupFilter = 'custom';
        document.getElementById('supFilterText').value = '';
        document.getElementById('supFilterDate').value = '';

        const tbody = document.querySelector('#suppliersTable tbody');
        tbody.innerHTML = '';
        if (suppliersWithNoMovements.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Todos los proveedores tienen movimientos.</td></tr>';
            return;
        }

        suppliersWithNoMovements.forEach(s => {
            let missingHtml = '';
            const hasAddress = (s.address && s.address.length > 3 && s.address.toString() !== '[object Object]');
            
            if (!s.defaultRegime || !s.cond) missingHtml = `<span style="color:red; font-weight:bold; font-size:0.8rem;">⚠️ Falta Fiscal</span>`;
            else if (!hasAddress) missingHtml = `<span style="color:#e65100; font-size:0.8rem;">Falta Domicilio</span>`;
            else {
                missingHtml = `<span style="color:green; font-weight:bold; font-size:0.8rem;">✓ Completo</span>`;
                // --- NUEVO: Etiqueta SICORE también aquí ---
                if (s.uploadedToSicore) {
                    missingHtml += `<br><span style="background:#0288d1; color:white; padding:2px 4px; border-radius:3px; font-size:0.7rem; font-weight:bold; display:inline-block; margin-top:2px;">SICORE</span>`;
                }
            }
            
            const safeName = (s.name || 'Sin Nombre').replace(/'/g, "\\'");
            tbody.innerHTML += `<tr><td style="text-align:center;"><input type="checkbox" class="sup-chk" value="${s.id}"></td><td>${s.name || 'Sin Nombre'}</td><td>${s.cuit}</td><td>${formatDate(s.createdAt)}</td><td>${missingHtml}</td><td style="display:flex; gap:3px;"><button class="btn-sm btn-sec" onclick="openCtaCteTotales('${s.cuit}', '${safeName}')" title="Cta Cte Totales">💵</button><button class="btn-sm btn-sec" onclick="openCtaCteBases('${s.cuit}', '${safeName}')" title="Cta Cte Bases">⚖️</button><button class="btn-sm btn-sec" onclick="editSupplier('${s.id}')" title="Editar Proveedor">✏️</button></td></tr>`;
        });

    } catch (e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo filtrar: ' + e.message, 'error');
    }
}

// --- ESCUDO PROTECTOR PARA BORRAR PROVEEDORES ---
window.deleteSelectedSuppliers = async function () {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden eliminar datos.', 'error');

    const selectedIds = Array.from(document.querySelectorAll('.sup-chk:checked')).map(c => c.value);
    if (selectedIds.length === 0) return Swal.fire('Info', 'Seleccione proveedores para eliminar', 'info');

    if (!confirm(`¿Desea analizar y eliminar estos ${selectedIds.length} proveedores?`)) return;

    Swal.fire({ title: 'Verificando...', text: 'Chequeando si tienen facturas u OPs', didOpen: () => Swal.showLoading(), allowOutsideClick: false });

    try {
        const dbRef = db.collection('companies').doc(state.currentCompany.id);
        const validToDelete = [];
        const cannotDelete = [];

        // Comprobamos cada proveedor seleccionado
        for (const id of selectedIds) {
            const sup = state.suppliersCache.find(s => s.id === id);
            if (!sup) continue;

            const invSnap = await dbRef.collection('invoices').where('cuit', '==', sup.cuit).limit(1).get();
            const paySnap = await dbRef.collection('payments').where('cuit', '==', sup.cuit).limit(1).get();

            if (!invSnap.empty || !paySnap.empty) {
                cannotDelete.push(sup.name);
            } else {
                validToDelete.push(id);
            }
        }

        // Si hay proveedores que no se pueden borrar, avisamos
        if (cannotDelete.length > 0) {
            Swal.close();
            let msg = `No se pueden eliminar los siguientes proveedores porque tienen facturas o pagos asociados:<br><br><b style="color:#d32f2f;">${cannotDelete.slice(0, 5).join('<br>')}</b>`;
            if (cannotDelete.length > 5) msg += `<br><i>...y ${cannotDelete.length - 5} más.</i>`;

            if (validToDelete.length === 0) {
                return Swal.fire({ icon: 'error', title: 'Operación Cancelada', html: msg });
            } else {
                const res = await Swal.fire({
                    icon: 'warning',
                    title: 'Algunos no se pueden borrar',
                    html: msg + `<br><br>¿Desea continuar eliminando los <b>${validToDelete.length}</b> proveedores que SÍ están vacíos?`,
                    showCancelButton: true,
                    confirmButtonText: 'Sí, eliminar vacíos'
                });
                if (!res.isConfirmed) return;
            }
        }

        Swal.fire({ title: 'Eliminando...', didOpen: () => Swal.showLoading() });

        const batch = db.batch();
        validToDelete.forEach(id => {
            const ref = dbRef.collection('suppliers').doc(id);
            batch.delete(ref);
        });
        await batch.commit();

        window.loadSuppliersView();
        Swal.fire('Eliminados', `Se eliminaron ${validToDelete.length} proveedores con éxito.`, 'success');

    } catch (e) {
        console.error(e);
        Swal.fire('Error', e.message, 'error');
    }
}

// Mantenemos la exportación original como opción secundaria si se desea, o la eliminamos.
// Por ahora la dejé comentada o reemplazada por la nueva exportación.
window.exportSuppliers = window.exportSuppliersForUpdate;

// =====================================================================
// --- CUENTAS CORRIENTES (TOTALES Y BASES) ---
// =====================================================================

window.openCtaCteTotales = async function(cuit, name) {
    document.getElementById('ctaCteTotalesTitle').innerText = `Cta. Corriente (Dinero): ${name}`;
    const tbody = document.querySelector('#ctaCteTotalesTable tbody');
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Cargando movimientos...</td></tr>';
    
    // Limpiar inputs de fecha al abrir
    const fromEl = document.getElementById('filtCtaCteTotFrom'); if(fromEl) fromEl.value = '';
    const toEl = document.getElementById('filtCtaCteTotTo'); if(toEl) toEl.value = '';

    window.openModal('modalCtaCteTotales');

    try {
        const [invSnap, paySnap] = await Promise.all([
            db.collection('companies').doc(state.currentCompany.id).collection('invoices').where('cuit', '==', cuit).get(),
            db.collection('companies').doc(state.currentCompany.id).collection('payments').where('cuit', '==', cuit).where('status', '==', 'active').get()
        ]);

        let entries = [];
        
        // 1. Facturas
        invSnap.forEach(doc => {
            const inv = doc.data();
            entries.push({
                date: inv.date,
                type: 'invoice',
                concept: `Factura ${inv.fullNum || inv.number}`,
                debe: parseFloat(inv.total) || 0,
                haber: 0,
                timestamp: new Date(inv.date).getTime()
            });
        });

        // 2. Pagos
        paySnap.forEach(doc => {
            const p = doc.data();
            entries.push({
                date: p.paymentDate || p.date.substring(0,10),
                type: 'payment',
                concept: `Orden de Pago #${p.opNumber}`,
                debe: 0,
                haber: parseFloat(p.initialAmount || p.paymentAmount) || 0,
                timestamp: new Date(p.paymentDate || p.date.substring(0,10)).getTime()
            });
        });

        // Orden Cronológico
        entries.sort((a, b) => {
            if(a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
            if(a.type === 'invoice' && b.type === 'payment') return -1;
            if(a.type === 'payment' && b.type === 'invoice') return 1;
            return 0;
        });

        // Guardamos los datos CRUDOS para que el filtro trabaje sobre ellos
        window.currentCtaCteData = { type: 'totales', cuit, name, allEntries: entries, entries: [] };
        window.renderCtaCteTotales(entries);

    } catch(e) { console.error(e); tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:red;">Error cargando datos.</td></tr>'; }
}

window.renderCtaCteTotales = function(entriesToRender) {
    const tbody = document.querySelector('#ctaCteTotalesTable tbody');
    tbody.innerHTML = '';
    let saldo = 0;
    
    if(entriesToRender.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Sin movimientos en este rango</td></tr>';
        if(window.currentCtaCteData) window.currentCtaCteData.entries = [];
        return;
    }

    const processedEntries = [];
    entriesToRender.forEach(e => {
        saldo += (e.debe - e.haber);
        processedEntries.push({ ...e, saldo });
        const colorSaldo = saldo > 0.05 ? 'color:#d32f2f;' : (saldo < -0.05 ? 'color:#2e7d32;' : 'color:#555;');
        
        tbody.innerHTML += `
            <tr>
                <td>${formatDate(e.date)}</td>
                <td>${e.concept}</td>
                <td style="text-align:right;">${e.debe > 0 ? '$'+formatCurrency(e.debe) : ''}</td>
                <td style="text-align:right;">${e.haber > 0 ? '$'+formatCurrency(e.haber) : ''}</td>
                <td style="text-align:right; font-weight:bold; ${colorSaldo}">$${formatCurrency(saldo)}</td>
            </tr>
        `;
    });
    
    if(window.currentCtaCteData) window.currentCtaCteData.entries = processedEntries;
}

window.openCtaCteBases = async function(cuit, name) {
    document.getElementById('ctaCteBasesTitle').innerText = `Cta. Corriente de Bases: ${name}`;
    const tbody = document.querySelector('#ctaCteBasesTable tbody');
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Analizando compensaciones...</td></tr>';
    
    const fromEl = document.getElementById('filtCtaCteBasFrom'); if(fromEl) fromEl.value = '';
    const toEl = document.getElementById('filtCtaCteBasTo'); if(toEl) toEl.value = '';

    window.openModal('modalCtaCteBases');

    try {
        const [compSnap, paySnap, discardSnap] = await Promise.all([
            db.collection('companies').doc(state.currentCompany.id).collection('compensations').where('cuit', '==', cuit).where('status', '==', 'active').get(),
            db.collection('companies').doc(state.currentCompany.id).collection('payments').where('cuit', '==', cuit).where('status', '==', 'active').get(),
            db.collection('companies').doc(state.currentCompany.id).collection('baseDiscards').where('cuit', '==', cuit).get()
        ]);

        let entries = [];
        const payDocs = {};
        paySnap.forEach(doc => payDocs[doc.id] = doc.data());

        compSnap.forEach(doc => {
            const c = doc.data();
            let diff = 0;
            const p = payDocs[c.paymentIdSource];
            
            if (p) {
                const initialPayAmount = p.initialAmount || p.paymentAmount || 1;
                const initialPayBase = parseFloat(p.baseUsed) || parseFloat(p.paymentAmount) || 0;

                if (c.items && c.items.length > 0) {
                    c.items.forEach(item => {
                        const propInvoiceBase = item.baseCompensated || 0;
                        const propAdvanceBase = (initialPayBase * (item.amountCompensated / initialPayAmount));
                        diff += (propInvoiceBase - propAdvanceBase);
                    });
                }
            }
            
            if (Math.abs(diff) > 0.05) {
                entries.push({
                    date: c.date.substring(0,10),
                    concept: `Compensación s/ Anticipo OP #${p ? p.opNumber : '?'}`,
                    variation: diff,
                    timestamp: new Date(c.date).getTime()
                });
            }
        });

        paySnap.forEach(doc => {
            const p = doc.data();
            const adjUsed = parseFloat(p.adjustmentUsed) || 0;
            if (Math.abs(adjUsed) > 0.05) {
                entries.push({
                    date: p.paymentDate || p.date.substring(0,10),
                    concept: `Saldo aplicado en OP #${p.opNumber}`,
                    variation: -adjUsed,
                    timestamp: new Date(p.paymentDate || p.date.substring(0,10)).getTime()
                });
            }
        });

        discardSnap.forEach(doc => {
            const d = doc.data();
            entries.push({
                id: doc.id,                 // <-- NUEVO: Guardamos el ID del documento
                isDiscard: true,            // <-- NUEVO: Bandera para identificarlo en la tabla
                originalAmount: d.amount,   // <-- NUEVO: Guardamos el monto exacto para devolverlo
                date: d.date.substring(0, 10),
                concept: `Ajuste descartado manualmente`,
                variation: -d.amount, 
                timestamp: new Date(d.date).getTime()
            });
        });

        entries.sort((a, b) => a.timestamp - b.timestamp);

        window.currentCtaCteData = { type: 'bases', cuit, name, allEntries: entries, entries: [] };
        window.renderCtaCteBases(entries);

    } catch(e) { console.error(e); tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:red;">Error cargando datos.</td></tr>'; }
}

window.renderCtaCteBases = function(entriesToRender) {
    const tbody = document.querySelector('#ctaCteBasesTable tbody');
    tbody.innerHTML = '';
    let saldo = 0;
    
    if(entriesToRender.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Sin diferencias de base registradas</td></tr>';
        if(window.currentCtaCteData) window.currentCtaCteData.entries = [];
        return;
    }

    const processedEntries = [];
    entriesToRender.forEach(e => {
        saldo += e.variation;
        const aFavorEmpresa = e.variation > 0 ? e.variation : 0;
        const aFavorArca = e.variation < 0 ? Math.abs(e.variation) : 0;
        processedEntries.push({ ...e, aFavorEmpresa, aFavorArca, saldo });
        const colorSaldo = saldo > 0.05 ? 'color:#e65100;' : (saldo < -0.05 ? 'color:#2e7d32;' : 'color:#555;');
        
        // --- NUEVO: Agregamos el botón de reversión solo si es un descarte ---
        let conceptHtml = e.concept;
        if (e.isDiscard) {
            conceptHtml += ` <button class="btn-sm" style="background:#ffb300; color:#fff; padding: 2px 6px; font-size: 0.7rem; margin-left: 8px; cursor: pointer; border: none; border-radius: 3px;" onclick="revertBaseDiscard('${e.id}', '${window.currentCtaCteData.cuit}', ${e.originalAmount})" title="Deshacer y devolver saldo al proveedor">↩️ Revertir</button>`;
        }

        tbody.innerHTML += `
            <tr>
                <td>${formatDate(e.date)}</td>
                <td>${conceptHtml}</td>
                <td style="text-align:right; color:#e65100;">${aFavorEmpresa > 0 ? '+$'+formatCurrency(aFavorEmpresa) : ''}</td>
                <td style="text-align:right; color:#2e7d32;">${aFavorArca > 0 ? '-$'+formatCurrency(aFavorArca) : ''}</td>
                <td style="text-align:right; font-weight:bold; ${colorSaldo}">$${formatCurrency(saldo)}</td>
            </tr>
        `;
    });
    
    if(window.currentCtaCteData) window.currentCtaCteData.entries = processedEntries;
}

// --- MOTORES DE FILTRADO DE CUENTA CORRIENTE ---
window.applyCtaCteFilter = function(type) {
    if(!window.currentCtaCteData || window.currentCtaCteData.type !== type) return;
    
    let fromId = type === 'totales' ? 'filtCtaCteTotFrom' : 'filtCtaCteBasFrom';
    let toId = type === 'totales' ? 'filtCtaCteTotTo' : 'filtCtaCteBasTo';
    
    const fromDate = document.getElementById(fromId).value;
    const toDate = document.getElementById(toId).value;
    
    let filtered = window.currentCtaCteData.allEntries;
    
    // Filtramos el array principal
    if (fromDate) filtered = filtered.filter(e => e.date >= fromDate);
    if (toDate) filtered = filtered.filter(e => e.date <= toDate);
    
    // Al pasarlo a la función render, arranca a sumar el saldo desde 0 solo para esos registros
    if (type === 'totales') window.renderCtaCteTotales(filtered);
    else window.renderCtaCteBases(filtered);
}

window.clearCtaCteFilter = function(type) {
    let fromId = type === 'totales' ? 'filtCtaCteTotFrom' : 'filtCtaCteBasFrom';
    let toId = type === 'totales' ? 'filtCtaCteTotTo' : 'filtCtaCteBasTo';
    document.getElementById(fromId).value = '';
    document.getElementById(toId).value = '';
    
    if (type === 'totales') window.renderCtaCteTotales(window.currentCtaCteData.allEntries);
    else window.renderCtaCteBases(window.currentCtaCteData.allEntries);
}

// --- NUEVO: REVERTIR DESCARTE DE BASE ---
window.revertBaseDiscard = async function(discardId, cuit, amount) {
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden revertir ajustes.', 'error');
    
    if(!confirm("¿Desea revertir este descarte?\n\nEl importe volverá a estar disponible como saldo de ajuste para el proveedor y esta línea desaparecerá del historial.")) return;

    Swal.fire({ title: 'Revirtiendo...', didOpen: () => Swal.showLoading() });

    try {
        const batch = db.batch();
        
        // 1. Eliminamos el registro de descarte de la base de datos
        const discardRef = db.collection('companies').doc(state.currentCompany.id).collection('baseDiscards').doc(discardId);
        batch.delete(discardRef);

        // 2. Buscamos el ID del proveedor para devolverle el saldo
        let supId = null;
        const cachedSup = state.suppliersCache.find(s => s.cuit === cuit);
        if (cachedSup) supId = cachedSup.id;
        
        if (!supId) {
            const supSnap = await db.collection('companies').doc(state.currentCompany.id).collection('suppliers').where('cuit', '==', cuit).limit(1).get();
            if(!supSnap.empty) supId = supSnap.docs[0].id;
        }

        // 3. Le devolvemos el saldo matemáticamente
        if (supId) {
            const supRef = db.collection('companies').doc(state.currentCompany.id).collection('suppliers').doc(supId);
            batch.update(supRef, {
                baseAdjustment: firebase.firestore.FieldValue.increment(amount)
            });
        }

        await batch.commit();

        // 4. Actualizamos el caché en memoria
        if (cachedSup) {
            cachedSup.baseAdjustment = (cachedSup.baseAdjustment || 0) + amount;
        }

        Swal.fire('Revertido', 'El ajuste ha vuelto a la cuenta del proveedor exitosamente.', 'success');
        
        // 5. Refrescamos la ventana de Cta Cte automáticamente
        window.openCtaCteBases(cuit, window.currentCtaCteData.name);
        
        // 6. Si estábamos en la pestaña de retención manual, refrescamos al proveedor
        const calcCuitInput = document.getElementById('calcSupplier');
        if (calcCuitInput && calcCuitInput.value === cuit) {
            if (typeof window.loadPendingForSupplier === 'function') window.loadPendingForSupplier();
        }

    } catch(e) {
        console.error(e);
        Swal.fire('Error', 'No se pudo revertir: ' + e.message, 'error');
    }
}