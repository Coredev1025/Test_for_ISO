import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/app/utils/axiosConfig", () => ({
  default: { get: vi.fn() },
}));

vi.mock("@/app/utils/requestDedupe", () => ({
  dedupeByKey: (_key: string, factory: () => Promise<unknown>) => factory(),
}));

import axios from "@/app/utils/axiosConfig";
import { verifySession, isTokenValid } from "@/app/utils/cookies";

describe("verifySession", () => {
  beforeEach(() => {
    (axios.get as any).mockReset();
  });

  it("returns the axios response on success", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: { authenticated: true } });
    const r = await verifySession();
    expect(r.data.authenticated).toBe(true);
  });

  it("returns false when the request is aborted (CanceledError)", async () => {
    (axios.get as any).mockRejectedValueOnce({ name: "CanceledError" });
    const r = await verifySession();
    expect(r).toBe(false);
  });

  it("returns the error object on other failures", async () => {
    (axios.get as any).mockRejectedValueOnce({ message: "boom", name: "Error" });
    const r = await verifySession();
    expect(r.message).toBe("boom");
  });
});

describe("isTokenValid", () => {
  beforeEach(() => {
    (axios.get as any).mockReset();
  });

  it("delegates to verifySession (returns response)", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: "ok" });
    const r = await isTokenValid(new AbortController().signal);
    expect(r.data).toBe("ok");
  });
});
