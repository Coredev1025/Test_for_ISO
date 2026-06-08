/** Shared list pagination (invoice generator & similar routes). */
export function parseInvoiceListPagination(limitParam, page) {
    const hasLimitParam = limitParam !== undefined && limitParam !== null && limitParam !== '';
    let limitNumber = null;
    let applyPagination = false;
    if (hasLimitParam) {
        const limitValue = limitParam.toString().toLowerCase();
        if (limitValue !== 'all') {
            const parsedLimit = parseInt(limitParam, 10);
            if (!Number.isNaN(parsedLimit) && parsedLimit > 0) {
                limitNumber = parsedLimit;
                applyPagination = true;
            }
        }
    }
    const pageNumber = applyPagination ? (parseInt(page, 10) > 0 ? parseInt(page, 10) : 1) : 1;
    const skip = applyPagination && limitNumber ? (pageNumber - 1) * limitNumber : 0;
    return { skip, limitNumber, applyPagination, pageNumber };
}
