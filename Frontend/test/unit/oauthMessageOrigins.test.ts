import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { isTrustedOAuthMessageOrigin } from "@/app/utils/oauthMessageOrigins";

describe("isTrustedOAuthMessageOrigin", () => {
  const originalBackend = process.env.NEXT_PUBLIC_BACKEND_URL;

  beforeEach(() => {
    // jsdom-provided window.location.origin is "http://localhost:3000" by default
    process.env.NEXT_PUBLIC_BACKEND_URL = "https://backend.example.com:8443";
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_BACKEND_URL = originalBackend;
  });

  it("returns true for current window origin", () => {
    expect(isTrustedOAuthMessageOrigin(window.location.origin)).toBe(true);
  });

  it("returns true for the backend origin set in env", () => {
    expect(isTrustedOAuthMessageOrigin("https://backend.example.com:8443")).toBe(true);
  });

  it("returns false for unrelated origins", () => {
    expect(isTrustedOAuthMessageOrigin("https://malicious.example.com")).toBe(false);
  });

  it("tolerates invalid NEXT_PUBLIC_BACKEND_URL silently", () => {
    process.env.NEXT_PUBLIC_BACKEND_URL = "::not-a-url::";
    expect(isTrustedOAuthMessageOrigin(window.location.origin)).toBe(true);
    expect(isTrustedOAuthMessageOrigin("https://other.com")).toBe(false);
  });
});
