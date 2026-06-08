const RAW_TEXT_ELEMENTS = new Set([
    'script', 'style', 'xmp', 'plaintext', 'noembed', 'noframes', 'textarea',
]);

const NAME_CHAR = /[a-zA-Z0-9]/;

// Advance past a quoted attribute value. `i` points at the opening quote;
// the returned index points at the matching close quote (or `len`).
function skipQuoted(dirty, i, len, quote) {
    i++; // consume opening quote
    while (i < len && dirty[i] !== quote) i++;
    return i;
}

// Read a run of tag-name characters starting at `i`; returns the end index.
function readNameEnd(dirty, i, len) {
    while (i < len && NAME_CHAR.test(dirty[i])) i++;
    return i;
}

// Advance to just past the tag's closing '>', honoring quoted attribute
// values that may themselves contain '>'.
function skipToTagEnd(dirty, i, len) {
    while (i < len && dirty[i] !== '>') {
        const ch = dirty[i];
        if (ch === '"' || ch === "'") i = skipQuoted(dirty, i, len, ch);
        i++;
    }
    if (i < len) i++; // consume '>'
    return i;
}

// Advance past the entire body and closing tag of a raw-text element.
// Returns -1 when there is no closing tag (caller discards the remainder).
function skipRawTextContent(lower, tagName, i, len) {
    const closeTag = `</${tagName}`;
    const closeAt = lower.indexOf(closeTag, i);
    if (closeAt === -1) return -1;
    i = closeAt + closeTag.length;
    while (i < len && lower[i] !== '>') i++;
    if (i < len) i++; // consume '>'
    return i;
}

// Consume one tag starting at the '<' located at `start`. Returns the index
// just past the tag (and any raw-text body it owns), or -1 if the remainder
// of the input must be discarded.
function skipTag(dirty, lower, start, len) {
    let i = start + 1; // consume '<'
    const isClosing = i < len && dirty[i] === '/';
    if (isClosing) i++;

    const nameStart = i;
    i = readNameEnd(dirty, i, len);
    const tagName = lower.slice(nameStart, i);

    i = skipToTagEnd(dirty, i, len);

    if (isClosing || !tagName || !RAW_TEXT_ELEMENTS.has(tagName)) return i;
    // Browsers re-parse the inner content of raw-text elements (xmp, script, …)
    // as live markup, so it must never reach output — drop it up to the close tag.
    return skipRawTextContent(lower, tagName, i, len);
}

export function sanitizeToPlainText(dirty) {
    if (typeof dirty !== 'string') return '';

    const lower = dirty.toLowerCase();
    const len = dirty.length;
    let result = '';
    let i = 0;

    while (i < len) {
        if (dirty[i] !== '<') {
            result += dirty[i++];
            continue;
        }
        i = skipTag(dirty, lower, i, len);
        if (i === -1) break; // raw-text element with no closing tag — discard rest
    }

    return result;
}
