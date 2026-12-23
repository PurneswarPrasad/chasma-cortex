import { describe, expect, it } from "vitest";
import { normalizeLlmIntent, safeJson } from "../src/engine/llm";
import { mergeLlmIntent, parseIntentRules } from "../src/engine/parser";

describe("normalizeLlmIntent", () => {
  it("unwraps a one-element array and canonicalises catalogue vocabulary", () => {
    const intent = normalizeLlmIntent([
      {
        category: "specs",
        rim: "rimless",
        finishes: ["clip-on", "two-tone"],
        shapes: ["cat-eye"],
        colours: ["gray"],
        faceShape: "round",
      },
    ]);
    expect(intent).toMatchObject({
      category: "eyeglasses",
      rim: "Rimless",
      finishes: ["clip-on", "two-tone"],
      shapes: ["Cat Eye"],
      colours: ["grey"],
      faceShape: "Round",
      asksFaceSuit: true,
    });
  });

  it("drops out-of-vocabulary hard filters", () => {
    const intent = normalizeLlmIntent({
      rim: "magnetic",
      shapes: ["hexagon-plus"],
      brand: "not-a-real-brand",
      colours: ["ultraviolet-sparkle"],
    });
    expect(intent).toEqual({});
  });

  it("keeps a known brand alias", () => {
    expect(normalizeLlmIntent({ brand: "Vincent Chase" })?.brand).toBe("vincent chase");
  });
});

describe("safeJson", () => {
  it("reads fenced or prose-wrapped JSON", () => {
    expect(safeJson("```json\n{\"rim\":\"Rimless\"}\n```")).toEqual({ rim: "Rimless" });
    expect(safeJson("Here you go: {\"category\":\"sunglasses\"}")).toEqual({ category: "sunglasses" });
  });
});

describe("mergeLlmIntent", () => {
  it("fills faceShape from the LLM only when rules left it empty", () => {
    const base = parseIntentRules("glasses for my face");
    expect(base.faceShape).toBeUndefined();
    const merged = mergeLlmIntent(base, { faceShape: "Heart", asksFaceSuit: true });
    expect(merged.faceShape).toBe("Heart");
    expect(merged.asksFaceSuit).toBe(true);
    expect(merged.parser).toBe("rules+llm");
  });
});
