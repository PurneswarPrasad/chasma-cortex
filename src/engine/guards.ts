import { fitWindow, framesForFace, genderFromShopper } from "./faceRules.js";
import { BRAND_ALIASES, METAL_MATERIALS } from "./lexicon.js";
import type {
  CatalogFrame,
  GuardDecision,
  ParsedIntent,
  ShopperProfile,
  SizeBand,
} from "./types.js";
import { frameMatchesColour, frameMatchesFinish } from "./visual.js";

export interface GuardContext {
  intent: ParsedIntent;
  shopper?: ShopperProfile;
  reference?: CatalogFrame | null;
}

export function sizeMatches(frame: CatalogFrame, size: SizeBand): boolean {
  const w = frame.frame_width_mm;
  if (w == null) return false;
  if (size === "wide") return w >= 139;
  if (size === "narrow") return w <= 134;
  if (size === "extra wide") return w >= 143;
  if (size === "extra narrow") return w <= 130;
  if (size === "medium") return w >= 134 && w <= 139;
  return true;
}

export function materialMatches(frame: CatalogFrame, material: string): boolean {
  const mat = (frame.frame_material || "").toLowerCase();
  const name = (frame.product_name || "").toLowerCase();
  if (material === "metal") return METAL_MATERIALS.has(mat) || /\bmetal\b/.test(name);
  if (material === "acetate") return mat.includes("acetate");
  if (material === "titanium") return mat.includes("titanium");
  if (material === "tr90") return mat.includes("tr90") || mat === "tr";
  return mat.includes(material);
}

export function weightMatches(frame: CatalogFrame, weight: string): boolean {
  const mat = (frame.frame_material || "").toLowerCase();
  if (weight === "thin") return METAL_MATERIALS.has(mat) || frame.rim_type === "Rimless" || frame.rim_type === "Half Rim";
  if (weight === "light") return frame.weight_group === "Light" || frame.weight_group === "Feather Light";
  if (weight === "feather light") return frame.weight_group === "Feather Light";
  if (weight === "chunky") return frame.rim_type === "Full Rim" && (frame.frame_material || "").toLowerCase().includes("acetate");
  return true;
}

export function brandMatches(frame: CatalogFrame, brand: string): boolean {
  const hay = (frame.brand || "").toLowerCase();
  const aliases = BRAND_ALIASES[brand] || [brand];
  return aliases.some((a) => hay.includes(a));
}

export function genderMatches(frame: CatalogFrame, gender: "men" | "women"): boolean {
  if (gender === "men") return frame.gender === "Men" || frame.gender === "Unisex";
  return frame.gender === "Women" || frame.gender === "Unisex";
}

export function sportMatches(frame: CatalogFrame): boolean {
  const hay = `${frame.collection} ${frame.sub_collection} ${frame.product_name} ${frame.frame_shape}`.toLowerCase();
  return /sport|athleisure|riding|drive/.test(hay) || frame.frame_shape === "Sports";
}

export function framePassesIntent(frame: CatalogFrame, intent: ParsedIntent, reference?: CatalogFrame | null): boolean {
  if (intent.category && frame.category !== intent.category) return false;
  if (intent.gender && !genderMatches(frame, intent.gender)) return false;
  if (intent.rim && frame.rim_type !== intent.rim) return false;
  if (intent.size && !sizeMatches(frame, intent.size)) return false;
  if (intent.weight && !weightMatches(frame, intent.weight)) return false;
  if (intent.maxPriceInr != null && frame.price_inr > intent.maxPriceInr) return false;
  if (intent.brand && !brandMatches(frame, intent.brand)) return false;
  if (intent.collectionSport && !sportMatches(frame)) return false;

  if (intent.shapes.length) {
    const ok =
      intent.shapeJoin === "or"
        ? intent.shapes.includes(frame.frame_shape)
        : intent.shapes.every((s) => frame.frame_shape === s || (intent.shapes.length === 1 && frame.frame_shape === s));
    if (intent.shapes.length === 1) {
      if (frame.frame_shape !== intent.shapes[0]) return false;
    } else if (intent.shapeJoin === "or") {
      if (!intent.shapes.includes(frame.frame_shape)) return false;
    } else if (!ok) {
      return false;
    }
  }

  if (intent.colours.length) {
    const hits = intent.colours.map((c) => frameMatchesColour(frame, c));
    const pass = intent.colourJoin === "or" ? hits.some(Boolean) : hits.every(Boolean);
    if (!pass) return false;
  }

  if (intent.materials.length && !intent.materials.every((m) => materialMatches(frame, m))) return false;
  if (intent.finishes.length && !intent.finishes.every((f) => frameMatchesFinish(frame, f))) return false;

  if (reference && intent.referenceMode) {
    if (frame.product_id === reference.product_id) return false;
    if (frame.category !== reference.category) return false;
    if (reference.gender !== "Unisex" && !genderMatches(frame, reference.gender === "Women" ? "women" : "men")) return false;

    const changes = new Set(intent.referenceChanges);
    if (changes.has("rounder")) {
      if (frame.frame_shape !== "Round" && frame.frame_shape !== "Oval") return false;
    } else if (changes.has("rectangle")) {
      if (frame.frame_shape !== "Rectangle") return false;
    } else if (!changes.has("other-colour")) {
      if (frame.frame_shape !== reference.frame_shape) return false;
    }

    if (changes.has("other-colour") && frame.model_no !== reference.model_no) return false;
    if (changes.has("narrower") && reference.frame_width_mm != null) {
      if (frame.frame_width_mm == null || frame.frame_width_mm >= reference.frame_width_mm) return false;
    }
    if (changes.has("lighter") && reference.weight_g != null) {
      if (frame.weight_g == null || frame.weight_g >= reference.weight_g) return false;
    }
    if (changes.has("nose-pads") && !materialMatches(frame, "metal")) return false;
    if (changes.has("thin") && !weightMatches(frame, "thin")) return false;
    if (reference && intent.referenceMode && changes.size === 0) {
      if (frame.rim_type !== reference.rim_type) return false;
      const refMetal = materialMatches(reference, "metal");
      if (materialMatches(frame, "metal") !== refMetal) return false;
    }
    if (changes.has("transparent") && !frameMatchesColour(frame, "transparent")) return false;
    if (changes.has("matte") && !frameMatchesFinish(frame, "matte")) return false;
    if (changes.has("tortoise") && !frameMatchesColour(frame, "tortoise")) return false;
  }

  return true;
}

