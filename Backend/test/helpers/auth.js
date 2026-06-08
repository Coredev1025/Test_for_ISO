import request from "supertest";
import jwt from "jsonwebtoken";
import User from "../../src/models/User.js";

/**
 * Create a user, sign a JWT for them and return a supertest agent
 * with the session cookie already set so subsequent requests are authenticated.
 */
export async function authenticatedAgent(app, {
  email = `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@isoplus.com`,
  password = "GoodPass!1",
  name = "Test User",
  role = "support_admin",
  workspace,
} = {}) {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";

  const user = await User.create({ email, password, name, role });

  const agent = request.agent(app);

  // POST /login establishes the session cookie automatically via supertest agent.
  const loginRes = await agent
    .post("/api/auth/login")
    .send({ email, password });

  if (loginRes.status !== 200) {
    throw new Error(`Failed to login test user: ${loginRes.status}`);
  }

  return { agent, user, email };
}

export function buildJwt(payload, secret = process.env.JWT_SECRET || "test-jwt-secret") {
  return jwt.sign(payload, secret);
}
