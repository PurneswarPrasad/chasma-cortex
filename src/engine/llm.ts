import { BRAND_ALIASES } from "./lexicon.js";
import type { ParsedIntent, TraceStep } from "./types.js";

export interface LlmResult {
  intent?: Partial<ParsedIntent>;
  step: TraceStep;
}

export type LlmProvider = "gemini" | "openai" | "sarvam";

/** Default Gemini model. Override with GEMINI_MODEL. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const USD_INR = Number(process.env.USD_INR || 84);

function costStep(partial: Omit<TraceStep, "costInr">): TraceStep {
  return { ...partial, costInr: Number((partial.costUsd * USD_INR).toFixed(4)) };
}

export function activeProvider(): LlmProvider | null {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.SARVAM_API_KEY) return "sarvam";
  return null;
}

export function activeModel(provider: LlmProvider | null = activeProvider()): string | null {
  if (provider === "gemini") return process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  if (provider === "openai") return process.env.OPENAI_MODEL || "gpt-4o-mini";
  if (provider === "sarvam") return process.env.SARVAM_MODEL || "sarvam-105b";
  return null;
}

/** Per-call timeout. On timeout the deterministic parse is kept. */
export function llmTimeoutMs(): number {
  const n = Number(process.env.LLM_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 6000;
}

// ---------------------------------------------------------------------------
// Intent schema: the model output is constrained to the catalogue vocabulary,
// then validated again in code before it can touch the rule parse.
// ---------------------------------------------------------------------------

export const INTENT_SCHEMA = {
  type: "OBJECT",
  properties: {
    category: { type: "STRING", nullable: true, enum: ["eyeglasses", "sunglasses"] },
    gender: { type: "STRING", nullable: true, enum: ["men", "women"] },
    colours: { type: "ARRAY", items: { type: "STRING" } },
    shapes: {
      type: "ARRAY",
      items: { type: "STRING", enum: ["Square", "Rectangle", "Round", "Cat Eye", "Geometric", "Aviator", "Clubmaster", "Oval", "Sports"] },
    },
    rim: { type: "STRING", nullable: true, enum: ["Full Rim", "Rimless", "Half Rim"] },
    materials: { type: "ARRAY", items: { type: "STRING", enum: ["metal", "acetate", "titanium", "tr90"] } },
    finishes: { type: "ARRAY", items: { type: "STRING", enum: ["matte", "shiny", "gradient", "clip-on", "polarized", "two-tone"] } },
    size: { type: "STRING", nullable: true, enum: ["extra narrow", "narrow", "medium", "wide", "extra wide"] },
    weight: { type: "STRING", nullable: true, enum: ["thin", "light", "feather light", "chunky"] },
    maxPriceInr: { type: "NUMBER", nullable: true },
    brand: { type: "STRING", nullable: true },
    visualTraits: {
      type: "ARRAY",
      items: { type: "STRING", enum: ["transparent", "frosted", "pastel", "minimal", "smoky", "premium", "office", "vintage"] },
    },
    asksFaceSuit: { type: "BOOLEAN" },
    faceShape: { type: "STRING", nullable: true, enum: ["Round", "Square", "Oblong", "Heart", "Oval", "Diamond"] },
    offDomain: { type: "BOOLEAN" },
  },
} as const;

const INTENT_INSTRUCTIONS = `You parse eyewear search queries (English, Hindi, or Hinglish) into JSON.
Rules:
- Only fill a field when the shopper clearly asks for it. Otherwise use null or [].
- shapes means the FRAME shape. A face shape ("round face", "oval face") is never a frame shape: put it in faceShape and set asksFaceSuit true.
- "almost invisible", "barely notice", "dikhe hi nahi" => visualTraits ["minimal"].
- colours are simple colour words such as black, blue, pink, tortoise, transparent, gold.
- maxPriceInr only for an explicit budget ("under 1500", "1500 ke andar").
- Set offDomain true when the query is a greeting (hello, hi, hey, hello world), small talk, a food/weather/unrelated topic (aloo, pizza), or gibberish with no eyewear shopping intent.
- Set offDomain false for any eyewear query, brand, collection, SKU/model code, or fit/style request.
- Output one JSON object, not an array.`;

const SHAPES = ["Square", "Rectangle", "Round", "Cat Eye", "Geometric", "Aviator", "Clubmaster", "Oval", "Sports"];
const FACE_SHAPES = ["Round", "Square", "Oblong", "Heart", "Oval", "Diamond"];
const MATERIALS = ["metal", "acetate", "titanium", "tr90"] as const;
const FINISHES = ["matte", "shiny", "gradient", "clip-on", "polarized", "two-tone"] as const;
const SIZES = ["extra narrow", "narrow", "medium", "wide", "extra wide"] as const;
const WEIGHTS = ["thin", "light", "feather light", "chunky"] as const;
const TRAITS = ["transparent", "frosted", "pastel", "minimal", "smoky", "premium", "office", "vintage"];
const COLOURS = [
  "black", "transparent", "grey", "blue", "brown", "green", "tortoise", "maroon", "pink", "rose gold",
  "gold", "red", "purple", "gunmetal", "silver", "orange", "yellow", "amber", "beige", "white",
];

function canon(value: string): string {
  return value.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
}

function pick<T extends string>(value: unknown, allowed: readonly T[], aliases: Record<string, T> = {}): T | undefined {
  if (typeof value !== "string") return undefined;
  const v = canon(value);
  if (!v || v === "null" || v === "none" || v === "any") return undefined;
  const hit = allowed.find((a) => canon(a) === v);
  return hit ?? aliases[v];
}

function canonicalBrand(value: string): string | undefined {
  const brand = canon(value);
  if (!brand || brand === "null" || brand.length > 40) return undefined;
  if (BRAND_ALIASES[brand]) return brand;
  for (const [canonical, aliases] of Object.entries(BRAND_ALIASES)) {
    if (brand === canonical || aliases.some((alias) => brand === alias || brand.includes(alias))) return canonical;
  }
  return undefined;
}

function pickList<T extends string>(value: unknown, allowed: readonly T[], aliases: Record<string, T> = {}): T[] {
  const arr = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out: T[] = [];
  for (const item of arr) {
    const hit = pick(item, allowed, aliases);
    if (hit && !out.includes(hit)) out.push(hit);
  }
  return out;
}

/**
 * Validate and canonicalise model JSON. Unknown enum values are dropped, so a
 * hallucinated value can never become a hard filter that empties the results.
 */
export function normalizeLlmIntent(raw: unknown): Partial<ParsedIntent> | undefined {
  let obj = raw;
  if (Array.isArray(obj)) obj = obj[0];
  if (!obj || typeof obj !== "object") return undefined;
  const o = obj as Record<string, unknown>;
  const out: Partial<ParsedIntent> = {};

  const category = pick(o.category, ["eyeglasses", "sunglasses"] as const, {
    eyeglass: "eyeglasses", spectacles: "eyeglasses", specs: "eyeglasses", glasses: "eyeglasses", chashma: "eyeglasses",
    sunglass: "sunglasses", shades: "sunglasses", "sun glasses": "sunglasses",
  });
  if (category) out.category = category;

  const gender = pick(o.gender, ["men", "women"] as const, {
    man: "men", male: "men", mens: "men", "men s": "men", woman: "women", female: "women", womens: "women", ladies: "women",
  });
  if (gender) out.gender = gender;

  const colours = pickList(o.colours, COLOURS, {
    gray: "grey", clear: "transparent", crystal: "transparent", havana: "tortoise", demi: "tortoise", navy: "blue",
    burgundy: "maroon", wine: "maroon", violet: "purple", lavender: "purple", rose: "pink", peach: "pink", kaala: "black",
  });
  if (colours.length) out.colours = colours;

  const shapes = pickList(o.shapes, SHAPES, { cateye: "Cat Eye", "cat eye": "Cat Eye", wayfarer: "Square", rectangular: "Rectangle", sport: "Sports" });
  if (shapes.length) out.shapes = shapes;

  const rim = pick(o.rim, ["Full Rim", "Rimless", "Half Rim"] as const, {
    full: "Full Rim", "full rimmed": "Full Rim", rimmed: "Full Rim", "half rimmed": "Half Rim", "semi rimless": "Half Rim",
    "semi rim": "Half Rim", supra: "Half Rim",
  });
  if (rim) out.rim = rim;

  const materials = pickList(o.materials, MATERIALS, { "stainless steel": "metal", steel: "metal", plastic: "acetate", tr: "tr90" });
  if (materials.length) out.materials = materials;

  const finishes = pickList(o.finishes, FINISHES, { mat: "matte", gloss: "shiny", glossy: "shiny", clipon: "clip-on", "two tone": "two-tone" });
  if (finishes.length) out.finishes = finishes;

  const size = pick(o.size, SIZES, { small: "narrow", large: "wide", big: "wide" });
  if (size) out.size = size;

  const weight = pick(o.weight, WEIGHTS, { lightweight: "light", "ultra light": "feather light", ultralight: "feather light", heavy: "chunky", thick: "chunky" });
  if (weight) out.weight = weight;

  const price = typeof o.maxPriceInr === "string" ? Number(o.maxPriceInr.replace(/[^0-9.]/g, "")) : o.maxPriceInr;
  if (typeof price === "number" && Number.isFinite(price) && price > 0 && price < 1_000_000) out.maxPriceInr = Math.round(price);

  if (typeof o.brand === "string") {
    const brand = canonicalBrand(o.brand);
    if (brand) out.brand = brand;
  }

  const traits = pickList(o.visualTraits, TRAITS, {
    invisible: "minimal", minimalist: "minimal", subtle: "minimal", clear: "transparent", retro: "vintage",
  });
  if (traits.length) out.visualTraits = traits;

  const faceShape = pick(o.faceShape, FACE_SHAPES, { "heart shaped": "Heart", long: "Oblong" });
  if (faceShape) out.faceShape = faceShape;
  if (o.asksFaceSuit === true || faceShape) out.asksFaceSuit = true;

  if (o.offDomain === true) out.offDomain = true;
  else if (o.offDomain === false) out.offDomain = false;

  return out;
}

export function safeJson(text: string): unknown {
  try {
    const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    return JSON.parse(cleaned);
  } catch {
    // Some models wrap the object in prose; take the outermost object/array.
    const m = text.match(/[[{][\s\S]*[\]}]/);
    if (!m) return undefined;
    try {
      return JSON.parse(m[0]);
    } catch {
      return undefined;
    }
  }
}

function geminiText(json: { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[] }): string {
  const parts = json.candidates?.[0]?.content?.parts || [];
  return parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
}

function errText(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") return `timed out after ${llmTimeoutMs()} ms`;
    return err.message.replace(/key=[^&\s]+/gi, "key=***");
  }
  return "error";
}

