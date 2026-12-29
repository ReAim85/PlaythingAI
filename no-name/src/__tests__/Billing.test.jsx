import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, packsResponse, renderApp, testUser } from "../test/utils.jsx";

// These tests are about the payment pages, which only exist when payments are switched on.
vi.mock("../lib/business", async (importOriginal) => ({ ...(await importOriginal()), PAYMENTS_ENABLED: true }));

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

  it("never calls a successful payment failed: it waits for the credits when /verify can't be reached", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_1");
    let credits = 3;
    mockFetch({
      "GET /api/auth/me": () => new Response(JSON.stringify({ success: true, user: { ...testUser, credits } })),
      "GET /api/billing/packs": [200, packsResponse],
      "GET /api/billing/history": [200, { success: true, payments: [], ledger: [] }],
      "POST /api/billing/orders": [200, { success: true, orderId: "order_1", amountPaise: 1000, currency: "INR", keyId: "k", credits: 1 }],
      "POST /api/billing/verify": [500, { success: false, error: "Something went wrong.", code: "server_error" }],
    });
    let options;
    vi.stubGlobal("Razorpay", class {
      constructor(o) { options = o; }
      on() {}
      open() {}
    });
    renderApp("/app/billing");
    fireEvent.click(await screen.findByRole("button", { name: /buy 1 interview/i }));
    await waitFor(() => expect(options).toBeDefined());
    expect(localStorage.getItem("playthingai.checkout")).toContain(testUser.id);

    vi.useFakeTimers();
    try {
      await act(() => options.handler({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "s" }));
      expect(screen.getByText(/payment received/i)).toBeInTheDocument();
      credits = 4; // the webhook arrived
      await act(() => vi.advanceTimersByTimeAsync(5000));
    } finally {
      vi.useRealTimers();
    }
    expect(screen.queryByText(/payment received/i)).not.toBeInTheDocument();
    expect(screen.getAllByText("4 credits").length).toBeGreaterThan(0);
    expect(localStorage.getItem("playthingai.checkout")).toBeNull();
  });
});
