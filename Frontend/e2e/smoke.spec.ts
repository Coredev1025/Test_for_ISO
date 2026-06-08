import { test, expect } from "@playwright/test";

test("login page renders", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "ISO+™ Portal" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with ISO+" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign up with Xero" })).toBeVisible();
});

test("access denied page is reachable", async ({ page }) => {
  await page.goto("/access-denied");
  await expect(page).toHaveURL(/access-denied/);
});

