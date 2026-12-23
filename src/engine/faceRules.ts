import type { FaceShape } from "./types.js";

/** Catalogue face-shape rule used by Track 05 labels. */
export const FACE_SHAPE_FRAMES: Record<string, string[] | "any"> = {
  Round: ["Square", "Rectangle", "Geometric", "Cat Eye", "Clubmaster"],
  Square: ["Round", "Oval", "Cat Eye", "Aviator"],
  Oblong: ["Round", "Aviator", "Square", "Clubmaster"],
  Heart: ["Round", "Oval", "Aviator", "Cat Eye"],
  Oval: "any",
  Diamond: ["Oval", "Cat Eye", "Rimless"],
};

export function framesForFace(shape?: string): string[] | "any" | null {
  if (!shape) return null;
  const key = normalizeFaceShape(shape);
  if (!key) return null;
  return FACE_SHAPE_FRAMES[key] ?? null;
}

export function normalizeFaceShape(shape: string): FaceShape | null {
  const s = shape.trim().toLowerCase();
  if (s.startsWith("round")) return "Round";
  if (s.startsWith("square")) return "Square";
  if (s.startsWith("oblong") || s.startsWith("rectangle") || s.includes("long")) return "Oblong";
  if (s.startsWith("heart")) return "Heart";
  if (s.startsWith("oval")) return "Oval";
  if (s.startsWith("diamond")) return "Diamond";
  return null;
}

export function fitWindow(shopper: {
  faceWidthMm?: number;
  fitMinMm?: number;
  fitMaxMm?: number;
}): { min: number; max: number } | null {
  if (shopper.fitMinMm != null && shopper.fitMaxMm != null) {
    return { min: shopper.fitMinMm, max: shopper.fitMaxMm };
  }
  if (shopper.faceWidthMm != null && Number.isFinite(shopper.faceWidthMm)) {
    return { min: shopper.faceWidthMm - 5, max: shopper.faceWidthMm + 5 };
  }
  return null;
}

export function genderFromShopper(gender?: string): "men" | "women" | undefined {
  if (!gender) return undefined;
  const g = gender.toLowerCase();
  if (g === "male" || g === "men" || g === "man") return "men";
  if (g === "female" || g === "women" || g === "woman") return "women";
  return undefined;
}
