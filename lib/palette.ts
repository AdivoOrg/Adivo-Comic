export interface HeroPalette {
  from: string;
  to: string;
}

const FALLBACK: HeroPalette = { from: "#4b3f86", to: "#17161c" };

const cache = new Map<string, HeroPalette>();
const inflight = new Map<string, Promise<HeroPalette>>();

function toHex(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function compute(image: HTMLImageElement): HeroPalette {
  const width = 24;
  const height = 16;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return FALLBACK;
  context.drawImage(image, 0, 0, width, height);
  let data: Uint8ClampedArray;
  try {
    data = context.getImageData(0, 0, width, height).data;
  } catch {
    return FALLBACK;
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let samples = 0;
  for (let index = 0; index < data.length; index += 4) {
    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const saturation = max === 0 ? 0 : (max - min) / max;
    if (saturation < 0.12 || max < 24) continue;
    r += red;
    g += green;
    b += blue;
    samples += 1;
  }
  if (samples === 0) {
    for (let index = 0; index < data.length; index += 4) {
      r += data[index];
      g += data[index + 1];
      b += data[index + 2];
      samples += 1;
    }
  }
  if (samples === 0) return FALLBACK;
  const avgR = Math.round(r / samples);
  const avgG = Math.round(g / samples);
  const avgB = Math.round(b / samples);
  const from = `#${toHex(Math.round(avgR * 0.72))}${toHex(Math.round(avgG * 0.72))}${toHex(Math.round(avgB * 0.78))}`;
  const to = `#${toHex(Math.round(avgR * 0.24))}${toHex(Math.round(avgG * 0.24))}${toHex(Math.round(avgB * 0.28))}`;
  return { from, to };
}

export function heroPalette(url: string | null | undefined): Promise<HeroPalette> {
  if (!url) return Promise.resolve(FALLBACK);
  const cached = cache.get(url);
  if (cached) return Promise.resolve(cached);
  const pending = inflight.get(url);
  if (pending) return pending;
  const promise = new Promise<HeroPalette>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => {
      const palette = compute(image);
      cache.set(url, palette);
      inflight.delete(url);
      resolve(palette);
    };
    image.onerror = () => {
      inflight.delete(url);
      resolve(FALLBACK);
    };
    image.src = url;
  });
  inflight.set(url, promise);
  return promise;
}

export const heroFallbackPalette = FALLBACK;
