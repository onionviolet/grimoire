const maxEdge = 1440;
const maxBytes = 512 * 1024;

function opaque(data: Uint8ClampedArray) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) throw new Error('transparent');
  }
}

// Only erase background reachable from the outer edge. A matching highlight
// inside a sleeve must survive even if it has the exact backdrop color.
export function cutoutPixels(source: Uint8ClampedArray, width: number, height: number) {
  const count = width * height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 6 ||
    Math.max(width, height) > maxEdge || source.length !== 4 * count) throw new Error('image');
  opaque(source);
  const border: number[] = [];
  for (let x = 0; x < width; x++) border.push(x, count - width + x);
  for (let y = 1; y < height - 1; y++) border.push(y * width, (y + 1) * width - 1);
  const [red, green, blue] = [0, 1, 2].map(channel =>
    Math.round(border.reduce((sum, i) => sum + source[4 * i + channel], 0) / border.length));
  const distance = (i: number) => Math.max(Math.abs(source[4 * i] - red),
    Math.abs(source[4 * i + 1] - green), Math.abs(source[4 * i + 2] - blue));
  const spread = border.reduce((max, i) => Math.max(max, distance(i)), 0);
  if (spread > 10) throw new Error('border');
  const tolerance = Math.max(6, spread + 3);
  const output = source.slice();
  const queue = new Uint32Array(count);
  let tail = 0;
  function clear(i: number) {
    const start = 4 * i;
    if (!output[start + 3] || distance(i) > tolerance) return;
    output.fill(0, start, start + 4);
    queue[tail++] = i;
  }
  for (const i of border) clear(i);
  for (let head = 0; head < tail; head++) {
    const i = queue[head], x = i % width;
    if (x) clear(i - 1);
    if (x + 1 < width) clear(i + 1);
    if (i >= width) clear(i - width);
    if (i + width < count) clear(i + width);
  }

  // Isolated UI, other figures and a busy scene distort the fit's bounding
  // box. Reject substantial extra components, discard only small specks.
  const foreground = count - tail;
  if (foreground < Math.max(16, count * .002) || foreground > count * .9) throw new Error('subject');
  tail = 0;
  let largest = 0, first = 0;
  function include(i: number) {
    if (output[4 * i + 3] !== 255) return;
    output[4 * i + 3] = 0;
    queue[tail++] = i;
  }
  for (let i = 0; i < count; i++) {
    if (!output[4 * i + 3]) continue;
    const start = tail;
    include(i);
    for (let head = start; head < tail; head++) {
      // All border pixels are already clear, so each neighbor is in bounds.
      const p = queue[head];
      for (const row of [p - width, p, p + width]) {
        include(row - 1);
        include(row);
        include(row + 1);
      }
    }
    if (tail - start > largest) { largest = tail - start; first = start; }
  }
  if (largest < .95 * foreground) throw new Error('subject');
  let left = width, right = 0, top = height, bottom = 0;
  for (let n = first; n < first + largest; n++) {
    const i = queue[n], x = i % width, y = Math.floor(i / width);
    output[4 * i + 3] = 255;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (Math.min(w, h) < 4 || w > 4 * h) throw new Error('subject');
  return output;
}

function decode(base64: string) {
  if (base64.length > 4 * Math.ceil(16 * 1024 * 1024 / 3)) throw new Error('image');
  const raw = atob(base64);
  if (!raw.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') || raw.length < 33 ||
    raw.length > 16 * 1024 * 1024) throw new Error('image');
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const header = new DataView(bytes.buffer);
  const width = header.getUint32(16), height = header.getUint32(20);
  if (!width || !height || Math.max(width, height) > 8192 || width * height > 16 * 1024 * 1024) throw new Error('image');
  return createImageBitmap(new Blob([bytes], { type: 'image/png' }));
}

function canvas(width: number, height: number, limit: number) {
  const element = document.createElement('canvas');
  const scale = Math.min(1, limit / Math.max(width, height));
  element.width = Math.max(1, Math.round(width * scale));
  element.height = Math.max(1, Math.round(height * scale));
  const ctx = element.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('canvas');
  return ctx;
}

export async function cutoutPng(base64: string): Promise<string> {
  const bitmap = await decode(base64);
  let original: HTMLCanvasElement;
  try {
    const { width, height } = bitmap;
    if (Math.max(width, height) > maxEdge) {
      // Check the original alpha before scaling can hide a transparent pixel.
      const strip = canvas(width, 128, 8192);
      for (let y = 0; y < height; y += 128) {
        const rows = Math.min(128, height - y);
        strip.clearRect(0, 0, width, rows);
        strip.drawImage(bitmap, 0, y, width, rows, 0, 0, width, rows);
        opaque(strip.getImageData(0, 0, width, rows).data);
      }
    }
    const ctx = canvas(width, height, maxEdge);
    original = ctx.canvas;
    ctx.drawImage(bitmap, 0, 0, original.width, original.height);
    const image = ctx.getImageData(0, 0, original.width, original.height);
    image.data.set(cutoutPixels(image.data, image.width, image.height));
    ctx.putImageData(image, 0, 0);
  } finally {
    bitmap.close();
  }

  for (const edge of [maxEdge, 1080, 800, 576, 448, 352]) {
    let target = original;
    if (edge !== maxEdge) {
      if (edge >= Math.max(original.width, original.height)) continue;
      const ctx = canvas(original.width, original.height, edge);
      target = ctx.canvas;
      ctx.drawImage(original, 0, 0, target.width, target.height);
    }
    const blob = await new Promise<Blob | null>(resolve => target.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('image');
    if (blob.size > maxBytes) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }
  throw new Error('image');
}
