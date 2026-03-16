// js/config.js

// --- DATOS BASE (HISTÓRICO 01/08/2019 - RG 4525/2019) ---

const subjectTypes = [
    { id: '1', label: '1 - Inscripto (RI)' },
    { id: '2', label: '2 - No inscripto' },
    { id: '3', label: '3 - No categorizado' },
    { id: '6', label: '6 - Contratación hora día estadía' },
    { id: '7', label: '7 - Contratación mensual' },
    { id: '8', label: '8 - Incluído en registro fiscal de granos' },
    { id: '9', label: '9 - No incluído en registro fiscal de granos' },
    { id: '10', label: '10 - Inscripto demás sujetos' },
    { id: '11', label: '11 - Inscripto retenciones IVA estaciones de serv.' },
    { id: '12', label: '12 - Servicios públicos' },
    { id: '13', label: '13 - Venta cosas muebles/locación (Alíc. Gral)' },
    { id: '14', label: '14 - Venta cosas muebles/locación (Alíc. Red)' },
    { id: '15', label: '15 - Retención sustitutiva' },
    { id: '16', label: '16 - Sujetos suspendidos Art 40 inc A' },
    { id: '17', label: '17 - Sujetos suspendidos Art 40 inc B' },
    { id: '18', label: '18 - Aplica Conv. Doble Imposición' },
    { id: '19', label: '19 - No Aplica Conv. Doble Imposición' },
    { id: 'MX', label: 'Monotributista (Compatibilidad)' } 
];

const afipVoucherTypes = [
    { id: '01', label: '01 - Factura / Tique Factura / Tique' },
    { id: '02', label: '02 - Recibo' },
    { id: '03', label: '03 - Nota de Crédito' },
    { id: '04', label: '04 - Nota de Débito' },
    { id: '05', label: '05 - Otro comprobante' },
    { id: '06', label: '06 - Orden de Pago' }, // Usado para Anticipos
    { id: '09', label: '09 - Escritura Pública' },
    { id: '10', label: '10 - C.1116' },
    { id: '11', label: '11 - Factura (16 Dígitos)' },
    { id: '27', label: '27 - Cta Venta y Liq. Prod. A - Sector Pecuario' },
    { id: '28', label: '28 - Cta Venta y Liq. Prod. A - Sector Pecuario (Neg)' },
    { id: '29', label: '29 - Cta Venta y Liq. Prod. B - Sector Pecuario' },
    { id: '30', label: '30 - Cta Venta y Liq. Prod. B - Sector Pecuario (Neg)' },
    { id: '31', label: '31 - Liq. de Compra A - Sector Pecuario' },
    { id: '32', label: '32 - Liq. de Compra A - Sector Pecuario (Neg)' },
    { id: '33', label: '33 - Liq. de Compra B - Sector Pecuario' },
    { id: '34', label: '34 - Liq. de Compra B - Sector Pecuario (Neg)' },
    { id: '35', label: '35 - Liq. de Compra Directa A - Sector Pecuario' },
    { id: '36', label: '36 - Liq. de Compra Directa A - Sector Pecuario (Neg)' },
    { id: '37', label: '37 - Liq. de Compra Directa B - Sector Pecuario' },
    { id: '38', label: '38 - Liq. de Compra Directa B - Sector Pecuario (Neg)' },
    { id: '39', label: '39 - Liq. de Compra Directa C - Sector Pecuario' },
    { id: '40', label: '40 - Liq. de Compra Directa C - Sector Pecuario (Neg)' },
    { id: '41', label: '41 - Liq. de Venta Directa A - Sector Pecuario' },
    { id: '42', label: '42 - Liq. de Venta Directa A - Sector Pecuario (Neg)' },
    { id: '43', label: '43 - Liq. de Venta Directa B - Sector Pecuario' },
    { id: '44', label: '44 - Liq. de Venta Directa B - Sector Pecuario (Neg)' }
];

