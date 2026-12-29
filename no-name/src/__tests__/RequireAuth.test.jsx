import { describe, it, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, renderApp, testUser } from "../test/utils.jsx";

describe("routes under /app", () => {
  it("send a logged-out visitor to /login, and back to the page after logging in", async () => {
    mockFetch({
      "POST /api/auth/login": [200, { success: true, user: testUser, token: "tok_1" }],
      "GET /api/auth/me": [200, { success: true, user: testUser }],
    });
    renderApp("/app/settings");

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: /your account/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "asha@example.com" } });
    fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "longenough1" } });
    fireEvent.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByRole("heading", { name: /your account/i })).toBeInTheDocument();
  });

  it("show the page when the saved session is valid", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_1");
    mockFetch({ "GET /api/auth/me": [200, { success: true, user: testUser }] });
    renderApp("/app/settings");

    expect(await screen.findByRole("heading", { name: /your account/i })).toBeInTheDocument();
  });

  it("drop an expired session and ask to log in", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_expired");
    mockFetch({ "GET /api/auth/me": [401, { success: false, error: "Please log in again.", code: "unauthorized" }] });
    renderApp("/app/settings");

    expect(await screen.findByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
