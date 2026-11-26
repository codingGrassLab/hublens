// The website computes with python/hublens/core.py running in Pyodide. These tests start the
// same Pyodide build in Node, run the same file, and compare with what ordinary Python and R
// wrote to fixtures/example_expected.json (python python/make_fixtures.py). That the browser's R
// gives the same cograph text is checked in the browser (see README).
import { readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";
import { beforeAll, describe, expect, it } from "vitest";
import { METHODS, METHOD_INFO, PYODIDE_VERSION, install, type Engine, type Pyodide } from "../src/engine";
import { cleanEdges } from "../src/core/graph";
import { parseNetwork } from "../src/core/parse";

const fx = JSON.parse(readFileSync(new URL("../fixtures/example_expected.json", import.meta.url), "utf8")) as {
  networkx: string; cograph: string; cograph_text: string; nodes: string[]; edges: Array<[number, number]>; methods: string[];
  values: Record<string, number[]>; ranks: Record<string, number[]>; consensus: { order: number[]; votes: number[]; mean_rank: number[] };
};
const example = readFileSync(new URL("../public/example/string_interactions.tsv", import.meta.url), "utf8");
const NX = METHOD_INFO.filter((m) => m.engine !== "cograph").map((m) => m.id);
const CG = METHOD_INFO.filter((m) => m.engine === "cograph").map((m) => m.id);
const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

let engine: Engine;
beforeAll(async () => {
  const py = await loadPyodide();
  expect(py.version).toBe(PYODIDE_VERSION);
  engine = await install(py as unknown as Pyodide);
}, 300000);

describe("website engine = Python package", () => {
  it("offers the same methods: 13 in Python, 5 from cograph", () => {
    expect(METHODS).toEqual(fx.methods);
    expect([NX.length, CG.length]).toEqual([13, 5]);
  });

  it("reads the example file into the same network", () => {
    const g = cleanEdges(parseNetwork(example).edges.map((e) => [e.a, e.b] as [string, string]));
    expect(g.nodes).toEqual(fx.nodes);
    expect(g.edges).toEqual(fx.edges);                   // same genes, same interactions, same order as Python
  });

  it("gives the same scores, ranks and consensus as Python and R on this computer", async () => {
    const g = cleanEdges(parseNetwork(example).edges.map((e) => [e.a, e.b] as [string, string]));
    const s = await engine.score(g.nodes.length, g.edges, NX);
    const r = engine.fromCograph(g.nodes.length, fx.cograph_text, CG);
    expect(r.cograph).toBe(fx.cograph);
    Object.assign(s.values, r.values); Object.assign(s.ranks, r.ranks);
    for (const m of METHODS) {
      const got = s.values[m]!, want = fx.values[m];
      expect(got.length, m).toBe(want.length);
      for (let v = 0; v < want.length; v++) if (!close(got[v], want[v], 1e-6)) throw new Error(`${m} ${fx.nodes[v]}: ${got[v]} vs ${want[v]}`);
      expect(s.ranks[m], `${m} ranks`).toEqual(fx.ranks[m]);
    }
    const c = engine.consensus(Object.fromEntries(METHODS.map((m) => [m, s.ranks[m]])), 10);
    expect(c.order).toEqual(fx.consensus.order);
    expect(c.votes).toEqual(fx.consensus.votes);
    expect(c.common).toEqual(c.order.filter((v) => c.votes[v] === METHODS.length));
    console.log(`Pyodide NetworkX ${engine.networkx}, fixture NetworkX ${fx.networkx}, cograph ${fx.cograph}`);
  }, 300000);

  it("refuses to score a cograph method with NetworkX", async () => {
    await expect(engine.score(3, [[0, 1], [1, 2]], ["MCC"])).rejects.toThrow();
  });

  it("marks a method cograph could not calculate", () => {
    const r = engine.fromCograph(2, "cograph 2.7.17\nmcc;NA\nlac;1,0", ["MCC", "LAC"]);
    expect(r.values.MCC).toBeNull();
    expect(r.ranks.LAC).toEqual([1, 2]);
  });
});

describe("file reading", () => {
  it("reads the STRING export", () => {
    const p = parseNetwork(example);
    expect(p.format).toBe("STRING export");
    expect(p.hasScore).toBe(true);
  });
  it("reads the STRING API table", () => {
    const p = parseNetwork(readFileSync(new URL("../fixtures/string_api_raw.tsv", import.meta.url), "utf8"));
    expect(p.format).toBe("STRING API table");
    expect(p.edges[0]).toEqual({ a: "MCM5", b: "TPX2", score: 0.404 });
  });
  it("reads plain edge lists", () => {
    expect(parseNetwork("A B\nB C\n").edges).toEqual([{ a: "A", b: "B", score: null }, { a: "B", b: "C", score: null }]);
    expect(parseNetwork("A,B\r\nB,C\r\n").edges.length).toBe(2);
    expect(parseNetwork("source\ttarget\nA\tB\n").edges).toEqual([{ a: "A", b: "B", score: null }]);
  });
  it("rejects empty or one-column files", () => {
    expect(() => parseNetwork("")).toThrow();
    expect(() => parseNetwork("A\nB\n")).toThrow();
  });
  it("cleans edges", () => {
    expect(cleanEdges([["B", "A"], ["A", "B"], ["A", "A"], ["C", "A"]])).toEqual({ nodes: ["A", "B", "C"], edges: [[0, 1], [0, 2]] });
  });
  it("gives the same network however the rows are arranged", () => {
    const rows = parseNetwork(example).edges.map((e) => [e.a, e.b] as [string, string]);
    const base = cleanEdges(rows);
    let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let round = 0; round < 3; round++) {
      const mixed = rows.map(([a, b]) => (rnd() < 0.5 ? [b, a] : [a, b]) as [string, string]);
      for (let i = mixed.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [mixed[i], mixed[j]] = [mixed[j], mixed[i]]; }
      expect(cleanEdges(mixed)).toEqual(base);
    }
    expect(base.nodes).toEqual([...base.nodes].sort());
  });
});
