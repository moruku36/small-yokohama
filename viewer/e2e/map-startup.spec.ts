import { expect, test, type Page } from "@playwright/test";
import { LOCATIONS } from "../src/data/quizRound.js";
import { QUIZ_SPOTS } from "../src/data/quizSpots.js";

const dzi = /\/illustrated\.dzi(?:\?|$)/;
const tile = /\/illustrated_files\/\d+\/[^/?]+(?:\?|$)/;
const liveWeather = {
  ok: true,
  fetchedAt: "2026-11-26T03:00:00Z",
  tempC: 17,
  weatherCode: 3,
  precipitationMm: 0,
  windSpeedKmh: 10,
  cloudCover: 80,
  condition: "cloudy",
  rainIntensity: 0,
  labelJa: "曇りの横浜港",
  labelEn: "overcast",
};

const waitForTile = (page: Page) => page.waitForResponse((r) => tile.test(r.url()) && r.ok());

test.beforeEach(async ({ page, baseURL }) => {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === baseURL ? route.continue() : route.abort();
  });
  await page.route("**/api/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/weather") return route.fulfill({ json: liveWeather });
    if (path === "/api/planes") return route.fulfill({ json: { planes: [] } });
    return route.fulfill({ status: 404 });
  });
});

test("opens the drawing, renders the WebGL overlay, and keeps polling weather and feeds", async ({ page }) => {
  await page.addInitScript(() => {
    const drawArrays = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
      if (this.canvas instanceof HTMLCanvasElement && this.canvas.id === "webgl-overlay") {
        this.canvas.dataset.drew = "true";
      }
      return drawArrays.apply(this, args);
    };
  });
  await page.clock.install();
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12");
  await firstTile;
  await expect(page.locator("#webgl-overlay")).toHaveAttribute("data-drew", "true");
  await expect(page.locator(".cloud-intro")).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("17°C overcast");

  await page.route("**/api/weather", (route) => route.fulfill({ json: { ...liveWeather, tempC: 19 } }));
  const feedPolls = ["buses", "trains", "planes"].map((feed) => page.waitForRequest(`**/api/${feed}`));
  await page.clock.fastForward(600_000);
  await Promise.all(feedPolls);
  await expect(page.locator("#status")).toContainText("19°C overcast");
  expect(pageErrors).toEqual([]);
});

test("draws the map with the sky description while both weather endpoints stall", async ({ page }) => {
  await page.route("**/api/weather", () => {});
  await page.route("https://api.open-meteo.com/**", () => {});
  const requests: string[] = [];
  page.on("request", (req) => requests.push(req.url()));
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0");

  await firstTile;
  await expect(page.locator("#status")).toContainText("clear over Yokohama Bay");
  const primary = requests.findIndex((url) => url.endsWith("/api/weather"));
  const drawing = requests.findIndex((url) => dzi.test(url));
  expect(primary).toBeGreaterThanOrEqual(0);
  expect(drawing).toBeGreaterThan(primary);

  await expect.poll(() => requests.findIndex((url) => url.startsWith("https://api.open-meteo.com/")), {
    timeout: 12_000,
  }).toBeGreaterThan(drawing);
});

for (const intro of [true, false]) {
  test(`exits the ${intro ? "cloud intro" : "veil"} on an initial DZI 404 and retries after recovery`, async ({ page }) => {
    let restore = false;
    let release404!: () => void;
    const waitFor404 = new Promise<void>((resolve) => { release404 = resolve; });
    await page.route(dzi, async (route) => {
      if (restore) return route.continue();
      await waitFor404;
      return route.fulfill({ status: 404 });
    });
    await page.goto(`/?lang=en${intro ? "" : "&intro=0"}`);
    await expect(page.locator("#status .loading")).toBeVisible();
    await expect(page.locator(intro ? ".cloud-intro" : "#veil")).toBeVisible();
    release404();

    await expect(page.getByRole("alert")).toHaveText("The map could not be loaded.");
    await expect(page.locator("#status .loading")).toHaveCount(0);
    await expect(page.locator(".cloud-intro")).toHaveCount(0);
    await expect(page.locator("#veil")).toBeHidden();
    const retry = page.getByRole("button", { name: "Retry map" });
    await expect(retry).toBeVisible();

    restore = true;
    const retriedDrawing = page.waitForResponse((r) => dzi.test(r.url()) && r.ok());
    const firstTile = waitForTile(page);
    await retry.click();
    expect(new URL((await retriedDrawing).url()).searchParams.has("retry")).toBe(true);
    await firstTile;
    await expect(page.getByRole("alert")).toBeHidden();
    await expect(page.locator("#status")).toContainText("17°C overcast");
  });
}

