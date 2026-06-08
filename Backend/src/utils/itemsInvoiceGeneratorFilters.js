/**
 * Label / raw status matching for invoice generator list filters (items.js).
 */
function matchesLabelOrRaw(names, raw, filterValue) {
    if (Array.isArray(names) && names.length > 0 && names.some((name) => String(name) === filterValue)) {
        return true;
    }
    if (names && !Array.isArray(names) && String(names) === filterValue) {
        return true;
    }
    if (!raw) {
        return false;
    }
    const rawStr = Array.isArray(raw) ? raw.map((v) => String(v)).join(' ') : String(raw);
    return filterValue === rawStr;
}

export function filterInvoiceGeneratorByTransactionStatus(processedItems, transactionStatusFilter) {
    if (!transactionStatusFilter || transactionStatusFilter === 'all') {
        return processedItems;
    }
    return processedItems.filter((p) =>
        matchesLabelOrRaw(p.transactionStatusNames, p.transactionStatusRaw, transactionStatusFilter),
    );
}

export function filterInvoiceGeneratorByPaymentStatus(processedItems, paymentStatusFilter) {
    if (!paymentStatusFilter || paymentStatusFilter === 'all') {
        return processedItems;
    }
    return processedItems.filter((p) =>
        matchesLabelOrRaw(p.paymentStatusNames, p.paymentStatusRaw, paymentStatusFilter),
    );
}

export function filterInvoiceGeneratorByDateAndParticipant(processedItems, query) {
    const { startDate, endDate, serviceDeliveryStart, serviceDeliveryEnd, participant } = query;
    let out = processedItems;

    if (startDate) {
        const startDateObj = new Date(startDate);
        out = out.filter((p) => p.scheduledStartDate && p.scheduledStartDate >= startDateObj);
    }
    if (endDate) {
        const endDateObj = new Date(endDate);
        out = out.filter((p) => p.scheduledStartDate && p.scheduledStartDate <= endDateObj);
    }
    if (serviceDeliveryStart) {
        const serviceDeliveryStartObj = new Date(serviceDeliveryStart);
        out = out.filter((p) => p.actualEndDate && p.actualEndDate >= serviceDeliveryStartObj);
    }
    if (serviceDeliveryEnd) {
        const serviceDeliveryEndObj = new Date(serviceDeliveryEnd);
        out = out.filter((p) => p.actualEndDate && p.actualEndDate <= serviceDeliveryEndObj);
    }
    if (participant && participant !== 'all') {
        const needle = String(participant).toLowerCase();
        out = out.filter((p) => String(p.participantName || '').toLowerCase().includes(needle));
    }
    return out;
}

/**
 * Sort processed invoice-generator rows in place (same semantics as items.js).
 */
function getSortComparableValues(processedPair, selectedSortField) {
    if (selectedSortField === 'updatedAt') {
        const aVal = processedPair.a.item.updatedAt || processedPair.a.item.createdAt || new Date(0);
        const bVal = processedPair.b.item.updatedAt || processedPair.b.item.createdAt || new Date(0);
        return { aVal, bVal };
    }
    return {
        aVal: processedPair.a[selectedSortField],
        bVal: processedPair.b[selectedSortField],
    };
}

function nullishSortResult(aVal, bVal) {
    const aIsNull = aVal === null || aVal === undefined;
    const bIsNull = bVal === null || bVal === undefined;
    if (aIsNull && bIsNull) return 0;
    if (aIsNull) return 1;
    if (bIsNull) return -1;
    return null;
}

function tieBreakUpdatedAtDescending(aItem, bItem) {
    const aUpdated = aItem.updatedAt || aItem.createdAt || new Date(0);
    const bUpdated = bItem.updatedAt || bItem.createdAt || new Date(0);
    const aUpdTime = aUpdated instanceof Date ? aUpdated.getTime() : new Date(aUpdated).getTime();
    const bUpdTime = bUpdated instanceof Date ? bUpdated.getTime() : new Date(bUpdated).getTime();
    if (aUpdTime < bUpdTime) return 1;
    if (aUpdTime > bUpdTime) return -1;
    return 0;
}

export function sortInvoiceGeneratorProcessedItems(filteredItems, sortBy, sortOrder) {
    const sortFieldMap = {
        scheduledServiceDate: 'scheduledStartDate',
        serviceDeliveryDate: 'actualEndDate',
        updatedAt: 'updatedAt',
    };
    const selectedSortField = sortFieldMap[sortBy] || 'scheduledStartDate';
    const selectedSortOrder = sortOrder === 'desc' ? -1 : 1;

    filteredItems.sort((x, y) => {
        const processedPair = { a: x, b: y };
        const { aVal, bVal } = getSortComparableValues(processedPair, selectedSortField);
        const nullResult = nullishSortResult(aVal, bVal);
        if (nullResult !== null) return nullResult;

        const aTime = aVal instanceof Date ? aVal.getTime() : aVal;
        const bTime = bVal instanceof Date ? bVal.getTime() : bVal;

        if (aTime < bTime) return -1 * selectedSortOrder;
        if (aTime > bTime) return 1 * selectedSortOrder;

        if (selectedSortField !== 'updatedAt') {
            return tieBreakUpdatedAtDescending(x.item, y.item);
        }

        return 0;
    });
}
