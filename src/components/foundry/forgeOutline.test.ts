import { expect, it } from 'vitest';
import { frame, outline } from './forgeOutline';

function mask(...rects: number[][]) {
  const data = new Uint8ClampedArray(100 * 100 * 4);
  for (const [x, y, w, h] of rects) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) data[(j * 100 + i) * 4 + 3] = 255;
  }
  return outline(data, 100, 100);
}

it('centers cropped figures at the same scale and preserves wider sleeves', () => {
  const body = mask([2, 2, 20, 60], [96, 96, 1, 1])!;
  const garment = mask([45, 15, 16, 30])!;
  expect(body).toEqual({ x: 2, y: 2, width: 20, height: 60 });
  const a = frame(body, 600), b = frame(garment, 600);
  expect(a.x + 12 * a.scale).toBeCloseTo(300);
  expect(b.y + 30 * b.scale).toBeCloseTo(300);
  expect(a.scale * 60).toBeCloseTo(b.scale * 30);
  expect(b.scale * 16).toBeGreaterThan(a.scale * 20);
  expect(frame(body, 600, 100, -5, 10).x).toBeCloseTo(a.x - 30);
});

it('leaves opaque images, empty renders and divided sheets for manual framing', () => {
  expect(mask()).toBeNull();
  expect(mask([0, 0, 100, 100])).toBeNull();
  expect(mask([5, 10, 30, 80], [55, 10, 30, 80])).toBeNull();
  expect(mask([10, 5, 80, 30], [10, 55, 80, 30])).toBeNull();
});
