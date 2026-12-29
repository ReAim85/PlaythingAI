import { describe, it, expect } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, renderApp, testUser } from "../test/utils.jsx";

describe("the app's sidebar", () => {
  it("links every app page, and the phone menu opens it and closes after a click", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_1");
    mockFetch({
      "GET /api/auth/me": [200, { success: true, user: testUser }],
      "GET /api/interviews": [200, { success: true, interviews: [] }],
      "GET /api/resume/analyses": [200, { success: true, analyses: [] }],
    });
    renderApp("/app/settings");
    expect(await screen.findByRole("heading", { name: /your account/i })).toBeInTheDocument();

    const sidebar = screen.getByRole("navigation", { name: "App", hidden: true });
    for (const [name, href] of [["Dashboard", "/app"], ["Practice", "/app/practice"], ["Settings", "/app/settings"]]) {
      expect(within(sidebar).getByRole("link", { name, hidden: true })).toHaveAttribute("href", href);
    }

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const menu = await screen.findByRole("dialog");
    fireEvent.click(within(menu).getByRole("link", { name: "Dashboard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Free interviews left")).toBeInTheDocument();
  });
});
