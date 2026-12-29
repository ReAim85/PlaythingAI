import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import request from "supertest";
import app from "../app.js";
import { config } from "../config.js";
import { query } from "../db/index.js";
import { decryptSecret, encryptSecret } from "../lib/crypto.js";
import { validateGeminiKey } from "../lib/gemini.js";
import { resetDb } from "./db-helpers.js";
import { createUser } from "./auth-helpers.js";

// The routes see a mocked lib/gemini.js. The real one (tested at the bottom) sees a mocked @google/genai.
vi.mock("../lib/gemini.js", () => ({ createLiveToken: vi.fn(), validateGeminiKey: vi.fn(), parseResume: vi.fn() }));
const genai = vi.hoisted(() => ({ options: [], create: vi.fn(), list: vi.fn(), generateContent: vi.fn() }));
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    constructor(options) {
      genai.options.push(options);
      this.authTokens = { create: genai.create };
      this.models = { list: genai.list, generateContent: genai.generateContent };
    }
  },
}));

const KEY = "AIza" + "SyA1b2C3d4E5f6G7h8I9j0K-_lmnopq" + "WXYZ"; // 39 characters, like a real key
const OTHER_KEY = "AIza" + "B".repeat(31) + "QRST";

const put = (auth, apiKey) => request(app).put("/api/account/gemini-key").set(auth).send({ apiKey });
const keyRows = async () => (await query("SELECT * FROM user_api_keys")).rows;

describe("/api/account/gemini-key", () => {
  let logged;
  beforeEach(async () => {
    await resetDb();
    vi.mocked(validateGeminiKey).mockReset().mockResolvedValue(true);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("tests must not use the network"); }));
    logged = [];
    for (const level of ["log", "info", "warn", "error"]) {
      vi.spyOn(console, level).mockImplementation((...args) => logged.push(args));
    }
  });
  afterEach(() => {
    // Whatever happened in the test, the key never reached the log.
    expect(JSON.stringify(logged.map((args) => args.map(String)))).not.toContain(KEY);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("needs a login", async () => {
    expect(KEY).toHaveLength(39);
    expect((await request(app).put("/api/account/gemini-key").send({ apiKey: KEY })).status).toBe(401);
    expect((await request(app).delete("/api/account/gemini-key")).status).toBe(401);
  });

  it("is 400 invalid_gemini_key for anything that isn't shaped like a key, without asking Gemini", async () => {
    const { auth } = await createUser();
    for (const apiKey of [undefined, 42, "", "hello", KEY.slice(0, 38), `${KEY}A`, `B${KEY.slice(1)}`, `${KEY.slice(0, 20)} ${KEY.slice(21)}`, `${KEY.slice(0, 38)}!`]) {
      const res = await put(auth, apiKey);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_gemini_key");
    }
    expect(validateGeminiKey).not.toHaveBeenCalled();
    expect(await keyRows()).toHaveLength(0);
  });

  it("is 400 invalid_gemini_key when Gemini rejects the key", async () => {
    const { auth } = await createUser();
    vi.mocked(validateGeminiKey).mockResolvedValueOnce(false);
    const res = await put(auth, KEY);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, error: "Gemini didn't accept this key.", code: "invalid_gemini_key" });
    expect(await keyRows()).toHaveLength(0);
  });

  it("is 503 when Gemini can't be reached, and keeps the key out of the log", async () => {
    const { auth } = await createUser();
    vi.mocked(validateGeminiKey).mockRejectedValueOnce(new Error(`fetch failed while checking ${KEY}`));
    const res = await put(auth, KEY);
    expect(res.status).toBe(503);
    expect(res.text).not.toContain(KEY);
    expect(logged.length).toBeGreaterThan(0);
    expect(await keyRows()).toHaveLength(0);
  });

  it("stores the key encrypted and only ever returns its last 4 characters", async () => {
    const { user, auth } = await createUser();
    const res = await put(auth, `  ${KEY}\n`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, user: { id: user.id, hasGeminiKey: true, geminiKeyLast4: "WXYZ" } });
    expect(res.text).not.toContain(KEY);
    expect(validateGeminiKey).toHaveBeenCalledWith(KEY);

    const [row] = await keyRows();
    expect(row).toMatchObject({ user_id: user.id, provider: "gemini", last4: "WXYZ" });
    expect(row.ciphertext).not.toBe(KEY);
    expect(Buffer.from(row.ciphertext, "base64").toString("latin1")).not.toContain(KEY.slice(4));
    expect(decryptSecret({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag })).toBe(KEY);
  });

  it("replaces a saved key instead of adding a second one", async () => {
    const { auth } = await createUser();
    await put(auth, KEY);
    const res = await put(auth, OTHER_KEY);
    expect(res.body.user.geminiKeyLast4).toBe("QRST");
    const rows = await keyRows();
    expect(rows).toHaveLength(1);
    expect(decryptSecret({ ciphertext: rows[0].ciphertext, iv: rows[0].iv, authTag: rows[0].auth_tag })).toBe(OTHER_KEY);
  });

  it("DELETE removes the key (and is fine when there is none)", async () => {
    const { user, auth } = await createUser();
    const other = await createUser();
    await put(auth, KEY);
    await put(other.auth, OTHER_KEY);

    const res = await request(app).delete("/api/account/gemini-key").set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, user: { id: user.id, hasGeminiKey: false, geminiKeyLast4: null } });
    expect((await keyRows()).map((r) => r.user_id)).toEqual([other.user.id]);
    expect((await request(app).delete("/api/account/gemini-key").set(auth)).status).toBe(200);
  });
});

