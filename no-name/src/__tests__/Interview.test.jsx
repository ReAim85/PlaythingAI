// The live interview through /app/practice, with Gemini Live, the microphone and Web Audio faked.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { TOKEN_KEY } from "../lib/api.js";
import { mockFetch, renderApp, testUser } from "../test/utils.jsx";

// The fake Live connection; each test drives its callbacks (onopen, onmessage, onclose) by hand.
const live = vi.hoisted(() => ({ callbacks: null, session: null, model: null }));

vi.mock("@google/genai", () => ({
  Modality: { AUDIO: "AUDIO" },
  GoogleGenAI: class {
    constructor() {
      this.live = {
        connect: async ({ model, callbacks }) => {
          live.model = model;
          live.callbacks = callbacks;
          live.session = { close: vi.fn(), sendClientContent: vi.fn(), sendRealtimeInput: vi.fn() };
          return live.session;
        },
      };
    }
  },
}));

class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.state = "running";
    this.destination = {};
    this.audioWorklet = { addModule: () => Promise.resolve() };
  }
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createMediaStreamSource() { return { connect() {} }; }
}

class FakeWorkletNode {
  constructor() { this.port = {}; }
  connect() {}
  disconnect() {}
}

const analysis = {
  id: "an-1",
  jobTitle: "Software Engineer",
  atsScore: 72,
  createdAt: "2026-12-28T10:00:00.000Z",
  result: {
    success: true,
    job_title: "Software Engineer",
    resume: { name: "Asha Rao", skills: { technical: ["react"] } },
    ats: { score: 72, top_strengths: ["React"], critical_gaps: ["Testing"], matched_keywords: ["react"], missing_keywords: ["jest"] },
    improvements: null,
  },
};

const started = {
  success: true,
  interviewId: "int-1",
  token: "ephemeral-token",
  model: "gemini-live-from-server",
  expiresAt: "2026-12-29T10:15:00.000Z",
  maxMinutes: 10,
  mode: "credit",
  user: { ...testUser, credits: 2 },
};

const scored = {
  success: true,
  interview: {
    id: "int-1",
    jobTitle: "Software Engineer",
    mode: "credit",
    status: "completed",
    transcript: [],
    evaluation: {
      scores: { technical_knowledge: 7, jd_relevance: 7, domain_expertise: 7, soft_skills: 7, accomplishments: 7 },
      feedback: "Solid answers.",
    },
    overallScore: 7,
  },
};

const conversation = [
  { serverContent: { outputTranscription: { text: "Hello Asha, welcome to the interview." } } },
  { serverContent: { turnComplete: true } },
  { serverContent: { inputTranscription: { text: "Thank you, happy to be here." } } },
];

function setup(overrides = {}) {
  localStorage.setItem(TOKEN_KEY, "tok_1");
  return mockFetch({
    "GET /api/auth/me": [200, { success: true, user: testUser }],
    "GET /api/resume/analyses/an-1": [200, { success: true, analysis }],
    "POST /api/interviews": [201, started],
    "POST /api/interviews/int-1/complete": [200, scored],
    "POST /api/interviews/int-1/fail": [200, { success: true, refunded: true, user: testUser }],
    ...overrides,
  });
}

const called = (fetchMock, suffix) => fetchMock.mock.calls.filter(([url]) => url.endsWith(suffix));

// Opens a saved analysis, picks "Use 1 credit" and presses Start Interview.
async function pressStart() {
  renderApp("/app/practice?analysis=an-1");
  fireEvent.click(await screen.findByRole("button", { name: /start interview →/i }, { timeout: 5000 }));
  fireEvent.click(screen.getByRole("button", { name: /use 1 credit \(3 left\)/i }));
  fireEvent.click(await screen.findByRole("button", { name: "Start Interview" }));
}

async function startLiveInterview() {
  await pressStart();
  await waitFor(() => expect(live.callbacks).not.toBeNull());
  await act(async () => {
    await live.callbacks.onopen();
  });
}

function receive(...messages) {
  act(() => {
    messages.forEach((m) => live.callbacks.onmessage(m));
  });
}

describe("live interview", () => {
  beforeEach(() => {
    live.callbacks = null;
    live.session = null;
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop() {} }] })) },
    });
  });

  it("ends and scores the interview (complete, never fail) when Gemini sends goAway", async () => {
    const fetchMock = setup();
    await startLiveInterview();
    expect(live.model).toBe("gemini-live-from-server");
    expect(JSON.parse(called(fetchMock, "/api/interviews")[0][1].body)).toEqual({ analysisId: "an-1", mode: "credit" });

    receive(...conversation);
    receive({ goAway: { timeLeft: "10s" } });

    expect(await screen.findByText(/overall score/i)).toBeInTheDocument();
    expect(await screen.findByText(/the session reached its time limit/i)).toBeInTheDocument();
    expect(live.session.close).toHaveBeenCalled();
    const [[, options]] = called(fetchMock, "/api/interviews/int-1/complete");
    expect(JSON.parse(options.body).transcript).toEqual([
      { role: "interviewer", text: "Hello Asha, welcome to the interview." },
      { role: "candidate", text: "Thank you, happy to be here." },
    ]);
    expect(called(fetchMock, "/fail")).toHaveLength(0);
  });

  it("scores what was said (complete, not fail) when the connection closes unexpectedly", async () => {
    const fetchMock = setup();
    await startLiveInterview();

    receive(...conversation);
    act(() => live.callbacks.onclose());

    expect(await screen.findByText(/overall score/i)).toBeInTheDocument();
    expect(called(fetchMock, "/api/interviews/int-1/complete")).toHaveLength(1);
    expect(called(fetchMock, "/fail")).toHaveLength(0);
  });

  it("asks for the credit back (fail) when the connection closes before anything was said", async () => {
    const fetchMock = setup();
    await startLiveInterview();

    act(() => live.callbacks.onclose());

    expect(await screen.findByText(/your credit has been returned/i)).toBeInTheDocument();
    expect(called(fetchMock, "/api/interviews/int-1/fail")).toHaveLength(1);
    expect(called(fetchMock, "/complete")).toHaveLength(0);
  });

  it("shows the server's message and a Settings link when the daily limit is reached", async () => {
    setup({
      "POST /api/interviews": [
        503,
        {
          success: false,
          error: "Interviews on our Gemini key are paused for now. Add your own Gemini key to keep practising.",
          code: "daily_limit_reached",
        },
      ],
    });
    await pressStart();

    expect(await screen.findByText(/paused for now/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /add it in settings/i })).toHaveAttribute("href", "/app/settings");
    expect(live.callbacks).toBeNull();
  });
});
