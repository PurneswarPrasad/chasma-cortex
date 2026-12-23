import fs from "node:fs";
import path from "node:path";
import { loadCatalog } from "../engine/catalog.js";
import { defaultCachePath, extractVisualMetadata } from "../engine/visual.js";
import { activeModel, activeProvider, safeJson } from "../engine/llm.js";
import { loadEnvFile } from "../engine/env.js";
import type { VisualMetadata } from "../engine/types.js";

type VisionTags = Pick<VisualMetadata, "transparency" | "pastel" | "finish"> & { traits: string[] };

const VISION_SCHEMA = {
  type: "OBJECT",
  properties: {
    transparency: { type: "STRING", enum: ["opaque", "translucent", "transparent", "crystal"] },
    pastel: { type: "BOOLEAN" },
    finish: { type: "STRING", enum: ["matte", "shiny", "mixed", "unknown"] },
    traits: { type: "ARRAY", items: { type: "STRING" } },
  },
  required: ["transparency", "pastel", "finish", "traits"],
};

const PROMPT =
  "Describe this eyewear product photo as JSON: transparency of the frame (opaque|translucent|transparent|crystal), pastel boolean (soft light tinted frame colour), finish (matte|shiny|mixed|unknown), traits: up to 6 short lowercase descriptors such as rimless, thin, chunky, aviator, cat-eye, double bridge, geometric.";

async function main() {
  loadEnvFile();
  const limitIdx = process.argv.indexOf("--limit");
  const limit = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) : 25;
  const dataIdx = process.argv.indexOf("--data-dir");
  const catalog = loadCatalog({ dataDir: dataIdx >= 0 ? process.argv[dataIdx + 1] : process.env.DATA_DIR });
  const provider = activeProvider();
  const model = activeModel(provider);
  const started = Date.now();
  const items: Record<string, unknown> = {};
  let visionCalls = 0;
  let visionOk = 0;
  let tokens = 0;

  const frames = catalog.frames.slice(0, Number.isFinite(limit) ? limit : catalog.frames.length);
  for (const frame of frames) {
    const textMeta = extractVisualMetadata(frame);
    if (!provider || !frame.front_image_url) {
      items[String(frame.product_id)] = textMeta;
      continue;
    }
    const tagged = await tagWithVision(frame.front_image_url, provider);
    visionCalls += 1;
    tokens += tagged.tokens;
    if (tagged.meta) {
      visionOk += 1;
      items[String(frame.product_id)] = {
        ...textMeta,
        ...tagged.meta,
        traits: Array.from(new Set([...(textMeta.traits || []), ...tagged.meta.traits])),
        source: "text+vision",
      };
    } else {
      items[String(frame.product_id)] = { ...textMeta, visionError: tagged.error };
    }
  }

  const cachePath = defaultCachePath();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const elapsed = Date.now() - started;
  const payload = {
    generatedAt: new Date().toISOString(),
    frames: frames.length,
    provider: provider || "text-only",
    model: provider ? model : null,
    visionCalls,
    visionOk,
    tokens,
    latencyMs: elapsed,
    estimatedCostUsd: Number((visionCalls * 0.0002).toFixed(4)),
    items,
  };
  fs.writeFileSync(cachePath, JSON.stringify(payload));
  console.log(
    JSON.stringify(
      {
        cachePath,
        frames: frames.length,
        provider: payload.provider,
        model: payload.model,
        visionCalls,
        visionOk,
        tokens,
        latencyMs: elapsed,
        estimatedCostUsd: payload.estimatedCostUsd,
        sample: Object.entries(items)
          .slice(0, 3)
          .map(([id, v]) => {
            const m = v as Record<string, unknown>;
            return { product_id: id, transparency: m.transparency, pastel: m.pastel, finish: m.finish, traits: m.traits, source: m.source, visionError: m.visionError };
          }),
        note: "Cache stays local and is gitignored.",
      },
      null,
      2,
    ),
  );
}

async function fetchImage(imageUrl: string): Promise<{ mime: string; data: string }> {
  const res = await fetch(imageUrl, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`image HTTP ${res.status}`);
  const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  if (!/^image\/(jpeg|jpg|png|webp|gif)$/.test(mime)) throw new Error(`unsupported image type ${mime}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > 6_000_000) throw new Error("image too large");
  return { mime, data: buf.toString("base64") };
}

function normalizeVision(raw: unknown): VisionTags | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const transparency = ["opaque", "translucent", "transparent", "crystal"].includes(String(o.transparency))
    ? (o.transparency as VisionTags["transparency"])
    : null;
  const finish = ["matte", "shiny", "mixed", "unknown"].includes(String(o.finish)) ? (o.finish as VisionTags["finish"]) : null;
  if (!transparency || !finish) return null;
  const traits = Array.isArray(o.traits)
    ? o.traits.filter((t): t is string => typeof t === "string").map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 6)
    : [];
  return { transparency, pastel: o.pastel === true, finish, traits };
}

async function callGemini(model: string, img: { mime: string; data: string }): Promise<Response> {
  return fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY || "" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT }, { inline_data: { mime_type: img.mime, data: img.data } }] }],
        generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: VISION_SCHEMA },
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
}

async function tagWithVision(
  imageUrl: string,
  provider: string,
): Promise<{ meta: VisionTags | null; tokens: number; error?: string }> {
  try {
    if (provider === "gemini") {
      const model = activeModel("gemini") || "";
      const img = await fetchImage(imageUrl);
      let res = await callGemini(model, img);
      if (res.status === 503 || res.status === 429) {
        // Transient overload / rate limit: one retry after a short pause.
        await new Promise((r) => setTimeout(r, 1500));
        res = await callGemini(model, img);
      }
      const json = (await res.json().catch(() => ({}))) as {
        candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
        usageMetadata?: { totalTokenCount?: number };
        error?: { message?: string };
      };
      const tokens = json.usageMetadata?.totalTokenCount || 0;
      if (!res.ok) return { meta: null, tokens, error: `Gemini HTTP ${res.status}` };
      const text = (json.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
      const meta = normalizeVision(safeJson(text));
      if (!meta) return { meta: null, tokens, error: "unparseable vision JSON" };
      return { meta, tokens };
    }
    return { meta: null, tokens: 0, error: `vision tagging not implemented for ${provider}` };
  } catch (err) {
    return { meta: null, tokens: 0, error: err instanceof Error ? err.message : "vision error" };
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
