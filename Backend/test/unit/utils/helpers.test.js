import { describe, it, expect, vi } from "vitest";
import {
  stripHtmlTags,
  isEmpty,
  RateLimiter,
  batchProcess,
  batchProcessFast,
  processParallel,
} from "../../../src/utils/helpers.js";

describe("helpers", () => {
  it("stripHtmlTags removes html tags", () => {
    expect(stripHtmlTags("<p>Hello <strong>ISO</strong></p>")).toBe("Hello ISO");
  });

  it("stripHtmlTags replaces tags with a spacer when requested", () => {
    expect(stripHtmlTags("<b>a</b>c", " ")).toBe(" a c");
  });

  it("stripHtmlTags leaves unmatched '<' and tail intact", () => {
    expect(stripHtmlTags("a<b")).toBe("a<b");
  });

  it("isEmpty handles supported empty values", () => {
    expect(isEmpty(undefined)).toBe(true);
    expect(isEmpty(null)).toBe(true);
    expect(isEmpty("")).toBe(true);
    expect(isEmpty([])).toBe(true);
    expect(isEmpty("value")).toBe(false);
    expect(isEmpty([1])).toBe(false);
  });

  it("RateLimiter executeWithRetry retries on 429 and eventually succeeds", async () => {
    const limiter = new RateLimiter({ maxRetries: 3, retryDelay: 1 });
    const fn = vi
      .fn()
      .mockRejectedValueOnce({ response: { status: 429 }, message: "429 Too Many Requests" })
      .mockResolvedValueOnce("ok");

    const result = await limiter.executeWithRetry(fn);

    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("RateLimiter executeWithRetry rethrows non-rate-limit errors immediately", async () => {
    const limiter = new RateLimiter({ maxRetries: 3, retryDelay: 1 });
    const fn = vi.fn().mockRejectedValue(new Error("plain failure"));
    await expect(limiter.executeWithRetry(fn)).rejects.toThrow("plain failure");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("RateLimiter processBatches returns settled-shaped results in order", async () => {
    const limiter = new RateLimiter({ batchSize: 2, delayBetweenBatches: 0, delayBetweenRequests: 0 });
    // Defer rejection so there's a handler attached by the time it rejects.
    const rejected = Promise.resolve().then(() => { throw new Error("c-fail"); });
    rejected.catch(() => {}); // pre-attach to silence unhandled-rejection warning
    const promises = [
      Promise.resolve("a"),
      Promise.resolve("b"),
      rejected,
      Promise.resolve("d"),
    ];
    const out = await limiter.processBatches(promises);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ status: "fulfilled", value: "a" });
    expect(out[2].status).toBe("rejected");
    expect(out[3]).toMatchObject({ status: "fulfilled", value: "d" });
  });

  it("batchProcess returns mapper values for the happy path", async () => {
    const items = [1, 2, 3, 4];
    const result = await batchProcess(
      items,
      async (n) => n * 10,
      { batchSize: 2, delayBetweenBatches: 0, delayBetweenRequests: 0 }
    );
    expect(result).toEqual([10, 20, 30, 40]);
  });

  it("batchProcessFast settles in batches and treats rejections as null", async () => {
    const items = [1, 2, 3];
    const result = await batchProcessFast(
      items,
      async (n) => {
        if (n === 2) throw new Error("x");
        return n + 100;
      },
      { batchSize: 2, delayBetweenBatches: 0 }
    );
    expect(result).toEqual([101, null, 103]);
  });

  it("processParallel preserves order and replaces rejections with null", async () => {
    const items = [1, 2, 3, 4, 5];
    const result = await processParallel(
      items,
      async (n) => {
        if (n === 3) throw new Error("y");
        return n * 2;
      },
      2
    );
    expect(result).toEqual([2, 4, null, 8, 10]);
  });
});