export async function parseWithLlm(query: string): Promise<LlmResult | null> {
  const provider = activeProvider();
  if (!provider) return null;
  const model = activeModel(provider) || "";
  const started = Date.now();
  const prompt = `${INTENT_INSTRUCTIONS}\nQuery: ${query}`;
  const signal = AbortSignal.timeout(llmTimeoutMs());

  const done = (
    ok: boolean,
    status: number,
    text: string,
    tokensIn: number,
    tokensOut: number,
    costUsd: number,
    label: string,
  ): LlmResult => {
    const intent = ok ? normalizeLlmIntent(safeJson(text)) : undefined;
    const fields = intent ? Object.keys(intent) : [];
    const detail = !ok
      ? `${label} ${model} HTTP ${status}; deterministic parser kept.`
      : !intent
        ? `${label} ${model} returned unparseable JSON; deterministic parser kept.`
        : `${label} ${model} parse merged with rules (${fields.length ? "fields: " + fields.join(", ") : "no fields"}).`;
    return {
      intent,
      step: costStep({ name: "llm_query_parse", latencyMs: Date.now() - started, tokensIn, tokensOut, costUsd, provider: `${provider}:${model}`, detail }),
    };
  };

  try {
    if (provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY || "" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: INTENT_SCHEMA },
          }),
          signal,
        },
      );
      const json = (await res.json().catch(() => ({}))) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const tokensIn = json.usageMetadata?.promptTokenCount || 0;
      const tokensOut = json.usageMetadata?.candidatesTokenCount || 0;
      const costUsd = tokensIn * 0.0000001 + tokensOut * 0.0000004;
      return done(res.ok, res.status, geminiText(json) || "{}", tokensIn, tokensOut, costUsd, "Gemini");
    }

    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: "Return JSON only." },
            { role: "user", content: prompt },
          ],
        }),
        signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const tokensIn = json.usage?.prompt_tokens || 0;
      const tokensOut = json.usage?.completion_tokens || 0;
      const costUsd = tokensIn * 0.00000015 + tokensOut * 0.0000006;
      return done(res.ok, res.status, json.choices?.[0]?.message?.content || "{}", tokensIn, tokensOut, costUsd, "OpenAI");
    }

    const res = await fetch("https://api.sarvam.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": process.env.SARVAM_API_KEY || "" },
      body: JSON.stringify({
        model,
        temperature: 0,
        reasoning_effort: null,
        messages: [
          { role: "system", content: "Return JSON only." },
          { role: "user", content: prompt },
        ],
      }),
      signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const tokensIn = json.usage?.prompt_tokens || 0;
    const tokensOut = json.usage?.completion_tokens || 0;
    const costUsd = tokensIn * 0.0000002 + tokensOut * 0.0000004;
    return done(res.ok, res.status, json.choices?.[0]?.message?.content || "{}", tokensIn, tokensOut, costUsd, "Sarvam");
  } catch (err) {
    return {
      step: costStep({
        name: "llm_query_parse",
        latencyMs: Date.now() - started,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        provider: `${provider}:${model}`,
        detail: `${provider} ${model} unavailable (${errText(err)}); deterministic parser kept.`,
      }),
    };
  }
}
