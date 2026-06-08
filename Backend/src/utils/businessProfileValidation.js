function pushDocumentNumberingTypeErrors(numbering, type, errors) {
    if (!numbering[type]) return;
    if (typeof numbering[type].prefix !== 'string' || numbering[type].prefix.length > 10) {
        errors.push(`${type} prefix must be a string less than 10 characters`);
    }
    if (!Number.isInteger(numbering[type].nextNumber) || numbering[type].nextNumber < 1) {
        errors.push(`${type} number must be a positive integer`);
    }
}

function validateDocumentNumbering(body, errors) {
    if (!body.documentNumbering) return;
    try {
        const numbering = JSON.parse(String(body.documentNumbering));
        for (const type of ['invoice', 'purchaseOrder', 'quote']) {
            pushDocumentNumberingTypeErrors(numbering, type, errors);
        }
    } catch {
        errors.push('Invalid document numbering format');
    }
}

function validateBasicBusinessFields(body, pushIf) {
    pushIf(!body.name || String(body.name).length > 100, 'Business name is required and must be less than 100 characters');
    pushIf(body.phone && !/^\+?[\d\s-]{8,20}$/.test(String(body.phone)), 'Invalid phone number format');
    pushIf(body.email && !/^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{1,63}$/.test(String(body.email).slice(0, 254)), 'Invalid email format');
    pushIf(body.street && String(body.street).length > 200, 'Street address must be less than 200 characters');
    pushIf(body.postcode && !/^\d{4,10}$/.test(String(body.postcode)), 'Invalid postcode format');
    pushIf(body.abn && !/^\d{11}$/.test(String(body.abn)), 'ABN must be exactly 11 digits');
    pushIf(body.acn && !/^\d{9}$/.test(String(body.acn)), 'ACN must be exactly 9 digits');
    pushIf(body.bsb && !/^\d{6}$/.test(String(body.bsb)), 'BSB must be exactly 6 digits');
    pushIf(body.accountNumber && !/^\d{6,10}$/.test(String(body.accountNumber)), 'Account number must be between 6 and 10 digits');
    pushIf(body.bankAccountName && String(body.bankAccountName).length > 100, 'Bank account name must be less than 100 characters');
}

export function collectBusinessProfileValidationErrors(body) {
    const errors = [];
    const pushIf = (condition, message) => {
        if (condition) errors.push(message);
    };
    validateBasicBusinessFields(body, pushIf);
    validateDocumentNumbering(body, errors);
    return errors;
}
