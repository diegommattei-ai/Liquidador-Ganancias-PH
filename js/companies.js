import { db, auth } from './firebase-config.js';
import { state } from './state.js';

let currentCompanyUnsubscribe = null; // <-- ESTA ES LA LÍNEA NUEVA

// --- ABRIR MODAL EDICIÓN ---
window.openEditCompanyModal = function () {
    if (!state.currentCompany) return Swal.fire('Error', 'Seleccione una empresa.', 'error');
    if (state.currentCompany.owner !== state.currentUser.uid) return Swal.fire('Permiso denegado', 'Solo el dueño puede editar.', 'error');

    document.getElementById('editCoName').value = state.currentCompany.name;
    document.getElementById('editCoCuit').value = state.currentCompany.cuit;
    document.getElementById('compBranch').value = state.currentCompany.branch || '0000'; // NUEVO: Cargar sucursal
    document.getElementById('editCoAgentCat').value = state.currentCompany.agentCategory || 'c';
    document.getElementById('editCoAddress').value = state.currentCompany.address || '';

    window.openModal('modalEditCompany');
};

// --- GUARDAR CAMBIOS ---
window.saveCompanyData = async function () {
    // --- BLOQUEO ---
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se pueden modificar datos.', 'error');
    // ----------------

    if (!state.currentCompany) return;

    const name = document.getElementById('editCoName').value;
    const agentCat = document.getElementById('editCoAgentCat').value;
    const address = document.getElementById('editCoAddress').value;

    // --- NUEVO: LIMPIEZA Y VALIDACIÓN DE CUIT ---
    const cuitRaw = document.getElementById('editCoCuit').value;
    const cuit = cuitRaw.replace(/[^0-9]/g, '');

    if (!name || !cuit) return alert("Datos obligatorios");
    if (cuit.length !== 11) return Swal.fire('Error', 'El CUIT de la empresa debe tener exactamente 11 números.', 'error');
    // --------------------------------------------

    try {
        const branch = document.getElementById('compBranch') ? (document.getElementById('compBranch').value || '0000') : '0000';

        await db.collection('companies').doc(state.currentCompany.id).update({
            name: name,
            cuit: cuit,
            branch: branch, // NUEVO: Guardar sucursal
            agentCategory: agentCat,
            address: address
        });

        state.currentCompany.name = name;
        state.currentCompany.cuit = cuit;
        state.currentCompany.branch = branch; // NUEVO: Actualizar memoria
        state.currentCompany.agentCategory = agentCat;
        state.currentCompany.address = address;

        document.getElementById('headerCompanyName').innerText = name;
        window.closeModal('modalEditCompany');
        window.loadCompanies();
        Swal.fire('Guardado', 'Datos actualizados.', 'success');

    } catch (e) { console.error(e); Swal.fire('Error', 'No se pudo actualizar.', 'error'); }
}

window.loadCompanies = async function () {
    if (!state.currentUser) return;
    const snap = await db.collection('companies').where('members', 'array-contains', state.currentUser.uid).get();
    let ownedCount = 0; state.allCompaniesCache = [];
    snap.forEach(d => { const data = d.data(); const isOwner = (data.owner === state.currentUser.uid); if (isOwner) ownedCount++; state.allCompaniesCache.push({ id: d.id, name: data.name, isOwner: isOwner, text: isOwner ? data.name : `${data.name} (Compartida)` }); });
    state.allCompaniesCache.sort((a, b) => a.text.localeCompare(b.text));
    renderCompanySelect("");

    const max = state.userProfile ? (state.userProfile.maxCompanies || 1) : 1;
    document.getElementById('capUsed').innerText = ownedCount;
    document.getElementById('capLimit').innerText = max;
    document.getElementById('upgradeMsg').style.display = (ownedCount >= max) ? 'block' : 'none';

    const badge = document.getElementById('planBadge');
    if (badge) {
        let isExpired = false;
        if (state.userProfile && state.userProfile.validUntil) {
            // Ajuste fecha fin del día
            const vDate = new Date(state.userProfile.validUntil);
            vDate.setHours(23, 59, 59, 999);
            if (new Date() > vDate) isExpired = true;
        }

        if (isExpired) {
            badge.className = "status-badge expired";
            badge.innerText = "VENCIDO";
        } else if (max > 1) {
            badge.className = "status-badge pro";
            badge.innerText = `PLAN PRO ${max}`;
        } else {
            badge.className = "status-badge free";
            badge.innerText = "GRATIS";
        }
    }

    const lastCo = localStorage.getItem('lastCompany');
    if (lastCo && state.allCompaniesCache.find(c => c.id === lastCo)) {
        document.getElementById('companySelect').value = lastCo;
        window.changeCompany(lastCo);
    } else if (state.allCompaniesCache.length === 1) {
        document.getElementById('companySelect').selectedIndex = 1;
        window.changeCompany(state.allCompaniesCache[0].id);
    }
}