describe("lib/crypto.js", () => {
  it("round-trips, with a fresh IV every time, and refuses tampered data", () => {
    const a = encryptSecret(KEY);
    const b = encryptSecret(KEY);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(Buffer.from(a.iv, "base64")).toHaveLength(12);
    expect(decryptSecret(a)).toBe(KEY);
    const flipped = Buffer.from(a.ciphertext, "base64");
    flipped[0] ^= 1;
    expect(() => decryptSecret({ ...a, ciphertext: flipped.toString("base64") })).toThrow();
    expect(() => decryptSecret({ ...a, authTag: b.authTag })).toThrow();
  });

  it("explains a missing ENCRYPTION_KEY", () => {
    const saved = config.encryptionKey;
    config.encryptionKey = null;
    try {
      expect(() => encryptSecret("x")).toThrow(/ENCRYPTION_KEY/);
    } finally {
      config.encryptionKey = saved;
    }
  });
});

describe("lib/gemini.js (with @google/genai mocked)", () => {
  let real;
  beforeEach(async () => {
    real = await vi.importActual("../lib/gemini.js");
    genai.options.length = 0;
    for (const fn of [genai.create, genai.list, genai.generateContent]) fn.mockReset();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("tests must not use the network"); }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("createLiveToken asks for a one-use token locked to the Live model", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T01:00:00.000Z"));
    genai.create.mockResolvedValueOnce({ name: "auth_tokens/abc123" });

    const result = await real.createLiveToken({ apiKey: "user-key", model: "gemini-live-test", maxMinutes: 10 });

    expect(result).toEqual({ token: "auth_tokens/abc123", expiresAt: "2026-12-29T01:12:00.000Z" });
    expect(genai.options[0]).toMatchObject({ apiKey: "user-key", httpOptions: { apiVersion: "v1alpha" } });
    expect(genai.create).toHaveBeenCalledWith({
      config: {
        uses: 1,
        expireTime: "2026-12-29T01:12:00.000Z",
        newSessionExpireTime: "2026-12-29T01:01:00.000Z",
        liveConnectConstraints: { model: "gemini-live-test" },
        lockAdditionalFields: [],
        httpOptions: { apiVersion: "v1alpha" },
      },
    });
  });

  it("createLiveToken fails when Gemini returns no token", async () => {
    genai.create.mockResolvedValueOnce({});
    await expect(real.createLiveToken({ apiKey: "k", model: "m", maxMinutes: 20 })).rejects.toThrow(/no token/);
  });

  it("validateGeminiKey: true if accepted, false on 400/401/403, throws when Gemini can't be reached", async () => {
    genai.list.mockResolvedValueOnce({});
    expect(await real.validateGeminiKey(KEY)).toBe(true);
    expect(genai.options[0].apiKey).toBe(KEY);
    expect(genai.list).toHaveBeenCalledWith({ config: { pageSize: 1 } });
    for (const status of [400, 401, 403]) {
      genai.list.mockRejectedValueOnce(Object.assign(new Error("API key not valid"), { status }));
      expect(await real.validateGeminiKey(KEY)).toBe(false);
    }
    genai.list.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(real.validateGeminiKey(KEY)).rejects.toThrow(/fetch failed/);
    genai.list.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { status: 503 }));
    await expect(real.validateGeminiKey(KEY)).rejects.toThrow();
  });

  it("parseResume sends the file inline to the parse model and reads the JSON back", async () => {
    genai.generateContent.mockResolvedValueOnce({ text: '```json\n{"name": "Asha Rao", "skills": {"technical": ["react"]}}\n```' });
    const file = Buffer.from("%PDF-1.4 resume");
    const resume = await real.parseResume(file, "application/pdf", "server-key");

    expect(resume).toEqual({ name: "Asha Rao", skills: { technical: ["react"] } });
    expect(genai.options[0].apiKey).toBe("server-key");
    const [params] = genai.generateContent.mock.calls[0];
    expect(params.model).toBe(config.gemini.parseModel);
    expect(params.config).toEqual({ responseMimeType: "application/json" });
    expect(params.contents[0].parts[0].text).toMatch(/You are a resume parser/);
    expect(params.contents[0].parts[1]).toEqual({ inlineData: { data: file.toString("base64"), mimeType: "application/pdf" } });
  });

  it("parseResume fails on output that isn't a JSON object, without putting the output in the error", async () => {
    genai.generateContent.mockResolvedValueOnce({ text: "Sorry, I can't read Asha Rao's resume" });
    const err = await real.parseResume(Buffer.from("x"), "image/png", "k").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).not.toContain("Asha");
    genai.generateContent.mockResolvedValueOnce({ text: "[1, 2]" });
    await expect(real.parseResume(Buffer.from("x"), "image/png", "k")).rejects.toThrow();
  });
});
