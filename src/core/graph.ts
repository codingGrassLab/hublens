// Turns gene-name pairs into numbered genes and unique undirected edges. No scoring happens here.
//
// The result is put in a canonical order: genes A to Z, each interaction with its lower-numbered
// gene first, interactions sorted. The same network therefore gives the same numbers however the
// rows of the file are arranged. (BottleNeck, DMNC and EPC would otherwise depend on the row order.)
// python/hublens/core.py build_graph does the same; plain code-unit comparison keeps the two equal.
export type Edge = [number, number];

export function cleanEdges(pairs: Iterable<[string, string]>): { nodes: string[]; edges: Edge[] } {
  const kept: Array<[string, string]> = [], names = new Set<string>();
  for (const [a, b] of pairs) {
    if (a === b) continue;
    kept.push([a, b]); names.add(a); names.add(b);
  }
  const nodes = [...names].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const index = new Map(nodes.map((n, i) => [n, i]));
  const seen = new Set<number>(), edges: Edge[] = [];
  for (const [a, b] of kept) {
    const i = index.get(a)!, j = index.get(b)!, lo = Math.min(i, j), hi = Math.max(i, j), key = lo * nodes.length + hi;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push([lo, hi]);
  }
  edges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return { nodes, edges };
}