test("uses the canvas base map and keeps zoom and HTML layer controls without WebGL2", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      return type === "webgl2" ? null : Reflect.apply(original, this, [type, ...args]);
    } as typeof original;
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12");
  await firstTile;
  await expect(page.locator("#webgl-overlay")).toBeHidden();
  await expect(page.locator("#status")).toContainText("17°C overcast");
  const baseCanvas = page.locator("#osd-container canvas").first();
  await expect.poll(() => baseCanvas.evaluate((canvas: HTMLCanvasElement) => {
    const pixel = canvas.getContext("2d")?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return pixel?.[3];
  })).toBe(255);

  const sharedWidth = async () => {
    await page.locator("#btn-share").click();
    await expect(page.locator("#share-url")).toHaveValue(page.url());
    await page.locator("#share-dialog button").click();
    const at = new URL(page.url()).searchParams.get("at");
    return Number.parseFloat(at?.split(",")[2] ?? "");
  };
  const beforeZoom = await sharedWidth();
  await page.locator("#btn-zoom-in").click();
  await expect.poll(sharedWidth).toBeLessThan(beforeZoom);
  await expect(page.locator("#btn-ride")).toBeDisabled();
  await page.getByRole("button", { name: "Layers" }).click();
  await expect(page.locator(".layers-notice")).toContainText("WebGL2 is unavailable");
  await expect(page.locator('[data-toggle="showTraffic"]')).toBeDisabled();
  await expect(page.locator('[data-toggle="showBuses"]')).toBeEnabled();
  await expect(page.locator('[data-toggle="showLabels"]')).toBeEnabled();
  expect(pageErrors).toEqual([]);
});

test("opens the map without waiting for slow live feeds", async ({ page }) => {
  await page.route("**/api/*", () => {});
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0");
  await firstTile;
  await expect(page.locator("#status")).toContainText("trains");
});

test("names a building on the first click, before its lookup tile was ever loaded", async ({ page }) => {
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0&trains=0&buses=0&boats=0&planes=0&cabin=0&cars=0&labels=0&at=35.46560,139.62080,260m");
  await firstTile;
  await expect(page.locator("#status")).toContainText("°C");
  const lookups: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/surface-id/")) lookups.push(req.url());
  });
  const box = (await page.locator("#osd-container").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("#card .card-title")).not.toBeEmpty();
  expect(new Set(lookups).size).toBe(1);
});

test("keeps working after a trip through the back/forward cache and a lost GPU context", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0");
  await firstTile;
  await expect(page.locator("#status")).toContainText("°C");
  const overlay = await page.evaluate(async () => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    const canvas = document.querySelector<HTMLCanvasElement>("#webgl-overlay")!;
    const gl = canvas.getContext("webgl2")!;
    const loss = gl.getExtension("WEBGL_lose_context")!;
    const event = (name: string) => new Promise((done) => canvas.addEventListener(name, done, { once: true }));
    const lost = event("webglcontextlost");
    loss.loseContext();
    await lost;
    const restored = event("webglcontextrestored");
    await new Promise((done) => setTimeout(done, 100));
    loss.restoreContext();
    await restored;
    await new Promise((done) => setTimeout(done, 300));
    return { lost: gl.isContextLost(), drawing: Boolean(gl.getParameter(gl.CURRENT_PROGRAM)), error: gl.getError() };
  });
  expect(overlay).toEqual({ lost: false, drawing: true, error: 0 });
  await page.keyboard.press("/");
  await expect(page.locator("#inp-search")).toBeFocused();
  expect(pageErrors).toEqual([]);
});

test("leaves Space to the focused button", async ({ page }) => {
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0");
  await firstTile;
  await page.locator("#btn-about").focus();
  await page.keyboard.press("Space");
  await expect(page.locator("#about-modal")).toBeVisible();
});

