import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app.js";

const app = createApp();

describe("API documentation", () => {
  it("serves a valid OpenAPI document at /api/docs/openapi.json", async () => {
    const res = await request(app).get("/api/docs/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.info.title).toBe("ISOPlus Portal API");
  });

  it("documents the cookie and API-key security schemes", async () => {
    const res = await request(app).get("/api/docs/openapi.json");
    const schemes = res.body.components?.securitySchemes ?? {};
    expect(schemes.cookieAuth).toMatchObject({ in: "cookie", name: "connect.sid" });
    expect(schemes.apiKeyAuth).toMatchObject({ in: "header", name: "Authorization" });
  });

  it("includes annotated endpoints with their security from the route files", async () => {
    const res = await request(app).get("/api/docs/openapi.json");
    const paths = res.body.paths ?? {};
    // Public endpoint opts out of the default cookie auth.
    expect(paths["/api/healthcheck"].get.security).toEqual([]);
    // Login is the cookie-issuing entry point and is also public.
    expect(paths["/api/auth/login"].post).toBeDefined();
    // Admin endpoint uses the API-key scheme.
    expect(paths["/api/auth/users"].get.security).toEqual([{ apiKeyAuth: [] }]);
  });

  it("documents every route (operation count matches the routers)", async () => {
    const res = await request(app).get("/api/docs/openapi.json");
    const paths = res.body.paths ?? {};
    let operations = 0;
    for (const methods of Object.values(paths)) {
      for (const method of Object.keys(methods)) {
        if (["get", "post", "put", "patch", "delete"].includes(method)) operations += 1;
      }
    }
    // All 105 endpoints across the 19 route files are annotated. This guards against
    // a malformed @openapi block silently dropping endpoints from the spec.
    expect(operations).toBe(105);
  });

  it("renders the Scalar reference UI at /api/docs", async () => {
    const res = await request(app).get("/api/docs");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/html/);
    expect(res.text.toLowerCase()).toContain("scalar");
  });
});
