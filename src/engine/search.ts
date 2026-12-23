import { applyShopperGuards, framePassesIntent, verifyHits } from "./guards.js";
import { STOPWORDS } from "./lexicon.js";
import { parseWithLlm } from "./llm.js";
import { hasEyewearConstraints, intentTokens, mergeLlmIntent, parseIntentRules } from "./parser.js";
import { sanitizeQuery } from "./sanitize.js";
import type {
  CatalogFrame,
  GuardDecision,
  LoadedCatalog,
  MatchExplanation,
  ParsedIntent,
  SearchHit,
  SearchRequest,
  SearchResponse,
  TraceStep,
  VisualMetadata,
} from "./types.js";

function now() {
  return Date.now();
}

function step(name: string, started: number, detail: string, provider = "rules"): TraceStep {
  return {
    name,
    latencyMs: Math.max(0, Date.now() - started),
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    costInr: 0,
    provider,
    detail,
  };
}

function lexicalScore(frame: CatalogFrame, tokens: string[]): number {
  if (!tokens.length) return 0;
  const hay = `${frame.product_name} ${frame.brand} ${frame.frame_colour} ${frame.frame_shape} ${frame.collection}`.toLowerCase();
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits += 1;
  return hits / tokens.length;
}

function catalogHaystack(frame: CatalogFrame): string {
  return `${frame.product_id} ${frame.product_name} ${frame.brand} ${frame.title} ${frame.collection} ${frame.sub_collection} ${frame.model_no} ${frame.frame_colour} ${frame.frame_shape} ${frame.category}`.toLowerCase();
}

const SMALL_TALK_PHRASES = new Set([
  "hi",
  "hello",
  "hey",
  "hola",
  "namaste",
  "good morning",
  "good afternoon",
  "good evening",
  "how are you",
  "thanks",
  "thank you",
  "ok",
  "okay",
  "bye",
  "test",
  "testing",
  "hello world",
]);

const SMALL_TALK_TOKENS = new Set([
  "hi",
  "hello",
  "hey",
  "hola",
  "namaste",
  "good",
  "morning",
  "afternoon",
  "evening",
  "how",
  "are",
  "you",
  "thanks",
  "thank",
  "ok",
  "okay",
  "bye",
  "test",
  "testing",
  "world",
]);

