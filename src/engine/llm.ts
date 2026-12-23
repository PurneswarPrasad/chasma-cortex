import type { ParsedIntent, TraceStep } from "./types.js";

export interface LlmResult {
  intent?: Partial<ParsedIntent>;
  step: TraceStep;
}

const USD_INR = Number(process.env.USD_INR || 84);

function costStep(partial: Omit<TraceStep, "costInr">): TraceStep {
  return { ...partial, costInr: Number((partial.costUsd * USD_INR).toFixed(4)) };
}

export function activeProvider(): "gemini" | "openai" | "sarvam" | null {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.SARVAM_API_KEY) return "sarvam";
  return null;
}

export async function parseWithLlm(query: string): Promise<LlmResult | null> {
  const provider = activeProvider();
  if (!provider) return null;
  const started = Date.now();
  const prompt = `Parse this eyewear search into JSON only. Keys: category (eyeglasses|sunglasses|null), gender (men|women|null), colours (string[]), shapes (string[]), rim, materials, finishes, size, weight, maxPriceInr, brand, visualTraits, asksFaceSuit. Query: ${query}`;

  try {
    if (provider === "gemini") {
      const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json" },
          }),
        },
      );
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const text = json.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
      const tokensIn = json.usageMetadata?.promptTokenCount || 0;
      const tokensOut = json.usageMetadata?.candidatesTokenCount || 0;
      const costUsd = tokensIn * 0.0000001 + tokensOut * 0.0000004;
      return {
        intent: safeJson(text),
        step: costStep({
          name: "llm_query_parse",
          latencyMs: Date.now() - started,
          tokensIn,
          tokensOut,
          costUsd,
          provider: "gemini",
          detail: res.ok ? "Gemini parse merged with rules." : `Gemini HTTP ${res.status}; rules kept.`,
        }),
      };
    }

    if (provider === "openai") {
      const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Return JSON only." },
            { role: "user", content: prompt },
          ],
        }),
      });
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const tokensIn = json.usage?.prompt_tokens || 0;
      const tokensOut = json.usage?.completion_tokens || 0;
      const costUsd = tokensIn * 0.00000015 + tokensOut * 0.0000006;
      return {
        intent: safeJson(json.choices?.[0]?.message?.content || "{}"),
        step: costStep({
          name: "llm_query_parse",
          latencyMs: Date.now() - started,
          tokensIn,
          tokensOut,
          costUsd,
          provider: "openai",
          detail: res.ok ? "OpenAI parse merged with rules." : `OpenAI HTTP ${res.status}; rules kept.`,
        }),
      };
    }

    const model = process.env.SARVAM_MODEL || "sarvam-105b";
    const res = await fetch("https://api.sarvam.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": process.env.SARVAM_API_KEY || "",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        reasoning_effort: null,
        messages: [
          { role: "system", content: "Return JSON only." },
          { role: "user", content: prompt },
        ],
      }),
    });
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const tokensIn = json.usage?.prompt_tokens || 0;
    const tokensOut = json.usage?.completion_tokens || 0;
    const costUsd = tokensIn * 0.0000002 + tokensOut * 0.0000004;
    return {
      intent: safeJson(json.choices?.[0]?.message?.content || "{}"),
      step: costStep({
        name: "llm_query_parse",
        latencyMs: Date.now() - started,
        tokensIn,
        tokensOut,
        costUsd,
        provider: "sarvam",
        detail: res.ok ? "Sarvam parse merged with rules." : `Sarvam HTTP ${res.status}; rules kept.`,
      }),
    };
  } catch (err) {
    return {
      step: costStep({
        name: "llm_query_parse",
        latencyMs: Date.now() - started,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        provider,
        detail: `LLM unavailable (${err instanceof Error ? err.message : "error"}); deterministic parser used.`,
      }),
    };
  }
}

function safeJson(text: string): Partial<ParsedIntent> | undefined {
  try {
    const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    return JSON.parse(cleaned) as Partial<ParsedIntent>;
  } catch {
    return undefined;
  }
}
