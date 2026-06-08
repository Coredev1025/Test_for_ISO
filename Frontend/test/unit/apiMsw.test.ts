import { describe, it, expect } from "vitest";
import axios from "@/app/utils/axiosConfig";

describe("frontend API requests (MSW)", () => {
  it("returns mocked health payload", async () => {
    const response = await axios.get("https://api.isoplus.test/health");

    expect(response.status).toBe(200);
    expect(response.data).toEqual({ ok: true });
  });
});