window.filterCompanySelect = function () { renderCompanySelect(document.getElementById('coSearch').value.toLowerCase()); }
function renderCompanySelect(filterText) { const sel = document.getElementById('companySelect'); sel.innerHTML = '<option value="">Seleccione Empresa...</option>'; state.allCompaniesCache.forEach(c => { if (c.text.toLowerCase().includes(filterText)) sel.add(new Option(c.text, c.id)); }); if (state.currentCompany && state.currentCompany.id) sel.value = state.currentCompany.id; }

// --- CAMBIAR EMPRESA (CON VALIDACIÓN DE DUEÑO) ---
window.changeCompany = async function (id) {
    // 1. Limpiar el vigilante de la empresa anterior si existe
    if (currentCompanyUnsubscribe) {
        currentCompanyUnsubscribe();
        currentCompanyUnsubscribe = null;
    }

    if (!id) {
        state.currentCompany = null;
        document.getElementById('headerCompanyName').innerText = "Seleccione Empresa...";
        return;
    }
    localStorage.setItem('lastCompany', id);

    const doc = await db.collection('companies').doc(id).get();
    if (!doc.exists) {
        window.changeCompany("");
        if (window.loadCompanies) window.loadCompanies();
        return;
    }
    const data = doc.data();
    state.currentCompany = { id: id, ...data };
    document.getElementById('headerCompanyName').innerText = data.name;

    // --- NUEVO: ESCUCHADOR EN TIEMPO REAL (SEGURIDAD) ---
    currentCompanyUnsubscribe = db.collection('companies').doc(id).onSnapshot((snap) => {
        if (!snap.exists) {
            Swal.fire('Atención', 'Esta empresa ha sido eliminada.', 'warning').then(() => {
                window.changeCompany("");
                if (window.loadCompanies) window.loadCompanies();
            });
        } else {
            const updatedData = snap.data();
            // Si el usuario actual ya no está en la lista de miembros, lo expulsamos instantáneamente
            if (!updatedData.members || !updatedData.members.includes(state.currentUser.uid)) {
                if (currentCompanyUnsubscribe) currentCompanyUnsubscribe(); // Cortar conexión

                Swal.fire({
                    icon: 'error',
                    title: 'Acceso Revocado',
                    text: 'Has perdido el acceso a esta empresa.',
                    allowOutsideClick: false
                }).then(() => {
                    window.changeCompany("");
                    if (window.loadCompanies) window.loadCompanies();
                });
            } else {
                // Actualizar datos en memoria por si le cambiaron el nombre
                state.currentCompany = { id: id, ...updatedData };
                document.getElementById('headerCompanyName').innerText = updatedData.name;
            }
        }
    });
    // -----------------------------------------------------------

    // --- VALIDAR ESTADO DEL DUEÑO ---
    state.companyStatus = 'active';
    try {
        const ownerSnap = await db.collection('users').doc(data.owner).get();
        if (ownerSnap.exists) {
            const ownerData = ownerSnap.data();
            if (ownerData.validUntil) {
                const validDate = new Date(ownerData.validUntil);
                const today = new Date();
                
                // Normalizamos a medianoche para cálculo exacto de días
                const validMidnight = new Date(validDate.getFullYear(), validDate.getMonth(), validDate.getDate());
                const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
                
                const diffTime = validMidnight.getTime() - todayMidnight.getTime();
                const daysLeft = Math.round(diffTime / (1000 * 60 * 60 * 24));

                const isMyCompany = (state.currentUser.uid === data.owner);

                if (daysLeft < 0) {
                    state.companyStatus = 'expired';

                    Swal.fire({
                        icon: 'error',
                        title: '⚠️ SUSCRIPCIÓN VENCIDA',
                        html: `
                            <p>El plan de esta empresa venció el <b>${validDate.toLocaleDateString()}</b>.</p>
                            <p>El sistema está en modo <b>SOLO LECTURA</b>.</p>
                            ${isMyCompany ? '<p style="color:green; font-weight:bold;">Renová tu plan ahora para seguir operando.</p>' : '<p>Contactá al titular de la suscripción.</p>'}
                        `,
                        confirmButtonText: isMyCompany ? '📅 RENOVAR AHORA' : 'Entendido',
                        confirmButtonColor: isMyCompany ? '#2e7d32' : '#757575',
                        allowOutsideClick: false
                    }).then((result) => {
                        if (result.isConfirmed && isMyCompany) {
                            if (window.openPayModal) window.openPayModal();
                        }
                    });
                } else if (daysLeft <= 5 && !isMyCompany) {
                    // Alerta preventiva de 0 a 5 días (SOLO PARA INVITADOS)
                    Swal.fire({
                        icon: 'warning',
                        title: 'Suscripción por Vencer',
                        html: `
                            <p>El plan de esta empresa vencerá en <b>${daysLeft} días</b>.</p>
                            <p style="color:#d32f2f;">Estás trabajando en una empresa compartida. <b>Por favor avísale al titular del estudio para evitar bloqueos de sistema.</b></p>
                        `,
                        confirmButtonColor: '#ff9800',
                        confirmButtonText: 'Entendido'
                    });
                }
            }
        }
    } catch (e) { console.error("Error verificando dueño", e); }
    // ---------------------------------------

    if (data.importConfig) {
        document.getElementById('cfgDate').value = data.importConfig.date || "Fecha";
        document.getElementById('cfgVendor').value = data.importConfig.vendor || "Razón Social";
        document.getElementById('cfgCuit').value = data.importConfig.cuit || "CUIT";
        document.getElementById('cfgTypeCol').value = data.importConfig.typeCol || "Tipo";
        document.getElementById('cfgLetter').value = data.importConfig.letter || "Letra";
        document.getElementById('cfgPos').value = data.importConfig.pos || "Punto Venta";
        document.getElementById('cfgNum').value = data.importConfig.num || "Número";
        document.getElementById('cfgBase').value = data.importConfig.baseCols || "Neto Gravado";
        document.getElementById('cfgTotal').value = data.importConfig.total || "Total";
        document.getElementById('cfgUnified').checked = data.importConfig.unified || false;
        document.getElementById('cfgMult').value = data.importConfig.mult || "1";
        if (window.toggleUnifiedConfig) window.toggleUnifiedConfig();
    }

    if (window.loadPendingInvoices) window.loadPendingInvoices();
    if (window.loadHistory) window.loadHistory();
    if (window.loadImportHistory) window.loadImportHistory();
    if (window.checkSystemMessages) window.checkSystemMessages();
}

