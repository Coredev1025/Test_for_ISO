import { describe, it, expect } from "vitest";
import { sanitizeToPlainText } from "../../../src/utils/sanitizeHtmlSafe.js";

describe("sanitizeToPlainText", () => {
  it("returns empty string for non-string input", () => {
    expect(sanitizeToPlainText(null)).toBe("");
    expect(sanitizeToPlainText(undefined)).toBe("");
    expect(sanitizeToPlainText(123)).toBe("");
  });

  it("returns plain string unchanged", () => {
    expect(sanitizeToPlainText("hello world")).toBe("hello world");
  });

  it("removes simple tags but preserves text content", () => {
    expect(sanitizeToPlainText("<b>Hi</b>")).toBe("Hi");
    expect(sanitizeToPlainText("<p>Hello <strong>World</strong></p>")).toBe("Hello World");
  });

  it("drops the entire body of script tags including its 'text'", () => {
    const out = sanitizeToPlainText("<p>safe</p><script>alert('xss')</script>");
    expect(out).toBe("safe");
    expect(out).not.toContain("alert");
  });

  it("drops xmp content (browsers reparse it)", () => {
    const out = sanitizeToPlainText("hi<xmp><img onerror=alert(1)></xmp>after");
    expect(out).toBe("hiafter");
  });

  it("handles quoted attribute values containing > inside the quoted string", () => {
    expect(sanitizeToPlainText('<a href="x>y">z</a>')).toBe("z");
  });

  it("returns text up to '<' if there is no closing '>'", () => {
    expect(sanitizeToPlainText("foo<bar")).toContain("foo");
  });

  it("drops contents when script has no closing tag (defensive)", () => {
    const out = sanitizeToPlainText("ok<script>alert(1)");
    expect(out).toBe("ok");
  });
});
