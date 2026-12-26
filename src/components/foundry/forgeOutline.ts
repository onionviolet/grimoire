export type Bounds = { x: number; y: number; width: number; height: number };

// Never stretch the reference to match both dimensions. A wide belt or sleeve
// is exactly the discrepancy we want to keep visible.
export function outline(data: Uint8ClampedArray, width: number, height: number): Bounds | null {
  const cols = new Uint32Array(width);
  const rows = new Uint32Array(height);
  let pixels = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] >= 96) {
        cols[x]++;
        rows[y]++;
        pixels++;
      }
    }
  }
  if (pixels < 32 || pixels > width * height * 0.95) return null;
  const span = (line: Uint32Array) => {
    const first = line.findIndex(n => n >= 2);
    let end = line.length;
    while (end && line[end - 1] < 2) end--;
    if (first < 0 || end - first < 4) return null;
    // An empty band through a sheet often separates distinct views.
    let gap = 0;
    for (let i = first; i < end; i++) {
      gap = line[i] ? 0 : gap + 1;
      if (gap > (end - first) * 0.06) return null;
    }
    return [first, end - first];
  };
  const h = span(cols), v = span(rows);
  if (!h || !v) return null;
  return { x: h[0], y: v[0], width: h[1], height: v[1] };
}

export function frame(box: Bounds, size: number, zoom = 100, dx = 0, dy = 0) {
  const scale = (size * 0.86 / Math.max(box.width, box.height)) * zoom / 100;
  return {
    scale,
    x: size * (0.5 + dx / 100) - (box.x + box.width / 2) * scale,
    y: size * (0.5 + dy / 100) - (box.y + box.height / 2) * scale,
  };
}
