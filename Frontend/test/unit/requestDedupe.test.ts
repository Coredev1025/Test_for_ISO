import { describe, it, expect, vi } from "vitest";
import { dedupeByKey } from "@/app/utils/requestDedupe";

describe("dedupeByKey", () => {
  it("reuses the same pending promise for the same key", async () => {
    const deferred = { resolve: null as ((value: string) => void) | null };
    const factory = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          deferred.resolve = resolve;
        })
    );

    const p1 = dedupeByKey("same-key", factory);
    const p2 = dedupeByKey("same-key", factory);
    deferred.resolve?.("done");

    await expect(p1).resolves.toBe("done");
    await expect(p2).resolves.toBe("done");
    expect(factory).toHaveBeenCalledTimes(1);
  });
});
