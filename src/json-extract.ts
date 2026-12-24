/**
 * JSON extraction for json_mode responses.
 *
 * When a model answers under json_mode — especially with thinking enabled —
 * the `content` field is not always a bare JSON value. Observed failure modes:
 *   - fenced output:            ```json\n{...}\n```
 *   - chain-of-thought leaking before the object:  "Let me think... {...}"
 *   - trailing prose after the object:             "{...}\nDone." (JSON.parse
 *     throws "Unexpected non-whitespace / Extra data")
 *
 * This module deterministically recovers the JSON value without a second API
 * call (preserving temp=0 reproducibility): it tries the raw string, then a
 * de-fenced version, then the balanced {...} / [...] slices inside the text. The
 * result is a clean JSON string the consumer can parse directly.
 */

export interface JsonExtractResult {
  /** Whether a valid JSON value was recovered */
  ok: boolean;
  /** The cleaned JSON text (== raw when ok is false) */
  text: string;
  /** The parsed value (present only when ok) */
  value?: unknown;
  /** JSON.parse error from the last attempt (present only when !ok) */
  error?: string;
}

/**
 * Strip a single wrapping markdown code fence (```json ... ``` or ``` ... ```).
 * Returns the input unchanged if it is not fenced.
 */
function stripCodeFence(s: string): string {
  if (s.length < 6 || !s.startsWith('```') || !s.endsWith('```')) return s;
  const lineEnd = s.indexOf('\n');
  // Only a language name may share the line with the fence. If the JSON starts
  // there, dropping the line would drop a part of it.
  if (lineEnd === -1 || !/^\w*\s*$/.test(s.slice(3, lineEnd))) return s;
  return s.slice(lineEnd + 1, -3).trim();
}

/**
 * Return the balanced {...} or [...] slice that opens at `start`, respecting
 * string literals and escapes so braces inside strings don't skew the depth
 * count. Returns null when it never closes.
 */
function sliceBalanced(s: string, start: number): string | null {
  const open = s[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < s.length; i++) {
    const ch = s[i];

    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }

  return null;
}

/**
 * Find the JSON value embedded in prose. Prose has brackets of its own ("as
 * noted in [1]"), so the longest slice that parses wins, not the first. It never
 * looks inside a slice: a fragment of a broken or cut-off object is not the
 * answer, and reporting it as one would hide the failure.
 */
function findEmbeddedJson(s: string): { text: string; value: unknown } | null {
  let best: { text: string; value: unknown } | null = null;
  const bracket = /[{[]/g;
  for (let match = bracket.exec(s); match; match = bracket.exec(s)) {
    const text = sliceBalanced(s, match.index);
    if (text === null) break;
    bracket.lastIndex = match.index + text.length;
    if (best && text.length <= best.text.length) continue;
    try {
      best = { text, value: JSON.parse(text) };
    } catch {
      // Brackets in prose, keep looking after them
    }
  }
  return best;
}

/**
 * Recover a JSON value from raw model content produced under json_mode.
 *
 * Tries, in order: the trimmed string, a de-fenced version, then whatever JSON
 * is embedded in the text. All-fail returns { ok: false } with the original raw
 * text preserved.
 */
export function extractJson(raw: string): JsonExtractResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, text: raw, error: 'empty content' };

  const defenced = stripCodeFence(trimmed);
  let error = '';
  for (const candidate of new Set([trimmed, defenced])) {
    try {
      return { ok: true, text: candidate, value: JSON.parse(candidate) };
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  const embedded = findEmbeddedJson(trimmed);
  return embedded ? { ok: true, ...embedded } : { ok: false, text: raw, error };
}
