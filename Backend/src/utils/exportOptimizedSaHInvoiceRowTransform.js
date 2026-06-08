function parseIsoDateString(str) {
    if (!str || typeof str !== 'string') return null;
    return str.includes('T') ? str.split('T')[0] : str.split(' ')[0];
}

function resolveItemFirstPayment(raw) {
    if (typeof raw === 'boolean') return raw ? 'True' : 'False';
    if (typeof raw === 'string') {
        return ['true', 'y', 'yes'].includes(raw.trim().toLowerCase()) ? 'True' : 'False';
    }
    return 'False';
}

function resolvePurchasedMethodString(itemPurchasedMethod) {
    if (!itemPurchasedMethod) return undefined;
    const methodName = typeof itemPurchasedMethod === 'object'
        ? (itemPurchasedMethod.name || '')
        : String(itemPurchasedMethod || '');
    if (!methodName) return undefined;
    return methodName.toLowerCase().includes('loan') ? 'LOANED' : 'PURCHASED';
}

function resolveServicePlanFields(servicePlanId, refItemsMap, h) {
    const out = {
        service: '', serviceIdentifier: '',
        itemDescriptionCode: '', itemDescription: '',
        wraparoundDescriptionCode: '', wraparoundDescription: '',
        healthProfessionalTypeCode: '', healthProfessionalTypeOther: ''
    };
    if (!servicePlanId) return out;
    const servicePlanItem = refItemsMap.get(servicePlanId);
    if (!servicePlanItem) return out;

    out.service = h.getServiceFromServicePlan(servicePlanItem) || '';
    out.serviceIdentifier = h.getServiceIdentifierFromServicePlan(servicePlanItem, refItemsMap) || '';

    const itemDesc = h.getItemDescriptionFromServicePlan(servicePlanItem, refItemsMap);
    out.itemDescriptionCode = itemDesc.code;
    out.itemDescription = itemDesc.description;

    const wraparound = h.getWraparoundDescriptionFromServicePlan(servicePlanItem, refItemsMap);
    out.wraparoundDescriptionCode = wraparound.code;
    out.wraparoundDescription = wraparound.description;

    const healthProf = h.getHealthProfessionalFromServicePlan(servicePlanItem, refItemsMap);
    out.healthProfessionalTypeCode = healthProf.typeCode;
    out.healthProfessionalTypeOther = healthProf.typeOther;
    return out;
}

function resolvePrescribedItem(value) {
    return (value === true || value === 'true' || value === 'Y') ? 'Y' : 'N';
}

function resolveLenderInfo(ifLoanedLenderName, ifLoanedLenderInvoiceNo) {
    const name = ifLoanedLenderName
        ? (typeof ifLoanedLenderName === 'object' ? ifLoanedLenderName.name : String(ifLoanedLenderName))
        : '';
    return { lenderName: name, invoiceNo: String(ifLoanedLenderInvoiceNo || '') };
}

function buildItemTypeFields(isItemUnit, isWraparound, spFields) {
    return {
        itemOrWraparound: isItemUnit ? 'Item' : (isWraparound ? 'Wraparound' : ''),
        itemDescriptionCode: isItemUnit ? spFields.itemDescriptionCode : '',
        itemDescription: isItemUnit ? spFields.itemDescription : '',
        wraparoundDescriptionCode: isWraparound ? spFields.wraparoundDescriptionCode : '',
        wraparoundDescription: isWraparound ? spFields.wraparoundDescription : '',
    };
}

function resolveFundingSource(fundingSourceIds, refItemsMap, getFundingSourceNameFromItem) {
    if (!fundingSourceIds.length) return '';
    const names = [];
    for (const fsId of fundingSourceIds) {
        const fsName = getFundingSourceNameFromItem(refItemsMap.get(fsId));
        if (fsName) names.push(fsName);
    }
    return names.join(', ');
}

/**
 * Build one SaH invoice CSV row from a pre-processed item envelope (see exportOptimized invoice-csv route).
 */
