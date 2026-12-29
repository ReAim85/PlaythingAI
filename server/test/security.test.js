import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import app from "../app.js";
import { getPool } from "../db/index.js";
import { newToken } from "../lib/tokens.js";
import { resetDb } from "./db-helpers.js";

const ALLOWED = "http://localhost:5173"; // FRONTEND_ORIGINS in test/setup-env.js

describe("security middleware", () => {
  beforeEach(resetDb);
  afterEach(() => vi.restoreAllMocks());

  it("CORS answers only the allowed frontend origin", async () => {
    const evil = await request(app).get("/health").set("Origin", "https://evil.example");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();

    const ok = await request(app).get("/health").set("Origin", ALLOWED);
    expect(ok.headers["access-control-allow-origin"]).toBe(ALLOWED);
  });

  it("CORS preflight allows the Authorization header for the frontend only", async () => {
    const preflight = (origin) =>
      request(app)
        .options("/api/auth/login")
        .set("Origin", origin)
        .set("Access-Control-Request-Method", "POST")
        .set("Access-Control-Request-Headers", "authorization,content-type");
    const ok = await preflight(ALLOWED);
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe(ALLOWED);
    expect(ok.headers["access-control-allow-headers"]).toMatch(/Authorization/);

    const evil = await preflight("https://evil.example");
    expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("sends helmet's headers and hides Express", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-frame-options"]).toBeDefined();
  });

  it("answers unknown routes with a JSON 404", async () => {
    for (const path of ["/api/nope", "/nope"]) {
      const res = await request(app).get(path);
      expect(res.status).toBe(404);
      expect(res.headers["content-type"]).toMatch(/json/);
      expect(res.body).toEqual({ success: false, error: "Not found.", code: "not_found" });
    }
  });

  it("answers malformed JSON with a JSON 400", async () => {
    const res = await request(app).post("/api/auth/login").set("Content-Type", "application/json").send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.headers["content-type"]).toMatch(/json/);
    expect(res.body).toEqual({ success: false, error: "The request body is not valid JSON.", code: "validation_error" });
  });

  it("turns an unexpected error into a generic 500 and keeps the details in the log", async () => {
    // The database goes down: requireAuth's query throws a plain Error full of internal details.
    vi.spyOn(getPool(), "query").mockRejectedValueOnce(
      new Error('connect ECONNREFUSED 10.0.0.5:5432 (relation "sessions", password=hunter2)'),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${newToken()}`);
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false, error: "Something went wrong on our side. Please try again.", code: "server_error",
    });
    for (const detail of ["ECONNREFUSED", "10.0.0.5", "sessions", "hunter2", "stack"]) {
      expect(res.text).not.toContain(detail);
    }
    expect(logged).toHaveBeenCalled();
  });

  it("answers /api/auth/me without a valid token with a JSON 401", async () => {
    for (const header of [undefined, "Bearer", "Bearer short", "Basic dXNlcjpwYXNz", `Bearer ${newToken()}`]) {
      const req = request(app).get("/api/auth/me");
      const res = await (header ? req.set("Authorization", header) : req);
      expect(res.status).toBe(401);
      expect(res.headers["content-type"]).toMatch(/json/);
      expect(res.body).toEqual({ success: false, error: "Please log in again.", code: "unauthorized" });
    }
  });
});
