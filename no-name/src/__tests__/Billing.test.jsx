import { describe, it, expect } from "vitest";
import { screen, within } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, packsResponse, renderApp, testUser } from "../test/utils.jsx";

function openBilling(packs) {
  localStorage.setItem(TOKEN_KEY, "tok_1");
  mockFetch({
    "GET /api/auth/me": [200, { success: true, user: testUser }],
    "GET /api/billing/packs": [200, packs],
    "GET /api/billing/history": [200, { success: true, payments: [], ledger: [] }],
  });
  renderApp("/app/billing");
}

describe("Billing", () => {
  it("shows the packs in rupees with the per-interview price, and highlights the popular one", async () => {
    openBilling(packsResponse);

    const popular = await screen.findByTestId("pack-pack5");
    expect(within(popular).getByText("Most popular")).toBeInTheDocument();
    expect(within(popular).getByText("Rs 45")).toBeInTheDocument();
    expect(within(popular).getByText("Rs 9/interview")).toBeInTheDocument();
    expect(within(screen.getByTestId("pack-single")).getByText("Rs 10")).toBeInTheDocument();
    expect(within(screen.getByTestId("pack-pack15")).getByText("Rs 120")).toBeInTheDocument();
    expect(within(screen.getByTestId("pack-single")).queryByText("Most popular")).not.toBeInTheDocument();

    expect(screen.getAllByRole("button", { name: /^buy/i })).toHaveLength(3);
    expect(screen.queryByText(/payments are coming soon/i)).not.toBeInTheDocument();
    expect(await screen.findByText(/no payments yet/i)).toBeInTheDocument();
  });

  it('says "Payments are coming soon" and shows no buy buttons when payments are off', async () => {
    openBilling({ ...packsResponse, enabled: false, razorpayKeyId: null });

    expect(await screen.findByText(/payments are coming soon/i)).toBeInTheDocument();
    expect(screen.getByTestId("pack-pack5")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^buy/i })).toHaveLength(0);
  });
});
