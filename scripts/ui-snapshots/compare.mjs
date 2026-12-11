/* global document, Image */
// PNG diff done in Chromium (canvas), so no image-library dependency is needed.
import fs from "node:fs";
import path from "node:path";

const DIFF_FN = async ({ a, b, threshold }) => {
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const px = (img) => {
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
    return x.getImageData(0, 0, img.width, img.height);
  };
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const w = Math.max(ia.width, ib.width), h = Math.max(ia.height, ib.height);
  const A = px(ia), B = px(ib);
  const out = document.createElement("canvas"); out.width = w; out.height = h;
  const ox = out.getContext("2d"), od = ox.createImageData(w, h);
  const at = (d, x, y) => (x < d.width && y < d.height ? (y * d.width + x) * 4 : -1);
  let changed = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, p = at(A, x, y), q = at(B, x, y);
    let diff = p < 0 || q < 0;
    if (!diff) for (let k = 0; k < 3; k++) if (Math.abs(A.data[p + k] - B.data[q + k]) > threshold) { diff = true; break; }
    if (diff) { changed++; od.data.set([255, 0, 80, 255], i); }
    else { const g = q < 0 ? 0 : B.data[q] * 0.3 + 178; od.data.set([g, g, g, 255], i); }
  }
  ox.putImageData(od, 0, 0);
  return { changed, size: [ia.width, ia.height, ib.width, ib.height], diff: out.toDataURL("image/png") };
};

const uri = (f) => `data:image/png;base64,${fs.readFileSync(f).toString("base64")}`;

export async function compareDirs(browser, baselineDir, currentDir, diffDir, threshold = 0) {
  const names = (d) => fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".png")).sort() : [];
  const base = names(baselineDir), cur = names(currentDir);
  fs.mkdirSync(diffDir, { recursive: true });
  const page = await browser.newPage();
  const rows = [];
  for (const n of [...new Set([...base, ...cur])]) {
    if (!base.includes(n)) { rows.push({ n, status: "new" }); continue; }
    if (!cur.includes(n)) { rows.push({ n, status: "missing" }); continue; }
    const r = await page.evaluate(DIFF_FN, { a: uri(path.join(baselineDir, n)), b: uri(path.join(currentDir, n)), threshold });
    if (r.changed) fs.writeFileSync(path.join(diffDir, n), Buffer.from(r.diff.split(",")[1], "base64"));
    rows.push({ n, status: r.changed ? "changed" : "same", changed: r.changed, size: r.size });
  }
  await page.close();
  return rows;
}
