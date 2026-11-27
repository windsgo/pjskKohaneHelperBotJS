export interface MapLabel { x: number; y: number; width: number; height: number; movable?: boolean }
export interface PlacedLabel extends MapLabel { left: number; top: number; displaced: boolean }

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const overlap = (a: PlacedLabel, b: PlacedLabel) => Math.max(0, Math.min(a.left + a.width + 3, b.left + b.width + 3) - Math.max(a.left - 3, b.left - 3))
  * Math.max(0, Math.min(a.top + a.height + 3, b.top + b.height + 3) - Math.max(a.top - 8, b.top - 8));

export const shouldAvoidMapLabelOverlap = (siteId: number, x: number, y: number, width: number, height: number) =>
  siteId === 8 && y >= height * 0.65 && (x <= width * 0.36 || x >= width * 0.64);

export function placeMapLabels(labels: MapLabel[], mapWidth: number, mapHeight: number): PlacedLabel[] {
  const fixed = (label: MapLabel): PlacedLabel => ({ ...label,
    left: clamp(label.x - label.width / 2, 4, Math.max(4, mapWidth - label.width - 4)),
    top: clamp(label.y - 49, 20, Math.max(20, mapHeight - label.height - 4)), displaced: false });
  const placed: PlacedLabel[] = labels.filter(label => label.movable === false).map(fixed);
  const result = new Array<PlacedLabel>(labels.length);
  for (const [index, label] of labels.entries()) if (label.movable === false) result[index] = fixed(label);
  const order = labels.map((_, index) => index).filter(index => labels[index]!.movable !== false)
    .sort((a, b) => labels[b]!.y - labels[a]!.y || labels[a]!.x - labels[b]!.x);
  for (const index of order) {
    const label = labels[index]!;
    const baseLeft = clamp(label.x - label.width / 2, 4, Math.max(4, mapWidth - label.width - 4));
    const baseTop = clamp(label.y - 49, 20, Math.max(20, mapHeight - label.height - 4));
    let best: PlacedLabel | undefined, bestScore = Infinity;
    for (const rise of [0, 24, 48, 72, 96, 128, 160, 200, 248]) {
      for (const shift of [0, -28, 28, -56, 56, -84, 84, -112, 112, -160, 160]) {
        const left = clamp(baseLeft + shift, 4, Math.max(4, mapWidth - label.width - 4));
        const top = clamp(baseTop - rise, 20, Math.max(20, mapHeight - label.height - 4));
        const candidate = { ...label, left, top, displaced: Math.abs(left - baseLeft) > 8 || Math.abs(top - baseTop) > 8 };
        const collision = placed.reduce((area, other) => area + overlap(candidate, other), 0);
        const hiddenDots = labels.reduce((count, other) => count + Number(other !== label && other.x >= left - 5 && other.x <= left + label.width + 5 && other.y >= top - 8 && other.y <= top + label.height + 5), 0);
        const score = collision * 1000 + hiddenDots * 2000 + Math.abs(left - baseLeft) + (baseTop - top) * 1.3;
        if (score < bestScore) { best = candidate; bestScore = score; }
      }
    }
    result[index] = best!;
    placed.push(best!);
  }
  return result;
}