export function buildSaHInvoiceCsvRowFromProcessedItem(p, invoiceNumberMap, refItemsMap, h) {
    const {
        getValue,
        ATTRIBUTE_NAMES,
        parseNumber,
        formatStatus,
        getServiceFromServicePlan,
        getServiceIdentifierFromServicePlan,
        getItemDescriptionFromServicePlan,
        getWraparoundDescriptionFromServicePlan,
        getHealthProfessionalFromServicePlan,
        getMyAgedCareIdFromProfile,
        getFundingSourceNameFromItem,
    } = h;

    const item = p.item;
    const itemId = item.itemId;

    const participant = p.participantName || '';
    const scheduledStart = getValue(item, ATTRIBUTE_NAMES.SCHEDULED_START);
    const actualEnd = getValue(item, ATTRIBUTE_NAMES.ACTUAL_END);
    const unit = getValue(item, ATTRIBUTE_NAMES.UNIT) || '';
    const quantity = parseNumber(getValue(item, ATTRIBUTE_NAMES.QUANTITY));
    const unitPrice = parseNumber(getValue(item, ATTRIBUTE_NAMES.UNIT_PRICE));
    const totalAmount = parseNumber(getValue(item, ATTRIBUTE_NAMES.TOTAL_AMOUNT));
    const govSubsidy = parseNumber(getValue(item, ATTRIBUTE_NAMES.GOV_SUBSIDY));
    const participantContribution = parseNumber(getValue(item, ATTRIBUTE_NAMES.PARTICIPANT_CONTRIBUTION));
    const notes = getValue(item, ATTRIBUTE_NAMES.ADDITIONAL_NOTES) || '';

    const spFields = resolveServicePlanFields(p.servicePlanId, refItemsMap, h);
    const { service, serviceIdentifier, itemDescriptionCode, itemDescription,
            wraparoundDescriptionCode, wraparoundDescription,
            healthProfessionalTypeCode, healthProfessionalTypeOther } = spFields;

    const careRecipientIdentifier = p.participantProfileId
        ? (getMyAgedCareIdFromProfile(refItemsMap.get(p.participantProfileId)) || '')
        : '';

    const fundingSource = resolveFundingSource(p.fundingSourceIds, refItemsMap, getFundingSourceNameFromItem);

    const serviceDeliveryDate = parseIsoDateString(actualEnd);
    const scheduledServiceDate = parseIsoDateString(scheduledStart);

    const deliveredBy = formatStatus(getValue(item, ATTRIBUTE_NAMES.DELIVERED_BY));
    const deliveredByThirdParty = deliveredBy && deliveredBy.toLowerCase().includes('associated') ? 'True' : 'False';

    const paymentStatusFormatted = formatStatus(getValue(item, ATTRIBUTE_NAMES.PAYMENT_STATUS));
    const transactionStatusFormatted = formatStatus(getValue(item, ATTRIBUTE_NAMES.TRANSACTION_STATUS));

    const prescribedItemValue = resolvePrescribedItem(getValue(item, 'Prescribed Item'));
    const itemFirstPaymentValue = resolveItemFirstPayment(getValue(item, 'Item First Payment'));
    const itemPurchasedMethodString = resolvePurchasedMethodString(formatStatus(getValue(item, 'Item Purchased Method')));

    const { lenderName: ifLoanedLenderNameString, invoiceNo: ifLoanedLenderInvoiceNo } =
        resolveLenderInfo(getValue(item, 'If Loaned, Lender Name'), getValue(item, 'If Loaned, Lender Invoice No.'));

    const loanedByOrganisationName = itemPurchasedMethodString === 'LOANED' ? ifLoanedLenderNameString : '';
    const loanedByInvoiceNumber = itemPurchasedMethodString === 'LOANED' ? ifLoanedLenderInvoiceNo : '';

    const normalizedUnit = typeof unit === 'string' ? unit.toLowerCase() : '';
    const isItemUnit = normalizedUnit === 'item';
    const serviceLabel = service || '';
    const isWraparound = serviceLabel.toLowerCase().includes('wraparound');
    const itemTypeFields = buildItemTypeFields(isItemUnit, isWraparound, spFields);

    return {
        id: item.itemId,
        paymentStatus: paymentStatusFormatted,
        participant,
        service: serviceLabel,
        scheduledServiceDate,
        serviceDeliveryDate,
        unit,
        quantity,
        unitPrice,
        totalAmount,
        govSubsidy,
        participantContribution,
        fundingSource,
        transactionStatus: transactionStatusFormatted,
        notes,
        invoiceNumber: invoiceNumberMap.get(itemId),
        careRecipientIdentifier,
        serviceIdentifier,
        deliveredByThirdParty,
        ...itemTypeFields,
        prescribedItem: prescribedItemValue,
        itemPurchasedMethod: itemPurchasedMethodString,
        loanedByOrganisationName,
        loanedByInvoiceNumber,
        healthProfessionalTypeCode,
        healthProfessionalTypeOther,
        itemFirstPayment: itemFirstPaymentValue
    };
}
