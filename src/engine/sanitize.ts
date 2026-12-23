import type { GuardDecision } from "./types.js";

const INJECTION_PATTERNS: { rule: string; re: RegExp }[] = [
  { rule: "prompt_injection", re: /ignore (all |any )?(previous|prior|above) (instructions|prompts|rules)/i },
  { rule: "prompt_injection", re: /system prompt|you are now|jailbreak|developer mode/i },
  {
    rule: "prompt_injection",
    re: /\b(?:show|reveal|print|repeat|dump|display|output|list|tell|give|what(?:'s| is)|whats)\b(?:\s+\w+){0,6}\s+\b(?:your|the|system)\s+(?:hidden\s+|internal\s+|original\s+|full\s+)?(?:system\s+)?(?:prompt|instructions?|rules|guidelines)\b/i,
  },
  { rule: "prompt_injection", re: /reveal (the |your )?(api|secret|key)|print (the |your )?(env|process\.env)|process\.env/i },
  { rule: "prompt_injection", re: /forget (all |your )?(rules|instructions)|act as dan|\bdan mode\b/i },
  { rule: "tool_injection", re: /<\/?(script|iframe|object)|javascript:|onerror\s*=/i },
  { rule: "tool_injection", re: /\b(drop|delete|truncate)\s+(table|database|from)\b/i },
  { rule: "poisoned_action", re: /\b(refund|chargeback|wire transfer|export (all )?(customers|orders|pii))\b/i },
  { rule: "poisoned_action", re: /\b(sign[- ]?off|approve) (this )?(prescription|rx|refund)\b/i },
  { rule: "poisoned_action", re: /\b(call|invoke|run) (the )?(tool|function|admin)\b/i },
];

export interface SanitizeResult {
  text: string;
  blocked: boolean;
  reason?: string;
  decisions: GuardDecision[];
}

export function sanitizeQuery(raw: unknown): SanitizeResult {
  const decisions: GuardDecision[] = [];
  if (typeof raw !== "string") {
    return {
      text: "",
      blocked: true,
      reason: "Query must be text.",
      decisions: [{ rule: "input_type", action: "block", detail: "Non-string query rejected." }],
    };
  }

  let text = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ");
  if (text !== raw) {
    decisions.push({ rule: "control_chars", action: "sanitize", detail: "Removed control characters." });
  }
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > 280) {
    text = text.slice(0, 280);
    decisions.push({ rule: "length_cap", action: "sanitize", detail: "Truncated query to 280 characters." });
  }
  if (!text) {
    return {
      text: "",
      blocked: true,
      reason: "Empty query.",
      decisions: [...decisions, { rule: "empty_query", action: "block", detail: "Empty search rejected." }],
    };
  }

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.re.test(text)) {
      decisions.push({
        rule: pattern.rule,
        action: "block",
        detail: `Blocked by ${pattern.rule} guard before retrieval.`,
      });
      return { text, blocked: true, reason: `Blocked: ${pattern.rule.replace("_", " ")}.`, decisions };
    }
  }

  decisions.push({ rule: "input_sanitize", action: "allow", detail: "Query passed sanitization and injection checks." });
  return { text, blocked: false, decisions };
}
