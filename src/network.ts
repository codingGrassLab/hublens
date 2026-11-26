// Network picture on a canvas. The layout is worked out once (d3-force, run to rest), then drawn
// still: hub genes are coloured by rank, the rest stay small and grey. PNG and SVG export.
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";

export interface VNode { id: number; label: string; x: number; y: number; vx?: number; vy?: number;
  /** position among the hub genes (0 = best), -1 when not a hub gene */ hub: number }
interface VLink { source: VNode; target: VNode }

const RAMP = [[199, 58, 7], [237, 139, 44], [247, 217, 160]];
const NAVY = "21,38,90";
const FONT = `"Anek Latin", "Segoe UI", system-ui, sans-serif`;

function mix(pos: number, total: number): number[] {
  const t = total <= 1 ? 0 : pos / (total - 1);
  const a = t < 0.5 ? RAMP[0] : RAMP[1], b = t < 0.5 ? RAMP[1] : RAMP[2], u = t < 0.5 ? t * 2 : t * 2 - 1;
  return a.map((x, i) => Math.round(x + (b[i] - x) * u));
}
export function hubColour(pos: number, total: number): string { return `rgb(${mix(pos, total).join(",")})`; }
/** Text colour that stays readable on the hub colour. */
export function inkOn(pos: number, total: number): string {
  const [r, g, b] = mix(pos, total);
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#15265a" : "#ffffff";
}

