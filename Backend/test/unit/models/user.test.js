import { describe, it, expect } from "vitest";
import User from "../../../src/models/User.js";

describe("User model", () => {
  it("hashes password on save", async () => {
    const user = await User.create({
      email: "owner@isoplus.com",
      name: "Owner",
      password: "plain_password",
    });

    expect(user.password).not.toBe("plain_password");
    expect(user.password.length).toBeGreaterThan(20);
  });

  it("comparePassword validates the password hash", async () => {
    const user = await User.create({
      email: "support@isoplus.com",
      name: "Support",
      password: "secret_123",
    });

    await expect(user.comparePassword("secret_123")).resolves.toBe(true);
    await expect(user.comparePassword("wrong_123")).resolves.toBe(false);
  });
});
