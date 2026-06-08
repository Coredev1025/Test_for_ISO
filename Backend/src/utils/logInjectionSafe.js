const LINE_BREAK = /[\r\n\u2028\u2029]/g;

/**
 * Removes line-separator characters so log output cannot forge extra log lines
 * (Sonar jssecurity:S5145 — log injection). Uses "_" per common compliance guidance.
 *
 * @param {unknown} payload
 */
export function sanitizeForLog(payload) {
    if (payload == null) return payload;
    if (typeof payload === 'string') {
        return payload.replace(LINE_BREAK, '_');
    }
    if (typeof payload === 'number' || typeof payload === 'boolean' || typeof payload === 'bigint') {
        return payload;
    }
    if (payload instanceof Error) {
        return {
            name: sanitizeForLog(payload.name),
            message: sanitizeForLog(payload.message),
            stack: typeof payload.stack === 'string' ? payload.stack.replace(LINE_BREAK, '_') : payload.stack,
        };
    }
    if (Array.isArray(payload)) {
        return payload.map(sanitizeForLog);
    }
    if (typeof payload === 'object') {
        const out = {};
        for (const k of Object.keys(payload)) {
            out[k] = sanitizeForLog(payload[k]);
        }
        return out;
    }
    if (typeof payload === 'symbol' || typeof payload === 'function') {
        return '_';
    }
    return String(payload).replace(LINE_BREAK, '_');
}
