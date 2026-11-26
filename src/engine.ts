// Runs the HubLens Python package (python/hublens/core.py) inside Pyodide. The website and the
// tests both go through this file, so the browser computes with the very same Python source
// that the package ships. NetworkX methods are scored here; cograph methods are scored by R
// (src/cograph.ts) and come back here to be ranked by the same Python.
import coreSource from "../python/hublens/core.py?raw";
import methodsSource from "../python/hublens/methods.json?raw";
import type { Edge } from "./core/graph";

export const PYODIDE_VERSION = "314.0.8";
export const PYODIDE_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

export interface MethodInfo { id: string; name: string; engine: "networkx" | "hublens" | "cograph"; measure?: string; call: string; scipy: boolean; about: string }
export const METHOD_INFO = JSON.parse(methodsSource) as MethodInfo[];
export const METHODS = METHOD_INFO.map((m) => m.id);
export const methodInfo = (id: string) => METHOD_INFO.find((m) => m.id === id)!;

export type Column = number[] | null;
export interface Scored { values: Record<string, Column>; ranks: Record<string, Column>; cograph?: string }
export interface Consensus { order: number[]; votes: number[]; mean_rank: number[]; common: number[] }

/** The part of the Pyodide interface used here. */
export interface Pyodide {
  loadPackage(names: string | string[]): Promise<unknown>;
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: string): void };
  runPython(code: string): unknown;
  pyimport(name: string): {
    score_json(n: number, edges: string, methods: string): string;
    cograph_text_json(n: number, text: string, methods: string): string;
    consensus_json(ranks: string, top: number): string;
  };
}

export interface Engine {
  networkx: string;
  /** Methods that run in Python (NetworkX calls and the four written in core.py). */
  score(n: number, edges: Edge[], methods: string[]): Promise<Scored>;
  /** Turns the text returned by cograph_scores.R into scores and ranks. */
  fromCograph(n: number, text: string, methods: string[]): Scored;
  consensus(ranks: Record<string, Column>, top: number): Consensus;
}

export async function install(py: Pyodide): Promise<Engine> {
  // NetworkX is taken as a plain wheel: asking for it by name would also download matplotlib.
  const lock = (await (await fetch(`${PYODIDE_BASE}pyodide-lock.json`)).json()) as { packages: Record<string, { file_name: string }> };
  await py.loadPackage(["numpy", PYODIDE_BASE + lock.packages.networkx.file_name]);
  py.FS.mkdirTree("/home/pyodide/hublens");
  py.FS.writeFile("/home/pyodide/hublens/__init__.py", "");
  py.FS.writeFile("/home/pyodide/hublens/core.py", coreSource);
  py.FS.writeFile("/home/pyodide/hublens/methods.json", methodsSource);
  py.runPython("import sys, warnings\nwarnings.simplefilter('ignore')\nif '/home/pyodide' not in sys.path: sys.path.insert(0, '/home/pyodide')");
  const core = py.pyimport("hublens.core");
  const networkx = String(py.runPython("import networkx; networkx.__version__"));
  let scipy = false;
  return {
    networkx,
    async score(n, edges, methods) {
      if (methods.some((m) => methodInfo(m).engine === "cograph")) throw new Error("not a Python-side method");
      if (!scipy && methods.some((m) => methodInfo(m).scipy)) { await py.loadPackage("scipy"); scipy = true; }
      return JSON.parse(core.score_json(n, JSON.stringify(edges), JSON.stringify(methods))) as Scored;
    },
    fromCograph(n, text, methods) { return JSON.parse(core.cograph_text_json(n, text, JSON.stringify(methods))) as Scored; },
    consensus(ranks, top) { return JSON.parse(core.consensus_json(JSON.stringify(ranks), top)) as Consensus; },
  };
}
