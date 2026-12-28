import { describe, it, expect, vi, afterEach } from "vitest";

const loadWith = async (env) => {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import("../config.js")).config;
};

describe("interview length settings", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses to start with a length Gemini Live can't run", async () => {
    await expect(loadWith({ INTERVIEW_MAX_MINUTES: "20" })).rejects.toThrow(/INTERVIEW_MAX_MINUTES/);
    await expect(loadWith({ INTERVIEW_MAX_MINUTES: "2" })).rejects.toThrow(/INTERVIEW_MAX_MINUTES/);
  });

  it("never makes the free interview longer than a paid one", async () => {
    const config = await loadWith({ INTERVIEW_MAX_MINUTES: "4", FREE_TRIAL_MAX_MINUTES: "5" });
    expect(config.freeTrialMaxMinutes).toBe(4);
  });
});
