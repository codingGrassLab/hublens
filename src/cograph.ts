// Runs the R package cograph in the browser (webR) with the same R file the Python package
// uses (python/hublens/cograph_scores.R). R is started only when a cograph method is asked for.
import rSource from "../python/hublens/cograph_scores.R?raw";
import type { Edge } from "./core/graph";

export const WEBR_VERSION = "0.6.1";
const WEBR_URL = `https://webr.r-wasm.org/v${WEBR_VERSION}/webr.mjs`;
/** Where the browser build of cograph and its dependencies come from. */
const R_REPOS = ["https://cran.r-universe.dev", "https://repo.r-wasm.org"];

interface WebR {
  init(): Promise<void>;
  evalRVoid(code: string): Promise<void>;
  evalRString(code: string): Promise<string>;
  objs: { globalEnv: { bind(name: string, value: unknown): Promise<void> } };
}

let started: Promise<WebR> | null = null;
let ready = false;
export const cographStarted = () => ready;
/** Begins downloading R and cograph in the background so the first score comes sooner. */
export const warmUp = () => { void start().catch(() => {}); };

function start(): Promise<WebR> {
  started ??= (async () => {
    const mod = (await import(/* @vite-ignore */ WEBR_URL)) as { WebR: new () => WebR };
    const r = new mod.WebR();
    await r.init();
    await r.evalRVoid(`webr::install("cograph", repos = c(${R_REPOS.map((u) => `"${u}"`).join(", ")}), quiet = TRUE)`);
    await r.evalRVoid(rSource);
    ready = true;
    return r;
  })();
  started.catch(() => { started = null; });
  return started;
}

/** The text cograph_scores.R returns: "cograph <version>" then one "<measure>;v1,v2,..." line each. */
export async function cographText(n: number, edges: Edge[], measures: string[]): Promise<string> {
  const r = await start();
  await r.objs.globalEnv.bind("hl_from", edges.map((e) => e[0] + 1));
  await r.objs.globalEnv.bind("hl_to", edges.map((e) => e[1] + 1));
  await r.objs.globalEnv.bind("hl_measures", measures);
  return r.evalRString(`hublens_cograph(${n}L, as.integer(hl_from), as.integer(hl_to), as.character(hl_measures))`);
}
