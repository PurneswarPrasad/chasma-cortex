import fs from "node:fs";
import path from "node:path";
import { loadCatalog } from "../engine/catalog.js";
import { defaultCachePath, extractVisualMetadata } from "../engine/visual.js";
import { activeProvider } from "../engine/llm.js";
import { loadEnvFile } from "../engine/env.js";

async function main() {
  loadEnvFile();
  const limitIdx = process.argv.indexOf("--limit");
  const limit = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) : 25;
  const dataIdx = process.argv.indexOf("--data-dir");
  const catalog = loadCatalog({ dataDir: dataIdx >= 0 ? process.argv[dataIdx + 1] : process.env.DATA_DIR });
  const provider = activeProvider();
  const started = Date.now();
  const items: Record<string, unknown> = {};
  let visionCalls = 0;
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
    items[String(frame.product_id)] = { ...textMeta, ...tagged.meta, source: "text+vision" };
  }

  const cachePath = defaultCachePath();
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  const elapsed = Date.now() - started;
  const payload = {
    generatedAt: new Date().toISOString(),
    frames: frames.length,
    provider: provider || "text-only",
    visionCalls,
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
        visionCalls,
        latencyMs: elapsed,
        estimatedCostUsd: payload.estimatedCostUsd,
        note: "Cache stays local and is gitignored.",
      },
      null,
      2,
    ),
  );
}

async function tagWithVision(imageUrl: string, provider: string): Promise<{ meta: Record<string, unknown>; tokens: number }> {
  const prompt =
    "Describe this eyewear photo as JSON: transparency (opaque|translucent|transparent|crystal), pastel boolean, finish (matte|shiny|mixed|unknown), traits string array.";
  try {
    if (provider === "gemini") {
      const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { text: imageUrl }] }],
          }),
        },
      );
      const json = (await res.json()) as { usageMetadata?: { totalTokenCount?: number } };
      return { meta: {}, tokens: json.usageMetadata?.totalTokenCount || 0 };
    }
  } catch {
    return { meta: {}, tokens: 0 };
  }
  return { meta: {}, tokens: 0 };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
