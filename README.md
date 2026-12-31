# Chashma Cortex · Track 05 Agentic Search

Modular eyewear search over a ~10,000 frame catalogue. The engine parses plain language and Hinglish, extracts visual metadata the raw catalogue does not store, enforces face-fit and budget rules in code, and returns ranked frames with a per-query trace.

Lenskart catalogue files, query sheets, match lists, and API keys stay out of git. The app runs on a tiny fictional fixture when the Track 05 files are absent, and on the real pack when those files are present locally.

Judge and builder checks, curl commands, stress tests, and LLM key setup are in **[TESTING_AND_API_GUIDE.md](./TESTING_AND_API_GUIDE.md)**. Future coding agents should follow **[.cursor/skills/verify/SKILL.md](./.cursor/skills/verify/SKILL.md)** and attach eval output plus app-run evidence to every pull request.

## One-command run on new data

```bash
npm install
npm run build
DATA_DIR=./data npm start
```

Put these files in `./data` (or `./uploads`, or pass `--data-dir`):

- `track5_catalog_10k.xlsx`
- `track5_search_queries.xlsx`
- `track5_query_matches_public.csv`

Then open `http://localhost:8787` after `npm run build`, or use the dev servers:

```bash
npm install
DATA_DIR=./data npm run dev
```

- UI: `http://localhost:5173`
- API: `http://localhost:8787`

Without the dataset, the same commands start on 18 fictional frames so the demo and tests still run.

## Eval

```bash
DATA_DIR=./data npm run eval
```

This scores all public labelled queries and the unlabelled dead-end sheet. It writes aggregate metrics only to `eval/results/summary.json` (no query text, product ids, or catalogue rows). The Eval dashboard reads that file. A judge can also trigger a live slice from the dashboard.

Last full deterministic run: 993 labelled queries, Hit@10 95.6%, Precision@10 87.5%, MRR 0.932, face-fit compliance 100%, p50 3 ms, ₹0 per query.

Optional vision cache (text tags always run; a vision model is used only when a key is set):

```bash
DATA_DIR=./data npm run index-vision -- --limit 25
```

The cache is written to `.cache/` and is gitignored.

## What the pipeline does

1. **Sanitize and guard** — length limits, control characters, prompt-injection and poisoned-action rejection in code.
2. **Query intent parser** — Hinglish, typos, colour, shape, rim, finish, size, budget, brand, and face-suit language into a typed intent. When a key is set, an optional Gemini (default `gemini-3.5-flash-lite`), Sarvam-105B, or OpenAI call can fill gaps. The model answers against a fixed JSON schema, its output is validated against the catalogue vocabulary in code, and rule constraints stay authoritative.
3. **Visual metadata** — transparency, pastel, finish, bridge feel, hybrid shape, and minimal/rimless traits from catalogue text, plus an optional cached vision pass.
4. **Code guards** — budget, gender, category, frame width within the shopper fit window or face width ± 5 mm, and face-shape compatibility.
5. **Hybrid retrieve and rank** — full-catalogue filter, lexical + visual ranking, and a post-rank verifier.
6. **Dead-end recovery** — if nothing matches exactly, closest alternatives are returned with the relaxed constraint named.

No API key is required. Keys, when present, stay on the server.

## Environment

Copy `.env.example` to `.env` if you want optional model keys. The server loads `.env` on startup.

- `DATA_DIR`
- `GEMINI_API_KEY` or `SARVAM_API_KEY` or `OPENAI_API_KEY`
- `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `SARVAM_MODEL`, `OPENAI_MODEL`
- `LLM_TIMEOUT_MS` (default `6000`): on timeout or provider error the deterministic parser is kept
- `PORT` (the server binds `0.0.0.0`)

Provider wiring, key sources, and the ₹0 baseline are documented in [TESTING_AND_API_GUIDE.md](./TESTING_AND_API_GUIDE.md#3-llm-api-key-integration).

## Tests and verification

```bash
npm test
npm run eval:ci
bash .cursor/skills/verify/scripts/verify.sh
```

`npm run eval` still needs the confidential Track 05 files. `npm run eval:ci` is the deterministic gate that CI can run on a clean clone: it checks the committed aggregate summary, runs fixture guardrails, and skips the 993-query retrieval eval when those files are absent.

GitHub Actions runs typecheck, tests, build, `eval:ci`, and the confidential-file guard on every pull request.

## Deploy

`render.yaml` describes a single Node web service. Build with `npm install && npm run build`, start with `npm start`. The filesystem is ephemeral, so keep the confidential dataset off the deployed image unless you mount it privately. The public demo can run on the fictional fixture.

Docker:

```bash
docker build -t agentic-search .
docker run --rm -p 8787:8787 -e PORT=8787 agentic-search
```

## Confidentiality

Do not commit `uploads/`, `data/`, `.xlsx`, `.csv`, archives, `.env`, or vision caches. `git ls-files` should show source, docs, and aggregate eval metrics only. `npm install` wires a pre-commit hook, and CI fails if those files or API-key-like strings appear in the tree or pull-request diff.
