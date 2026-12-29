// Helpers for the tests: render the whole app at a URL, and answer fetch calls offline.
import { render } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { AuthProvider } from "../lib/auth";
import App from "../App";

export const testUser = {
  id: "8f6a1c2e-0000-4000-8000-000000000001",
  email: "asha@example.com",
  name: "Asha Rao",
  emailVerified: true,
  credits: 3,
  hasGeminiKey: false,
  geminiKeyLast4: null,
  isAdmin: false,
  interviewMinutes: { credit: 10, byok: 10 },
  createdAt: "2026-12-01T10:00:00.000Z",
};

export const packsResponse = {
  success: true,
  enabled: true,
  currency: "INR",
  razorpayKeyId: "rzp_test_123",
  packs: [
    { id: "single", name: "1 interview", credits: 1, amountPaise: 1000, perInterviewPaise: 1000, popular: false },
    { id: "pack5", name: "5 interviews", credits: 5, amountPaise: 4500, perInterviewPaise: 900, popular: true },
    { id: "pack15", name: "15 interviews", credits: 15, amountPaise: 12000, perInterviewPaise: 800, popular: false },
  ],
};

export function jsonResponse(status, body) {
  if (status === 204) return new Response(null, { status });
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// routes: { "POST /api/auth/login": [200, body] } or { "...": (url, options) => Response }.
// Anything else gets a 404, so a missing mock shows up as a visible error.
export function mockFetch(routes) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    const method = (options.method || "GET").toUpperCase();
    const { pathname } = new URL(url, "http://localhost");
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(" ");
      return m === method && pathname.endsWith(p);
    });
    if (!key) return jsonResponse(404, { success: false, error: `No mock for ${method} ${pathname}`, code: "not_found" });
    const handler = routes[key];
    return typeof handler === "function" ? handler(url, options) : jsonResponse(handler[0], handler[1]);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export function renderApp(route = "/") {
  return render(
    <ChakraProvider>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </ChakraProvider>,
  );
}
