/**
 * Filters pre-processed invoice export rows before participant names are resolved.
 */
export function applySaHInvoiceInitialFilters(processedItems, filters) {
    const { startDate, endDate, serviceDeliveryStart, serviceDeliveryEnd, transactionStatusFilter, paymentStatusFilter } =
        filters;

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

    if (transactionStatusFilter && transactionStatusFilter !== 'all') {
        out = out.filter((p) => p.transactionStatus === transactionStatusFilter);
    }
    if (paymentStatusFilter && paymentStatusFilter !== 'all') {
        out = out.filter((p) => p.paymentStatus === paymentStatusFilter);
    }

    return out;
}

/**
 * Participant + funding source filters (requires `participantName` and `refItemsMap`).
 */
export function applySaHInvoicePostNameFilters(processedItems, filters) {
    const { participant, fundingSourceFilter, refItemsMap, getFundingSourceNameFromItem } = filters;

    let out = processedItems;

    if (participant && participant !== 'all') {
        const needle = String(participant).toLowerCase();
        out = out.filter((p) => String(p.participantName || '').toLowerCase().includes(needle));
    }

    if (fundingSourceFilter && fundingSourceFilter !== 'all') {
        out = out.filter((item) => {
            const fundingSource = item.fundingSourceIds
                .map((fsId) => getFundingSourceNameFromItem(refItemsMap.get(fsId)))
                .join(', ');
            return fundingSource && fundingSource.includes(fundingSourceFilter);
        });
    }

    return out;
}
