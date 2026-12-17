import { describe, expect, it } from "vitest";
import { sortInstancesByX, visibleInstanceRange } from "./instanceCulling.js";

describe("instance culling", () => {
  it("sorts whole records by x and keeps their other fields", () => {
    const sorted = sortInstancesByX(new Float32Array([30, 1, 2, 3, 10, 4, 5, 6, 20, 7, 8, 9]), 4);
    expect(sorted.count).toBe(3);
    expect(Array.from(sorted.xs)).toEqual([10, 20, 30]);
    expect(Array.from(sorted.data)).toEqual([10, 4, 5, 6, 20, 7, 8, 9, 30, 1, 2, 3]);
  });

  it("finds the run inside the view, edges included", () => {
    const xs = new Float32Array([5, 10, 10, 20, 30, 30, 40]);
    expect(visibleInstanceRange(xs, 10, 30)).toEqual([1, 6]);
    expect(visibleInstanceRange(xs, 0, 4)).toEqual([0, 0]);
    expect(visibleInstanceRange(xs, 41, 50)).toEqual([7, 7]);
    expect(visibleInstanceRange(xs, 11, 19)).toEqual([3, 3]);
    expect(visibleInstanceRange(new Float32Array(0), 0, 10)).toEqual([0, 0]);
  });
});
