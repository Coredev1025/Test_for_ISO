import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/app/utils/axiosConfig", () => ({
  default: { get: vi.fn() },
}));

import axios from "@/app/utils/axiosConfig";
import { fetchMonthlyStatementItems } from "@/app/utils/items";

describe("fetchMonthlyStatementItems", () => {
  beforeEach(() => {
    (axios.get as any).mockReset();
    process.env.NEXT_PUBLIC_BACKEND_URL = "https://api.example.com";
  });

  it("uses 'monthly-statement' endpoint by default", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: { items: [] } });
    await fetchMonthlyStatementItems("ws-1", "b-1");
    expect((axios.get as any).mock.calls[0][0]).toBe(
      "https://api.example.com/api/items/ws-1/b-1/monthly-statement"
    );
  });

  it("uses custom endpoint when provided", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: { items: [] } });
    await fetchMonthlyStatementItems("ws-1", "b-1", {
      endpoint: "monthly-statement-v2",
      participant: "Alice",
    });
    expect((axios.get as any).mock.calls[0][0]).toContain("/monthly-statement-v2");
    expect((axios.get as any).mock.calls[0][1].params.participant).toBe("Alice");
  });

  it("strips 'endpoint' from forwarded params", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: {} });
    await fetchMonthlyStatementItems("w", "b", {
      endpoint: "x",
      month: "01",
    });
    const params = (axios.get as any).mock.calls[0][1].params;
    expect(params).not.toHaveProperty("endpoint");
    expect(params.month).toBe("01");
  });

  it("returns response.data", async () => {
    (axios.get as any).mockResolvedValueOnce({ data: { x: 1 } });
    const out = await fetchMonthlyStatementItems("w", "b");
    expect(out).toEqual({ x: 1 });
  });
});
