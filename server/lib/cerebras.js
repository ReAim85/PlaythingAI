// The only module that talks to Cerebras (ATS check, resume fixer, interview evaluation). Tests mock this file.
import { config } from "../config.js";

const CEREBRAS_BASE_URL = "https://api.cerebras.ai/v1";
const CEREBRAS_MODEL = "gpt-oss-120b";

// Returns the model's reply text. Errors carry only the HTTP status: the provider's error body goes to the server log,
// never into a message a user could see.
export async function cerebrasChat(systemPrompt, userPrompt, temperature = 0.3) {
  if (!config.cerebras.apiKey) throw new Error("CEREBRAS_API_KEY is not set");

  const response = await fetch(`${CEREBRAS_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.cerebras.apiKey}`,
    },
    body: JSON.stringify({
      model: CEREBRAS_MODEL,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      temperature,
      max_tokens: 2048,
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    console.error(`[cerebras] request failed with status ${response.status}: ${body.slice(0, 500)}`);
    throw new Error(`Cerebras request failed with status ${response.status}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Cerebras returned an empty reply");
  return content.trim();
}