// --- CREAR EMPRESA (CORREGIDO: Con Try/Catch para evitar cuelgues) ---
window.createCompany = async function () {
    // --- BLOQUEO POR VENCIMIENTO DE USUARIO ---
    if (state.userProfile && state.userProfile.validUntil) {
        const vDate = new Date(state.userProfile.validUntil);
        vDate.setHours(23, 59, 59, 999);
        if (new Date() > vDate) {
            return Swal.fire('Restringido', 'Tu suscripción ha vencido. No puedes crear nuevas empresas.', 'error');
        }
    }
    // -------------------------------------------

    const name = document.getElementById('newCoName').value;
    const agentCat = document.getElementById('newCoAgentCat').value;

    // --- NUEVO: LIMPIEZA Y VALIDACIÓN DE CUIT ---
    const cuitRaw = document.getElementById('newCoCuit').value;
    const cuit = cuitRaw.replace(/[^0-9]/g, '');
    // --------------------------------------------

    // --- NUEVOS CAMPOS: SUCURSAL Y DOMICILIO ---
    const branchInput = document.getElementById('newCoBranch');
    const branch = branchInput && branchInput.value ? branchInput.value : '0000';
    
    const addressInput = document.getElementById('newCoAddress');
    const address = addressInput ? addressInput.value : '';
    // --------------------------------------------

    const used = parseInt(document.getElementById('capUsed').innerText);
    const limit = parseInt(document.getElementById('capLimit').innerText);

    if (used >= limit) {
        window.closeModal('modalNewCompany');
        return Swal.fire('Límite', 'Mejora tu plan para agregar más empresas.', 'warning');
    }

    if (name && cuit) {
        if (cuit.length !== 11) return Swal.fire('Error', 'El CUIT debe tener exactamente 11 números.', 'error');
        
        Swal.fire({ title: 'Verificando...', didOpen: () => Swal.showLoading() });

        try {
            let isDuplicate = false;

            try {
                const dupSnap = await db.collection('companies').where('cuit', '==', cuit).limit(1).get();
                if (!dupSnap.empty) isDuplicate = true;
            } catch (errDup) {
                console.warn("No se pudo verificar duplicados (probablemente permisos), procediendo...", errDup);
            }

            if (isDuplicate) {
                Swal.close();
                return Swal.fire({
                    icon: 'error',
                    title: 'CUIT Registrado',
                    html: `El CUIT <b>${cuit}</b> ya existe en el sistema.<br>Contacte soporte si es un error.`
                });
            }

            await db.collection('companies').add({
                name,
                cuit,
                branch: branch,         // <-- GUARDAR SUCURSAL
                address: address,       // <-- GUARDAR DOMICILIO
                agentCategory: agentCat,
                owner: state.currentUser.uid,
                members: [state.currentUser.uid]
            });

            window.closeModal('modalNewCompany');
            window.loadCompanies();
            Swal.fire('Creada', 'Empresa registrada.', 'success');

        } catch (e) {
            console.error(e);
            Swal.fire('Error', 'No se pudo crear la empresa: ' + e.message, 'error');
        }
    }
}