// A button rebuilt between press and release never gets its click. Checked on the node itself:
// timing real clicks against the refresh depends on how fast the machine renders.
test("keeps the buttons of a moving card in place while they are pressed", async ({ page }) => {
  test.slow(); // software rendering can drop to a frame a second
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0&at=35.4523,139.6426,900m");
  await firstTile;
  await page.waitForSelector(".bus-pill:not([hidden])", { state: "attached" });
  await page.evaluate(() => document.querySelector<HTMLButtonElement>(".bus-pill:not([hidden])")!.click());
  await page.waitForSelector("#btn-follow");
  const result = await page.evaluate(async () => {
    const button = () => document.querySelector("#btn-follow")!;
    const send = (type: string) => button().dispatchEvent(new PointerEvent(type, { bubbles: true }));
    const isRebuilt = async (node: Element, ms: number) => {
      const until = performance.now() + ms;
      while (node.isConnected && performance.now() < until) await new Promise((done) => setTimeout(done, 20));
      return !node.isConnected;
    };
    const idle = await isRebuilt(button(), 8000);
    send("pointerdown");
    const pressed = await isRebuilt(button(), 1500);
    // released and pressed again before the timer of the first release has run
    send("pointerup");
    send("pointerdown");
    const pressedAgain = await isRebuilt(button(), 1500);
    send("pointerup");
    const released = await isRebuilt(button(), 8000);
    return { idle, pressed, pressedAgain, released };
  });
  expect(result).toEqual({ idle: true, pressed: false, pressedAgain: false, released: true });
});

test("keeps home labels calm, reveals more on zoom-in, jumps on Search Enter, and restores modal focus", async ({ page }) => {
  const firstTile = waitForTile(page);
  await page.goto("/?lang=en&sun=12&intro=0");
  await firstTile;
  await expect(page.locator("#status")).toContainText("°C");

  await expect.poll(() => page.locator(".map-label").count()).toBeGreaterThanOrEqual(2);
  const homeLabels = await page.locator(".map-label").allTextContents();
  expect(homeLabels.length).toBeLessThanOrEqual(7);
  expect(homeLabels.filter((n) => /Hammerhead/i.test(n)).length).toBeLessThanOrEqual(1);
  expect(homeLabels.filter((n) => /Red Brick/i.test(n)).length).toBeLessThanOrEqual(1);

  await page.locator("#btn-zoom-in").click();
  await page.waitForTimeout(350);
  await page.locator("#btn-zoom-in").click();
  await expect.poll(() => page.locator(".map-label.tier-2, .map-label.tier-3").count()).toBeGreaterThan(0);

  await page.keyboard.press("/");
  await expect(page.locator("#inp-search")).toBeFocused();
  await page.locator("#inp-search").fill("Hammerhead");
  await page.keyboard.press("Enter");
  await expect(page.locator("#card .card-title")).toContainText(/Hammerhead/i);
  await page.locator("#card .card-close").click();

  await page.locator("#btn-about").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#about-modal")).toBeVisible();
  await expect(page.locator("#btn-close-about")).toBeFocused();
  await expect(page.locator("#about-repo-link")).toHaveAttribute("href", "https://github.com/moruku36/small-yokohama");
  await page.keyboard.press("Escape");
  await expect(page.locator("#about-modal")).toBeHidden();
  await expect(page.locator("#btn-about")).toBeFocused();
});

test("opens a quiz permalink on the answer card, zooms out, steps to next quiz, and records exploration events", async ({ page }) => {
  const events: Array<Record<string, unknown>> = [];
  await page.route("**/api/event", async (route) => {
    const raw = route.request().postData();
    if (raw) events.push(JSON.parse(raw) as Record<string, unknown>);
    await route.fulfill({ status: 204, body: "" });
  });

  const firstTile = waitForTile(page);
  await page.goto("/?quiz=circle-walk&lang=ja&src=x&post=q1&intro=0");
  await firstTile;

  await expect(page.locator("#card .card-title")).toContainText("新港サークルウォーク");
  await expect(page.locator("#btn-quiz-zoom")).toContainText("少し引いて周りを見る");

  await expect
    .poll(() => events.find((e) => e.event === "map_open"))
    .toMatchObject({ event: "map_open", quiz: "circle-walk", src: "x", post: "q1", lang: "ja" });

  await page.locator("#btn-quiz-zoom").click();
  await expect(page.locator("#btn-quiz-zoom")).toContainText("スポットに寄る");
  await expect
    .poll(() => events.find((e) => e.event === "quiz_zoom_out"))
    .toMatchObject({ event: "quiz_zoom_out", quiz: "circle-walk", src: "x", post: "q1" });

  await page.locator("#btn-quiz-next").click();
  await expect(page.locator("#card .card-title")).toContainText("横浜赤レンガ倉庫");
  await expect
    .poll(() => events.find((e) => e.event === "quiz_next"))
    .toMatchObject({ event: "quiz_next", quiz: "red-brick", src: "x", post: "q1" });

  await page.keyboard.press("/");
  await expect(page.locator("#inp-search")).toBeFocused();
  await page.locator("#inp-search").fill("大さん橋");
  await page.keyboard.press("Enter");
  await expect(page.locator("#card .card-title")).toContainText("大さん橋");
  await expect
    .poll(() => events.find((e) => e.event === "explore_tap"))
    .toMatchObject({
      event: "explore_tap",
      quiz: "circle-walk",
      src: "x",
      post: "q1",
      targetKind: "poi",
      firstExplore: true,
    });
});

