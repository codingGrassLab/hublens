// Starts Python (Pyodide) off the main thread and answers scoring requests.
import { PYODIDE_BASE, install, type Column, type Engine, type Pyodide } from "./engine";
import type { Edge } from "./core/graph";

type Ask =
  | { id: number; kind: "score"; n: number; edges: Edge[]; methods: string[] }
  | { id: number; kind: "cograph"; n: number; text: string; methods: string[] }
  | { id: number; kind: "consensus"; ranks: Record<string, Column>; top: number };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

const engine: Promise<Engine> = (async () => {
  const mod = (await import(/* @vite-ignore */ `${PYODIDE_BASE}pyodide.mjs`)) as { loadPyodide(o: { indexURL: string }): Promise<Pyodide> };
  return install(await mod.loadPyodide({ indexURL: PYODIDE_BASE }));
})();
engine.then((e) => post({ ready: true, networkx: e.networkx }), (e) => post({ ready: false, error: e instanceof Error ? e.message : String(e) }));

self.onmessage = async (ev: MessageEvent<Ask>) => {
  const ask = ev.data;
  try {
    const e = await engine;
    const result = ask.kind === "score" ? await e.score(ask.n, ask.edges, ask.methods)
      : ask.kind === "cograph" ? e.fromCograph(ask.n, ask.text, ask.methods)
      : e.consensus(ask.ranks, ask.top);
    post({ id: ask.id, result });
  } catch (e) {
    post({ id: ask.id, error: e instanceof Error ? e.message : String(e) });
  }
};
