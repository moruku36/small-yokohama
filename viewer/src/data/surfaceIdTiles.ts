import { decodeFeatureIdFromRgba, type CameraManifest } from "@small-yokohama/core";
import { fetchReleaseAsset, type ReleaseLocation } from "./releaseAsset.js";

interface DecodedTile {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** Decoded tiles kept in memory (about 4 MB each); the whole map decoded would be about 90 MB. */
const MAX_DECODED_TILES = 6;

/**
 * Which building is drawn where: 24-bit feature ids in lossless PNG tiles. Tiles are fetched and
 * decoded only once something looks at them, and only the most recently used stay decoded.
 */
export class SurfaceIdTiles {
  private readonly decoded = new Map<string, DecodedTile>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly camera: CameraManifest,
    private readonly loadTile: (col: number, row: number) => Promise<DecodedTile>,
  ) {}

  private locate(imgX: number, imgY: number): { key: string; col: number; row: number; lx: number; ly: number } | null {
    const { tileSizePx, cols, rows, scale = 1 } = this.camera.dataTileGrid;
    const px = Math.floor(imgX * scale);
    const py = Math.floor(imgY * scale);
    if (
      px < 0 ||
      py < 0 ||
      px >= Math.floor(this.camera.imageWidthPx * scale) ||
      py >= Math.floor(this.camera.imageHeightPx * scale)
    ) {
      return null;
    }
    const col = Math.floor(px / tileSizePx);
    const row = Math.floor(py / tileSizePx);
    if (col >= cols || row >= rows) return null;
    return { key: `${col}_${row}`, col, row, lx: px - col * tileSizePx, ly: py - row * tileSizePx };
  }

  /** Feature id under an image pixel; null outside the map or while its tile is not decoded. */
  idAt(imgX: number, imgY: number): number | null {
    const at = this.locate(imgX, imgY);
    const tile = at && this.decoded.get(at.key);
    if (!at || !tile || at.lx >= tile.width || at.ly >= tile.height) return null;
    this.decoded.delete(at.key);
    this.decoded.set(at.key, tile);
    const o = (at.ly * tile.width + at.lx) * 4;
    return decodeFeatureIdFromRgba(tile.rgba[o]!, tile.rgba[o + 1]!, tile.rgba[o + 2]!);
  }

  isReady(imgX: number, imgY: number): boolean {
    const at = this.locate(imgX, imgY);
    return !at || this.decoded.has(at.key);
  }

  /** Never rejects: a tile that fails to load is simply retried by the next lookup. */
  ensure(imgX: number, imgY: number): Promise<void> {
    const at = this.locate(imgX, imgY);
    if (!at || this.decoded.has(at.key)) return Promise.resolve();
    let job = this.pending.get(at.key);
    if (!job) {
      job = this.loadTile(at.col, at.row)
        .then((tile) => {
          this.decoded.set(at.key, tile);
          while (this.decoded.size > MAX_DECODED_TILES) {
            this.decoded.delete(this.decoded.keys().next().value!);
          }
        })
        .catch((err: unknown) => console.warn("Failed to load building lookup tile", err))
        .finally(() => this.pending.delete(at.key));
      this.pending.set(at.key, job);
    }
    return job;
  }
}

export async function fetchSurfaceIdTile(loc: ReleaseLocation, path: string): Promise<DecodedTile> {
  const res = await fetchReleaseAsset(loc, path);
  if (!res.ok) throw new Error(`Failed to fetch data tile ${path}: HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), {
    premultiplyAlpha: "none",
    colorSpaceConversion: "none",
  });
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2D canvas context unavailable for lossless data tile readback");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width, height, rgba: data };
}