test("plays all seven illustrated questions, visits the map, resumes and replays on mobile", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 360, height: 680 });
  await page.goto("/?lang=ja&intro=0&sun=21");
  await page.locator("#btn-tab-places").click();
  await page.locator("#btn-play-quiz").click();
  const dialog = page.locator("#quiz-round");
  const prompt = dialog.locator(".round-prompt");
  const progress = dialog.locator(".round-progress");
  await expect(dialog).toBeVisible();
  await expect(prompt).toBeFocused();
  await page.keyboard.press("/");
  await expect(page.locator("#inp-search")).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#btn-play-quiz")).toBeFocused();
  await page.keyboard.press("Enter");
  const seen = new Set<string>();
  for (const [i] of QUIZ_SPOTS.entries()) {
    await expect(progress).toContainText(`Q ${i + 1} / 7`);
    const text = await prompt.textContent();
    const spot = QUIZ_SPOTS.find((q) => q.questionJa === text)!;
    seen.add(spot.slug);
    await expect(dialog.locator(".round-choice")).toHaveCount(3);
    await expect(dialog.locator("img")).toHaveJSProperty("complete", true);
    expect(await dialog.locator("img").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await dialog.locator(".round-choice").filter({ hasText: LOCATIONS[spot.slug][0].ja }).click();
    await expect(prompt).toContainText("正解！");
    if (i === 0) {
      await dialog.locator(".round-secondary").click();
      await expect(page.locator("#card .card-title")).toContainText(spot.answerJa);
      await expect(page.locator("#btn-resume-quiz")).toBeFocused();
      await page.locator("#btn-resume-quiz").click();
      await expect(progress).toContainText("1 問正解");
    }
    await dialog.locator(".round-primary").click();
  }
  expect(seen.size).toBe(7);
  await expect(prompt).toHaveText("7問中 7問正解");
  await expect(dialog.locator("button.round-result")).toHaveCount(7);
  await dialog.locator(".round-primary").click();
  await expect(progress).toContainText("0 問正解");
  await expect(dialog.locator(".round-choice")).toHaveCount(3);
});

test("navigates normalized search results and preserves IME composition", async ({ page }) => {
  await page.goto("/?lang=en&intro=0");
  await page.locator("#btn-tab-search").click();
  const input = page.locator("#inp-search");
  await input.fill("はんまーへっど");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(input).toBeFocused();
  await input.fill("ＨＡＭＭＥＲ　ｈｅａｄ");
  const first = page.locator("#search-results button").first();
  await input.press("ArrowDown");
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(input).toBeFocused();
  await input.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#card .card-title")).toContainText(/Hammerhead/i);
});

test("shares the real link on clipboard denial and routes to the ship itself", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new Error("denied"); },
    } });
  });
  await page.goto("/?quiz=nippon-maru&lang=en&intro=0");
  const walk = await page.locator("#link-dir-walking").getAttribute("href");
  expect(new URL(walk!).searchParams.get("destination")).toBe("35.453460,139.632450");
  await page.locator("#btn-quiz-share").click();
  await expect(page.locator("#share-url")).toHaveValue(/\/q\/nippon-maru\?lang=en$/);
  await page.keyboard.press("Escape");
  await expect(page.locator("#card")).toBeVisible();
  await page.locator("#btn-share").click();
  await expect(page.locator("#share-url")).toHaveValue(page.url());
  await expect(page.locator("#btn-share")).toHaveText("Share");
});
