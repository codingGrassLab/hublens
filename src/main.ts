// Page logic: upload a file, show the hub genes of one method, then (on request) a consensus.
// All scoring, ranking and consensus is done by the Python package running in the worker.
// A method is scored only when it is asked for; results are kept until another file is loaded.
import { cleanEdges, type Edge } from "./core/graph";
import { parseNetwork } from "./core/parse";
import { cographStarted, cographText } from "./cograph";
import { METHODS, METHOD_INFO, methodInfo, type Column, type Consensus, type Scored } from "./engine";
import { build as buildImage, openImageDialog, setUpImageDialog } from "./imagedialog";
import { NetworkView, hubColour } from "./network";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const info = methodInfo;

const S = {
  file: "", nodes: [] as string[], edges: [] as Edge[],
  values: {} as Record<string, Column>,
  ranks: {} as Record<string, Column>,
  /** methods of the consensus now on screen */
  used: [] as string[],
  ready: false, networkx: "", cograph: "", job: 0,
};
const net1 = new NetworkView($<HTMLCanvasElement>("net1"));
const net2 = new NetworkView($<HTMLCanvasElement>("net2"));
const net3 = new NetworkView($<HTMLCanvasElement>("net3"));

// ---------- the Python worker ----------
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const waiting = new Map<number, { ok: (r: unknown) => void; fail: (e: Error) => void }>();
let engineError = "";
worker.onmessage = (ev) => {
  const d = ev.data as { ready?: boolean; networkx?: string; id?: number; result?: unknown; error?: string };
  if (d.ready !== undefined) {
    S.ready = d.ready; S.networkx = d.networkx ?? ""; engineError = d.error ?? "";
    return;
  }
  const w = waiting.get(d.id!);
  waiting.delete(d.id!);
  if (d.error) w?.fail(new Error(d.error)); else w?.ok(d.result);
};
function ask<T>(msg: Record<string, unknown>): Promise<T> {
  const id = ++S.job;
  return new Promise<T>((ok, fail) => { waiting.set(id, { ok: ok as (r: unknown) => void, fail }); worker.postMessage({ id, ...msg }); });
}
function busyText(what: string, methods: string[]): string {
  if (engineError) return `Python could not start: ${engineError}`;
  const missing = methods.filter((m) => !(m in S.values));
  if (missing.some((m) => info(m).engine === "cograph") && !cographStarted()) return `Starting R and cograph, then calculating ${what}. The first time takes about half a minute…`;
  return S.ready ? `Calculating ${what}…` : `Starting Python and NetworkX, then calculating ${what}. The first time takes a few seconds…`;
}

/** Scores the methods that have not been scored yet for this network. */
async function need(methods: string[]): Promise<void> {
  const missing = methods.filter((m) => !(m in S.values));
  if (!missing.length) return;
  const nodes = S.nodes;
  const n = nodes.length, edges = S.edges;
  const py = missing.filter((m) => info(m).engine !== "cograph"), r = missing.filter((m) => info(m).engine === "cograph");
  const parts: Scored[] = [];
  if (py.length) parts.push(await ask<Scored>({ kind: "score", n, edges, methods: py }));      // NetworkX, in Python
  if (r.length) {
    const text = await cographText(n, edges, r.map((m) => info(m).measure!));                  // cograph, in R
    const res = await ask<Scored>({ kind: "cograph", n, text, methods: r });                     // ranked by the same Python
    if (res.cograph) S.cograph = res.cograph;
    parts.push(res);
  }
  if (nodes !== S.nodes) throw new Error("stale");
  for (const res of parts) for (const m of Object.keys(res.values)) { S.values[m] = res.values[m] ?? null; S.ranks[m] = res.ranks[m] ?? null; }
}

const topN = () => Math.min(Number($<HTMLSelectElement>("top").value), S.nodes.length);
const method = () => $<HTMLSelectElement>("method").value;
const scoreText = (x: number) => (Math.abs(x) >= 1e15 ? x.toExponential(4) : Number.isInteger(x) ? x.toLocaleString("en-US") : Number(x.toPrecision(5)).toString());
/** Says so when the top N cuts through a group of genes that share a rank. */
function tieNote(r: number[], hubs: number[]): string {
  if (!hubs.length || hubs.length >= r.length) return "";
  const last = r[hubs[hubs.length - 1]], same = r.filter((x) => x === last).length, shown = hubs.filter((v) => r[v] === last).length;
  return same > shown ? `${same} genes share rank ${last} in this method; ${shown} of them ${shown === 1 ? "is" : "are"} shown, in A to Z order.` : "";
}

