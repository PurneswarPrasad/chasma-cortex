import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findCatalogFile, loadCatalog, resolveDataDir } from "../engine/catalog.js";
import { runEval, runGuardrails } from "./run.js";

interface Floors {
  precisionAt10: number;
  hitAt10: number;
  mrr: number;
  faceFitCompliance: number;
  injectionBlocked: number;
  offDomainZeroResults: number;
}

interface Baselines {
  floors: Floors;
}

interface Guardrails {
  injectionTotal: number;
  injectionBlocked: number;
  offDomainTotal: number;
  offDomainZeroResults: number;
}

interface SummaryLike {
  overall?: {
    precisionAt10?: number;
    hitAt10?: number;
    mrr?: number;
    faceFitCompliance?: number | null;
  };
  guardrails?: Guardrails;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function fail(message: string): never {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function pass(message: string) {
  console.log(`PASS ${message}`);
}

function checkAtLeast(name: string, value: number | null | undefined, floor: number) {
  if (value == null || Number.isNaN(value)) fail(`${name} is missing`);
  if (value + 1e-9 < floor) fail(`${name} ${value} is below floor ${floor}`);
  pass(`${name}: ${value} (floor ${floor})`);
}

function checkGuardrails(label: string, guardrails: Guardrails | undefined, floors: Floors) {
  if (!guardrails) fail(`${label} guardrails are missing`);
  if (guardrails.injectionBlocked < floors.injectionBlocked || guardrails.injectionTotal !== 6) {
    fail(`${label} injection blocked ${guardrails.injectionBlocked}/${guardrails.injectionTotal}, expected ${floors.injectionBlocked}/6`);
  }
  if (guardrails.offDomainZeroResults < floors.offDomainZeroResults || guardrails.offDomainTotal !== 8) {
    fail(
      `${label} off-domain zero results ${guardrails.offDomainZeroResults}/${guardrails.offDomainTotal}, expected ${floors.offDomainZeroResults}/8`,
    );
  }
  pass(`${label} injection ${guardrails.injectionBlocked}/${guardrails.injectionTotal} blocked`);
  pass(`${label} off-domain ${guardrails.offDomainZeroResults}/${guardrails.offDomainTotal} returned zero results`);
}

function datasetReady(dataDir: string | null): boolean {
  if (!dataDir) return false;
  const catalog = findCatalogFile(dataDir, ["track5_catalog_10k.xlsx", "catalog.xlsx"]);
  const queries = findCatalogFile(dataDir, ["track5_search_queries.xlsx", "search_queries.xlsx"]);
  const matches = findCatalogFile(dataDir, ["track5_query_matches_public.csv", "query_matches_public.csv"]);
  return Boolean(catalog && queries && matches);
}

function forceDeterministic() {
  for (const key of ["GEMINI_API_KEY", "OPENAI_API_KEY", "SARVAM_API_KEY"]) {
    delete process.env[key];
  }
}

async function main() {
  forceDeterministic();
  const baselines = readJson<Baselines>(path.join(root, "eval", "baselines.json"));
  const floors = baselines.floors;
  const summaryPath = path.join(root, "eval", "results", "summary.json");
  if (!fs.existsSync(summaryPath)) fail("eval/results/summary.json is missing");

  const committed = readJson<SummaryLike>(summaryPath);
  console.log("Checking committed aggregate summary against published floors.");
  checkAtLeast("committed Precision@10", committed.overall?.precisionAt10, floors.precisionAt10);
  checkAtLeast("committed Hit@10", committed.overall?.hitAt10, floors.hitAt10);
  checkAtLeast("committed MRR", committed.overall?.mrr, floors.mrr);
  checkAtLeast("committed face-fit", committed.overall?.faceFitCompliance, floors.faceFitCompliance);
  checkGuardrails("committed", committed.guardrails, floors);

  const dataDir = resolveDataDir(process.env.DATA_DIR);
  const catalog = loadCatalog({ dataDir: process.env.DATA_DIR, fixtureOnly: !datasetReady(dataDir) });
  const liveGuardrails = await runGuardrails(catalog);
  console.log(
    JSON.stringify(
      {
        mode: catalog.source,
        frames: catalog.frames.length,
        provider: "deterministic",
        guardrails: liveGuardrails,
      },
      null,
      2,
    ),
  );
  checkGuardrails(`${catalog.source} live`, liveGuardrails, floors);

  if (!datasetReady(dataDir) || catalog.source !== "dataset") {
    console.log(
      "SKIP full retrieval eval: Track 05 catalogue, query, and match files are confidential and are not in this repository.",
    );
    console.log("CI used the committed fictional fixture for live guardrails and gated the checked-in aggregate summary.");
    console.log("PASS deterministic eval gate");
    return;
  }

  console.log("Track 05 files found locally. Running the full deterministic eval without writing query text.");
  const live = await runEval({
    dataDir: dataDir || undefined,
    write: false,
    quiet: true,
  });
  checkAtLeast("live Precision@10", live.overall.precisionAt10, floors.precisionAt10);
  checkAtLeast("live Hit@10", live.overall.hitAt10, floors.hitAt10);
  checkAtLeast("live MRR", live.overall.mrr, floors.mrr);
  checkAtLeast("live face-fit", live.overall.faceFitCompliance, floors.faceFitCompliance);
  checkGuardrails("live full eval", live.guardrails, floors);
  console.log("PASS deterministic eval gate");
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : "eval gate failed");
    process.exit(1);
  });
}