window.deleteCurrentCompany = async function () {
    // --- BLOQUEO DE PLAN ---
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se puede eliminar.', 'error');
    // ----------------

    if (!state.currentCompany || state.currentCompany.owner !== state.currentUser.uid) return Swal.fire('Error', 'No permitido.', 'error');
    
    // --- NUEVO BLOQUEO: Verificar si tiene facturas u OPs ---
    try {
        const coId = state.currentCompany.id;
        // Solo pedimos 1 documento para que la consulta sea ultra rápida y no ponga lento el sistema
        const invSnap = await db.collection('companies').doc(coId).collection('invoices').limit(1).get();
        const paySnap = await db.collection('companies').doc(coId).collection('payments').limit(1).get();

        if (!invSnap.empty || !paySnap.empty) {
            return Swal.fire({
                icon: 'warning',
                title: 'Empresa con Movimientos',
                html: `No puedes eliminar esta empresa porque tiene <b>facturas u órdenes de pago cargadas</b>.<br><br>
                       Para evitar la pérdida accidental de trabajo, primero debes eliminar manualmente todos los comprobantes y pagos de esta empresa.`,
                confirmButtonColor: '#3085d6'
            });
        }
    } catch (err) {
        console.error("Error verificando contenido de la empresa:", err);
    }
    // --------------------------------------------------------

    if (!confirm("¿Borrar empresa? Se eliminarán todos los datos permanentemente.")) return;
    
    Swal.fire({ title: 'Borrando...', didOpen: () => Swal.showLoading() });
    try {
        const coRef = db.collection('companies').doc(state.currentCompany.id);
        for (const colName of ['invoices', 'suppliers', 'payments', 'import_logs']) {
            const subRef = coRef.collection(colName); let snapshot = await subRef.limit(400).get();
            while (!snapshot.empty) { const batch = db.batch(); snapshot.docs.forEach(doc => batch.delete(doc.ref)); await batch.commit(); snapshot = await subRef.limit(400).get(); }
        }
        await coRef.delete();
        localStorage.removeItem('lastCompany');
        Swal.fire('Eliminado', 'Empresa borrada.', 'success').then(() => { location.reload(); });
    } catch (e) { Swal.fire('Error', e.message, 'error'); }
}

