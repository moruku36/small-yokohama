import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, "..");
const TILES_DIR = join(
  ROOT_DIR,
  "viewer",
  "public",
  "releases",
  "full-yokohama-v1",
  "illustrated_files",
  "14",
);
const QUIZ_OG_DIR = join(ROOT_DIR, "viewer", "public", "quiz");
const SNS_PNG_DIR = join(ROOT_DIR, "docs", "sns-quiz");

const IMAGE_W = 15488;
const IMAGE_H = 5888;
const TILE_SIZE = 512;

export const QUIZ_CROP_JOBS = [
  {
    slug: "circle-walk",
    centerX: 6495,
    centerY: 3935,
    squareSize: 620,
    ogW: 920,
    ogH: 483,
    snsOut: join(SNS_PNG_DIR, "q1-circle-walk.png"),
    ogOut: join(QUIZ_OG_DIR, "og-circle-walk.jpg"),
  },
  {
    slug: "red-brick",
    centerX: 5620,
    centerY: 4030,
    squareSize: 860,
    ogW: 1160,
    ogH: 609,
    snsOut: join(SNS_PNG_DIR, "q2-red-brick.png"),
    ogOut: join(QUIZ_OG_DIR, "og-red-brick.jpg"),
  },
  {
    slug: "osanbashi",
    centerX: 4580,
    centerY: 4540,
    squareSize: 1180,
    ogW: 1500,
    ogH: 788,
    snsOut: join(SNS_PNG_DIR, "q3-osanbashi.png"),
    ogOut: join(QUIZ_OG_DIR, "og-osanbashi.jpg"),
  },
  {
    slug: "yokohama-stadium",
    centerX: 4140,
    centerY: 2180,
    squareSize: 820,
    ogW: 1120,
    ogH: 588,
    snsOut: join(SNS_PNG_DIR, "q4-yokohama-stadium.png"),
    ogOut: join(QUIZ_OG_DIR, "og-yokohama-stadium.jpg"),
  },
  {
    slug: "nippon-maru",
    centerX: 7945,
    centerY: 2845,
    squareSize: 520,
    ogW: 780,
    ogH: 410,
    snsOut: join(SNS_PNG_DIR, "q5-nippon-maru.png"),
    ogOut: join(QUIZ_OG_DIR, "og-nippon-maru.jpg"),
  },
  {
    slug: "hikawa-maru",
    centerX: 2810,
    centerY: 4215,
    squareSize: 680,
    ogW: 960,
    ogH: 504,
    snsOut: join(SNS_PNG_DIR, "q6-hikawa-maru.png"),
    ogOut: join(QUIZ_OG_DIR, "og-hikawa-maru.jpg"),
  },
  {
    slug: "hammerhead",
    centerX: 6795,
    centerY: 4615,
    squareSize: 760,
    ogW: 1040,
    ogH: 546,
    snsOut: join(SNS_PNG_DIR, "q7-hammerhead.png"),
    ogOut: join(QUIZ_OG_DIR, "og-hammerhead.jpg"),
  },
];

function clampCrop(centerX, centerY, w, h) {
  const x = Math.max(0, Math.min(IMAGE_W - w, Math.round(centerX - w * 0.5)));
  const y = Math.max(0, Math.min(IMAGE_H - h, Math.round(centerY - h * 0.5)));
  return { x, y, w, h };
}

