import { describe, it, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, renderApp, testUser } from "../test/utils.jsx";

function fill(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("Signup", () => {
  it("checks the fields before calling the server", async () => {
    const fetchMock = mockFetch({});
    renderApp("/signup");

    fill(/name/i, "Asha Rao");
    fill(/email/i, "asha@example.com");
    fill(/password/i, "short");
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByText(/password must be at least 8 characters/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates the account, stores the token and opens the dashboard", async () => {
    const newUser = { ...testUser, emailVerified: false, credits: 0 };
    const fetchMock = mockFetch({
      "POST /api/auth/signup": [201, { success: true, user: newUser, token: "tok_new" }],
      "GET /api/auth/me": [200, { success: true, user: newUser }],
    });
    renderApp("/signup");

    fill(/name/i, "Asha Rao");
    fill(/email/i, " asha@example.com ");
    fill(/password/i, "longenough1");
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));
    expect(await screen.findByText(/please confirm this/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /18 or older/i }));
    fireEvent.click(screen.getByRole("button", { name: /create account/i }));

    expect(await screen.findByRole("heading", { name: /welcome back, asha/i })).toBeInTheDocument();
    expect(screen.getByText(/verify your email to unlock your free interview/i)).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("tok_new");
    const [, options] = fetchMock.mock.calls.find(([url]) => url.endsWith("/api/auth/signup"));
    expect(JSON.parse(options.body)).toEqual({ name: "Asha Rao", email: "asha@example.com", password: "longenough1" });
  });
});

describe("Login", () => {
  it("asks for a valid email before calling the server", async () => {
    const fetchMock = mockFetch({});
    renderApp("/login");

    fill(/email/i, "not-an-email");
    fill(/password/i, "whatever123");
    fireEvent.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("logs in, stores the token and opens the dashboard", async () => {
    mockFetch({
      "POST /api/auth/login": [200, { success: true, user: testUser, token: "tok_login" }],
      "GET /api/auth/me": [200, { success: true, user: testUser }],
      "GET /api/interviews": [200, { success: true, interviews: [] }],
      "GET /api/resume/analyses": [200, { success: true, analyses: [] }],
    });
    renderApp("/login");

    fill(/email/i, "asha@example.com");
    fill(/password/i, "longenough1");
    fireEvent.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByRole("heading", { name: /welcome back, asha/i })).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("tok_login");
    expect(await screen.findByText(/no interviews yet/i)).toBeInTheDocument();
  });

  it("shows the server's message when the login is wrong", async () => {
    mockFetch({
      "POST /api/auth/login": [401, { success: false, error: "Wrong email or password.", code: "unauthorized" }],
    });
    renderApp("/login");

    fill(/email/i, "asha@example.com");
    fill(/password/i, "wrongpassword");
    fireEvent.click(screen.getByRole("button", { name: /^log in$/i }));

    expect(await screen.findByText("Wrong email or password.")).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
