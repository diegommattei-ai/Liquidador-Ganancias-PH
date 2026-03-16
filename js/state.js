export const state = {
    currentUser: null,
    userProfile: null,
    currentCompany: null,
    companyStatus: 'active',
    allCompaniesCache: [],
    suppliersCache: [],
    pendingInvoices: [],
    filteredInvoices: [],
    currentCalculation: null,
    paymentHistoryCache: [],
    filteredHistory: [],
    proposalCache: {},
    fiscalHistory: [],
    
    pricing: null,
    
    terms: {
        version: 0,
        text: ""
    },
    presetsCache: [],
    undoStack: [] // <-- NUEVO: Memoria para el botón "Deshacer"
};