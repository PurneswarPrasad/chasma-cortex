import fs from "node:fs";
import path from "node:path";
import type { CatalogFrame, VisualMetadata } from "./types.js";
import { COLOUR_PATTERNS, METAL_MATERIALS } from "./lexicon.js";

const PASTEL_HINTS = [
  "light pink",
  "pastel",
  "lavender",
  "peach",
  "sky blue",
  "mint",
  "light purple",
  "light blue",
  "light yellow",
  "light green",
  "rose",
  "flamingo",
  "crystal",
  "blush",
];

function textOf(frame: CatalogFrame): string {
  return `${frame.product_name} ${frame.frame_colour} ${frame.temple_colour}`.toLowerCase();
}

export function colourFamilies(frame: CatalogFrame): string[] {
  const text = textOf(frame);
  const hits: string[] = [];
  for (const [family, patterns] of Object.entries(COLOUR_PATTERNS)) {
    if (family === "gold" && /\brose gold\b/.test(text)) {
      if (patterns.some((re) => re.test(text.replace(/rose gold/g, " ")))) hits.push(family);
      continue;
    }
    if (patterns.some((re) => re.test(text))) hits.push(family);
  }
  return hits;
}

export function extractVisualMetadata(frame: CatalogFrame, vision?: Partial<VisualMetadata>): VisualMetadata {
  const text = textOf(frame);
  const colour = (frame.frame_colour || "").toLowerCase();
  let transparency: VisualMetadata["transparency"] = "opaque";
  if (/\bcrystal\b/.test(text) || colour.includes("crystal")) transparency = "crystal";
  else if (/\btransparent\b|\bclear\b|\bfrost/.test(text) || colour.includes("transparent") || colour.includes("frost")) {
    transparency = /\bfrost/.test(text) || colour.includes("frost") ? "translucent" : "transparent";
  }

  const pastel =
    PASTEL_HINTS.some((h) => text.includes(h) || colour.includes(h)) ||
    /\blight (pink|blue|grey|gray|green|purple|yellow)\b/.test(text);

  let finish: VisualMetadata["finish"] = "unknown";
  const matte = /\bmatte\b|\bmatt\b/.test(text) || colour.includes("matte");
  const shiny = /\bshiny\b|\bgloss/.test(text) || colour.includes("shiny");
  if (matte && shiny) finish = "mixed";
  else if (matte) finish = "matte";
  else if (shiny) finish = "shiny";

  const material = (frame.frame_material || "").toLowerCase();
  const bridgeFeel: VisualMetadata["bridgeFeel"] = METAL_MATERIALS.has(material)
    ? "nose-pads"
    : frame.rim_type === "Rimless"
      ? "saddle"
      : "unknown";

  const shapeWords = ["square", "rectangle", "round", "aviator", "cat eye", "geometric", "oval", "clubmaster"];
  const hybridShape = shapeWords.filter((s) => text.includes(s)).length >= 2;

  const minimal =
    frame.rim_type === "Rimless" ||
    frame.rim_type === "Half Rim" ||
    transparency !== "opaque" ||
    /\bair\b/.test((frame.brand || "").toLowerCase());

  let tone: VisualMetadata["tone"] = "neutral";
  const warm = /\b(gold|brown|tortoise|havana|amber|orange|rose|maroon|beige|copper)\b/.test(text);
  const cool = /\b(silver|grey|gray|blue|gunmetal|green|purple)\b/.test(text);
  if (warm && cool) tone = "mixed";
  else if (warm) tone = "warm";
  else if (cool) tone = "cool";

  const families = colourFamilies(frame);
  const traits: string[] = [];
  if (transparency !== "opaque") traits.push(transparency);
  if (pastel) traits.push("pastel");
  if (finish !== "unknown") traits.push(finish);
  if (minimal) traits.push("minimal");
  if (hybridShape) traits.push("hybrid-shape");
  if (bridgeFeel === "nose-pads") traits.push("nose-pads");
  if (frame.rim_type === "Rimless") traits.push("rimless");
  if (/\bfrost/.test(text)) traits.push("frosted");
  if (/\bgradient\b/.test(text)) traits.push("gradient");

  const base: VisualMetadata = {
    product_id: frame.product_id,
    transparency,
    pastel,
    tone,
    finish,
    bridgeFeel,
    hybridShape,
    minimal,
    colourFamilies: families,
    traits,
    source: "text",
  };

  if (!vision) return base;
  return {
    ...base,
    ...vision,
    product_id: frame.product_id,
    traits: Array.from(new Set([...(base.traits || []), ...(vision.traits || [])])),
    colourFamilies: vision.colourFamilies?.length ? vision.colourFamilies : base.colourFamilies,
    source: "text+vision",
  };
}

export function loadVisionCache(cachePath: string): Map<number, Partial<VisualMetadata>> {
  const map = new Map<number, Partial<VisualMetadata>>();
  if (!fs.existsSync(cachePath)) return map;
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      items?: Record<string, Partial<VisualMetadata>>;
    };
    for (const [id, value] of Object.entries(raw.items || {})) {
      map.set(Number(id), value);
    }
  } catch {
    return map;
  }
  return map;
}

export function defaultCachePath(root = process.cwd()): string {
  return path.join(root, ".cache", "vision-metadata.json");
}

export function frameMatchesColour(frame: CatalogFrame, colour: string): boolean {
  const text = textOf(frame);
  if (colour === "gold") {
    const stripped = text.replace(/rose gold/g, " ");
    return /\bgold\b/.test(stripped);
  }
  if (colour === "pink") {
    return /\bpink\b|\bflamingo\b|\bpeach\b|\brose\b(?!\s*gold)/.test(text);
  }
  if (colour === "maroon") {
    return /\bmaroon\b|\bburgundy\b|\bwine\b|\bcherry\b|\bmonza red\b/.test(text);
  }
  const patterns = COLOUR_PATTERNS[colour];
  if (!patterns) return text.includes(colour);
  return patterns.some((re) => re.test(text));
}

export function frameMatchesFinish(frame: CatalogFrame, finish: string): boolean {
  const name = (frame.product_name || "").toLowerCase();
  const colour = (frame.frame_colour || "").toLowerCase();
  if (finish === "matte") return /\bmatte\b|\bmatt\b/.test(name) || colour.includes("matte");
  if (finish === "shiny") return /\bshiny\b|\bgloss/.test(name) || colour.includes("shiny");
  if (finish === "gradient") return /\bgradient\b/.test(name);
  if (finish === "clip-on") return /\bclip/.test(name);
  if (finish === "polarized") return /\bpolar/.test(name);
  if (finish === "two-tone") {
    const colours = colourFamilies(frame);
    const name = (frame.product_name || "").toLowerCase();
    const lensCue = /\bgradient\b|\bdemi\b|\btransparent\b/.test(name);
    return lensCue && colours.length >= 2;
  }
  return false;
}
