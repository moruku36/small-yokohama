import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const RELEASE_ID = "full-yokohama-v1";
const SRC_RELEASE_DIR = join(ROOT_DIR, "viewer", "public", "releases", RELEASE_ID);
const VIEWER_DIST_DIR = join(ROOT_DIR, "viewer", "dist");
const DEPLOY_DIR = join(ROOT_DIR, "deploy-vercel");
const DST_RELEASES_DIR = join(DEPLOY_DIR, "releases");
const DST_RELEASE_DIR = join(DST_RELEASES_DIR, RELEASE_ID);

function countFilesAndBytes(dir) {
  let files = 0;
  let bytes = 0;
  const exts = new Map();
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      const full = join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        files++;
        bytes += statSync(full).size;
        const dot = entry.name.lastIndexOf(".");
        const ext = dot >= 0 ? entry.name.slice(dot).toLowerCase() : "";
        exts.set(ext, (exts.get(ext) ?? 0) + 1);
      }
    }
  };
  walk(dir);
  return { files, bytes, exts };
}

/** One hash over every release file (path and content), so any change gives all files new URLs. */
function hashDirectory(dir) {
  const hash = createHash("sha256");
  const walk = (cur, rel) => {
    const entries = readdirSync(cur, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(cur, entry.name), name);
      else if (entry.isFile()) hash.update(name).update("\0").update(readFileSync(join(cur, entry.name)));
    }
  };
  walk(dir, "");
  return hash.digest("hex").slice(0, 16);
}

