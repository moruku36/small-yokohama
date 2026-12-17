/**
 * Instances sorted by image x, so a frame can draw only the contiguous run inside the view.
 * WebGL2 has no base instance; callers offset the instance attribute pointer instead.
 */
export interface XSortedInstances {
  /** The instance records, `stride` floats each, ordered by their first float (image x). */
  data: Float32Array;
  /** Image x of each instance, ascending. */
  xs: Float32Array;
  count: number;
}

export function sortInstancesByX(points: Float32Array, stride: number): XSortedInstances {
  const count = Math.floor(points.length / stride);
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => points[a * stride]! - points[b * stride]!);
  const data = new Float32Array(count * stride);
  const xs = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const src = order[i]! * stride;
    data.set(points.subarray(src, src + stride), i * stride);
    xs[i] = points[src]!;
  }
  return { data, xs, count };
}

/** First index whose x is >= `x`. */
function lowerBound(xs: Float32Array, x: number): number {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid]! < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Index range [start, end) of the instances with left <= x <= right. */
export function visibleInstanceRange(xs: Float32Array, left: number, right: number): [number, number] {
  const start = lowerBound(xs, left);
  let end = lowerBound(xs, right);
  while (end < xs.length && xs[end]! <= right) end++;
  return [start, Math.max(start, end)];
}
