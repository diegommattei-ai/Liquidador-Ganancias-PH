import { state } from './state.js';

window.openSupportModal = function() {
    // Intentamos pre-llenar datos útiles para vos en el asunto
    const userEmail = state.currentUser ? state.currentUser.email : 'Usuario';
    const companyName = state.currentCompany ? state.currentCompany.name : 'Sin Empresa';
    
    // Asunto sugerido: "Soporte - Empresa - Asunto"
    const subject = `Soporte RetenGan - ${companyName}`;
    const body = `Hola Soporte,\n\nSoy ${userEmail}.\n\n[ESCRIBA SU CONSULTA AQUÍ]\n\n(No olvide adjuntar capturas de pantalla o archivos si es necesario).`;

    // Link mailto para abrir Outlook/Gmail/App por defecto
    const mailtoLink = `mailto:cymaplicaciones@gmail.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

    Swal.fire({
        title: '🆘 Soporte Técnico',
        html: `
            <div style="text-align:left; font-size:0.95rem; color:#333;">
                <p>Para consultas técnicas, reportes de error o ayuda, por favor envíe un correo a:</p>
                
                <div style="background:#f5f5f5; padding:10px; border-radius:5px; text-align:center; margin:10px 0; border:1px solid #ddd;">
                    <strong style="font-size:1.1rem; color:#0d47a1;">cymaplicaciones@gmail.com</strong>
                </div>

                <div style="background:#fff8e1; padding:15px; border-radius:5px; border: 1px solid #ffe0b2; margin-top: 15px;">
                    <h4 style="margin:0 0 10px 0; color:#e65100;">🤝 Permitir acceso para revisión</h4>
                    <p style="margin:0 0 10px 0; font-size: 0.9rem;">Si tiene un error de cálculos o facturas y desea que nuestro equipo lo revise directamente en su sistema, puede darnos acceso temporal:</p>
                    <ol style="font-size: 0.85rem; margin: 0; padding-left: 20px; color:#555;">
                        <li>Vaya a la pestaña <b>🏢 Empresas</b>.</li>
                        <li>Presione el botón amarillo <b>👥 Acceso</b>.</li>
                        <li>Ingrese nuestro correo: <b>cymaplicaciones@gmail.com</b></li>
                    </ol>
                    <p style="margin:10px 0 0 0; font-size: 0.85rem; font-style: italic; color:#2e7d32;">
                        * Una vez solucionado el problema, vaya al mismo lugar y elimine nuestro acceso con un clic para mantener su total privacidad.
                    </p>
                </div>

                <hr style="border-top:1px solid #eee; margin:15px 0;">
                
                <p><strong>⚠️ Para una solución rápida, por favor incluya en su correo:</strong></p>
                <ul style="font-size:0.9rem; margin-bottom:0; padding-left:20px;">
                    <li>Explicación clara del problema.</li>
                    <li><strong>Capturas de pantalla</strong> (Fotos) del error.</li>
                    <li><strong>Archivos adjuntos</strong> (Excel/PDF) involucrados.</li>
                </ul>
            </div>
        `,
        icon: 'info',
        showCancelButton: true,
        confirmButtonText: '📧 Redactar Correo',
        confirmButtonColor: '#0d47a1',
        cancelButtonText: 'Cerrar',
        reverseButtons: true
    }).then((result) => {
        if (result.isConfirmed) {
            // Abrir cliente de correo
            window.location.href = mailtoLink;
        }
    });
}