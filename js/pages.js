// Turns uploaded images, ZIP/CBZ and PDF files into page pictures.
import { makeCanvas, canvasBlob, naturalCompare } from "./util.js";

const IMAGE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;
export const MAX_PAGES = 300;
const PIECE = 6000; // very long strips are stored in pieces; the panel cutter joins them again

async function addImage(blob, name, pages) {
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch { throw new Error(`${name} couldn't be opened as a picture.`); }
  if (bmp.width < 40 || bmp.height < 40) throw new Error(`${name} is too small to be a page.`);
  const scale = Math.min(1, 1400 / bmp.width);
  const width = Math.round(bmp.width * scale), height = Math.round(bmp.height * scale);
  for (let top = 0; top < height; top += PIECE) {
    if (pages.length >= MAX_PAGES) throw new Error(`One video can use up to ${MAX_PAGES} pages.`);
    const h = Math.min(PIECE, height - top);
    const c = makeCanvas(width, h);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, width, h);
    g.drawImage(bmp, 0, top / scale, bmp.width, h / scale, 0, 0, width, h);
    const t = makeCanvas(120, Math.min(170, (120 * h) / width));
    t.getContext("2d").drawImage(c, 0, 0, t.width, (t.width * h) / width);
    pages.push({ name, width, height: h, blob: await canvasBlob(c, 0.93), thumb: await canvasBlob(t, 0.8) });
  }
  bmp.close();
}

async function addZip(file, pages) {
  let zip;
  try { zip = await window.JSZip.loadAsync(file); }
  catch { throw new Error(`${file.name} isn't a valid ZIP or CBZ file.`); }
  const entries = Object.values(zip.files)
    .filter((f) => !f.dir && IMAGE.test(f.name) && !f.name.includes("__MACOSX") && !/(^|\/)\./.test(f.name))
    .sort((a, b) => naturalCompare(a.name, b.name));
  if (!entries.length) throw new Error(`${file.name} has no pictures inside.`);
  for (const e of entries) await addImage(await e.async("blob"), e.name.split("/").pop(), pages);
}

async function addPdf(file, pages) {
  const pdfjs = await import("../vendor/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
  let pdf;
  try { pdf = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise; }
  catch { throw new Error(`${file.name} couldn't be opened. Is it password protected?`); }
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const scale = Math.min(1400 / page.getViewport({ scale: 1 }).width, 6);
    const viewport = page.getViewport({ scale });
    const c = makeCanvas(viewport.width, viewport.height);
    await page.render({ canvasContext: c.getContext("2d"), viewport }).promise;
    await addImage(await canvasBlob(c, 0.93), `${file.name} p${n}`, pages);
  }
  await pdf.destroy();
}

export async function addFiles(files, pages, onStep) {
  const sorted = [...files].sort((a, b) => naturalCompare(a.name, b.name));
  for (const [i, f] of sorted.entries()) {
    onStep(`Adding file ${i + 1} of ${sorted.length}…`);
    if (/\.(zip|cbz)$/i.test(f.name)) await addZip(f, pages);
    else if (/\.pdf$/i.test(f.name)) await addPdf(f, pages);
    else if (IMAGE.test(f.name) || f.type.startsWith("image/")) await addImage(f, f.name, pages);
    else throw new Error(`${f.name}: use JPG, PNG, WEBP, PDF, ZIP or CBZ.`);
  }
}
