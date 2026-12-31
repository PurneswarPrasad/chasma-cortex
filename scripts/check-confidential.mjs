#!/usr/bin/env node
/**
 * Fail if confidential Track 05 files, archives, env secrets, or API-key-like
 * strings are present in the git tree, the staged snapshot, or a diff.
 * Prints file paths and rule names only. Never prints secret values.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const TEXT_EXT = new Set([
  ".cjs",
  ".css",
  ".env",
  ".example",
  ".html",
  ".js",
  ".json",
  ".md",
  ".mjs",
  ".svg",
  ".ts",
  ".tsx",
  ".txt",
  ".yml",
  ".yaml",
]);
const SKIP_CONTENT = new Set(["package-lock.json"]);
const FORBIDDEN_BASENAMES = new Set([
  "track5_catalog_10k.xlsx",
  "track5_search_queries.xlsx",
  "track5_query_matches_public.csv",
]);
const ARCHIVE_RE = /\.(zip|tar|tgz|gz|bz2|xz|7z|rar)$/i;
const SPREADSHEET_RE = /\.(xlsx|xls|xlsm|ods)$/i;
const KEY_PATTERNS = [
  { name: "google-api-key", re: /AIza[0-9A-Za-z\-_]{30,}/ },
  { name: "openai-api-key", re: /\bsk-(?:proj-|live-|ant-)?[A-Za-z0-9_\-]{20,}/ },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "private-key", re: /-----BEGIN (?:RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----/ },
  {
    name: "assigned-api-secret",
    re: /(?:GEMINI_API_KEY|OPENAI_API_KEY|SARVAM_API_KEY|API_KEY|SECRET_KEY|ACCESS_TOKEN)\s*[:=]\s*['"]?(?!$|your_key_here\b|changeme\b|placeholder\b|example\b)([^\s'"]{16,})/i,
  },
];

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function parseArgs(argv) {
  const mode = { tree: false, staged: false, diff: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--tree") mode.tree = true;
    else if (arg === "--staged") mode.staged = true;
    else if (arg === "--diff") mode.diff = argv[++i] || "HEAD";
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/check-confidential.mjs [--tree] [--staged] [--diff <base>]");
      process.exit(0);
    }
  }
  if (!mode.tree && !mode.staged && !mode.diff) mode.tree = true;
  return mode;
}

function normalize(file) {
  return file.replace(/\\/g, "/").replace(/^\.\//, "");
}

function pathViolation(file) {
  const rel = normalize(file);
  const base = path.posix.basename(rel);
  const lower = rel.toLowerCase();

  if (FORBIDDEN_BASENAMES.has(base) || FORBIDDEN_BASENAMES.has(base.toLowerCase())) {
    return "confidential Track 05 filename";
  }
  if (SPREADSHEET_RE.test(base)) return "spreadsheet file";
  if (ARCHIVE_RE.test(base) || /\.tar\.(gz|bz2|xz)$/i.test(base)) return "archive file";
  if (base === ".env" || (base.startsWith(".env.") && base !== ".env.example")) return "env secret file";
  if (/\.csv$/i.test(base)) return "csv dataset or customer file";
  if (/customer/i.test(base) && /\.(csv|json|xlsx|xls)$/i.test(base)) return "customer data file";
  if ((lower === "data" || lower.startsWith("data/") || lower === "uploads" || lower.startsWith("uploads/")) && base !== ".gitkeep") {
    return "dataset folder";
  }
  if (lower.startsWith("eval/private/") || lower.startsWith(".cache/")) return "private cache or eval extract";
  return null;
}

function looksBinary(buffer) {
  const sample = buffer.subarray(0, 800);
  return sample.includes(0);
}

function contentViolations(file, text) {
  const hits = [];
  for (const pattern of KEY_PATTERNS) {
    if (pattern.re.test(text)) hits.push(pattern.name);
  }
  return hits;
}

function readTreeFile(file) {
  const abs = path.join(ROOT, file);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  return fs.readFileSync(abs);
}

function readStagedFile(file) {
  try {
    return execFileSync("git", ["show", `:${file}`], { cwd: ROOT });
  } catch {
    return null;
  }
}

function listTreeFiles() {
  const out = git(["ls-files", "-z"]);
  return out ? out.split("\0").filter(Boolean) : [];
}

function listStagedFiles() {
  const out = git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]);
  return out ? out.split("\0").filter(Boolean) : [];
}

function listDiffFiles(base) {
  const out = git(["diff", "--name-only", "--diff-filter=ACMR", "-z", `${base}...HEAD`]);
  const staged = git(["diff", "--name-only", "--diff-filter=ACMR", "-z", base]);
  return [...new Set([...(out ? out.split("\0") : []), ...(staged ? staged.split("\0") : [])].filter(Boolean))];
}

function shouldScanContent(file) {
  const base = path.posix.basename(normalize(file));
  if (SKIP_CONTENT.has(base)) return false;
  if (base === ".env.example") return true;
  const ext = path.posix.extname(base).toLowerCase();
  return TEXT_EXT.has(ext) || base.startsWith(".env");
}

function scanFiles(files, reader, label) {
  const findings = [];
  for (const file of files) {
    const pathHit = pathViolation(file);
    if (pathHit) findings.push({ file, rule: pathHit, where: label });
    if (!shouldScanContent(file)) continue;
    const buffer = reader(file);
    if (!buffer || looksBinary(buffer)) continue;
    const text = buffer.toString("utf8");
    for (const rule of contentViolations(file, text)) {
      findings.push({ file, rule, where: label });
    }
  }
  return findings;
}

function main() {
  const mode = parseArgs(process.argv.slice(2));
  const findings = [];

  if (mode.tree) findings.push(...scanFiles(listTreeFiles(), readTreeFile, "tree"));
  if (mode.staged) findings.push(...scanFiles(listStagedFiles(), readStagedFile, "staged"));
  if (mode.diff) findings.push(...scanFiles(listDiffFiles(mode.diff), readTreeFile, `diff:${mode.diff}`));

  if (findings.length) {
    console.error("Confidential or secret material is not allowed in git:");
    for (const hit of findings) {
      console.error(`- ${hit.file} (${hit.where}): ${hit.rule}`);
    }
    process.exit(1);
  }

  const checked = [
    mode.tree ? "tree" : null,
    mode.staged ? "staged" : null,
    mode.diff ? `diff ${mode.diff}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  console.log(`PASS confidential guard (${checked})`);
}

main();
