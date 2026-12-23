import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadCatalog } from "../src/engine/catalog";
import { normalizeLlmIntent, parseWithLlm, safeJson } from "../src/engine/llm";
import { hasEyewearConstraints, mergeLlmIntent, parseIntentRules } from "../src/engine/parser";
import { searchCatalog } from "../src/engine/search";

vi.mock("../src/engine/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/engine/llm")>();
  return {
    ...actual,
    parseWithLlm: vi.fn(),
  };
});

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

  it("preserves offDomain true and false", () => {
    expect(normalizeLlmIntent({ offDomain: true })).toEqual({ offDomain: true });
    expect(normalizeLlmIntent({ offDomain: false })).toEqual({ offDomain: false });
    expect(normalizeLlmIntent({ offDomain: "yes" })).toEqual({});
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

  it("keeps offDomain only when rules found no eyewear constraints", () => {
    const greeting = parseIntentRules("hello");
    expect(hasEyewearConstraints(greeting)).toBe(false);
    expect(mergeLlmIntent(greeting, { offDomain: true }).offDomain).toBe(true);

    const glasses = parseIntentRules("black glasses");
    expect(hasEyewearConstraints(glasses)).toBe(true);
    expect(mergeLlmIntent(glasses, { offDomain: true }).offDomain).toBeUndefined();
  });
});

describe("LLM offDomain search guard", () => {
  const catalog = loadCatalog({ fixtureOnly: true });

  beforeEach(() => {
    vi.mocked(parseWithLlm).mockReset();
  });

  it("returns zero results when the LLM marks an unconstrained query off-domain", async () => {
    const intent = normalizeLlmIntent({ offDomain: true });
    expect(intent?.offDomain).toBe(true);
    vi.mocked(parseWithLlm).mockResolvedValue({
      intent,
      step: {
        name: "llm_query_parse",
        latencyMs: 1,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        costInr: 0,
        provider: "gemini:test",
        detail: "mocked off-domain parse",
      },
    });

    const result = await searchCatalog(catalog, { query: "Aperture Lab", useLlm: true, limit: 5 });
    expect(result.results).toHaveLength(0);
    expect(result.exactCount).toBe(0);
    expect(result.guards.some((g) => g.rule === "off_domain" && g.action === "block")).toBe(true);
    expect(result.intent?.offDomain).toBe(true);
  });

  it("does not let LLM offDomain override a valid eyewear query", async () => {
    vi.mocked(parseWithLlm).mockResolvedValue({
      intent: normalizeLlmIntent({ offDomain: true }),
      step: {
        name: "llm_query_parse",
        latencyMs: 1,
        tokensIn: 0,
        tokensOut: 0,
        costUsd: 0,
        costInr: 0,
        provider: "gemini:test",
        detail: "mocked off-domain parse",
      },
    });

    const result = await searchCatalog(catalog, { query: "black glasses", useLlm: true, limit: 5 });
    expect(result.intent?.offDomain).toBeUndefined();
    expect(result.guards.some((g) => g.rule === "off_domain")).toBe(false);
    expect(result.results.length).toBeGreaterThan(0);
  });
});
