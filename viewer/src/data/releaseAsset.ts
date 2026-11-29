import type { ReleasePointer } from "@small-yokohama/core";

/**
 * Release files keep the same path from one deploy to the next, so a long-lived cache entry
 * would mix old tiles with new building data. Deployed bundles therefore stamp a content hash
 * on the (never cached) release pointer, and every other file is requested as `path?v=<hash>`.
 * Local builds have no stamp and are always refetched.
 */
export interface ReleaseLocation {
  baseUrl: string;
  version: string;
}

export function releaseLocationFromPointer(pointer: ReleasePointer): ReleaseLocation {
  return {
    baseUrl: `./releases/${pointer.releaseId}`,
    version: pointer.assetVersion ?? "",
  };
}

export function releaseAssetUrl(loc: ReleaseLocation, path: string): string {
  const url = `${loc.baseUrl}/${path}`;
  return loc.version ? `${url}?v=${encodeURIComponent(loc.version)}` : url;
}

export function fetchReleaseAsset(loc: ReleaseLocation, path: string): Promise<Response> {
  return fetch(releaseAssetUrl(loc, path), { cache: loc.version ? "default" : "no-store" });
}

export async function fetchReleaseJson<T>(loc: ReleaseLocation, path: string): Promise<T> {
  const res = await fetchReleaseAsset(loc, path);
  if (!res.ok) throw new Error(`Failed to fetch ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}
