import fs from "node:fs";
import path from "node:path";
import XLSX from "./xlsx.js";
import { FIXTURE_FRAMES } from "./fixture.js";
import type { CatalogFrame, LoadedCatalog } from "./types.js";
import { defaultCachePath, extractVisualMetadata, loadVisionCache } from "./visual.js";

const CATALOG_NAMES = ["track5_catalog_10k.xlsx", "catalog.xlsx", "catalog.json"];

export function resolveDataDir(explicit?: string): string | null {
  const candidates = [
    explicit,
    process.env.DATA_DIR,
    path.resolve(process.cwd(), "data"),
    path.resolve(process.cwd(), "uploads"),
  ].filter(Boolean) as string[];

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    if (CATALOG_NAMES.some((name) => fs.existsSync(path.join(dir, name)))) return dir;
    const nested = fs.readdirSync(dir).find((f) => f.endsWith(".xlsx") && f.toLowerCase().includes("catalog"));
    if (nested) return dir;
  }
  return null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string {
  if (value == null) return "";
  return String(value);
}

export function normalizeFrame(row: Record<string, unknown>): CatalogFrame {
  const category = str(row.category).toLowerCase() === "sunglasses" ? "sunglasses" : "eyeglasses";
  const genderRaw = str(row.gender);
  const gender = genderRaw === "Women" || genderRaw === "Unisex" ? genderRaw : "Men";
  return {
    product_id: Number(row.product_id),
    product_name: str(row.product_name),
    brand: str(row.brand),
    title: str(row.title),
    collection: str(row.collection),
    sub_collection: str(row.sub_collection),
    model_no: str(row.model_no),
    category,
    gender,
    frame_shape: str(row.frame_shape),
    rim_type: str(row.rim_type),
    frame_colour: str(row.frame_colour),
    temple_colour: str(row.temple_colour),
    frame_material: str(row.frame_material),
    temple_material: str(row.temple_material),
    size_label: str(row.size_label),
    frame_size: str(row.frame_size),
    size_code: str(row.size_code),
    lens_width_mm: num(row.lens_width_mm),
    lens_height_mm: num(row.lens_height_mm),
    bridge_mm: num(row.bridge_mm),
    temple_length_mm: num(row.temple_length_mm),
    frame_width_mm: num(row.frame_width_mm),
    weight_g: num(row.weight_g),
    weight_group: str(row.weight_group),
    price_inr: Number(row.price_inr) || 0,
    market_price_inr: Number(row.market_price_inr) || 0,
    prescription_types: str(row.prescription_types),
    avg_rating: num(row.avg_rating),
    rating_count: num(row.rating_count),
    front_image_url: str(row.front_image_url),
    side_image_url: str(row.side_image_url),
    product_page_url: str(row.product_page_url),
  };
}

function readCatalogFile(dataDir: string): CatalogFrame[] {
  const xlsxPath = CATALOG_NAMES.map((n) => path.join(dataDir, n)).find((p) => fs.existsSync(p) && p.endsWith(".xlsx"));
  if (xlsxPath) {
    const wb = XLSX.readFile(xlsxPath);
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    return rows.map(normalizeFrame).filter((f) => Number.isFinite(f.product_id));
  }
  const jsonPath = path.join(dataDir, "catalog.json");
  if (fs.existsSync(jsonPath)) {
    const rows = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as Record<string, unknown>[];
    return rows.map(normalizeFrame);
  }
  return [];
}

export function loadCatalog(options?: { dataDir?: string; cachePath?: string; fixtureOnly?: boolean }): LoadedCatalog {
  const dataDir = options?.fixtureOnly ? null : resolveDataDir(options?.dataDir);
  let frames: CatalogFrame[] = [];
  let source: "dataset" | "fixture" = "fixture";
  if (dataDir) {
    frames = readCatalogFile(dataDir);
    if (frames.length) source = "dataset";
  }
  if (!frames.length) {
    frames = FIXTURE_FRAMES;
    source = "fixture";
  }

  const vision = loadVisionCache(options?.cachePath || defaultCachePath());
  const visual = new Map(frames.map((f) => [f.product_id, extractVisualMetadata(f, vision.get(f.product_id))]));
  const byId = new Map(frames.map((f) => [f.product_id, f]));
  return { frames, byId, visual, source, dataDir: source === "dataset" ? dataDir : null };
}

export function findCatalogFile(dataDir: string, hints: string[]): string | null {
  if (!fs.existsSync(dataDir)) return null;
  for (const hint of hints) {
    const direct = path.join(dataDir, hint);
    if (fs.existsSync(direct)) return direct;
  }
  const files = fs.readdirSync(dataDir);
  for (const hint of hints) {
    const found = files.find((f) => f.toLowerCase().includes(hint.toLowerCase()));
    if (found) return path.join(dataDir, found);
  }
  return null;
}
