import { describe, it, expect } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { mockFetch, renderApp } from "../test/utils.jsx";

describe("App", () => {
  it("renders landing page by default", () => {
    mockFetch({});
    renderApp("/");
    expect(screen.getByText(/ace your next interview/i)).toBeInTheDocument();
  });

  it("sends a logged-out visitor to sign up when get started is clicked", async () => {
    mockFetch({});
    renderApp("/");
    fireEvent.click(screen.getByRole("button", { name: /analyse my resume/i }));
    expect(await screen.findByRole("heading", { name: /create your account/i })).toBeInTheDocument();
  });

  it("links pricing, log in, sign up and the legal pages", () => {
    mockFetch({});
    renderApp("/");
    expect(screen.getAllByRole("link", { name: /^pricing$/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: /^log in$/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^sign up$/i })).toBeInTheDocument();
    for (const name of [/^terms$/i, /^privacy$/i, /^refunds$/i, /^contact$/i]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("shows a 404 page for unknown addresses", () => {
    mockFetch({});
    renderApp("/no-such-page");
    expect(screen.getByRole("heading", { name: /page not found/i })).toBeInTheDocument();
  });
});