window.openShareModal = async function () {
    if (!state.currentCompany) return;
    if (state.currentCompany.owner !== state.currentUser.uid) return Swal.fire('Restringido', 'Solo el dueño puede invitar.', 'warning');
    document.getElementById('shareEmail').value = '';
    const list = document.getElementById('membersList');
    list.innerHTML = 'Cargando usuarios...';
    window.openModal('modalShare');
    const members = state.currentCompany.members || [];
    let html = '<ul style="list-style:none; padding:0; margin-top:10px;">';
    for (const uid of members) {
        let email = "Usuario";
        if (uid === state.currentCompany.owner) email += " (Dueño)";
        try {
            const uDoc = await db.collection('users').doc(uid).get();
            if (uDoc.exists) email = uDoc.data().email + (uid === state.currentCompany.owner ? " (Dueño)" : "");
        } catch (e) { }
        html += `<li style="display:flex; justify-content:space-between; padding:5px; border-bottom:1px solid #eee; align-items:center;">
            <span style="font-size:0.9rem;">${email}</span>
            ${(uid !== state.currentCompany.owner) ? `<button class="btn-sm btn-danger" onclick="removeMember('${uid}')">Quitar</button>` : ''}
         </li>`;
    }
    html += '</ul>';
    list.innerHTML = html;
}
window.inviteUser = async function () {
    // --- BLOQUEO ---
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se puede invitar.', 'error');
    // ----------------

    const email = document.getElementById('shareEmail').value.trim();
    if (!email) return;
    if (!state.currentCompany || state.currentCompany.owner !== state.currentUser.uid) return;
    try {
        const snap = await db.collection('users').where('email', '==', email).limit(1).get();
        if (snap.empty) return Swal.fire('Error', 'El usuario debe registrarse en la App primero.', 'error');
        const uidToAdd = snap.docs[0].id;
        if (state.currentCompany.members.includes(uidToAdd)) return Swal.fire('Aviso', 'Ya tiene acceso.', 'info');
        await db.collection('companies').doc(state.currentCompany.id).update({ members: firebase.firestore.FieldValue.arrayUnion(uidToAdd) });
        state.currentCompany.members.push(uidToAdd);
        window.openShareModal();
        Swal.fire('Listo', 'Usuario agregado', 'success');
    } catch (e) { console.error(e); Swal.fire('Error', e.message, 'error'); }
}
window.removeMember = async function (uid) {
    // --- BLOQUEO ---
    if (state.companyStatus === 'expired') return Swal.fire('Restringido', 'Plan vencido. No se puede quitar acceso.', 'error');
    // ----------------

    if (!confirm('¿Quitar acceso a este usuario?')) return;
    await db.collection('companies').doc(state.currentCompany.id).update({ members: firebase.firestore.FieldValue.arrayRemove(uid) });
    state.currentCompany.members = state.currentCompany.members.filter(m => m !== uid);
    window.openShareModal();
}

window.deleteOwnAccount = async function () {
    // --- NUEVO BLOQUEO: Verificar si tiene empresas vinculadas ---
    // Usamos el caché que ya tiene cargadas todas las empresas que ve el usuario
    if (state.allCompaniesCache && state.allCompaniesCache.length > 0) {
        return Swal.fire({
            icon: 'warning',
            title: 'Acción Denegada',
            html: `No puedes eliminar tu cuenta porque aún tienes <b>${state.allCompaniesCache.length} empresa(s) vinculada(s)</b>.<br><br>
                   Para proteger la integridad del sistema, primero debes:<br>
                   <b>1.</b> Eliminar tus empresas propias.<br>
                   <b>2.</b> Pedir a los administradores que te desvinculen de las empresas compartidas.`,
            confirmButtonColor: '#3085d6'
        });
    }
    // -------------------------------------------------------------

    if (!confirm("PELIGRO EXTREMO:\n\nEsto borrará tu usuario de forma permanente.\n¿Estás realmente seguro?")) return;
    
    try {
        Swal.fire({ title: 'Eliminando cuenta...', didOpen: () => Swal.showLoading() });
        
        // 1. Borramos el perfil de la base de datos (Esto funciona siempre)
        await db.collection('users').doc(state.currentUser.uid).delete();
        
        // 2. Intentamos borrar la credencial de Firebase Auth
        try {
            await state.currentUser.delete();
            Swal.fire('Eliminado', 'Tu cuenta ha sido eliminada por completo.', 'success').then(() => {
                location.reload();
            });
        } catch (authErr) {
            // Si Google bloquea el borrado por falta de inicio de sesión reciente,
            // como ya borramos la base de datos, simplemente lo deslogueamos y avisamos del éxito.
            await auth.signOut();
            Swal.fire('Cuenta Eliminada', 'Tus datos han sido borrados con éxito. Por seguridad, cerraremos tu sesión actual.', 'success').then(() => {
                location.reload();
            });
        }
        
    } catch (e) { 
        Swal.fire('Error', 'No se pudo eliminar la cuenta: ' + e.message, 'error'); 
    }
}