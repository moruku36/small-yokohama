/** A live feed that neither answers nor fails must not hold its poll (or the page) open forever. */
export const LIVE_REQUEST_TIMEOUT_MS = 8_000;

export async function fetchLiveJson<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIVE_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { cache: "no-store", signal: controller.signal });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