const agentCategories = [
    { id: 'a', label: 'a) Entidades de derecho público' },
    { id: 'b', label: 'b) Soc. economía mixta / Art. 1 Ley 22.016' },
    { id: 'c', label: 'c) Soc. Ley 19.550 / Civiles / Fundaciones / Unipersonales / Otras' },
    { id: 'd', label: 'd) Entidades financieras (Ley 21.526)' },
    { id: 'e', label: 'e) Fideicomisos (Ley 24.441)' },
    { id: 'f', label: 'f) Fondos comunes de inversión (Ley 24.083)' },
    { id: 'g', label: 'g) Cooperativas' },
    { id: 'h', label: 'h) Personas físicas y sucesiones indivisas' },
    { id: 'i', label: 'i) Cajas forenses / Colegios / Asoc. Autores' },
    { id: 'j', label: 'j) Intermediarios / Administradores / Mandatarios' },
    { id: 'k', label: 'k) Sujetos del territorio aduanero' },
    { id: 'l', label: 'l) Sujetos de Zonas Francas' }
];

// --- TASAS Y ESCALAS BASE (2019) ---

const scaleTableBase = [
    { from: 0, to: 8000, fixed: 0, rate: 5 },
    { from: 8000, to: 16000, fixed: 400, rate: 9 },
    { from: 16000, to: 24000, fixed: 1120, rate: 12 },
    { from: 24000, to: 32000, fixed: 2080, rate: 15 },
    { from: 32000, to: 48000, fixed: 3280, rate: 19 },
    { from: 48000, to: 64000, fixed: 6320, rate: 23 },
    { from: 64000, to: 96000, fixed: 10000, rate: 27 },
    { from: 96000, to: 999999999999, fixed: 18640, rate: 31 }
];

const scaleTable119Base = [
    { from: 0, to: 71000, fixed: 0, rate: 5 },
    { from: 71000, to: 142000, fixed: 3550, rate: 9 },
    { from: 142000, to: 213000, fixed: 9940, rate: 12 },
    { from: 213000, to: 284000, fixed: 18460, rate: 15 },
    { from: 284000, to: 426000, fixed: 29110, rate: 19 },
    { from: 426000, to: 568000, fixed: 56090, rate: 23 },
    { from: 568000, to: 852000, fixed: 88750, rate: 27 },
    { from: 852000, to: 999999999999, fixed: 165430, rate: 31 }
];

const regimesBase = [
    { code: '19', desc: 'Intereses Financieros (Ley 21.526)', mni: 0, rate: 3, rateUnreg: 10, isScale: false },
    { code: '21', desc: 'Otros Intereses', mni: 7870, rate: 6, rateUnreg: 28, isScale: false },
    { code: '30', desc: 'Alquiler Muebles', mni: 11200, rate: 6, rateUnreg: 28, isScale: false },
    { code: '31', desc: 'Alquiler Inmuebles Urbanos', mni: 11200, rate: 6, rateUnreg: 28, isScale: false },
    { code: '32', desc: 'Alquiler Inmuebles Rurales', mni: 11200, rate: 6, rateUnreg: 28, isScale: false },
    { code: '35', desc: 'Regalías', mni: 7870, rate: 6, rateUnreg: 28, isScale: false },
    { code: '43', desc: 'Interés Accionario / Cooperativas', mni: 7870, rate: 6, rateUnreg: 28, isScale: false },
    { code: '51', desc: 'Obligaciones de no hacer', mni: 7870, rate: 6, rateUnreg: 28, isScale: false },
    { code: '78', desc: 'Enajenación Bienes de Cambio/Muebles', mni: 224000, rate: 2, rateUnreg: 10, isScale: false },
    { code: '86', desc: 'Transferencia Llaves/Marcas/Patentes', mni: 224000, rate: 2, rateUnreg: 28, isScale: false },
    { code: '94', desc: 'Locaciones de Obra y Servicios (Gral)', mni: 67170, rate: 2, rateUnreg: 28, isScale: false },
    { code: '95', desc: 'Transporte Carga Nacional/Internac.', mni: 67170, rate: 0.25, rateUnreg: 28, isScale: false },
    { code: '110', desc: 'Explotación Derechos de Autor (Ley 11.723)', mni: 10000, rate: 0, rateUnreg: 28, isScale: true },
    { code: '116', desc: 'Honorarios Director/Síndico/Mandatario', mni: 67170, rate: 0, rateUnreg: 28, isScale: true },
    { code: '119', desc: 'Profesiones Liberales / Oficios', mni: 160000, rate: 0, rateUnreg: 28, isScale: true, useSpecialScale: true },
    { code: '124', desc: 'Corredor / Viajante / Despachante', mni: 16830, rate: 0, rateUnreg: 28, isScale: true },
    { code: '25', desc: 'Comisionista / Rematador / Consignatario', mni: 16830, rate: 0, rateUnreg: 28, isScale: true },
    { code: '53', desc: 'Mercados de Cereales (Arbitrajes)', mni: 0, rate: 0.5, rateUnreg: 28, isScale: false },
    { code: '55', desc: 'Distribución Películas / TV Satelital', mni: 0, rate: 2, rateUnreg: 28, isScale: false },
    { code: '111', desc: 'Otras Cesiones de Derechos', mni: 0, rate: 0, rateUnreg: 28, isScale: false },
    { code: '112', desc: 'Seguros de Retiro (Beneficios)', mni: 16830, rate: 3, rateUnreg: 3, isScale: false },
    { code: '113', desc: 'Seguros de Retiro (Rescates)', mni: 16830, rate: 3, rateUnreg: 3, isScale: false },
    { code: '779', desc: 'Subsidios Enajenación Bs Muebles', mni: 76140, rate: 2, rateUnreg: 10, isScale: false },
    { code: '780', desc: 'Subsidios Locaciones Obra/Serv', mni: 31460, rate: 2, rateUnreg: 28, isScale: false }
];

