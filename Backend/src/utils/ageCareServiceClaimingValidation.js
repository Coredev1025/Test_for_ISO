import { categorizeTransaction, isBlank } from './ageCareMasterPlanCalc.js';
import { error } from '../utils/logger.js';

async function reportClaimingError(setIntegrationMessage, workspaceId, boardId, itemId, suffix) {
    const base = 'ERROR: Invalid transaction status or missing required fields. ';
    const errorMessage = base + suffix;
    await setIntegrationMessage(workspaceId, boardId, itemId, errorMessage);
    return { success: false, error: errorMessage };
}

async function checkDeliveredRequiresShiftEnd(tx, actualShiftEndDate, ctx) {
    if (tx.isDelivered && isBlank(actualShiftEndDate)) {
        return reportClaimingError(
            ctx.setIntegrationMessage,
            ctx.workspaceId,
            ctx.boardId,
            ctx.itemId,
            'For Delivered status without Actual Shift End Date: Actual Shift End Date cannot be left blank.',
        );
    }
    return null;
}

async function checkCancelledRequiresBlankShiftEnd(tx, actualShiftEndDate, ctx) {
    if (tx.isCancelled && !isBlank(actualShiftEndDate)) {
        return reportClaimingError(
            ctx.setIntegrationMessage,
            ctx.workspaceId,
            ctx.boardId,
            ctx.itemId,
            'For Cancelled status: Actual Shift End Date should be blank. Cancellation percentage should be applied.',
        );
    }
    return null;
}

async function checkCommittedAthmTransactionBlank(committedATHM, transactionStatus, ctx) {
    if (committedATHM && !isBlank(transactionStatus)) {
        return reportClaimingError(
            ctx.setIntegrationMessage,
            ctx.workspaceId,
            ctx.boardId,
            ctx.itemId,
            'For Committed AT-HM: Transaction Status should be blank. Item will be shown in Monthly Statement for Scheduled Start Date.',
        );
    }
    return null;
}

async function checkCommittedAthmShiftEndBlank(committedATHM, actualShiftEndDate, ctx) {
    if (committedATHM && !isBlank(actualShiftEndDate)) {
        return reportClaimingError(
            ctx.setIntegrationMessage,
            ctx.workspaceId,
            ctx.boardId,
            ctx.itemId,
            'For Committed AT-HM: Actual Shift End Date should be blank. Item will be shown in Monthly Statement for Scheduled Start Date.',
        );
    }
    return null;
}

async function checkTransactionStatusWhenNotCommitted(committedATHM, transactionStatus, ctx) {
    if (!committedATHM && isBlank(transactionStatus)) {
        return reportClaimingError(
            ctx.setIntegrationMessage,
            ctx.workspaceId,
            ctx.boardId,
            ctx.itemId,
            'Transaction Status is required when Committed AT-HM for Delivery is not ticked.',
        );
    }
    return null;
}

/**
 * Validates Age Care service claiming fields. Returns { success: false, error } or { success: true }.
 */
export async function runCheckServiceClaimingConditions(workspaceId, boardId, itemId, itemsValues, setIntegrationMessage) {
    const ctx = { workspaceId, boardId, itemId, setIntegrationMessage };
    try {
        const actualShiftEndDate = itemsValues['Actual Shift End Date & Time'];
        const transactionStatus = itemsValues['Transaction Status'];
        const committedATHM = itemsValues['Committed AT-HM for Delivery'];
        const tx = categorizeTransaction({ transactionStatus, committedATHM });

        const runners = [
            () => checkDeliveredRequiresShiftEnd(tx, actualShiftEndDate, ctx),
            () => checkCancelledRequiresBlankShiftEnd(tx, actualShiftEndDate, ctx),
            () => checkCommittedAthmTransactionBlank(committedATHM, transactionStatus, ctx),
            () => checkCommittedAthmShiftEndBlank(committedATHM, actualShiftEndDate, ctx),
            () => checkTransactionStatusWhenNotCommitted(committedATHM, transactionStatus, ctx),
        ];

        for (const run of runners) {
            const hit = await run();
            if (hit) {
                return hit;
            }
        }

        return { success: true };
    } catch (err) {
        error(
            'AgeCare-Service',
            'Error in checkServiceClaimingConditions',
            { err, workspaceId, boardId, itemId },
            { workspaceId, boardId, itemId },
        );
        await setIntegrationMessage(
            workspaceId,
            boardId,
            itemId,
            `An error occurred while checking service claiming conditions: ${err.message}. Please contact support.`,
        );
        return {
            success: false,
            error: `An error occurred while checking service claiming conditions: ${err.message}. Please contact support.`,
        };
    }
}
