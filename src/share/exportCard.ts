// The full-size render every share path hands to the OS: the builder and the year story export the same way.
import { isNative } from "../native";
import { CARD_H, CARD_W } from "./cardChrome";
import type { CardDraw } from "./cardChrome";
import { prepareImage, shareImage } from "./shareImage";
import type { ShareResult, ShareTimings } from "./shareImage";

export const EXPORT_SCALE = 3;

// A photo exports as JPEG: as PNG it is several MB to encode and to carry across the bridge.
export type ExportType = "image/png" | "image/jpeg";

export async function renderCardExport(draw: CardDraw, type: ExportType = "image/png"): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W * EXPORT_SCALE;
  canvas.height = CARD_H * EXPORT_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  draw(ctx, EXPORT_SCALE);
  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, type, 0.9));
  if (!blob) throw new Error("no image");
  return blob;
}

export type RenderedShare = { result: ShareResult; timings: ShareTimings & { prepMs?: number; waitMs?: number } };

// Render at export size and hand it to the OS in one go (no pre-preparation: the story shares one page per tap).
export async function shareRenderedCard(draw: CardDraw, fileName: string, caption: string): Promise<RenderedShare> {
  const timings: RenderedShare["timings"] = {};
  const tap = performance.now();
  const blob = await renderCardExport(draw);
  timings.prepMs = Math.round(performance.now() - tap);
  const image = isNative ? await prepareImage(blob, fileName, timings) : { blob, fileName };
  timings.waitMs = Math.round(performance.now() - tap);
  return { result: await shareImage(image, caption, timings), timings };
}