export function applyShopperGuards(
  frames: CatalogFrame[],
  shopper: ShopperProfile | undefined,
  intent: ParsedIntent,
): { kept: CatalogFrame[]; decisions: GuardDecision[] } {
  const decisions: GuardDecision[] = [];
  if (!shopper) return { kept: frames, decisions };

  let kept = frames;
  const budget = shopper.budgetInr;
  if (budget != null) {
    const before = kept.length;
    kept = kept.filter((f) => f.price_inr <= budget);
    decisions.push({
      rule: "budget",
      action: "filter",
      detail: `Kept frames at or under ₹${budget}.`,
      removed: before - kept.length,
    });
  }

  const shopperGender = genderFromShopper(shopper.gender);
  if (shopperGender) {
    const before = kept.length;
    kept = kept.filter((f) => genderMatches(f, shopperGender));
    decisions.push({
      rule: "shopper_gender",
      action: "filter",
      detail: `Kept ${shopperGender} and unisex frames.`,
      removed: before - kept.length,
    });
  }

  const window = fitWindow(shopper);
  if (window) {
    const before = kept.length;
    kept = kept.filter((f) => f.frame_width_mm != null && f.frame_width_mm >= window.min && f.frame_width_mm <= window.max);
    decisions.push({
      rule: "face_fit_width",
      action: "filter",
      detail: `Kept frame width within ${window.min.toFixed(1)}–${window.max.toFixed(1)} mm.`,
      removed: before - kept.length,
    });
  }

  const applyShape = Boolean(shopper.applyFaceShapeRule || intent.asksFaceSuit);
  const allowed = framesForFace(shopper.faceShape);
  if (applyShape && allowed && allowed !== "any") {
    const before = kept.length;
    kept = kept.filter((f) => allowed.includes(f.frame_shape));
    decisions.push({
      rule: "face_shape_rule",
      action: "filter",
      detail: `${shopper.faceShape} face maps to ${allowed.join(", ")}.`,
      removed: before - kept.length,
    });
  } else if (applyShape && allowed === "any") {
    decisions.push({
      rule: "face_shape_rule",
      action: "allow",
      detail: "Oval faces accept any frame shape.",
    });
  }

  return { kept, decisions };
}

export function verifyHits(
  frames: CatalogFrame[],
  intent: ParsedIntent,
  shopper: ShopperProfile | undefined,
  reference?: CatalogFrame | null,
): { kept: CatalogFrame[]; decisions: GuardDecision[] } {
  const before = frames.length;
  const kept = frames.filter((f) => framePassesIntent(f, intent, reference));
  const decisions: GuardDecision[] = [
    {
      rule: "post_rank_verifier",
      action: kept.length === before ? "allow" : "filter",
      detail: "Re-checked ranked frames against hard catalogue constraints.",
      removed: before - kept.length,
    },
  ];
  const shopperPass = applyShopperGuards(kept, shopper, intent);
  return { kept: shopperPass.kept, decisions: [...decisions, ...shopperPass.decisions] };
}
