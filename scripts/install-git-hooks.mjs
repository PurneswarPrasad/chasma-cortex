#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const gitDir = path.join(root, ".git");
if (!existsSync(gitDir)) process.exit(0);

const hooksDir = path.join(gitDir, "hooks");
mkdirSync(hooksDir, { recursive: true });
const hookPath = path.join(hooksDir, "pre-commit");
const marker = "scripts/check-confidential.mjs --staged";
const body = `#!/bin/sh
# Installed by scripts/install-git-hooks.mjs
cd "$(git rev-parse --show-toplevel)" || exit 1
node scripts/check-confidential.mjs --staged
`;

if (existsSync(hookPath)) {
  const current = readFileSync(hookPath, "utf8");
  if (!current.includes(marker) && current.trim() && !current.includes("Installed by scripts/install-git-hooks.mjs")) {
    console.warn("Leaving the existing pre-commit hook in place. Add `node scripts/check-confidential.mjs --staged` to it.");
    process.exit(0);
  }
}

writeFileSync(hookPath, body);
chmodSync(hookPath, 0o755);
