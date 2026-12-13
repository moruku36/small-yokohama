const SITE_ORIGIN = "https://small-yokohama.vercel.app";
const SAFE_PARAM_RE = /^[a-zA-Z0-9_-]{1,48}$/;

const QUIZ_META = {
  "circle-walk": {
    slug: "circle-walk",
    number: 1,
    ogImagePath: "/quiz/og-circle-walk.jpg",
    questionJa: "この丸い歩道橋、横浜のどこでしょう？",
    questionEn: "Where in Yokohama is this circular skywalk?",
    answerJa: "新港サークルウォーク",
    answerEn: "Shinko Circle Walk",
  },
  "red-brick": {
    slug: "red-brick",
    number: 2,
    ogImagePath: "/quiz/og-red-brick.jpg",
    questionJa: "海に面したこの赤い屋根の建物、どこでしょう？",
    questionEn: "Which historic brick waterfront landmark in Yokohama is this?",
    answerJa: "横浜赤レンガ倉庫",
    answerEn: "Yokohama Red Brick Warehouse",
  },
  osanbashi: {
    slug: "osanbashi",
    number: 3,
    ogImagePath: "/quiz/og-osanbashi.jpg",
    questionJa: "波打つ木の屋根が海に突き出すこの場所、どこでしょう？",
    questionEn: "Where in Yokohama is this sculpted timber rooftop pier?",
    answerJa: "横浜港大さん橋国際客船ターミナル",
    answerEn: "Osanbashi International Passenger Terminal",
  },
  "yokohama-stadium": {
    slug: "yokohama-stadium",
    number: 4,
    ogImagePath: "/quiz/og-yokohama-stadium.jpg",
    questionJa: "街の真ん中にぽっかり開いた、この丸い緑の野球場はどこでしょう？",
    questionEn: "Where in central Yokohama is this circular green ballpark?",
    answerJa: "横浜スタジアム（横浜公園）",
    answerEn: "Yokohama Stadium (Yokohama Park)",
  },
  "nippon-maru": {
    slug: "nippon-maru",
    number: 5,
    ogImagePath: "/quiz/og-nippon-maru.jpg",
    questionJa: "石造りのドックに浮かぶ白い帆船、横浜のどこでしょう？",
    questionEn: "Where in Yokohama is this white tall ship moored in a stone dock?",
    answerJa: "帆船日本丸・日本丸メモリアルパーク",
    answerEn: "Sail Training Ship Nippon Maru",
  },
  "hikawa-maru": {
    slug: "hikawa-maru",
    number: 6,
    ogImagePath: "/quiz/og-hikawa-maru.jpg",
    questionJa: "海沿いの公園の目の前に係留されたこの歴史ある客船、どこでしょう？",
    questionEn: "Which historic ocean liner is moored beside this Yokohama waterfront park?",
    answerJa: "日本郵船氷川丸（山下公園）",
    answerEn: "NYK Hikawa Maru (Yamashita Park)",
  },
  hammerhead: {
    slug: "hammerhead",
    number: 7,
    ogImagePath: "/quiz/og-hammerhead.jpg",
    questionJa: "埠頭の角に立つ赤い大型クレーン、横浜のどこでしょう？",
    questionEn: "Where on the Yokohama waterfront does this historic red pier crane stand?",
    answerJa: "横浜ハンマーヘッド・50tクレーン",
    answerEn: "Yokohama Hammerhead & 50-Ton Crane",
  },
};

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeParam(val) {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return SAFE_PARAM_RE.test(trimmed) ? trimmed : null;
}

function extractSlug(req, parsedUrl) {
  const fromQuery = req && req.query && typeof req.query.slug === "string"
    ? req.query.slug
    : parsedUrl.searchParams.get("slug");
  if (fromQuery) {
    const clean = fromQuery.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(QUIZ_META, clean)) {
      return clean;
    }
    return null;
  }
  const m = /^\/q\/([a-z0-9-]+)\/?$/i.exec(parsedUrl.pathname || "");
  if (m) {
    const clean = m[1].toLowerCase();
    if (Object.prototype.hasOwnProperty.call(QUIZ_META, clean)) {
      return clean;
    }
  }
  return null;
}

