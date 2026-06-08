/** Sort processed monthly-statement rows (same semantics as items.js route). */

function compareDatesWithNullHandling(aDate, bDate, descending) {
    if (!aDate && !bDate) return 0;
    if (!aDate) return 1;
    if (!bDate) return -1;
    const aTime = aDate instanceof Date ? aDate.getTime() : aDate;
    const bTime = bDate instanceof Date ? bDate.getTime() : bDate;
    let cmp = 0;
    if (aTime < bTime) cmp = -1;
    else if (aTime > bTime) cmp = 1;
    return descending ? -cmp : cmp;
}

/** @param {'scheduledServiceDate' | 'serviceDeliveryDate' | string} serviceSortBy */
export function compareMonthlyStatementProcessedServiceRows(a, b, serviceSortBy, serviceSortOrder = 'asc') {
    const sortByDate = serviceSortBy === 'scheduledServiceDate' || serviceSortBy === 'serviceDeliveryDate';
    const descending = serviceSortOrder === 'desc';
    const useDeliveryDate = serviceSortBy === 'serviceDeliveryDate';
    if (sortByDate) {
        const aDate = useDeliveryDate ? a.actualEndDate : a.scheduledStartDate;
        const bDate = useDeliveryDate ? b.actualEndDate : b.scheduledStartDate;
        return compareDatesWithNullHandling(aDate, bDate, descending);
    }

    const aUpdated = a.item.updatedAt || a.item.createdAt || new Date(0);
    const bUpdated = b.item.updatedAt || b.item.createdAt || new Date(0);
    const aUpdTime = aUpdated instanceof Date ? aUpdated.getTime() : new Date(aUpdated).getTime();
    const bUpdTime = bUpdated instanceof Date ? bUpdated.getTime() : new Date(bUpdated).getTime();

    if (aUpdTime < bUpdTime) return 1;
    if (aUpdTime > bUpdTime) return -1;
    return 0;
}