function convertDziPngDirToJpeg(jobs) {
  const jobsJson = JSON.stringify(jobs);
  const psScript = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
if (-not $jpegCodec) { throw "JPEG codec unavailable" }

$jobs = @'
${jobsJson}
'@ | ConvertFrom-Json

foreach ($job in $jobs) {
  $srcRoot = [string]$job.srcDir
  $dstRoot = [string]$job.dstDir
  $quality = [long]$job.quality

  $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, $quality)

  $pngs = Get-ChildItem -LiteralPath $srcRoot -Recurse -File -Filter "*.png"
  foreach ($png in $pngs) {
    $rel = $png.FullName.Substring($srcRoot.Length).TrimStart('\\', '/')
    $dstRel = [System.IO.Path]::ChangeExtension($rel, ".jpg")
    $dstPath = Join-Path $dstRoot $dstRel
    $dstParent = Split-Path -Parent $dstPath
    if (-not (Test-Path -LiteralPath $dstParent)) {
      [System.IO.Directory]::CreateDirectory($dstParent) | Out-Null
    }
    $bmp = $null
    try {
      $bmp = New-Object System.Drawing.Bitmap($png.FullName)
      $bmp.Save($dstPath, $jpegCodec, $ep)
    } finally {
      if ($bmp -ne $null) { $bmp.Dispose() }
    }
  }
  $ep.Dispose()
}
`;

  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const res = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { cwd: ROOT_DIR, stdio: "inherit" },
  );
  if (res.status !== 0) {
    throw new Error(`PowerShell JPEG conversion failed with exit code ${res.status}`);
  }
}

function main() {
  const releaseManifestPath = join(SRC_RELEASE_DIR, "release.json");
  if (!existsSync(releaseManifestPath)) {
    throw new Error(
      `Missing ${releaseManifestPath}. Run "npm run build:full" before preparing the Vercel deploy bundle.`,
    );
  }

  console.log("[prepare-vercel] Building @small-yokohama/viewer...");
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  const buildRes = spawnSync(npmBin, ["--workspace", "@small-yokohama/viewer", "run", "build"], {
    cwd: ROOT_DIR,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (buildRes.status !== 0) {
    throw new Error(`Viewer build failed with exit code ${buildRes.status}`);
  }

  console.log("[prepare-vercel] Recreating deploy-vercel/ (preserving .vercel/)...");
  if (existsSync(DEPLOY_DIR)) {
    for (const entry of readdirSync(DEPLOY_DIR)) {
      if (entry === ".vercel") continue;
      rmSync(join(DEPLOY_DIR, entry), { recursive: true, force: true });
    }
  }
  mkdirSync(DST_RELEASE_DIR, { recursive: true });

  // Copy only built SPA entry, icons, manifest, serverless API routes, and bundled JS/CSS assets (never copy viewer/dist/releases/)
  cpSync(join(VIEWER_DIST_DIR, "index.html"), join(DEPLOY_DIR, "index.html"));
  cpSync(join(VIEWER_DIST_DIR, "assets"), join(DEPLOY_DIR, "assets"), { recursive: true });
  const apiDir = join(ROOT_DIR, "api");
  if (existsSync(apiDir)) {
    mkdirSync(join(DEPLOY_DIR, "api"), { recursive: true });
    for (const entry of readdirSync(apiDir)) {
      if (entry.endsWith(".js")) {
        cpSync(join(apiDir, entry), join(DEPLOY_DIR, "api", entry));
      }
    }
  }
  for (const staticFile of [
    "favicon.ico",
    "favicon.svg",
    "favicon-32x32.png",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "site.webmanifest",
    "og-image.jpg",
  ]) {
    const src = join(VIEWER_DIST_DIR, staticFile);
    if (!existsSync(src)) {
      throw new Error(`Missing built static asset ${src}`);
    }
    cpSync(src, join(DEPLOY_DIR, staticFile));
  }

  const srcQuizDir = join(VIEWER_DIST_DIR, "quiz");
  const dstQuizDir = join(DEPLOY_DIR, "quiz");
  for (const qImg of [
    "og-circle-walk.jpg",
    "og-red-brick.jpg",
    "og-osanbashi.jpg",
    "og-yokohama-stadium.jpg",
    "og-nippon-maru.jpg",
    "og-hikawa-maru.jpg",
    "og-hammerhead.jpg",
  ]) {
    const qSrc = join(srcQuizDir, qImg);
    if (!existsSync(qSrc)) {
      throw new Error(`Missing built quiz OGP asset ${qSrc}`);
    }
  }
  cpSync(srcQuizDir, dstQuizDir, { recursive: true });

  // Copy manifests, fixtures, and strictly lossless PNG data layers verbatim
  for (const name of ["release.json", "features.json", "landmarks.json", "qa-report.json"]) {
    cpSync(join(SRC_RELEASE_DIR, name), join(DST_RELEASE_DIR, name));
  }
  const srcBuildings = join(SRC_RELEASE_DIR, "buildings.json");
  if (existsSync(srcBuildings)) {
    cpSync(srcBuildings, join(DST_RELEASE_DIR, "buildings.json"));
  }
  for (const dirName of ["fixtures", "depth", "surface-id", "road-elevation"]) {
    cpSync(join(SRC_RELEASE_DIR, dirName), join(DST_RELEASE_DIR, dirName), { recursive: true });
  }

  // Update camera.json (dzi.format -> "jpeg") and DZI XML manifests (Format="jpg")
  const camera = JSON.parse(readFileSync(join(SRC_RELEASE_DIR, "camera.json"), "utf8"));
  camera.dzi.format = "jpeg";
  writeFileSync(join(DST_RELEASE_DIR, "camera.json"), JSON.stringify(camera, null, 2));

  for (const dziName of ["illustrated.dzi", "plain.dzi"]) {
    const xml = readFileSync(join(SRC_RELEASE_DIR, dziName), "utf8");
    const updated = xml.replace(/Format="png"/g, 'Format="jpg"');
    if (!updated.includes('Format="jpg"')) {
      throw new Error(`Failed to rewrite Format="jpg" in ${dziName}`);
    }
    writeFileSync(join(DST_RELEASE_DIR, dziName), updated, "utf8");
  }

  console.log("[prepare-vercel] Converting DZI pyramids PNG -> JPEG (quality 92/82)...");
  convertDziPngDirToJpeg([
    {
      srcDir: join(SRC_RELEASE_DIR, "illustrated_files"),
      dstDir: join(DST_RELEASE_DIR, "illustrated_files"),
      quality: 92,
    },
    {
      srcDir: join(SRC_RELEASE_DIR, "plain_files"),
      dstDir: join(DST_RELEASE_DIR, "plain_files"),
      quality: 82,
    },
  ]);

  // releases/current.json points to full-yokohama-v1 and carries the content hash the viewer
  // appends to every release URL (the files' paths do not change between deploys)
  const pointer = {
    releaseId: RELEASE_ID,
    manifestPath: `./${RELEASE_ID}/release.json`,
    updatedAt: new Date().toISOString(),
    assetVersion: hashDirectory(DST_RELEASE_DIR),
  };
  writeFileSync(join(DST_RELEASES_DIR, "current.json"), JSON.stringify(pointer, null, 2));

  const contentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://api.open-meteo.com",
    "frame-src https://www.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const vercelJson = {
    $schema: "https://openapi.vercel.sh/vercel.json",
    framework: null,
    buildCommand: null,
    installCommand: null,
    outputDirectory: ".",
    cleanUrls: true,
    rewrites: [{ source: "/q/:slug", destination: "/api/quiz-page?slug=:slug" }],
    headers: [
      {
        source: "/assets/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/quiz/(.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
      },
      {
        // Only content-hashed requests may be kept forever; the bare path can change next deploy
        source: "/releases/full-yokohama-v1/(.*)",
        has: [{ type: "query", key: "v" }],
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
        ],
      },
      {
        source: "/releases/current.json",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ],
  };
  writeFileSync(join(DEPLOY_DIR, "vercel.json"), JSON.stringify(vercelJson, null, 2));

  // Verify expected file counts and total size (< 95 MB)
  const illusStats = countFilesAndBytes(join(DST_RELEASE_DIR, "illustrated_files"));
  const plainStats = countFilesAndBytes(join(DST_RELEASE_DIR, "plain_files"));
  const depthStats = countFilesAndBytes(join(DST_RELEASE_DIR, "depth"));
  const idStats = countFilesAndBytes(join(DST_RELEASE_DIR, "surface-id"));
  const roadStats = countFilesAndBytes(join(DST_RELEASE_DIR, "road-elevation"));
  const totalStats = countFilesAndBytes(DEPLOY_DIR);

  if (illusStats.files !== 512 || illusStats.exts.get(".jpg") !== 512) {
    throw new Error(`Expected 512 .jpg files in illustrated_files, got ${illusStats.files}`);
  }
  if (plainStats.files !== 512 || plainStats.exts.get(".jpg") !== 512) {
    throw new Error(`Expected 512 .jpg files in plain_files, got ${plainStats.files}`);
  }
  for (const [label, st] of [
    ["depth", depthStats],
    ["surface-id", idStats],
    ["road-elevation", roadStats],
  ]) {
    if (st.files !== 24 || st.exts.get(".png") !== 24) {
      throw new Error(`Expected 24 .png files in ${label}, got ${st.files}`);
    }
  }

  const totalMb = totalStats.bytes / (1024 * 1024);
  if (totalMb >= 95) {
    throw new Error(`deploy-vercel size ${totalMb.toFixed(2)} MB exceeds 95 MB budget!`);
  }

  const dstBuildingsPath = join(DST_RELEASE_DIR, "buildings.json");
  const buildingsMb = existsSync(dstBuildingsPath)
    ? (statSync(dstBuildingsPath).size / (1024 * 1024)).toFixed(2)
    : "0.00";

  console.log(
    `[prepare-vercel] READY deploy-vercel/: ${totalStats.files} files, ${totalMb.toFixed(2)} MB total` +
      ` (illustrated=${(illusStats.bytes / (1024 * 1024)).toFixed(2)} MB, plain=${(plainStats.bytes / (1024 * 1024)).toFixed(2)} MB, buildings=${buildingsMb} MB)`,
  );
}

main();
