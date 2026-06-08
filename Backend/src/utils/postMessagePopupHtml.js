export function buildPostMessagePopupHtml(messagePayload, options = {}) {
  let targetOriginExpr;
  if (options.postMessageTarget === 'same-origin') {
    targetOriginExpr = 'window.location.origin';
  } else if (typeof options.targetOrigin === 'string' && options.targetOrigin && options.targetOrigin !== '*') {
    targetOriginExpr = JSON.stringify(options.targetOrigin);
  } else {
    targetOriginExpr = "'*'";
  }
  const payloadJson = JSON.stringify(messagePayload);
  const b64 = Buffer.from(payloadJson, 'utf8').toString('base64');
  const b64Literal = JSON.stringify(b64);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<p style="font-family:system-ui,sans-serif;padding:16px">Finishing connection… you can close this window.</p>
<pre id="diag" style="font-family:ui-monospace,monospace;font-size:12px;padding:0 16px;color:#444"></pre>
<script>
(function () {
  var diagEl = document.getElementById('diag');
  function diag(msg) {
    try { console.log('[xero-popup]', msg); } catch (_) {}
    if (diagEl) diagEl.textContent += msg + '\\n';
  }
  try {
    var b64 = ${b64Literal};
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    var payload = JSON.parse(new TextDecoder('utf-8').decode(u8));
    var targetOrigin = ${targetOriginExpr};
    diag('popup origin = ' + window.location.origin);
    diag('window.opener = ' + (window.opener ? 'present' : 'MISSING'));
    diag('targetOrigin = ' + targetOrigin);
    diag('payload.type = ' + (payload && payload.type));
    diag('payload.success = ' + (payload && payload.success));
    if (window.opener) {
      window.opener.postMessage(payload, targetOrigin);
      diag('postMessage dispatched');
    } else {
      diag('NOT dispatched: no window.opener (popup may have been opened directly).');
    }
  } catch (e) {
    diag('ERROR: ' + (e && e.message ? e.message : String(e)));
  } finally {
    // Delay close so you can read the diagnostics in popup devtools.
    // Set ?keepopen=1 in the redirect URL to skip auto-close entirely.
    var keepOpen = /[?&]keepopen=1\\b/.test(window.location.search);
    if (!keepOpen) {
      setTimeout(function () { try { window.close(); } catch (_) {} }, 2500);
    }
  }
})();
</script></body></html>`;
}
