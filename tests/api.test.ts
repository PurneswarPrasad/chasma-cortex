import { describe, expect, it } from "vitest";
import { loadCatalog } from "../src/engine/catalog";
import { publicHit, searchCatalog } from "../src/engine/search";

describe("search response contract", () => {
  it("returns public hits with explanations and a zero-cost trace", async () => {
    const catalog = loadCatalog({ fixtureOnly: true });
    const result = await searchCatalog(catalog, { query: "transparent round eyeglasses", useLlm: false, limit: 4 });
    expect(result.trace.length).toBeGreaterThan(2);
    expect(result.totals.costInr).toBe(0);
    const hit = publicHit(result.results[0]);
    expect(hit.explanation.reasons.length).toBeGreaterThan(0);
    expect(hit.product_id).toBeGreaterThan(0);
  });
});
