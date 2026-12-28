import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ChakraProvider } from "@chakra-ui/react";
import UploadResume from "../components/uploadResume.jsx";
import { TOKEN_KEY } from "../lib/api.js";
import { jsonResponse } from "../test/utils.jsx";

function renderUpload(props = {}) {
  return render(
    <ChakraProvider>
      <UploadResume onAnalysisComplete={vi.fn()} {...props} />
    </ChakraProvider>
  );
}

describe("UploadResume", () => {
  it("renders upload drop zone", () => {
    renderUpload();
    expect(screen.getByText(/drop your resume here/i)).toBeInTheDocument();
  });

  it("renders file type hint", () => {
    renderUpload();
    expect(screen.getByText(/pdf, jpg, png, webp/i)).toBeInTheDocument();
  });

  it("renders JD mode toggle buttons", () => {
    renderUpload();
    expect(screen.getByRole("button", { name: /predefined/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /custom/i })).toBeInTheDocument();
  });

  it("shows predefined JD select by default", () => {
    renderUpload();
    const select = screen.getByRole("combobox");
    expect(select).toBeInTheDocument();
  });

  it("switches to custom JD mode when custom button is clicked", () => {
    renderUpload();
    fireEvent.click(screen.getByRole("button", { name: /custom/i }));
    expect(screen.getByPlaceholderText(/role title/i)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/paste the full job description/i)).toBeInTheDocument();
  });

  it("has analyse button disabled when no file selected", () => {
    renderUpload();
    const btn = screen.getByRole("button", { name: /analyse resume/i });
    expect(btn).toBeDisabled();
  });

  it("has browse files button", () => {
    renderUpload();
    expect(screen.getByRole("button", { name: /browse files/i })).toBeInTheDocument();
  });

  it("posts the resume as multipart to /api/resume/analyze with the saved token", async () => {
    localStorage.setItem(TOKEN_KEY, "tok_up");
    const onAnalysisComplete = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, { success: true, analysisId: "an-1", job_title: "Software Engineer", ats: { score: 70 } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = renderUpload({ onAnalysisComplete });

    const file = new File(["%PDF-1.4"], "resume.pdf", { type: "application/pdf" });
    fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /analyse resume/i }));

    await waitFor(() => {
      expect(onAnalysisComplete).toHaveBeenCalledWith(expect.objectContaining({ analysisId: "an-1" }));
    });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/resume/analyze");
    expect(options.method).toBe("POST");
    expect(options.headers.Authorization).toBe("Bearer tok_up");
    expect(options.body).toBeInstanceOf(FormData);
    expect(options.body.get("resume").name).toBe("resume.pdf");
    expect(options.body.get("jd_key")).toBe("software_engineer");
  });
});
