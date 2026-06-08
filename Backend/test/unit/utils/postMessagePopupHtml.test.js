import { describe, it, expect } from "vitest";
import { buildPostMessagePopupHtml } from "../../../src/utils/postMessagePopupHtml.js";

describe("buildPostMessagePopupHtml", () => {
  it("returns a complete HTML doc that closes the window after posting", () => {
    const html = buildPostMessagePopupHtml({ status: "ok" });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("window.opener.postMessage");
    expect(html).toContain("window.close()");
  });

  it("encodes the payload as base64 (avoiding html / script escaping pitfalls)", () => {
    const payload = { token: "abc", message: "<img onerror=alert(1)>" };
    const html = buildPostMessagePopupHtml(payload);
    const b64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
    expect(html).toContain(`var b64 = ${JSON.stringify(b64)};`);
    // raw payload must not appear in the html (it is base64-encoded instead)
    expect(html).not.toContain("onerror");
  });

  it("defaults targetOrigin to '*'", () => {
    const html = buildPostMessagePopupHtml({});
    expect(html).toContain("var targetOrigin = '*';");
    expect(html).toContain("window.opener.postMessage(payload, targetOrigin);");
  });

  it("uses window.location.origin when postMessageTarget=same-origin", () => {
    const html = buildPostMessagePopupHtml({}, { postMessageTarget: "same-origin" });
    expect(html).toContain("var targetOrigin = window.location.origin;");
    expect(html).toContain("window.opener.postMessage(payload, targetOrigin);");
  });
});
