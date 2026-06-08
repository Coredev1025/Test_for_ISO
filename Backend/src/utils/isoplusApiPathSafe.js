const UNSAFE_SEGMENT = /[/\\?#%]|\.\.|[\u0000-\u001F\u007F]/;

export function toSafeIsoplusApiPathSegment(value, fieldName = 'id') {
    if (value === null || value === undefined) {
        throw new Error(`${fieldName} is required`);
    }
    if (typeof value === 'object') {
        throw new Error(`Invalid ${fieldName}`);
    }
    const s = String(value).trim();
    if (!s) {
        throw new Error(`${fieldName} is required`);
    }
    if (UNSAFE_SEGMENT.test(s)) {
        throw new Error(`Invalid ${fieldName}`);
    }
    return encodeURIComponent(s);
}

/** Single allowed legacy API hostname (RSPEC-5144 allow-list; pair with HTTPS only). */
export const TRUSTED_ISOPLUS_LEGACY_HOSTNAME = 'app.isoplus.online';

/** Fixed HTTPS origin for legacy API outbound requests (SSRF allow-list; use with pathname + axios `baseURL`). */
export const ISOPLUS_LEGACY_API_ORIGIN = `https://${TRUSTED_ISOPLUS_LEGACY_HOSTNAME}`;

/**
 * Ensures an outbound request URL targets only the known Isoplus legacy API origin (HTTPS, fixed host).
 * Use after assembling a URL from segments so SSRF scanners and runtime behavior agree on allowed targets.
 *
 * @param {string} href
 * @returns {URL}
 */
export function assertTrustedIsoplusLegacyApiUrl(href) {
    let url;
    try {
        url = new URL(href);
    } catch {
        throw new Error('Invalid Isoplus legacy API URL');
    }
    if (url.protocol !== 'https:' || url.hostname !== TRUSTED_ISOPLUS_LEGACY_HOSTNAME) {
        throw new Error('Invalid Isoplus legacy API URL');
    }
    if (!url.pathname.startsWith('/api/')) {
        throw new Error('Invalid Isoplus legacy API URL');
    }
    return url;
}

/**
 * Ensures a relative path targets only the legacy `/api/...` namespace before axios `{ baseURL: ISOPLUS_LEGACY_API_ORIGIN }`.
 * @param {string} pathname must start with `/api/`
 * @returns {string}
 */
export function assertTrustedIsoplusLegacyPathname(pathname) {
    if (typeof pathname !== 'string' || !pathname.startsWith('/api/')) {
        throw new Error('Invalid Isoplus legacy API path');
    }
    if (pathname.includes('..') || pathname.includes('\\')) {
        throw new Error('Invalid Isoplus legacy API path');
    }
    let url;
    try {
        url = new URL(pathname, `${ISOPLUS_LEGACY_API_ORIGIN}/`);
    } catch {
        throw new Error('Invalid Isoplus legacy API path');
    }
    assertTrustedIsoplusLegacyApiUrl(url.href);
    return pathname;
}

/** Relative `/api/{workspace}/automations/{segment}` for use with axios `baseURL: ISOPLUS_LEGACY_API_ORIGIN`. */
export function buildIsoplusLegacyAutomationsPathname(workspaceId, segment, segmentFieldName = 'automationId') {
    const path = `${toSafeIsoplusApiPathSegment(workspaceId, 'workspaceId')}/automations/${toSafeIsoplusApiPathSegment(segment, segmentFieldName)}`;
    return assertTrustedIsoplusLegacyPathname(`/api/${path}`);
}

/** Legacy automations absolute URL — full href re-validated for HTTPS + fixed host (SSRF-safe outbound requests). */
export function buildIsoplusLegacyAutomationsUrl(workspaceId, segment, segmentFieldName = 'automationId') {
    const pathname = buildIsoplusLegacyAutomationsPathname(workspaceId, segment, segmentFieldName);
    return assertTrustedIsoplusLegacyApiUrl(new URL(pathname, `${ISOPLUS_LEGACY_API_ORIGIN}/`).href).href;
}

/**
 * Absolute HTTPS URL for `GET`/`PUT` legacy automations — safe for `axios` / `axios.create()` without `baseURL`.
 * Applies pathname sanitization + origin allow-list (RSPEC-5144).
 */
export function trustedIsoplusLegacyAutomationsHref(workspaceId, segment, segmentFieldName = 'automationId') {
    const url = assertTrustedIsoplusLegacyApiUrl(
        buildIsoplusLegacyAutomationsUrl(workspaceId, segment, segmentFieldName)
    );
    if (url.protocol !== 'https:' || url.origin !== ISOPLUS_LEGACY_API_ORIGIN) {
        throw new Error('Invalid Isoplus legacy API URL');
    }
    return url.href;
}
