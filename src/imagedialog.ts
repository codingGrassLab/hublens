// The "Save image" dialog: format, size in any unit, resolution and background.
import { UNITS, convert, jpegWithDpi, pngWithDpi, sizeProblem, tiff, toPixels, type Unit } from "./image";
import type { NetworkView } from "./network";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
type Format = "png" | "jpg" | "tiff" | "svg";

let view: NetworkView | null = null, baseName = "network", shape = 1.4;
const num = (id: string) => Number($<HTMLInputElement>(id).value);
const unit = () => $<HTMLSelectElement>("imgUnit").value as Unit;
const format = () => $<HTMLSelectElement>("imgFormat").value as Format;
function dpi(): number {
  const pick = $<HTMLSelectElement>("imgDpi").value;
  return pick === "custom" ? num("imgDpiCustom") : Number(pick);
}
const tidy = (x: number, u: Unit) => (u === "px" ? String(Math.round(x)) : String(Math.round(x * 100) / 100));
const pixels = () => ({ w: toPixels(num("imgW"), unit(), dpi()), h: toPixels(num("imgH"), unit(), dpi()) });

function refresh() {
  const f = format(), d = dpi(), { w, h } = pixels(), u = unit();
  $("imgDpiCustom").hidden = $<HTMLSelectElement>("imgDpi").value !== "custom";
  const jpg = f === "jpg", bg = $<HTMLSelectElement>("imgBg");
  if (jpg) bg.value = "white";
  bg.disabled = jpg;
  const valid = Number.isFinite(d) && d >= 10 && d <= 2400 && Number.isFinite(w) && Number.isFinite(h);
  const problem = !valid ? "Enter a width, a height and a resolution between 10 and 2400 dpi." : f === "svg" ? (w >= 16 && h >= 16 ? "" : sizeProblem(w, h)) : sizeProblem(w, h);
  const inches = `${(w / d).toFixed(2)} x ${(h / d).toFixed(2)} in (${((w / d) * 2.54).toFixed(1)} x ${((h / d) * 2.54).toFixed(1)} cm)`;
  $("imgInfo").textContent = problem || (f === "svg"
    ? `SVG is drawn with lines, not pixels: it stays sharp at any size. It will open at ${u === "px" ? `${w} x ${h} pixels` : inches}.`
    : `The file will be ${w.toLocaleString("en-US")} x ${h.toLocaleString("en-US")} pixels at ${d} dpi, which prints at ${inches}.${jpg ? " JPG cannot be transparent." : ""}`);
  $("imgInfo").classList.toggle("error", !!problem);
  $<HTMLButtonElement>("imgSave").disabled = !!problem;
}

const part = (bytes: Uint8Array) => bytes as unknown as BlobPart;

function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const blobOf = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Uint8Array>((ok, fail) =>
  c.toBlob(async (b) => (b ? ok(new Uint8Array(await b.arrayBuffer())) : fail(new Error("The browser could not make an image this large."))), type, quality));

/** Builds the file described by the dialog. Exported so it can be checked without a download. */
export async function build(): Promise<{ name: string; blob: Blob; width: number; height: number }> {
  const f = format(), d = dpi(), { w, h } = pixels(), u = unit(), clear = $<HTMLSelectElement>("imgBg").value === "clear" && f !== "jpg";
  if (!view) throw new Error("No picture.");
  if (f === "svg") {
    const size = u === "px" ? { width: String(w), height: String(h) } : { width: `${num("imgW")}${u}`, height: `${num("imgH")}${u}` };
    return { name: `${baseName}.svg`, blob: new Blob([view.toSVG(w / h, size, clear)], { type: "image/svg+xml" }), width: w, height: h };
  }
  const canvas = view.toCanvas(w, h, clear);
  if (f === "png") return { name: `${baseName}.png`, blob: new Blob([part(pngWithDpi(await blobOf(canvas, "image/png"), d))], { type: "image/png" }), width: w, height: h };
  if (f === "jpg") return { name: `${baseName}.jpg`, blob: new Blob([part(jpegWithDpi(await blobOf(canvas, "image/jpeg", 0.95), d))], { type: "image/jpeg" }), width: w, height: h };
  const data = canvas.getContext("2d")!.getImageData(0, 0, w, h).data;
  return { name: `${baseName}.tif`, blob: new Blob([part(tiff(data, w, h, d, clear))], { type: "image/tiff" }), width: w, height: h };
}

export function openImageDialog(target: NetworkView, name: string) {
  view = target; baseName = name; shape = target.aspect;
  const u = unit(), d = dpi();
  const width = num("imgW") > 0 ? num("imgW") : convert(7, "in", u, d);
  $<HTMLInputElement>("imgW").value = tidy(width, u);
  if ($<HTMLInputElement>("imgLock").checked || !(num("imgH") > 0)) $<HTMLInputElement>("imgH").value = tidy(width / shape, u);
  refresh();
  $<HTMLDialogElement>("imageDialog").showModal();
}

export function setUpImageDialog() {
  $("imgUnit").innerHTML = UNITS.map((u) => `<option value="${u}">${{ in: "inches", cm: "cm", mm: "mm", px: "pixels" }[u]}</option>`).join("");
  let last: Unit = "in";
  $("imgUnit").onchange = () => {                                  // same physical size, new unit
    const u = unit(), d = dpi();
    for (const id of ["imgW", "imgH"]) $<HTMLInputElement>(id).value = tidy(convert(num(id), last, u, d), u);
    last = u; refresh();
  };
  $("imgW").oninput = () => { if ($<HTMLInputElement>("imgLock").checked) $<HTMLInputElement>("imgH").value = tidy(num("imgW") / shape, unit()); refresh(); };
  $("imgH").oninput = () => { if ($<HTMLInputElement>("imgLock").checked) $<HTMLInputElement>("imgW").value = tidy(num("imgH") * shape, unit()); refresh(); };
  $("imgLock").onchange = () => { if ($<HTMLInputElement>("imgLock").checked) $<HTMLInputElement>("imgH").value = tidy(num("imgW") / shape, unit()); refresh(); };
  for (const id of ["imgFormat", "imgDpi", "imgBg"]) $(id).onchange = refresh;
  $("imgDpiCustom").oninput = refresh;
  $("imgCancel").onclick = () => $<HTMLDialogElement>("imageDialog").close();
  $("imgSave").onclick = async () => {
    const btn = $<HTMLButtonElement>("imgSave");
    btn.disabled = true; btn.textContent = "Making the image…";
    try { const f = await build(); download(f.name, f.blob); $<HTMLDialogElement>("imageDialog").close(); }
    catch (e) { $("imgInfo").textContent = (e as Error).message; $("imgInfo").classList.add("error"); }
    finally { btn.disabled = false; btn.textContent = "Save image"; }
  };
}
