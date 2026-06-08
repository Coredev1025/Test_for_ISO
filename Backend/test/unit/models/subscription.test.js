import { describe, it, expect } from "vitest";
import Subscription from "../../../src/models/Subscription.js";

describe("Subscription model", () => {
  it("requires givenName, familyName, email and xeroUserId", async () => {
    await expect(Subscription.create({})).rejects.toThrow();
  });

  it("lowercases and trims email", async () => {
    const sub = await Subscription.create({
      givenName: "Jane",
      familyName: "Doe",
      email: "  JANE@ISOPLUS.COM  ",
      xeroUserId: "xero-1",
    });
    expect(sub.email).toBe("jane@isoplus.com");
  });

  it("defaults status to request_received", async () => {
    const sub = await Subscription.create({
      givenName: "John",
      familyName: "Doe",
      email: "john@isoplus.com",
      xeroUserId: "xero-2",
    });
    expect(sub.status).toBe("request_received");
  });

  it("rejects status outside enum", async () => {
    await expect(
      Subscription.create({
        givenName: "X",
        familyName: "Y",
        email: "x@isoplus.com",
        xeroUserId: "xero-3",
        status: "rejected",
      })
    ).rejects.toThrow();
  });

  it("populates createdAt and updatedAt via timestamps", async () => {
    const sub = await Subscription.create({
      givenName: "T",
      familyName: "S",
      email: "t@isoplus.com",
      xeroUserId: "xero-4",
    });
    expect(sub.createdAt).toBeInstanceOf(Date);
    expect(sub.updatedAt).toBeInstanceOf(Date);
  });
});