function main() {
  if (!existsSync(TILES_DIR)) {
    throw new Error(`Missing illustrated level-14 tiles directory: ${TILES_DIR}`);
  }
  mkdirSync(QUIZ_OG_DIR, { recursive: true });
  mkdirSync(SNS_PNG_DIR, { recursive: true });

  const tasks = [];
  for (const job of QUIZ_CROP_JOBS) {
    const sq = clampCrop(job.centerX, job.centerY, job.squareSize, job.squareSize);
    const og = clampCrop(job.centerX, job.centerY, job.ogW, job.ogH);
    tasks.push({
      srcX: sq.x,
      srcY: sq.y,
      srcW: sq.w,
      srcH: sq.h,
      outW: 1080,
      outH: 1080,
      format: "png",
      outPath: job.snsOut,
    });
    tasks.push({
      srcX: og.x,
      srcY: og.y,
      srcW: og.w,
      srcH: og.h,
      outW: 1200,
      outH: 630,
      format: "jpeg",
      quality: 90,
      outPath: job.ogOut,
    });
  }

  const payloadJson = JSON.stringify({
    tilesDir: TILES_DIR,
    imageW: IMAGE_W,
    imageH: IMAGE_H,
    tileSize: TILE_SIZE,
    tasks,
  });

  const psScript = `
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
if (-not $jpegCodec) { throw "JPEG codec unavailable" }

$cfg = @'
${payloadJson}
'@ | ConvertFrom-Json

$tilesDir = [string]$cfg.tilesDir
$imgW = [int]$cfg.imageW
$imgH = [int]$cfg.imageH
$ts = [int]$cfg.tileSize

foreach ($t in $cfg.tasks) {
  $srcX = [int]$t.srcX
  $srcY = [int]$t.srcY
  $srcW = [int]$t.srcW
  $srcH = [int]$t.srcH
  $outW = [int]$t.outW
  $outH = [int]$t.outH

  $col0 = [Math]::Floor($srcX / $ts)
  $col1 = [Math]::Floor(($srcX + $srcW - 1) / $ts)
  $row0 = [Math]::Floor($srcY / $ts)
  $row1 = [Math]::Floor(($srcY + $srcH - 1) / $ts)

  $cropBmp = New-Object System.Drawing.Bitmap($srcW, $srcH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $cg = [System.Drawing.Graphics]::FromImage($cropBmp)
  try {
    for ($col = $col0; $col -le $col1; $col++) {
      $tileXStart = $col * $ts
      $tileInnerW = [Math]::Min($ts, $imgW - $tileXStart)
      $leftOverlap = if ($col -eq 0) { 0 } else { 1 }
      for ($row = $row0; $row -le $row1; $row++) {
        $tileYStart = $row * $ts
        $tileInnerH = [Math]::Min($ts, $imgH - $tileYStart)
        $topOverlap = if ($row -eq 0) { 0 } else { 1 }
        $tilePath = Join-Path $tilesDir ("{0}_{1}.png" -f $col, $row)
        if (-not (Test-Path -LiteralPath $tilePath)) {
          throw ("Missing tile: " + $tilePath)
        }

        $ix0 = [Math]::Max($srcX, $tileXStart)
        $iy0 = [Math]::Max($srcY, $tileYStart)
        $ix1 = [Math]::Min($srcX + $srcW, $tileXStart + $tileInnerW)
        $iy1 = [Math]::Min($srcY + $srcH, $tileYStart + $tileInnerH)
        $iw = $ix1 - $ix0
        $ih = $iy1 - $iy0
        if ($iw -le 0 -or $ih -le 0) { continue }

        $tileBmp = New-Object System.Drawing.Bitmap($tilePath)
        try {
          $srcRect = New-Object System.Drawing.Rectangle(($leftOverlap + ($ix0 - $tileXStart)), ($topOverlap + ($iy0 - $tileYStart)), $iw, $ih)
          $dstRect = New-Object System.Drawing.Rectangle(($ix0 - $srcX), ($iy0 - $srcY), $iw, $ih)
          $cg.DrawImage($tileBmp, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
        } finally {
          $tileBmp.Dispose()
        }
      }
    }
  } finally {
    $cg.Dispose()
  }

  $outBmp = New-Object System.Drawing.Bitmap($outW, $outH, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $og = [System.Drawing.Graphics]::FromImage($outBmp)
  try {
    $og.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $og.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $og.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $og.DrawImage($cropBmp, (New-Object System.Drawing.Rectangle(0, 0, $outW, $outH)), (New-Object System.Drawing.Rectangle(0, 0, $srcW, $srcH)), [System.Drawing.GraphicsUnit]::Pixel)
    $parent = Split-Path -Parent $t.outPath
    if (-not (Test-Path -LiteralPath $parent)) { [System.IO.Directory]::CreateDirectory($parent) | Out-Null }
    if ($t.format -eq "jpeg") {
      $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$t.quality)
      try {
        $outBmp.Save($t.outPath, $jpegCodec, $ep)
      } finally {
        $ep.Dispose()
      }
    } else {
      $outBmp.Save($t.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    }
  } finally {
    $og.Dispose()
    $outBmp.Dispose()
    $cropBmp.Dispose()
  }
  Write-Output ("Generated: " + $t.outPath)
}
`;

  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const res = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { cwd: ROOT_DIR, stdio: "inherit" },
  );
  if (res.status !== 0) {
    throw new Error(`generate-quiz-images failed with exit code ${res.status}`);
  }
}

const isEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  main();
}
