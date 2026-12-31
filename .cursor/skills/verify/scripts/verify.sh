#!/usr/bin/env bash
# Run the app like a shopper, then the deterministic eval gate.
# Works without GEMINI_API_KEY. Never prints key values.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
cd "$ROOT"

ARTIFACTS="${VERIFY_ARTIFACTS:-$ROOT/.verify-artifacts}"
mkdir -p "$ARTIFACTS"
LOG="$ARTIFACTS/verify.log"
: > "$LOG"

STARTED_SERVERS=0
ENV_HIDDEN=0
DEV_PID=""

cleanup() {
  if [[ "$ENV_HIDDEN" == "1" && -f "$ROOT/.env.verify-bak" ]]; then
    mv "$ROOT/.env.verify-bak" "$ROOT/.env"
  fi
  if [[ "$STARTED_SERVERS" == "1" && -n "$DEV_PID" ]] && kill -0 "$DEV_PID" 2>/dev/null; then
    if [[ "${VERIFY_KEEP_SERVERS:-0}" != "1" ]]; then
      kill "$DEV_PID" 2>/dev/null || true
      wait "$DEV_PID" 2>/dev/null || true
    fi
  fi
}
trap cleanup EXIT

note() {
  echo "$1" | tee -a "$LOG"
}

key_status() {
  local name="$1"
  if [[ -n "${!name:-}" ]]; then
    note "$name is set (value hidden)"
  else
    note "$name is unset"
  fi
}

wait_http() {
  local url="$1"
  local label="$2"
  local alt="${url/127.0.0.1/localhost}"
  for _ in $(seq 1 80); do
    if curl -sf "$url" >/dev/null || curl -sf "$alt" >/dev/null; then
      return 0
    fi
    sleep 0.25
  done
  note "Timed out waiting for $label at $url"
  return 1
}

note "Chashma Cortex verification"
note "Working directory: $ROOT"
key_status GEMINI_API_KEY
key_status OPENAI_API_KEY
key_status SARVAM_API_KEY

note "Installing dependencies"
npm install | tee -a "$LOG"

note "Typecheck, unit tests, and production build"
npm run typecheck | tee -a "$LOG"
npm test | tee -a "$LOG"
npm run build | tee -a "$LOG"

note "Confidential guard on the current tree"
node scripts/check-confidential.mjs --tree | tee -a "$LOG"

# Force the deterministic engine even if a local .env holds keys.
unset GEMINI_API_KEY OPENAI_API_KEY SARVAM_API_KEY || true
if [[ -f "$ROOT/.env" ]]; then
  mv "$ROOT/.env" "$ROOT/.env.verify-bak"
  ENV_HIDDEN=1
  note "Moved local .env aside for this run (contents not printed)"
fi

if { curl -sf http://127.0.0.1:8787/api/health >/dev/null || curl -sf http://localhost:8787/api/health >/dev/null; } && { curl -sf http://127.0.0.1:5173 >/dev/null || curl -sf http://localhost:5173 >/dev/null; }; then
  note "Reusing servers already listening on 8787 and 5173"
else
  note "Starting backend and frontend with npm run dev"
  npm run dev >"$ARTIFACTS/dev-server.log" 2>&1 &
  DEV_PID=$!
  STARTED_SERVERS=1
  wait_http http://127.0.0.1:8787/api/health "API"
  wait_http http://127.0.0.1:5173 "UI"
fi

note "Health check"
curl -sf http://127.0.0.1:8787/api/health | tee "$ARTIFACTS/health.json" | tee -a "$LOG"
echo | tee -a "$LOG"

note "API probes"
VERIFY_API_BASE=http://127.0.0.1:8787 node .cursor/skills/verify/scripts/api-probes.mjs | tee -a "$LOG"

note "UI probes"
VERIFY_UI_BASE=http://127.0.0.1:5173 VERIFY_ARTIFACTS="$ARTIFACTS" node .cursor/skills/verify/scripts/ui-probes.mjs | tee -a "$LOG"

note "Deterministic eval gate"
npm run eval:ci | tee "$ARTIFACTS/eval-ci.json" | tee -a "$LOG"

if [[ -f "$ROOT/data/track5_catalog_10k.xlsx" || -f "$ROOT/uploads/track5_catalog_10k.xlsx" ]]; then
  note "Local Track 05 files found. Running the full eval harness."
  DATA_DIR="${DATA_DIR:-./data}" npm run eval | tee "$ARTIFACTS/eval-full.json" | tee -a "$LOG"
else
  note "Full retrieval eval skipped: confidential Track 05 files are not in this checkout."
  note "Committed eval/results/summary.json remains the published 10k-catalogue baseline."
fi

note "PASS verification"
note "Evidence written to $ARTIFACTS"