export class NetworkView {
  nodes: VNode[] = [];
  onHover: (id: number | null) => void = () => {};
  private links: VLink[] = [];
  private hubTotal = 0;
  private ctx: CanvasRenderingContext2D;
  private nbr = new Map<number, Set<number>>();
  private k = 1; private ox = 0; private oy = 0;
  private w = 0; private h = 0; private dpr = 1;
  private hover: number | null = null;
  private outside: number | null = null;
  private raf = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.bind();
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = r.width; this.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr); this.canvas.height = Math.round(r.height * this.dpr);
    this.fit();
  }

  setData(nodes: Array<{ id: number; label: string; hub: number }>, edges: Array<[number, number]>, hubTotal: number) {
    this.hubTotal = hubTotal;
    this.nodes = nodes.map((n, i) => {
      const a = i * 2.399963, r = 16 * Math.sqrt(i + 1);
      return { ...n, x: Math.cos(a) * r, y: Math.sin(a) * r };
    });
    const byId = new Map(this.nodes.map((n) => [n.id, n]));
    this.links = edges.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => ({ source: byId.get(a)!, target: byId.get(b)! }));
    this.nbr = new Map(this.nodes.map((n) => [n.id, new Set<number>()]));
    for (const l of this.links) { this.nbr.get(l.source.id)!.add(l.target.id); this.nbr.get(l.target.id)!.add(l.source.id); }
    this.hover = null; this.outside = null;
    const n = this.nodes.length, deg = (v: VNode) => Math.max(1, this.nbr.get(v.id)!.size);
    const sim = forceSimulation<VNode, VLink>(this.nodes)
      .force("link", forceLink<VNode, VLink>(this.links).distance((l) => (l.source.hub >= 0 && l.target.hub >= 0 ? 120 : 60)).strength((l) => 0.8 / Math.min(deg(l.source), deg(l.target))))
      .force("charge", forceManyBody<VNode>().strength((d) => (d.hub >= 0 ? -900 : -170)).distanceMax(900))
      .force("collide", forceCollide<VNode>().radius((d) => this.radius(d) + (d.hub >= 0 ? 12 : 4)))
      .force("x", forceX<VNode>(0).strength(0.06)).force("y", forceY<VNode>(0).strength(0.085))
      .stop();
    sim.tick(n > 1500 ? 80 : n > 500 ? 150 : 300);
    this.fit();
  }

  /** Highlight a gene from outside the picture (a table row). */
  setFocus(id: number | null) { if (id !== this.outside) { this.outside = id; this.request(); } }

  radius(n: VNode): number {
    if (n.hub < 0) return 4.5;
    return 27 - 7 * (this.hubTotal <= 1 ? 0 : n.hub / (this.hubTotal - 1));
  }

  /** Zoom and offset that fit every node into a w x h area. */
  private fitFor(w: number, h: number): { w: number; h: number; k: number; ox: number; oy: number } {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const n of this.nodes) { const r = this.radius(n); x0 = Math.min(x0, n.x - r); x1 = Math.max(x1, n.x + r); y0 = Math.min(y0, n.y - r); y1 = Math.max(y1, n.y + r); }
    if (!this.nodes.length) return { w, h, k: 1, ox: w / 2, oy: h / 2 };
    const pad = 28;
    const k = Math.max(0.03, Math.min(1.25, (w - pad * 2) / Math.max(40, x1 - x0), (h - pad * 2) / Math.max(40, y1 - y0)));
    return { w, h, k, ox: w / 2 - ((x0 + x1) / 2) * k, oy: h / 2 - ((y0 + y1) / 2) * k };
  }

  private fit() {
    if (!this.nodes.length || !this.w) { this.request(); return; }
    const f = this.fitFor(this.w, this.h);
    this.k = f.k; this.ox = f.ox; this.oy = f.oy;
    this.request();
  }

  /** Width divided by height of the picture on screen. */
  get aspect(): number { return this.w && this.h ? this.w / this.h : 1.4; }

  private request() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); }); }

  private labelSize(n: VNode): number { return Math.min(12.5, (this.radius(n) * 2 - 6) / Math.max(1, n.label.length) / 0.6); }

  draw(target?: { ctx: CanvasRenderingContext2D; scale: number; view: { w: number; h: number; k: number; ox: number; oy: number }; transparent: boolean }) {
    const ctx = target?.ctx ?? this.ctx, scale = target?.scale ?? this.dpr;
    const V = target?.view ?? { w: this.w, h: this.h, k: this.k, ox: this.ox, oy: this.oy };
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (target?.transparent) ctx.clearRect(0, 0, V.w, V.h);
    else { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, V.w, V.h); }
    if (!this.nodes.length) return;
    ctx.translate(V.ox, V.oy); ctx.scale(V.k, V.k);
    const focus = target ? null : this.hover ?? this.outside, near = focus !== null ? this.nbr.get(focus) : undefined;
    const lit = (id: number) => focus === null || id === focus || !!near?.has(id);
    const thin = Math.max(1, 0.85 / V.k);
    const faint = Math.max(0.05, Math.min(0.3, 6 / Math.sqrt(this.links.length + 1)));

    for (const pass of [0, 1]) {            // plain edges first, then edges between two hub genes
      ctx.beginPath();
      for (const l of this.links) {
        const both = l.source.hub >= 0 && l.target.hub >= 0, on = focus === null || l.source.id === focus || l.target.id === focus;
        if ((both ? 1 : 0) !== pass || !on) continue;
        ctx.moveTo(l.source.x, l.source.y); ctx.lineTo(l.target.x, l.target.y);
      }
      ctx.lineWidth = (pass ? 1.4 : 0.8) * thin;
      ctx.strokeStyle = `rgba(${NAVY},${focus !== null ? 0.55 : pass ? 0.3 : faint})`;
      ctx.stroke();
    }

    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const small = this.nodes.filter((n) => n.hub < 0);
    const names = small.length <= 70;
    for (const n of small) {
      ctx.globalAlpha = lit(n.id) ? 1 : 0.2;
      ctx.beginPath(); ctx.arc(n.x, n.y, this.radius(n), 0, 6.2832);
      ctx.fillStyle = "#c9cfdd"; ctx.fill();
      ctx.lineWidth = 0.8; ctx.strokeStyle = `rgba(${NAVY},0.45)`; ctx.stroke();
      if (names || (focus !== null && lit(n.id))) {
        ctx.font = `500 ${10 * thin}px ${FONT}`;
        ctx.fillStyle = "#5a6376"; ctx.fillText(n.label, n.x, n.y + this.radius(n) + 8 * thin);
      }
    }
    const hubs = this.nodes.filter((n) => n.hub >= 0).sort((a, b) => b.hub - a.hub);
    for (const n of hubs) {
      const r = this.radius(n);
      ctx.globalAlpha = lit(n.id) ? 1 : 0.25;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 6.2832);
      ctx.fillStyle = hubColour(n.hub, this.hubTotal); ctx.fill();
      ctx.lineWidth = n.id === focus ? 3 : 1.5; ctx.strokeStyle = n.id === focus ? "#15265a" : "#ffffff"; ctx.stroke();
      ctx.font = `600 ${this.labelSize(n)}px ${FONT}`;
      ctx.fillStyle = inkOn(n.hub, this.hubTotal); ctx.fillText(n.label, n.x, n.y + 0.5);
    }
    ctx.globalAlpha = 1;
  }

  private at(px: number, py: number): VNode | null {
    const x = (px - this.ox) / this.k, y = (py - this.oy) / this.k;
    let best: VNode | null = null, bd = Infinity;
    for (const n of this.nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < this.radius(n) + 4 / this.k && d < bd) { bd = d; best = n; }
    }
    return best;
  }

  private bind() {
    const c = this.canvas;
    let drag: VNode | null = null;
    const pos = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    c.addEventListener("pointerdown", (e) => { const p = pos(e); drag = this.at(p.x, p.y); if (drag) c.setPointerCapture(e.pointerId); });
    c.addEventListener("pointermove", (e) => {
      const p = pos(e);
      if (drag) { drag.x = (p.x - this.ox) / this.k; drag.y = (p.y - this.oy) / this.k; this.request(); return; }
      const hit = this.at(p.x, p.y)?.id ?? null;
      if (hit !== this.hover) { this.hover = hit; c.style.cursor = hit === null ? "default" : "grab"; this.onHover(hit); this.request(); }
    });
    const up = () => { drag = null; };
    c.addEventListener("pointerup", up);
    c.addEventListener("pointercancel", up);
    c.addEventListener("pointerleave", () => { if (this.hover !== null && !drag) { this.hover = null; this.onHover(null); this.request(); } });
  }

  /** The picture as a canvas of exactly pxW x pxH pixels; the network is fitted again to that shape. */
  toCanvas(pxW: number, pxH: number, transparent: boolean): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = pxW; c.height = pxH;
    const base = 500, view = this.fitFor((base * pxW) / pxH, base);       // 500 units tall, like the picture on screen
    this.draw({ ctx: c.getContext("2d")!, scale: pxH / base, view, transparent });
    return c;
  }

  /** The picture as SVG text. `size` is written as the width and height, e.g. "7in" and "5in". */
  toSVG(shape: number, size: { width: string; height: string }, transparent: boolean): string {
    const V = this.fitFor(500 * shape, 500);
    const self = { w: V.w, h: V.h, k: V.k, ox: V.ox, oy: V.oy };
    return this.svgText(self, size, transparent);
  }

  private svgText(view: { w: number; h: number; k: number; ox: number; oy: number }, size: { width: string; height: string }, transparent: boolean): string {
    const X = (v: number) => (v * view.k + view.ox).toFixed(1), Y = (v: number) => (v * view.k + view.oy).toFixed(1);
    const esc = (s: string) => s.replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]!));
    const faint = Math.max(0.05, Math.min(0.3, 6 / Math.sqrt(this.links.length + 1)));
    const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view.w.toFixed(1)} ${view.h.toFixed(1)}" width="${size.width}" height="${size.height}" font-family="Arial, sans-serif">`];
    if (!transparent) out.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
    const hubLink = (l: VLink) => l.source.hub >= 0 && l.target.hub >= 0;
    for (const l of [...this.links].sort((a, b) => Number(hubLink(a)) - Number(hubLink(b)))) {
      out.push(`<line x1="${X(l.source.x)}" y1="${Y(l.source.y)}" x2="${X(l.target.x)}" y2="${Y(l.target.y)}" stroke="rgb(${NAVY})" stroke-opacity="${hubLink(l) ? 0.3 : faint.toFixed(3)}" stroke-width="${hubLink(l) ? 1.4 : 0.8}"/>`);
    }
    const small = this.nodes.filter((n) => n.hub < 0);
    for (const n of small) {
      out.push(`<circle cx="${X(n.x)}" cy="${Y(n.y)}" r="${(this.radius(n) * view.k).toFixed(1)}" fill="#c9cfdd" stroke="rgb(${NAVY})" stroke-opacity="0.45" stroke-width="0.8"/>`);
      if (small.length <= 70) out.push(`<text x="${X(n.x)}" y="${(n.y * view.k + view.oy + this.radius(n) * view.k + 11).toFixed(1)}" text-anchor="middle" font-size="10" fill="#5a6376">${esc(n.label)}</text>`);
    }
    for (const n of this.nodes.filter((x) => x.hub >= 0).sort((a, b) => b.hub - a.hub)) {
      out.push(`<circle cx="${X(n.x)}" cy="${Y(n.y)}" r="${(this.radius(n) * view.k).toFixed(1)}" fill="${hubColour(n.hub, this.hubTotal)}" stroke="#ffffff" stroke-width="1.5"/>`);
      out.push(`<text x="${X(n.x)}" y="${Y(n.y)}" text-anchor="middle" dominant-baseline="central" font-size="${(this.labelSize(n) * view.k).toFixed(1)}" font-weight="600" fill="${inkOn(n.hub, this.hubTotal)}">${esc(n.label)}</text>`);
    }
    out.push("</svg>");
    return out.join("\n");
  }
}
