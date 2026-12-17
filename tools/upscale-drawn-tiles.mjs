// Upscales every hand/AI-drawn tile 4x with Real-ESRGAN, so the panorama's full-resolution level is
// built from real detail instead of a 1.9x bilinear stretch of the 1024 px drawings.
//
//   node tools/upscale-drawn-tiles.mjs [--force]
//
// Needs realesrgan-ncnn-vulkan (https://github.com/xinntao/Real-ESRGAN/releases, v0.2.5.0) and a
// Vulkan GPU. Set REALESRGAN_BIN to the executable, or unpack it to ~/.cache/realesrgan/bin.
// Output goes to data/drawn-tiles-hires/ (gitignored); build:full uses it when present.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MODEL = "realesrgan-x4plus"; // keeps thin rails and lane marks; the anime model merges them
const SRC_DIR = path.resolve("data/drawn-tiles");
const OUT_DIR = path.resolve("data/drawn-tiles-hires");
const exe =
  process.env.REALESRGAN_BIN ??
  path.join(os.homedir(), ".cache", "realesrgan", "bin", `realesrgan-ncnn-vulkan${process.platform === "win32" ? ".exe" : ""}`);

if (!fs.existsSync(exe)) {
  console.error(`[upscale] realesrgan-ncnn-vulkan not found at ${exe}. Set REALESRGAN_BIN.`);
  process.exit(1);
}
const force = process.argv.includes("--force");
fs.mkdirSync(OUT_DIR, { recursive: true });

const tiles = fs.readdirSync(SRC_DIR).filter((f) => /^tile_-?\d+_-?\d+\.png$/.test(f)).sort();
let done = 0;
for (const name of tiles) {
  const src = path.join(SRC_DIR, name);
  const dst = path.join(OUT_DIR, name);
  if (!force && fs.existsSync(dst) && fs.statSync(dst).mtimeMs >= fs.statSync(src).mtimeMs) continue;
  const t0 = Date.now();
  const r = spawnSync(exe, ["-i", src, "-o", dst, "-n", MODEL, "-s", "4", "-f", "png"], {
    cwd: path.dirname(exe),
    encoding: "utf8",
  });
  if (r.status !== 0 || !fs.existsSync(dst)) {
    console.error(`[upscale] ${name} failed (exit ${r.status}): ${(r.stderr || "").slice(-400)}`);
    process.exit(1);
  }
  done++;
  console.log(`[upscale] ${name} -> 4x in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
console.log(`[upscale] ${done} upscaled, ${tiles.length - done} already up to date (${MODEL}).`);
