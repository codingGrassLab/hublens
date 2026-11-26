// Reads a network file: the STRING website export (string_interactions.tsv), the STRING API
// table, STRING "protein links" files, or any two-column edge list (tab, comma or spaces).

export interface ParsedEdge { a: string; b: string; score: number | null }
export interface Parsed {
  edges: ParsedEdge[];
  format: string;
  hasScore: boolean;
  /** lowest and highest score in the file (0-1), when scores exist */
  scoreRange: [number, number] | null;
  skipped: number;
}

const NAME_PAIRS: Array<[string, string, string]> = [
  ["node1", "node2", "STRING export"],
  ["preferredname_a", "preferredname_b", "STRING API table"],
  ["protein1", "protein2", "STRING protein links"],
  ["source", "target", "edge list"],
  ["gene1", "gene2", "edge list"],
  ["from", "to", "edge list"],
];
const SCORE_NAMES = ["combined_score", "score", "weight"];

function split(line: string, delim: string | null): string[] {
  const parts = delim ? line.split(delim) : line.trim().split(/\s+/);
  return parts.map((s) => s.trim().replace(/^"(.*)"$/, "$1"));
}

export function parseNetwork(text: string): Parsed {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) throw new Error("The file is empty.");
  const first = lines[0];
  const delim = first.includes("\t") ? "\t" : first.includes(",") ? "," : first.includes(";") ? ";" : null;
  const head = split(first.replace(/^#\s*/, ""), delim).map((s) => s.toLowerCase());
  let ia = -1, ib = -1, is = -1, format = "edge list", start = 0;
  for (const [x, y, label] of NAME_PAIRS) {
    if (head.includes(x) && head.includes(y)) { ia = head.indexOf(x); ib = head.indexOf(y); format = label; start = 1; break; }
  }
  if (ia === -1) {
    ia = 0; ib = 1;
    if (first.startsWith("#")) start = 1;
  }
  if (start === 1) for (const s of SCORE_NAMES) if (head.includes(s)) { is = head.indexOf(s); break; }
  const probe = split(lines[Math.min(start, lines.length - 1)], delim);
  if (probe.length < 2) throw new Error("Each line needs two names (one interaction per line).");
  if (is === -1 && start === 0 && probe.length === 3 && isFinite(Number(probe[2]))) is = 2;

  const edges: ParsedEdge[] = [];
  let skipped = 0, lo = Infinity, hi = -Infinity;
  for (let k = start; k < lines.length; k++) {
    if (lines[k].startsWith("#")) continue;
    const c = split(lines[k], delim);
    const a = c[ia], b = c[ib];
    if (!a || !b) { skipped++; continue; }
    let score: number | null = null;
    if (is !== -1) {
      const v = Number(c[is]);
      if (!isFinite(v)) { skipped++; continue; }
      score = v; if (v < lo) lo = v; if (v > hi) hi = v;
    }
    edges.push({ a, b, score });
  }
  if (edges.length === 0) throw new Error("No interactions were found in the file.");
  const hasScore = is !== -1;
  if (hasScore && hi > 1) {            // STRING files that use 0-1000
    for (const e of edges) e.score = e.score! / 1000;
    lo /= 1000; hi /= 1000;
  }
  return { edges, format, hasScore, scoreRange: hasScore ? [lo, hi] : null, skipped };
}