function show(view: NetworkView, hubs: number[]) {
  const pos = new Map(hubs.map((v, i) => [v, i]));
  const all = $<HTMLSelectElement>("show").value === "all";
  const ids = all ? S.nodes.map((_, v) => v) : hubs;
  view.setData(ids.map((v) => ({ id: v, label: S.nodes[v], hub: pos.get(v) ?? -1 })), S.edges, hubs.length);
}

function link(view: NetworkView, table: HTMLElement) {
  const rows = () => table.querySelectorAll<HTMLTableRowElement>("tbody tr");
  view.onHover = (id) => rows().forEach((r) => r.classList.toggle("on", Number(r.dataset.id) === id));
  table.onmouseover = (e) => { const r = (e.target as HTMLElement).closest<HTMLTableRowElement>("tbody tr"); view.setFocus(r ? Number(r.dataset.id) : null); };
  table.onmouseleave = () => view.setFocus(null);
}
const fail = (note: HTMLElement, e: unknown) => { if ((e as Error).message !== "stale") { note.textContent = `Something went wrong: ${(e as Error).message}`; note.hidden = false; } };

// ---------- one method ----------
let hubs1: number[] = [];
async function renderSingle() {
  const m = method(), note = $("note1");
  note.hidden = true;
  if (!(m in S.values)) { note.textContent = busyText(info(m).name, [m]); note.hidden = false; }
  try { await need([m]); } catch (e) { fail(note, e); return; }
  if (m !== method()) return;
  const r = S.ranks[m], val = S.values[m];
  if (!r || !val) {
    note.textContent = `${info(m).name} could not be calculated for this network. Choose another method.`; note.hidden = false;
    hubs1 = []; net1.setData([], [], 0); $("table1").innerHTML = ""; $("ramp1").textContent = "";
    return;
  }
  hubs1 = r.map((_, v) => v).sort((a, b) => r[a] - r[b] || a - b).slice(0, topN());
  note.textContent = tieNote(r, hubs1); note.hidden = !note.textContent;
  show(net1, hubs1);
  $("ramp1").textContent = `Rank 1 to ${hubs1.length} by ${info(m).name}`;
  $("table1").innerHTML = `<thead><tr><th class="num">Rank</th><th>Gene</th><th class="num">${m}</th></tr></thead><tbody>` +
    hubs1.map((v, i) => `<tr data-id="${v}"><td class="num">${r[v]}</td><td class="gene"><span class="dot" style="background:${hubColour(i, hubs1.length)}"></span>${esc(S.nodes[v])}</td><td class="num">${scoreText(val[v])}</td></tr>`).join("") + "</tbody>";
}

// ---------- consensus ----------
function consensusTable(list: number[], c: Consensus, k: number): string {
  return `<thead><tr><th class="num">Rank</th><th>Gene</th><th class="num">Votes</th><th class="num">Mean rank</th></tr></thead><tbody>` +
    list.map((v, i) => `<tr data-id="${v}"><td class="num">${i + 1}</td><td class="gene"><span class="dot" style="background:${hubColour(i, list.length)}"></span>${esc(S.nodes[v])}</td><td class="num">${c.votes[v]} of ${k}</td><td class="num">${c.mean_rank[v].toFixed(1)}</td></tr>`).join("") + "</tbody>";
}
let hubs2: number[] = [], hubs3: number[] = [], cons: Consensus | null = null;
async function renderConsensus() {
  if (!S.used.length) return;
  const used = S.used, top = topN(), nodes = S.nodes;
  const c = await ask<Consensus>({ kind: "consensus", ranks: Object.fromEntries(used.map((m) => [m, S.ranks[m]])), top });
  if (nodes !== S.nodes || used !== S.used || top !== topN()) return;
  cons = c;
  hubs2 = c.order.slice(0, top);
  hubs3 = c.common;
  $("consensusOut").hidden = false;
  show(net2, hubs2);
  $("ramp2").textContent = `Rank 1 to ${hubs2.length} by consensus of ${used.length} methods`;
  // genes in the top N of every chosen method: their own picture and table
  $("commonTitle").textContent = `Genes in the top ${top} of every chosen method`;
  $("commonInfo").textContent = hubs3.length
    ? `${hubs3.length} ${hubs3.length === 1 ? "gene is" : "genes are"} in the top ${top} of all ${used.length} chosen methods, ordered by mean rank.`
    : `No gene is in the top ${top} of all ${used.length} chosen methods. Try a larger number in Top, or fewer methods.`;
  $("commonOut").hidden = !hubs3.length;
  for (const id of ["csv4", "img3"]) $<HTMLButtonElement>(id).disabled = !hubs3.length;
  if (hubs3.length) {
    show(net3, hubs3);
    $("ramp3").textContent = `${hubs3.length} ${hubs3.length === 1 ? "gene" : "genes"} in the top ${top} of all ${used.length} methods`;
    $("table3").innerHTML = consensusTable(hubs3, c, used.length);
  }
  $("table2").innerHTML = `<thead><tr><th class="num">Rank</th><th>Gene</th><th class="num">Votes</th><th class="num">Mean rank</th></tr></thead><tbody>` +
    hubs2.map((v, i) => `<tr data-id="${v}"><td class="num">${i + 1}</td><td class="gene"><span class="dot" style="background:${hubColour(i, hubs2.length)}"></span>${esc(S.nodes[v])}</td><td class="num">${c.votes[v]} of ${used.length}</td><td class="num">${c.mean_rank[v].toFixed(1)}</td></tr>`).join("") + "</tbody>";
}

