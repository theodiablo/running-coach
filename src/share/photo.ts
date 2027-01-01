// The runner's own photo for the photo card: decoded and cropped on the device, never uploaded.
// docs/share-card.md ("Photo").
import { CARD_H, CARD_W } from "./cardChrome";
import { EXPORT_SCALE } from "./exportCard";

// The centred source rectangle that fills a w×h target without stretching.
export function coverCrop(sw: number, sh: number, w: number, h: number) {
  const scale = Math.max(w / sw, h / sh);
  const cw = w / scale, ch = h / scale;
  return { sx: (sw - cw) / 2, sy: (sh - ch) / 2, sw: cw, sh: ch };
}

// Cropped to the export size once, so a 48 MP original is not redrawn on every preview.
export async function loadPhoto(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = CARD_W * EXPORT_SCALE;
    canvas.height = CARD_H * EXPORT_SCALE;
    const ctx = canvas.getContext("2d");
    if (!ctx || !img.naturalWidth || !img.naturalHeight) throw new Error("no image");
    const c = coverCrop(img.naturalWidth, img.naturalHeight, canvas.width, canvas.height);
    ctx.drawImage(img, c.sx, c.sy, c.sw, c.sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}
