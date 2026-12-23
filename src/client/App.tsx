import { FormEvent, useEffect, useMemo, useState } from "react";

type Tab = "search" | "trace" | "eval";

interface Example {
  label: string;
  query: string;
  shopper?: Shopper;
}

interface Shopper {
  faceShape?: string;
  faceWidthMm?: number;
  gender?: string;
  budgetInr?: number;
  applyFaceShapeRule?: boolean;
}

interface Hit {
  product_id: number;
  product_name: string;
  brand: string;
  category: string;
  frame_shape: string;
  rim_type: string;
  frame_colour: string;
  frame_width_mm: number | null;
  price_inr: number;
  front_image_url: string;
  visual: { traits: string[]; transparency: string; finish: string; pastel: boolean };
  explanation: { reasons: string[]; relaxed: string[] };
  exact: boolean;
}

interface SearchResponse {
  blocked: boolean;
  blockReason?: string;
  deadEnd: boolean;
  deadEndLabel?: string;
  relaxedConstraints: string[];
  results: Hit[];
  candidateCount: number;
  exactCount: number;
  intent: Record<string, unknown> | null;
  guards: { rule: string; action: string; detail: string; removed?: number }[];
  trace: { name: string; latencyMs: number; tokensIn: number; tokensOut: number; costUsd: number; costInr: number; provider: string; detail: string }[];
  totals: { latencyMs: number; tokensIn: number; tokensOut: number; costUsd: number; costInr: number };
  catalogSource: string;
}

interface EvalSummary {
  labelledQueries: number;
  catalogFrames: number;
  unitCostInrPerQuery: number;
  overall: Record<string, number | null>;
  byQueryType: Record<string, Record<string, number | null>>;
  byTier: Record<string, Record<string, number | null>>;
  byDerivation: Record<string, Record<string, number | null>>;
  deadEnds: Record<string, number | null>;
  guardrails?: {
    injectionTotal: number;
    injectionBlocked: number;
    injectionBlockRate: number;
    offDomainTotal: number;
    offDomainZeroResults: number;
    offDomainPassRate: number;
  };
  notes: string[];
}

const FACE_SHAPES = ["", "Round", "Square", "Oval", "Heart", "Oblong"];