async function runConsensus() {
  const picked = METHODS.filter((m) => $<HTMLInputElement>(`c_${m}`).checked), note = $("note2"), btn = $<HTMLButtonElement>("runConsensus");
  if (picked.length < 2) { note.textContent = "Choose at least two methods."; note.hidden = false; return; }
  const todo = picked.filter((m) => !(m in S.values)).length;
  note.textContent = todo ? busyText(`${todo} ${todo === 1 ? "method" : "methods"}`, picked) : ""; note.hidden = !todo;
  btn.disabled = true;
  try { await need(picked); } catch (e) { fail(note, e); return; } finally { btn.disabled = false; }
  const left = picked.filter((m) => !S.ranks[m]);
  S.used = picked.filter((m) => S.ranks[m]);
  note.textContent = left.length ? `Left out, because ${left.length === 1 ? "it" : "they"} could not be calculated for this network: ${left.join(", ")}.` : ""; note.hidden = !left.length;
  if (S.used.length < 2) { note.textContent = "Choose at least two methods that can be calculated for this network."; note.hidden = false; S.used = []; $("consensusOut").hidden = true; return; }
  try { await renderConsensus(); } catch (e) { fail(note, e); return; }
  $("consensusOut").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ---------- downloads ----------
function save(name: string, data: string | Blob) {
  const a = document.createElement("a");
  a.href = typeof data === "string" ? data : URL.createObjectURL(data); a.download = name; a.click();
  if (typeof data !== "string") setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const cell = (s: string | number) => { const t = String(s); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const lines = (rows: Array<Array<string | number>>) => rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
const stem = () => S.file.replace(/\.[^.]+$/, "") || "network";

function csvSingle(): string {
  const m = method(), r = S.ranks[m]!, val = S.values[m]!;
  return lines([["Rank", "Gene", m], ...hubs1.map((v) => [r[v], S.nodes[v], val[v]])]);
}
/** Each chosen method's top N side by side, and the genes common to all of them. */
function csvEach(): string {
  const top = topN();
  const lists = S.used.map((m) => {
    const r = S.ranks[m]!;
    return r.map((_, v) => v).filter((v) => r[v] <= top).sort((a, b) => r[a] - r[b] || a - b).map((v) => S.nodes[v]);
  });
  const common = cons ? cons.common.map((v) => S.nodes[v]) : [];
  const rows = Math.max(common.length, ...lists.map((l) => l.length));
  const out: Array<Array<string | number>> = [["Row", ...S.used.map((m) => `${m} top ${top}`), `In the top ${top} of all ${S.used.length}`]];
  for (let i = 0; i < rows; i++) out.push([i + 1, ...lists.map((l) => l[i] ?? ""), common[i] ?? ""]);
  return lines(out);
}
function csvConsensus(list: number[] = hubs2): string {
  const head = ["Rank", "Gene", "Votes", "Methods", "Mean rank", ...S.used.map((m) => `${m} rank`)];
  return lines([head, ...list.map((v, i) => [i + 1, S.nodes[v], cons!.votes[v], S.used.length, cons!.mean_rank[v].toFixed(3), ...S.used.map((m) => S.ranks[m]![v])])]);
}

// ---------- file ----------
function loadText(name: string, text: string) {
  const err = $("error");
  err.hidden = true;
  let g: { nodes: string[]; edges: Edge[] };
  try {
    const p = parseNetwork(text);
    g = cleanEdges(p.edges.map((e) => [e.a, e.b] as [string, string]));
    if (g.edges.length === 0) throw new Error("No interactions were found in the file.");
  } catch (e) { err.textContent = (e as Error).message; err.hidden = false; return; }
  Object.assign(S, { file: name, nodes: g.nodes, edges: g.edges, values: {}, ranks: {}, used: [] });
  hubs2 = []; hubs3 = []; cons = null;
  $("landing").hidden = true; $("work").hidden = false; $("newFile").hidden = false;
  $("consensusOut").hidden = true; $("picker").hidden = true; $("openConsensus").hidden = false; $("note2").hidden = true;
  $("fileInfo").innerHTML = `<b>${esc(name)}</b> · ${g.nodes.length.toLocaleString("en-US")} genes · ${g.edges.length.toLocaleString("en-US")} interactions`;
  window.scrollTo(0, 0);
  void renderSingle();
}
async function loadFile(f: File) { loadText(f.name, await f.text()); }

// ---------- wiring ----------
$("method").innerHTML = METHOD_INFO.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
$("top").innerHTML = [5, 10, 15, 20, 30, 50].map((n) => `<option${n === 10 ? " selected" : ""}>${n}</option>`).join("");
$("checks").innerHTML = METHOD_INFO.map((m) => `<label title="${esc(m.about)}"><input type="checkbox" id="c_${m.id}" />${esc(m.name)}</label>`).join("");
link(net1, $("table1")); link(net2, $("table2")); link(net3, $("table3"));

$("method").onchange = () => void renderSingle();
$("top").onchange = () => { void renderSingle(); void renderConsensus(); };
$("show").onchange = () => { if (hubs1.length) show(net1, hubs1); if (hubs2.length) show(net2, hubs2); if (hubs3.length) show(net3, hubs3); };
$("openConsensus").onclick = () => {
  $("picker").hidden = false; $("openConsensus").hidden = true;
  for (const m of METHODS) $<HTMLInputElement>(`c_${m}`).checked = m === method();
};
$("checkAll").onclick = () => METHODS.forEach((m) => { $<HTMLInputElement>(`c_${m}`).checked = true; });
$("checkNone").onclick = () => METHODS.forEach((m) => { $<HTMLInputElement>(`c_${m}`).checked = false; });
$("runConsensus").onclick = () => void runConsensus();

$("csv1").onclick = () => { if (hubs1.length) save(`${stem()}_${method()}_top${hubs1.length}.csv`, new Blob([csvSingle()], { type: "text/csv" })); };
setUpImageDialog();
$("img1").onclick = () => { if (hubs1.length) openImageDialog(net1, `${stem()}_${method()}_top${hubs1.length}`); };
$("csv2").onclick = () => { if (hubs2.length) save(`${stem()}_consensus_top${hubs2.length}.csv`, new Blob([csvConsensus(hubs2)], { type: "text/csv" })); };
$("img2").onclick = () => { if (hubs2.length) openImageDialog(net2, `${stem()}_consensus_top${hubs2.length}`); };
$("csv4").onclick = () => { if (hubs3.length) save(`${stem()}_common_top${topN()}.csv`, new Blob([csvConsensus(hubs3)], { type: "text/csv" })); };
$("csv3").onclick = () => { if (S.used.length) save(`${stem()}_each_method_top${topN()}.csv`, new Blob([csvEach()], { type: "text/csv" })); };
$("img3").onclick = () => { if (hubs3.length) openImageDialog(net3, `${stem()}_common_top${topN()}`); };

const input = $<HTMLInputElement>("file"), drop = $("drop");
input.onchange = () => { if (input.files?.[0]) void loadFile(input.files[0]); input.value = ""; };
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer?.files[0]; if (f) void loadFile(f); });
$("example").onclick = async () => {
  const res = await fetch(`${import.meta.env.BASE_URL}example/string_interactions.tsv`);
  loadText("string_interactions.tsv", await res.text());
};
$("newFile").onclick = () => { $("work").hidden = true; $("landing").hidden = false; $("newFile").hidden = true; $("error").hidden = true; window.scrollTo(0, 0); };

if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__hublens = { S, net1, net2, net3, loadText, csvSingle, csvConsensus, csvEach, buildImage };
