import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import { MemoryRouter } from "react-router-dom";
import Evaluator from "../components/evaluator.jsx";
import { jsonResponse } from "../test/utils.jsx";

const mockAtsData = {
  job_title: "Software Engineer",
  resume: {
    name: "Jane Doe",
    skills: { technical: ["react", "node.js", "typescript"] },
    experience: [{ title: "Frontend Developer" }],
    total_experience_years: 3,
  },
  ats: { score: 72 },
  analysisId: "an-1",
};

const mockTranscript = [
  { role: "interviewer", text: "Tell me about React" },
  { role: "candidate", text: "I love React" },
];

const mockEvaluation = {
  scores: {
    technical_knowledge: 7,
    jd_relevance: 8,
    domain_expertise: 6,
    soft_skills: 7,
    accomplishments: 6,
  },
  feedback: "Good overall performance.",
  strengths: ["Strong React knowledge", "Clear communication"],
  improvements: ["Quantify impact more", "Deeper system design"],
  hiring_signal: "yes",
  standout_moment: "Explained hooks well.",
};

// POST /api/interviews/:id/complete answers with the saved interview, evaluation included.
const mockCompleteResponse = {
  success: true,
  interview: {
    id: "int-1",
    jobTitle: "Software Engineer",
    mode: "credit",
    status: "completed",
    startedAt: "2026-12-29T10:00:00.000Z",
    endedAt: "2026-12-29T10:08:00.000Z",
    durationSeconds: 480,
    transcript: mockTranscript,
    evaluation: mockEvaluation,
    overallScore: 6.8,
  },
};

const scoringFailed = () =>
  jsonResponse(502, {
    success: false,
    error: "We saved your interview but couldn't score it. Try again in a minute.",
    code: "server_error",
  });

function renderEvaluator(props = {}) {
  return render(
    <ChakraProvider>
      <MemoryRouter>
        <Evaluator
          interviewId="int-1"
          transcript={mockTranscript}
          durationSeconds={480}
          atsData={mockAtsData}
          onRestart={vi.fn()}
          {...props}
        />
      </MemoryRouter>
    </ChakraProvider>
  );
}

describe("Evaluator", () => {
  it("shows loading state initially", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderEvaluator();
    expect(screen.getByText(/evaluating your interview/i)).toBeInTheDocument();
  });

  it("renders evaluation report header", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderEvaluator();
    expect(screen.getByText(/evaluation report/i)).toBeInTheDocument();
  });

  it("shows candidate name and job title", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    renderEvaluator();
    expect(screen.getByText(/jane doe/i)).toBeInTheDocument();
    expect(screen.getByText(/software engineer/i)).toBeInTheDocument();
  });

  it("displays scores after successful fetch", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(jsonResponse(200, mockCompleteResponse)));

    renderEvaluator();

    await waitFor(() => {
      expect(screen.getByText(/overall score/i)).toBeInTheDocument();
    });

    expect(screen.getByText("6.8")).toBeInTheDocument();
    expect(screen.getByText(/technical knowledge/i)).toBeInTheDocument();
    expect(screen.getByText(/jd relevance/i)).toBeInTheDocument();
    expect(screen.getByText(/good overall performance/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /download pdf/i })).toBeInTheDocument();
  });

  it("offers to try again when scoring fails with a 502", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(scoringFailed()));

    renderEvaluator();

    await waitFor(() => {
      expect(screen.getByText(/couldn't score it/i)).toBeInTheDocument();
    });

    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("scores again when try again is clicked", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(scoringFailed())
      .mockResolvedValueOnce(jsonResponse(200, mockCompleteResponse));
    vi.stubGlobal("fetch", fetchMock);

    renderEvaluator();
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));

    expect(await screen.findByText(/overall score/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("/api/interviews/int-1/complete");
  });

  it("sends the transcript and duration to the complete endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(200, mockCompleteResponse));
    vi.stubGlobal("fetch", fetchMock);

    renderEvaluator();

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/interviews/int-1/complete");
    expect(options.method).toBe("POST");
    const body = JSON.parse(options.body);
    expect(body.transcript).toEqual(mockTranscript);
    expect(body.durationSeconds).toBe(480);
  });
});
