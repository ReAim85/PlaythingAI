import { describe, it, expect, vi } from "vitest";
import { api, ApiError, getToken, onUnauthorized, TOKEN_KEY } from "../lib/api.js";
import { jsonResponse } from "../test/utils.jsx";

describe("api", () => {
  it("sends the saved token as a Bearer header, and JSON bodies", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_123");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { success: true, user: { id: "u1" } }));
    vi.stubGlobal("fetch", fetchMock);

    const data = await api("/api/auth/login", { method: "POST", body: { email: "a@b.co", password: "x" } });

    expect(data).toEqual({ success: true, user: { id: "u1" } });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/auth\/login$/);
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer tok_123");
    expect(options.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(options.body)).toEqual({ email: "a@b.co", password: "x" });
  });

  it("sends no Authorization header when logged out", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { success: true }));
    vi.stubGlobal("fetch", fetchMock);
    await api("/api/billing/packs");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("sends multipart bodies as they are, with the token", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_123");
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { success: true }));
    vi.stubGlobal("fetch", fetchMock);
    const formData = new FormData();
    formData.append("jd_key", "software_engineer");

    await api("/api/resume/analyze", { method: "POST", formData });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.body).toBe(formData);
    expect(options.headers["Content-Type"]).toBeUndefined(); // the browser adds the multipart boundary
    expect(options.headers.Authorization).toBe("Bearer tok_123");
  });

  it("throws the server's message, status and code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(402, { success: false, error: "You have no interview credits left.", code: "no_credits" }),
      ),
    );
    const err = await api("/api/interviews", { method: "POST", body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("You have no interview credits left.");
    expect(err.status).toBe(402);
    expect(err.code).toBe("no_credits");
  });

  it("drops the token and tells the auth state on a 401", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_old");
    const listener = vi.fn();
    const stop = onUnauthorized(listener);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(401, { success: false, error: "Please log in again.", code: "unauthorized" })),
    );

    await expect(api("/api/auth/me")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(getToken()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it("keeps the token on other errors, and returns null for a 204", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_keep");
    vi.stubGlobal(
      "fetch",
      vi.fn()
        .mockResolvedValueOnce(jsonResponse(400, { success: false, error: "Your current password is wrong.", code: "validation_error" }))
        .mockResolvedValueOnce(jsonResponse(204)),
    );
    await expect(api("/api/account/change-password", { method: "POST", body: {} })).rejects.toThrow(
      "Your current password is wrong.",
    );
    expect(getToken()).toBe("tok_keep");
    expect(await api("/api/auth/logout", { method: "POST" })).toBeNull();
  });

  it("turns a network failure into a readable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(api("/api/auth/me")).rejects.toMatchObject({ status: 0, code: "network_error" });
  });
});
