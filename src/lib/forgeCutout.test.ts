import { expect, it } from 'vitest';
import { cutoutPixels, cutoutPng } from './forgeCutout';

const width = 44, height = 56;
const index = (x: number, y: number) => 4 * (y * width + x);
const background = [30, 48, 60, 255];
const ink = [168, 133, 94, 255];
function rectangle(data: Uint8ClampedArray, x: number, y: number, w: number, h: number, color = ink) {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) data.set(color, index(col, row));
  }
}
function image(subject = true) {
  const data = new Uint8ClampedArray(width * height * 4);
  rectangle(data, 0, 0, width, height, background);
  if (subject) {
    rectangle(data, 18, 4, 8, 18);
    rectangle(data, 8, 16, 28, 6);
    rectangle(data, 14, 19, 16, 18);
    rectangle(data, 14, 35, 6, 17);
    rectangle(data, 24, 35, 6, 17);
  }
  return data;
}

it('clears outside and between the legs while preserving enclosed detail and the original input', () => {
  const pixels = image();
  rectangle(pixels, 19, 26, 6, 4, background);
  const detail = [31, 49, 79, 255];
  rectangle(pixels, 18, 4, 1, 10, detail);
  const copy = pixels.slice();
  const output = cutoutPixels(pixels, width, height);
  const rgba = (x: number, y: number) => [...output.subarray(index(x, y), index(x, y) + 4)];
  expect(rgba(0, 0)).toEqual([0, 0, 0, 0]);
  expect(rgba(22, 40)[3]).toBe(0);
  expect(rgba(15, 40)).toEqual(ink);
  expect(rgba(20, 27)).toEqual(background);
  expect(rgba(18, 8)).toEqual(detail);
  expect(pixels).toEqual(copy);
});

it('accepts mild edge noise, removes isolated specks and retains a thin diagonal attachment', () => {
  const pixels = image();
  rectangle(pixels, 0, 0, width, 2, [32, 45, 65, 255]);
  rectangle(pixels, 2, 2, 1, 1);
  for (let i = 1; i <= 6; i++) rectangle(pixels, 8 - i, 16 - i, 1, 1);
  const output = cutoutPixels(pixels, width, height);
  expect(output[index(4, 1) + 3]).toBe(0);
  expect(output[index(2, 2) + 3]).toBe(0);
  expect(output[index(2, 10) + 3]).toBe(255);
});

it('rejects a busy backdrop, a cropped figure at any edge and any prior transparency', () => {
  const busy = image();
  for (let i = 0; i < width; i += 2) rectangle(busy, i, 0, 1, height);
  expect(() => cutoutPixels(busy, width, height)).toThrow('border');
  for (const [x, y] of [[0, 20], [width - 1, 20], [20, 0], [17, height - 1]]) {
    const pixels = image();
    rectangle(pixels, x, y, 1, 1);
    expect(() => cutoutPixels(pixels, width, height)).toThrow('border');
  }
  const transparent = image();
  transparent[index(20, 12) + 3] = 254;
  expect(() => cutoutPixels(transparent, width, height)).toThrow('transparent');
});

it('rejects empty, tiny, multiple or frame-filling subjects and invalid pixel dimensions', () => {
  const small = image(false), multiple = image(), full = image(false);
  rectangle(small, 10, 10, 2, 2);
  rectangle(multiple, 1, 28, 10, 20);
  rectangle(full, 1, 1, width - 2, height - 2);
  for (const pixels of [image(false), small, multiple, full]) {
    expect(() => cutoutPixels(pixels, width, height)).toThrow('subject');
  }
  expect(() => cutoutPixels(image(), width - 1, height)).toThrow('image');
});

it('rejects invalid and oversized PNG headers before decoding', async () => {
  await expect(cutoutPng('not a png')).rejects.toThrow();
  const header = new Uint8Array(33);
  header.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const fields = new DataView(header.buffer);
  fields.setUint32(16, 8192);
  fields.setUint32(20, 8192);
  await expect(cutoutPng(btoa(String.fromCharCode(...header)))).rejects.toThrow('image');
});