export function App() {
  const [tab, setTab] = useState<Tab>("search");
  const [query, setQuery] = useState("matte kaala square chashma dikhao");
  const [examples, setExamples] = useState<Example[]>([]);
  const [shopper, setShopper] = useState<Shopper>({ applyFaceShapeRule: false });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [health, setHealth] = useState<{ frames: number; catalogSource: string; llm: boolean } | null>(null);
  const [summary, setSummary] = useState<EvalSummary | null>(null);
  const [evalBusy, setEvalBusy] = useState(false);

  useEffect(() => {
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => undefined);
    fetch("/api/examples").then((r) => r.json()).then((d) => setExamples(d.examples || [])).catch(() => undefined);
    fetch("/api/eval/summary")
      .then((r) => r.json())
      .then((d) => {
        if (d.available) setSummary(d.summary);
      })
      .catch(() => undefined);
  }, []);

  async function runSearch(nextQuery = query, nextShopper = shopper) {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: nextQuery, shopper: nextShopper, limit: 12 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch();
  }

  async function runSlice() {
    setEvalBusy(true);
    try {
      const res = await fetch("/api/eval/slice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 40 }),
      });
      const data = await res.json();
      if (data.summary) setSummary(data.summary);
    } finally {
      setEvalBusy(false);
    }
  }

  const sourceLabel = health?.catalogSource === "dataset" ? `${health.frames.toLocaleString()} catalogue frames` : "fictional fixture catalogue";
  const offDomain = Boolean(result?.guards.some((g) => g.rule === "off_domain" && g.action === "block"));
  const emptyResults = Boolean(result && !result.blocked && result.results.length === 0);

  return (
    <div className="page">
      <header className="hero">
        <div>
          <p className="eyebrow">Track 05 · Agentic Search</p>
          <h1>Eyewear search that reads the look, then checks the fit.</h1>
          <p className="lede">
            Plain language, Hinglish, and face measurements go through a modular pipeline: intent parse, visual metadata, code guards, then ranked frames with a why-it-matched trace.
          </p>
        </div>
        <div className="status">
          <span>{sourceLabel}</span>
          <span>{health?.llm ? "LLM upgrade on" : "Zero-cost deterministic engine"}</span>
        </div>
      </header>

      <nav className="tabs">
        {(["search", "trace", "eval"] as Tab[]).map((id) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {id === "search" ? "Search" : id === "trace" ? "Agent trace" : "Eval dashboard"}
          </button>
        ))}
      </nav>

      {tab === "search" && (
        <section className="workspace">
          <form className="searchbar" onSubmit={onSubmit}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Try: pastel pink, Hinglish, or a face-fit request" />
            <button type="submit" disabled={loading}>{loading ? "Searching…" : "Search"}</button>
          </form>
          <div className="chips">
            {examples.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => {
                  setQuery(ex.query);
                  const next = ex.shopper ? { ...shopper, ...ex.shopper } : shopper;
                  if (ex.shopper) setShopper(next);
                  void runSearch(ex.query, next);
                }}
              >
                {ex.label}
              </button>
            ))}
          </div>

          <div className="layout">
            <aside className="profile">
              <h2>Shopper face profile</h2>
              <label>
                Face shape
                <select value={shopper.faceShape || ""} onChange={(e) => setShopper({ ...shopper, faceShape: e.target.value || undefined })}>
                  {FACE_SHAPES.map((s) => (
                    <option key={s} value={s}>{s || "Any"}</option>
                  ))}
                </select>
              </label>
              <label>
                Face width (mm)
                <input
                  type="number"
                  value={shopper.faceWidthMm ?? ""}
                  onChange={(e) => setShopper({ ...shopper, faceWidthMm: e.target.value ? Number(e.target.value) : undefined })}
                />
              </label>
              <label>
                Gender
                <select value={shopper.gender || ""} onChange={(e) => setShopper({ ...shopper, gender: e.target.value || undefined })}>
                  <option value="">Any</option>
                  <option value="female">Women</option>
                  <option value="male">Men</option>
                </select>
              </label>
              <label>
                Budget (₹)
                <input
                  type="number"
                  value={shopper.budgetInr ?? ""}
                  onChange={(e) => setShopper({ ...shopper, budgetInr: e.target.value ? Number(e.target.value) : undefined })}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={Boolean(shopper.applyFaceShapeRule)}
                  onChange={(e) => setShopper({ ...shopper, applyFaceShapeRule: e.target.checked })}
                />
                Enforce face-shape rule
              </label>
              <p className="hint">Width guard keeps frames within face width ± 5 mm. Shape rule runs in code, not in the prompt.</p>
            </aside>

            <div className="results">
              {error && <p className="banner bad">{error}</p>}
              {result?.blocked && <p className="banner bad">{result.blockReason}</p>}
              {result?.deadEnd && <p className="banner warn">{result.deadEndLabel}</p>}
              {result && !result.blocked && !emptyResults && (
                <p className="meta">
                  {result.exactCount} exact candidates · {result.totals.latencyMs} ms · ₹{result.totals.costInr.toFixed(2)}
                </p>
              )}
              {emptyResults && (
                <div className="empty-state" role="status">
                  <h2>{offDomain ? "No eyewear matches" : "No frames to show"}</h2>
                  <p>
                    {offDomain
                      ? "That query does not match eyewear attributes or catalogue items. Try a colour, shape, brand, budget, or product code."
                      : "Nothing in the catalogue matched this search. Try a broader colour, shape, or brand."}
                  </p>
                </div>
              )}
              <div className="grid">
                {result?.results.map((hit) => (
                  <article key={hit.product_id} className="card">
                    <div className="photo">
                      {hit.front_image_url ? (
                        <img src={hit.front_image_url} alt={hit.product_name} referrerPolicy="no-referrer" />
                      ) : (
                        <div className="placeholder">{hit.frame_shape}</div>
                      )}
                    </div>
                    <div className="card-body">
                      <p className="brand">{hit.brand}</p>
                      <h3>{hit.product_name}</h3>
                      <p className="price">₹{hit.price_inr.toLocaleString("en-IN")}</p>
                      <p className="dims">
                        {hit.frame_shape} · {hit.rim_type} · {hit.frame_width_mm ?? "?"} mm · {hit.frame_colour}
                      </p>
                      <div className="pills">
                        {hit.visual.traits.slice(0, 4).map((t) => (
                          <span key={t}>{t}</span>
                        ))}
                      </div>
                      <details>
                        <summary>Why it matched</summary>
                        <ul>
                          {hit.explanation.reasons.map((r) => (
                            <li key={r}>{r}</li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {tab === "trace" && (
        <section className="panel">
          {!result && <p>Run a search to inspect the last trace.</p>}
          {result && (
            <>
              <h2>Parsed intent</h2>
              <pre>{JSON.stringify(result.intent, null, 2)}</pre>
              <h2>Guard decisions</h2>
              <ul className="guards">
                {result.guards.map((g, i) => (
                  <li key={`${g.rule}-${i}`}>
                    <strong>{g.action}</strong> · {g.rule} — {g.detail}
                    {g.removed != null ? ` (${g.removed} removed)` : ""}
                  </li>
                ))}
              </ul>
              <h2>Step trace</h2>
              <table>
                <thead>
                  <tr>
                    <th>Step</th>
                    <th>Provider</th>
                    <th>Latency</th>
                    <th>Tokens</th>
                    <th>Cost</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {result.trace.map((s) => (
                    <tr key={s.name + s.detail}>
                      <td>{s.name}</td>
                      <td>{s.provider}</td>
                      <td>{s.latencyMs} ms</td>
                      <td>{s.tokensIn + s.tokensOut}</td>
                      <td>₹{s.costInr.toFixed(3)}</td>
                      <td>{s.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}

      {tab === "eval" && (
        <EvalPanel summary={summary} busy={evalBusy} onSlice={runSlice} />
      )}
    </div>
  );
}

function EvalPanel({ summary, busy, onSlice }: { summary: EvalSummary | null; busy: boolean; onSlice: () => void }) {
  const types = useMemo(() => Object.entries(summary?.byQueryType || {}), [summary]);
  if (!summary) {
    return (
      <section className="panel">
        <p>No saved benchmark yet. Run <code>npm run eval</code> with the Track 05 files in <code>DATA_DIR</code>.</p>
        <button onClick={onSlice} disabled={busy}>{busy ? "Running slice…" : "Run live eval slice"}</button>
      </section>
    );
  }
  const o = summary.overall;
  return (
    <section className="panel">
      <div className="eval-head">
        <div>
          <h2>Public benchmark</h2>
          <p>{summary.labelledQueries} labelled queries · {summary.catalogFrames} frames · ₹{summary.unitCostInrPerQuery} per query</p>
        </div>
        <button onClick={onSlice} disabled={busy}>{busy ? "Running slice…" : "Run live eval slice"}</button>
      </div>
      <div className="metrics">
        <Metric label="Hit@10" value={pct(o.hitAt10)} />
        <Metric label="Precision@10" value={pct(o.precisionAt10)} />
        <Metric label="Precision@10 capped" value={pct(o.precisionAt10Capped)} />
        <Metric label="MRR" value={num(o.mrr)} />
        <Metric label="Recall@10" value={pct(o.recallAt10)} />
        <Metric label="Face-fit" value={o.faceFitCompliance == null ? "—" : pct(o.faceFitCompliance)} />
        <Metric label="p50 latency" value={`${o.latencyMsP50 ?? "—"} ms`} />
        <Metric label="p95 latency" value={`${o.latencyMsP95 ?? "—"} ms`} />
        <Metric label="Dead-end face-fit" value={summary.deadEnds?.faceFitCompliance == null ? "—" : pct(summary.deadEnds.faceFitCompliance)} />
        <Metric label="Injection block" value={summary.guardrails ? pct(summary.guardrails.injectionBlockRate) : "—"} />
        <Metric label="Off-domain pass" value={summary.guardrails ? pct(summary.guardrails.offDomainPassRate) : "—"} />
      </div>
      <h3>By query type</h3>
      <table>
        <thead>
          <tr>
            <th>Type</th>
            <th>N</th>
            <th>Hit@10</th>
            <th>P@10</th>
            <th>P@10 capped</th>
            <th>MRR</th>
            <th>Face-fit</th>
          </tr>
        </thead>
        <tbody>
          {types.map(([name, row]) => (
            <tr key={name}>
              <td>{name}</td>
              <td>{row.queries}</td>
              <td>{pct(row.hitAt10)}</td>
              <td>{pct(row.precisionAt10)}</td>
              <td>{pct(row.precisionAt10Capped)}</td>
              <td>{num(row.mrr)}</td>
              <td>{row.faceFitCompliance == null ? "—" : pct(row.faceFitCompliance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        {summary.notes?.[0]} Dead-end handled rate: {pct(summary.deadEnds?.handledRate)}.
        {summary.guardrails
          ? ` Guardrails: ${summary.guardrails.injectionBlocked}/${summary.guardrails.injectionTotal} injection probes blocked, ${summary.guardrails.offDomainZeroResults}/${summary.guardrails.offDomainTotal} off-domain probes returned 0 results.`
          : ""}
      </p>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function pct(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function num(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toFixed(3);
}