const globalConfigBase = {
    minRetentionAmount: 240,     
    minRetentionRent: 1020,      
    adminEmail: "diegomatteiblanco@gmail.com"
};

// --- ESTRUCTURA DE HISTORIAL ---
// Esto es lo que usaremos para "viajar en el tiempo"
export const INITIAL_HISTORY = [
    {
        id: 'base_2019',
        validFrom: '2019-08-01', // Fecha de Inicio
        regulation: 'RG 4525/2019',
        regimes: regimesBase,
        scaleTable: scaleTableBase,
        scaleTable119: scaleTable119Base,
        globalConfig: globalConfigBase
    }
];

// --- EXPORTACIONES (COMPATIBILIDAD) ---
// Exportamos las listas estáticas para que no se rompan otros módulos que las importan directamente.
// Pero la lógica de cálculo deberá usar el HISTORY.
export { subjectTypes, afipVoucherTypes, agentCategories };
export const regimes = regimesBase; 
export const scaleTable = scaleTableBase;
export const scaleTable119 = scaleTable119Base;
export const GLOBAL_CONFIG = globalConfigBase;

// Códigos de Provincia de AFIP para SICORE
export const afipProvinces = [
    { id: "00", label: "Ciudad Autónoma de Buenos Aires" },
    { id: "01", label: "Buenos Aires" },
    { id: "02", label: "Catamarca" },
    { id: "03", label: "Córdoba" },
    { id: "04", label: "Corrientes" },
    { id: "05", label: "Entre Ríos" },
    { id: "06", label: "Jujuy" },
    { id: "07", label: "Mendoza" },
    { id: "08", label: "La Rioja" },
    { id: "09", label: "Salta" },
    { id: "10", label: "San Juan" },
    { id: "11", label: "San Luis" },
    { id: "12", label: "Santa Fe" },
    { id: "13", label: "Santiago del Estero" },
    { id: "14", label: "Tucumán" },
    { id: "16", label: "Chaco" },
    { id: "17", label: "Chubut" },
    { id: "18", label: "Formosa" },
    { id: "19", label: "Misiones" },
    { id: "20", label: "Neuquén" },
    { id: "21", label: "La Pampa" },
    { id: "22", label: "Río Negro" },
    { id: "23", label: "Santa Cruz" },
    { id: "24", label: "Tierra del Fuego" }
];