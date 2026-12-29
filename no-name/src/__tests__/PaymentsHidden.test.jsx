import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, renderApp, testUser } from "../test/utils.jsx";

// VITE_PAYMENTS_ENABLED isn't set in tests, so this is the free launch: no prices, no billing.
describe("with payments hidden", () => {
  it("sends /app/billing to the dashboard, with no Billing link and a Gemini key link when out of interviews", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_1");
    mockFetch({
      "GET /api/auth/me": [200, { success: true, user: { ...testUser, credits: 0 } }],
      "GET /api/interviews": [200, { success: true, interviews: [] }],
      "GET /api/resume/analyses": [200, { success: true, analyses: [] }],
    });
    renderApp("/app/billing");
    expect(await screen.findByText("Add your Gemini key")).toBeInTheDocument();
    expect(screen.getByText("0 free interviews left")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
    expect(screen.queryByText("Buy credits")).not.toBeInTheDocument();
  });

  it("shows no price or Pricing link on the landing page, and /pricing goes home", async () => {
    mockFetch({ "GET /api/auth/me": [401, { success: false, error: "Please log in again.", code: "unauthorized" }] });
    renderApp("/pricing");
    expect(await screen.findAllByText("With your own Gemini key")).not.toHaveLength(0);
    expect(screen.queryByText("Rs 10")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Pricing" })).not.toBeInTheDocument();
  });
});