function buildTargetPath(slug, parsedUrl) {
  const out = new URLSearchParams();
  out.set("quiz", slug);
  const langParam = parsedUrl.searchParams.get("lang");
  const lang = langParam === "en" ? "en" : "ja";
  out.set("lang", lang);

  for (const key of ["src", "post", "utm_source", "utm_medium", "utm_campaign"]) {
    const clean = sanitizeParam(parsedUrl.searchParams.get(key));
    if (clean) out.set(key, clean);
  }
  return { lang, targetPath: `/?${out.toString()}` };
}

async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

  if (req && req.method && req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.statusCode = 405;
    res.end("Method Not Allowed");
    return;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL((req && req.url) || "/", SITE_ORIGIN);
  } catch {
    parsedUrl = new URL("/", SITE_ORIGIN);
  }

  const slug = extractSlug(req, parsedUrl);
  if (!slug) {
    res.statusCode = 404;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>クイズが見つかりません｜Small Yokohama</title></head><body style="font-family:sans-serif;padding:2rem;background:#ebe6dc;color:#23201c;"><p>指定されたクイズページは見つかりませんでした。</p><p><a href="/">Small Yokohama トップへ戻る</a></p></body></html>',
    );
    return;
  }

  const meta = QUIZ_META[slug];
  const { lang, targetPath } = buildTargetPath(slug, parsedUrl);
  const isEn = lang === "en";
  const question = isEn ? meta.questionEn : meta.questionJa;
  const pageTitle = isEn
    ? `Where in Yokohama? Q${meta.number} · Small Yokohama`
    : `この横浜、どこだ？ Q${meta.number}｜Small Yokohama`;
  const ogTitle = isEn
    ? `Where in Yokohama? Q${meta.number}: ${question}`
    : `この横浜、どこだ？ Q${meta.number}「${question}」`;
  const ogDesc = isEn
    ? "Tap to reveal the spot on an illustrated miniature map of Yokohama with live harbor ships and buses."
    : "タップすると答えの場所がミニチュア地図で動き出します。横浜の街並みや港の船までそのまま散歩できます。";
  const canonicalUrl = `${SITE_ORIGIN}/q/${slug}`;
  const ogImageUrl = `${SITE_ORIGIN}${meta.ogImagePath}`;

  res.statusCode = 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  if (req && req.method === "HEAD") {
    res.end("");
    return;
  }

  const html = `<!doctype html>
<html lang="${isEn ? "en" : "ja"}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(pageTitle)}</title>
    <meta name="description" content="${escapeHtml(ogDesc)}" />
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Small Yokohama" />
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:title" content="${escapeHtml(ogTitle)}" />
    <meta property="og:description" content="${escapeHtml(ogDesc)}" />
    <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(ogDesc)}" />
    <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
    <meta http-equiv="refresh" content="0;url=${escapeHtml(targetPath)}" />
    <style>
      body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1c5062;color:#23201c;font-family:Georgia,"Hiragino Mincho ProN",serif;padding:24px;}
      .box{max-width:440px;background:#f6f1e7;border:1px solid #e3dac2;border-radius:6px;padding:22px 24px;box-shadow:0 12px 30px rgba(0,0,0,0.35);}
      h1{margin:0 0 8px;font-size:18px;color:#ee5d4a;}
      p{margin:0 0 16px;font-size:16px;line-height:1.5;}
      a{display:inline-block;padding:8px 14px;border-radius:4px;background:#ee5d4a;color:#fff;text-decoration:none;font-family:sans-serif;font-size:14px;font-weight:600;}
    </style>
  </head>
  <body>
    <div class="box">
      <h1>${isEn ? `Where in Yokohama? Q${meta.number}` : `この横浜、どこだ？ Q${meta.number}`}</h1>
      <p>${escapeHtml(question)}</p>
      <a href="${escapeHtml(targetPath)}">${isEn ? "Reveal on the miniature map →" : "答えをミニチュア地図で見る →"}</a>
    </div>
  </body>
</html>`;
  res.end(html);
}

handler.QUIZ_META = QUIZ_META;
handler.buildTargetPath = buildTargetPath;
module.exports = handler;
