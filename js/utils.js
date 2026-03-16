// js/utils.js

export function formatDate(dateStr) {
    if (!dateStr) return '-';
    // Quitamos la hora si viene en formato ISO (T)
    const cleanDate = dateStr.split('T')[0]; 
    const [y, m, d] = cleanDate.split('-');
    return `${d}/${m}/${y}`;
}

export function formatCurrency(amount) {
    // CAMBIO CLAVE: Usamos 'decimal' en vez de 'currency'.
    // Esto devuelve "1.234,56" en lugar de "$ 1.234,56".
    // Como en tu HTML ya tienes puesto el signo $, ahora se verá bien (uno solo).
    return new Intl.NumberFormat('es-AR', { 
        style: 'decimal', 
        minimumFractionDigits: 2, 
        maximumFractionDigits: 2 
    }).format(amount);
}

export function padInput(input, length) {
    if(input.value) {
        input.value = input.value.toString().padStart(length, '0');
    }
}

export function round2(num) {
    return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function parseMoney(amount) {
    if (typeof amount === 'string') {
        amount = amount.replace(/[$,]/g, '');
    }
    return parseFloat(amount) || 0;
}

export function parseExcelDate(value) {
    if (!value) return "";
    if (!isNaN(value) && value > 20000) { 
        const utc_days = Math.floor(value - 25569); 
        const utc_value = utc_days * 86400; 
        return new Date(utc_value * 1000).toISOString().split('T')[0]; 
    }
    if (typeof value === 'string') {
        if (value.match(/^\d{4}-\d{2}-\d{2}$/)) return value;
        if (value.includes('/')) { 
            const parts = value.split('/'); 
            if(parts.length === 3) return `${parts[2]}-${parts[1].padStart(2,'0')}-${parts[0].padStart(2,'0')}`; 
        }
    }
    const d = new Date(value); 
    if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
    return value; 
}

export function fillSelectItems(selectId, items, valueKey, textKey, defaultText = null) {
    const select = document.getElementById(selectId);
    if (!select) return;
    
    select.innerHTML = ''; 
    
    if (defaultText) {
        const opt = document.createElement('option');
        opt.value = "";
        opt.innerText = defaultText;
        select.appendChild(opt);
    }
    
    items.forEach(item => {
        const opt = document.createElement('option');
        opt.value = valueKey ? item[valueKey] : item.id;
        
        if (typeof textKey === 'function') {
            opt.innerText = textKey(item);
        } else {
            opt.innerText = item[textKey];
        }
        
        select.appendChild(opt);
    });
}

window.padInput = padInput;