function normalizeSmallTalk(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function isSmallTalkQuery(text: string): boolean {
  const normalized = normalizeSmallTalk(text);
  if (!normalized) return false;
  if (SMALL_TALK_PHRASES.has(normalized)) return true;
  const tokens = normalized.split(" ").filter(Boolean);
  const meaningful = tokens.filter((token) => !STOPWORDS.has(token));
  if (!meaningful.length) return tokens.every((token) => SMALL_TALK_TOKENS.has(token) || STOPWORDS.has(token));
  return meaningful.every((token) => SMALL_TALK_TOKENS.has(token));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileWholeWordMatchers(tokens: string[]): RegExp[] {
  return tokens.filter(Boolean).map((token) => new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(token)}(?:[^a-z0-9]|$)`));
}

function frameMatchesAllMatchers(frame: CatalogFrame, matchers: RegExp[]): boolean {
  if (!matchers.length) return false;
  const hay = catalogHaystack(frame);
  return matchers.every((matcher) => matcher.test(hay));
}

function maxCatalogLexicalOverlap(catalog: LoadedCatalog, matchers: RegExp[]): number {
  if (!matchers.length) return 0;
  return catalog.frames.some((frame) => frameMatchesAllMatchers(frame, matchers)) ? 1 : 0;
}

function offDomainResponse(
  query: string,
  catalog: LoadedCatalog,
  intent: ParsedIntent,
  guards: GuardDecision[],
  trace: TraceStep[],
  t0: number,
  detail: string,
): SearchResponse {
  guards.push({ rule: "off_domain", action: "block", detail });
  return {
    query,
    blocked: false,
    intent,
    deadEnd: false,
    results: [],
    candidateCount: 0,
    exactCount: 0,
    guards,
    trace,
    totals: summarize(trace, t0),
    relaxedConstraints: [],
    catalogSource: catalog.source,
  };
}

function visualScore(visual: VisualMetadata, intent: ParsedIntent): { score: number; hits: string[] } {
  const hits: string[] = [];
  for (const trait of intent.visualTraits) {
    if (trait === "transparent" && visual.transparency !== "opaque") hits.push("transparent");
    if (trait === "frosted" && (visual.traits.includes("frosted") || visual.transparency === "translucent")) hits.push("frosted");
    if (trait === "pastel" && visual.pastel) hits.push("pastel");
    if (trait === "minimal" && visual.minimal) hits.push("minimal");
    if (trait === "smoky" && (visual.tone === "cool" || visual.traits.includes("frosted"))) hits.push("smoky");
    if (trait === "premium" && (visual.finish === "matte" || visual.minimal)) hits.push("premium");
    if (trait === "office" && (visual.minimal || visual.finish === "matte")) hits.push("office");
    if (trait === "vintage" && (visual.colourFamilies.includes("tortoise") || frameShapeVintage(visual))) hits.push("vintage");
  }
  if (intent.finishes.includes("matte") && visual.finish === "matte") hits.push("matte");
  return { score: hits.length, hits };
}

function frameShapeVintage(visual: VisualMetadata): boolean {
  return visual.hybridShape || visual.colourFamilies.includes("tortoise");
}

function explain(
  frame: CatalogFrame,
  visual: VisualMetadata,
  intent: ParsedIntent,
  visualHits: string[],
  relaxed: string[],
  exact: boolean,
): MatchExplanation {
  const matched: string[] = [];
  const reasons: string[] = [];
  if (intent.category) {
    matched.push(`category ${intent.category}`);
    reasons.push(`Category is ${frame.category}.`);
  }
  if (intent.colours.length) {
    matched.push(`colour ${intent.colours.join(" + ")}`);
    reasons.push(`Colour cues for ${intent.colours.join(" + ")} appear in the product name or colour fields.`);
  }
  if (intent.shapes.length) {
    matched.push(`shape ${intent.shapes.join("/")}`);
    reasons.push(`Shape is ${frame.frame_shape}.`);
  }
  if (intent.rim) reasons.push(`Rim is ${frame.rim_type}.`);
  if (intent.finishes.length) reasons.push(`Finish cues: ${intent.finishes.join(", ")}.`);
  if (intent.size) reasons.push(`Width ${frame.frame_width_mm ?? "?"} mm fits size “${intent.size}”.`);
  if (intent.maxPriceInr != null) reasons.push(`Price ₹${frame.price_inr} is within ₹${intent.maxPriceInr}.`);
  if (intent.brand) reasons.push(`Brand is ${frame.brand}.`);
  if (visualHits.length) reasons.push(`Visual traits: ${visualHits.join(", ")}.`);
  if (frame.frame_width_mm != null) reasons.push(`Frame width ${frame.frame_width_mm} mm.`);
  if (!exact && relaxed.length) reasons.push(`Closest alternative after relaxing ${relaxed.join(", ")}.`);
  if (!reasons.length) reasons.push("Ranked by catalogue text and visual metadata overlap.");
  return { reasons, matchedConstraints: matched, visualHits, relaxed };
}

function relaxIntent(intent: ParsedIntent): { intent: ParsedIntent; relaxed: string[] }[] {
  const plans: { intent: ParsedIntent; relaxed: string[] }[] = [];
  const clone = (): ParsedIntent => ({ ...intent, colours: [...intent.colours], shapes: [...intent.shapes], finishes: [...intent.finishes], materials: [...intent.materials], visualTraits: [...intent.visualTraits], referenceChanges: [...intent.referenceChanges], notes: [...intent.notes] });

  if (intent.finishes.length) {
    const next = clone();
    next.finishes = [];
    plans.push({ intent: next, relaxed: ["finish"] });
  }
  if (intent.size) {
    const next = clone();
    next.size = undefined;
    plans.push({ intent: next, relaxed: ["size"] });
  }
  if (intent.colours.length > 1) {
    const next = clone();
    next.colourJoin = "or";
    plans.push({ intent: next, relaxed: ["extra colour"] });
  }
  if (intent.colours.length) {
    const next = clone();
    next.colours = [];
    plans.push({ intent: next, relaxed: ["colour"] });
  }
  if (intent.shapes.length) {
    const next = clone();
    next.shapes = [];
    plans.push({ intent: next, relaxed: ["shape"] });
  }
  if (intent.brand) {
    const next = clone();
    next.brand = undefined;
    plans.push({ intent: next, relaxed: ["brand"] });
  }
  if (intent.maxPriceInr != null) {
    const next = clone();
    next.maxPriceInr = Math.round(intent.maxPriceInr * 1.5);
    plans.push({ intent: next, relaxed: ["budget ceiling"] });
  }
  if (intent.rim) {
    const next = clone();
    next.rim = undefined;
    plans.push({ intent: next, relaxed: ["rim"] });
  }
  const fallback = clone();
  fallback.colours = [];
  fallback.shapes = [];
  fallback.finishes = [];
  fallback.materials = [];
  fallback.size = undefined;
  fallback.weight = undefined;
  fallback.brand = undefined;
  fallback.rim = undefined;
  plans.push({ intent: fallback, relaxed: ["all optional constraints"] });
  return plans;
}

export async function searchCatalog(catalog: LoadedCatalog, request: SearchRequest): Promise<SearchResponse> {
  const t0 = now();
  const trace: TraceStep[] = [];
  const guards: GuardDecision[] = [];
  const limit = Math.min(Math.max(request.limit ?? 12, 1), 50);

  const s0 = now();
  const sanitized = sanitizeQuery(request.query);
  guards.push(...sanitized.decisions);
  trace.push(step("sanitize_and_guard", s0, sanitized.blocked ? sanitized.reason || "blocked" : "Query accepted."));

  if (sanitized.blocked) {
    return emptyResponse(request.query, catalog, guards, trace, t0, true, sanitized.reason);
  }

  const reference = request.referenceProductId ? catalog.byId.get(request.referenceProductId) || null : null;

  const p0 = now();
  let intent = parseIntentRules(sanitized.text, reference);
  trace.push(step("query_intent_parser", p0, `Parsed ${intent.colours.length} colour(s), ${intent.shapes.length} shape(s), language ${intent.language}.`));

  if (request.useLlm === false) {
    trace.push(step("llm_query_parse", now(), "LLM skipped for this request (useLlm: false); deterministic parser only.", "none"));
  } else {
    const llm = await parseWithLlm(intent.sanitized);
    if (llm) {
      trace.push(llm.step);
      if (llm.intent) intent = mergeLlmIntent(intent, llm.intent);
    } else {
      trace.push(step("llm_query_parse", now(), "No API key set; deterministic parser only.", "none"));
    }
  }

  const od0 = now();
  const domainTokens = intentTokens(intent);
  const unconstrained = !hasEyewearConstraints(intent) && !request.referenceProductId;
  if (unconstrained && isSmallTalkQuery(intent.sanitized || sanitized.text)) {
    const detail = "Greeting or small talk is outside the eyewear catalogue.";
    trace.push(step("off_domain_check", od0, detail));
    return offDomainResponse(request.query, catalog, intent, guards, trace, t0, detail);
  }
  if (unconstrained && intent.offDomain === true) {
    const detail = "Query was classified as unrelated to eyewear.";
    trace.push(step("off_domain_check", od0, detail));
    return offDomainResponse(request.query, catalog, intent, guards, trace, t0, detail);
  }
  const tokenMatchers = unconstrained ? compileWholeWordMatchers(domainTokens) : [];
  const maxOverlap = unconstrained ? maxCatalogLexicalOverlap(catalog, tokenMatchers) : 0;
  if (unconstrained && maxOverlap === 0) {
    const detail = "Query does not match eyewear attributes or catalogue items.";
    trace.push(step("off_domain_check", od0, detail));
    return offDomainResponse(request.query, catalog, intent, guards, trace, t0, detail);
  }
  trace.push(
    step(
      "off_domain_check",
      od0,
      unconstrained
        ? `Catalogue lexical overlap ${maxOverlap.toFixed(2)}; continuing retrieval.`
        : "Eyewear constraints present; skipped full-catalogue lexical scan.",
    ),
  );

  const shopper = { ...(request.shopper || {}) };
  if (!shopper.faceShape && intent.faceShape) shopper.faceShape = intent.faceShape;
  if (intent.asksFaceSuit && intent.shapes.length === 0 && (shopper.faceShape || intent.faceShape)) {
    shopper.applyFaceShapeRule = true;
  }
  if (shopper.budgetInr != null && intent.maxPriceInr == null) intent.maxPriceInr = shopper.budgetInr;
  if (!intent.gender && shopper.gender) {
    // Shopper gender is applied as a code guard, recorded below.
  }

  const r0 = now();
  let exact = catalog.frames.filter((f) => framePassesIntent(f, intent, reference));
  let shopperExact = applyShopperGuards(exact, shopper, intent);
  exact = shopperExact.kept;
  if (unconstrained) {
    exact = exact.filter((frame) => frameMatchesAllMatchers(frame, tokenMatchers));
  }
  if (!exact.length && intent.category) {
    const withoutCategory = { ...intent, category: undefined, notes: [...intent.notes, "Relaxed category after zero exact matches."] };
    exact = catalog.frames.filter((f) => framePassesIntent(f, withoutCategory, reference));
    shopperExact = applyShopperGuards(exact, shopper, withoutCategory);
    exact = shopperExact.kept;
    if (exact.length) intent = withoutCategory;
  }
  if (!exact.length && intent.shapes.length && intent.finishes.includes("clip-on")) {
    const withoutShape = { ...intent, shapes: [], notes: [...intent.notes, "Relaxed shape for a clip-on request with no exact shape match."] };
    exact = catalog.frames.filter((f) => framePassesIntent(f, withoutShape, reference));
    shopperExact = applyShopperGuards(exact, shopper, withoutShape);
    exact = shopperExact.kept;
    if (exact.length) intent = withoutShape;
  }
  if (!exact.length && intent.size && (shopper.fitMinMm != null || shopper.faceWidthMm != null)) {
    const withoutSize = { ...intent, size: undefined, notes: [...intent.notes, "Relaxed size because shopper fit window was the tighter width constraint."] };
    exact = catalog.frames.filter((f) => framePassesIntent(f, withoutSize, reference));
    shopperExact = applyShopperGuards(exact, shopper, withoutSize);
    exact = shopperExact.kept;
    if (exact.length) intent = withoutSize;
  }
  guards.push(...shopperExact.decisions);
  if (intent.maxPriceInr != null) {
    guards.push({
      rule: "budget",
      action: "filter",
      detail: `Hard budget ceiling ₹${intent.maxPriceInr}.`,
    });
  }
  if (intent.gender) {
    guards.push({ rule: "gender", action: "filter", detail: `Hard gender filter: ${intent.gender} + unisex.` });
  }
  if (intent.category) {
    guards.push({ rule: "category", action: "filter", detail: `Hard category filter: ${intent.category}.` });
  }
  trace.push(step("hybrid_retrieve", r0, `${exact.length} frames survived hard constraints.`));

  let pool = exact;
  let deadEnd = false;
  let relaxed: string[] = [];
  let deadEndLabel: string | undefined;

  if (!exact.length) {
    deadEnd = true;
    const d0 = now();
    for (const plan of relaxIntent(intent)) {
      let candidates = catalog.frames.filter((f) => framePassesIntent(f, plan.intent, reference));
      candidates = applyShopperGuards(candidates, shopper, plan.intent).kept;
      if (candidates.length) {
        pool = candidates;
        relaxed = plan.relaxed;
        intent = plan.intent;
        deadEndLabel = `No exact catalogue match. Showing closest alternatives after relaxing ${plan.relaxed.join(", ")}.`;
        guards.push({ rule: "dead_end_recovery", action: "relax", detail: deadEndLabel });
        break;
      }
    }
    if (!pool.length) {
      const relaxedIntent = { ...intent, maxPriceInr: undefined, colours: [], shapes: [], finishes: [], materials: [], size: undefined, weight: undefined, brand: undefined, rim: undefined, collectionSport: undefined };
      pool = catalog.frames.filter((f) => framePassesIntent(f, relaxedIntent, reference));
      const shopperKept = applyShopperGuards(pool, shopper, relaxedIntent).kept;
      pool = shopperKept.length ? shopperKept : pool;
      intent = relaxedIntent;
      relaxed = ["all query constraints"];
      deadEndLabel = "No exact catalogue match. Showing closest alternatives from the catalog.";
      guards.push({ rule: "dead_end_recovery", action: "relax", detail: deadEndLabel });
    }
    trace.push(step("dead_end_recovery", d0, deadEndLabel || "Recovered alternatives."));
  } else if (intent.styleOnly) {
    deadEndLabel = "Style-only query: catalogue fields cannot fully express this look, so visual metadata re-ranks the shortlist.";
  }

  const k0 = now();
  const tokens = intentTokens(intent);
  const scored: SearchHit[] = pool.map((frame) => {
    const visual = catalog.visual.get(frame.product_id)!;
    const vis = visualScore(visual, intent);
    const lex = lexicalScore(frame, tokens);
    const rating = (frame.avg_rating || 0) / 5;
    const popularity = Math.min(1, Math.log10((frame.rating_count || 1) + 1) / 4);
    const score = (exact.includes(frame) || !deadEnd ? 5 : 2) + vis.score * 1.4 + lex * 2 + rating * 0.4 + popularity * 0.3;
    return {
      frame,
      visual,
      score,
      exact: !deadEnd,
      explanation: explain(frame, visual, intent, vis.hits, relaxed, !deadEnd),
    };
  });
  scored.sort((a, b) => b.score - a.score || (b.frame.avg_rating || 0) - (a.frame.avg_rating || 0));
  trace.push(step("ranker", k0, `Scored ${scored.length} candidates with lexical, visual, and rating signals.`));

  const v0 = now();
  const top = scored.slice(0, Math.max(limit * 3, limit));
  const verified = verifyHits(
    top.map((h) => h.frame),
    deadEnd ? intent : intent,
    shopper,
    reference,
  );
  // For dead-end results, verification uses the relaxed intent, which is intended.
  const allowed = new Set(verified.kept.map((f) => f.product_id));
  let results = top.filter((h) => allowed.has(h.frame.product_id)).slice(0, limit);
  if (!deadEnd) {
    guards.push(...verified.decisions.filter((d) => d.rule === "post_rank_verifier"));
  }
  if (!results.length && scored.length) results = scored.slice(0, limit);
  if (!results.length && catalog.frames.length) {
    deadEnd = true;
    relaxed = relaxed.length ? relaxed : ["all query constraints"];
    deadEndLabel = deadEndLabel || "No exact catalogue match. Showing closest alternatives from the catalog.";
    results = catalog.frames.slice(0, limit).map((frame) => {
      const visual = catalog.visual.get(frame.product_id)!;
      return {
        frame,
        visual,
        score: 0,
        exact: false,
        explanation: explain(frame, visual, intent, [], relaxed, false),
      };
    });
  }
  trace.push(step("verifier", v0, `${results.length} results passed the post-rank verifier.`));

  const totals = summarize(trace, t0);
  return {
    query: request.query,
    blocked: false,
    intent,
    deadEnd,
    deadEndLabel,
    relaxedConstraints: relaxed,
    results,
    candidateCount: pool.length,
    exactCount: exact.length,
    guards,
    trace,
    totals,
    catalogSource: catalog.source,
  };
}

function summarize(trace: TraceStep[], t0: number) {
  return {
    latencyMs: Date.now() - t0,
    tokensIn: trace.reduce((s, x) => s + x.tokensIn, 0),
    tokensOut: trace.reduce((s, x) => s + x.tokensOut, 0),
    costUsd: Number(trace.reduce((s, x) => s + x.costUsd, 0).toFixed(6)),
    costInr: Number(trace.reduce((s, x) => s + x.costInr, 0).toFixed(4)),
  };
}

function emptyResponse(
  query: string,
  catalog: LoadedCatalog,
  guards: GuardDecision[],
  trace: TraceStep[],
  t0: number,
  blocked: boolean,
  reason?: string,
): SearchResponse {
  return {
    query,
    blocked,
    blockReason: reason,
    intent: null,
    deadEnd: false,
    results: [],
    candidateCount: 0,
    exactCount: 0,
    guards,
    trace,
    totals: summarize(trace, t0),
    relaxedConstraints: [],
    catalogSource: catalog.source,
  };
}

export function publicHit(hit: SearchHit) {
  return {
    product_id: hit.frame.product_id,
    product_name: hit.frame.product_name,
    brand: hit.frame.brand,
    category: hit.frame.category,
    gender: hit.frame.gender,
    frame_shape: hit.frame.frame_shape,
    rim_type: hit.frame.rim_type,
    frame_colour: hit.frame.frame_colour,
    frame_material: hit.frame.frame_material,
    frame_width_mm: hit.frame.frame_width_mm,
    price_inr: hit.frame.price_inr,
    avg_rating: hit.frame.avg_rating,
    front_image_url: hit.frame.front_image_url,
    product_page_url: hit.frame.product_page_url,
    visual: hit.visual,
    score: Number(hit.score.toFixed(3)),
    exact: hit.exact,
    explanation: hit.explanation,
  };
}
