# 「この横浜、どこだ？」SNS出題キット（第1弾・全3問）

SNSで切り抜き画像と問いかけを投稿し、リンクをタップすると **Small Yokohama** のミニチュア地図がそのまま答えの場所へズームして動き出す企画の投稿用テンプレートと計測手順です。

- **個別 OGP カード（ネタバレなし）**: 各URL `/q/<slug>` はそのスポット専用の切り抜き画像（`1200×630`）と出題文だけを OGP に表示し、開くと答えカード＆周辺のバス・客船・歩道橋のアニメーションが再生されます。
- **アプリ内導線**: 上部メニュー「名所 / Places」先頭の「この横浜、どこだ？（3問）」からも同じ3問を遊べます。

---

## 第1問：新港サークルウォーク（丸い形が目を引く1問目）

- **添付する画像**: `docs/sns-quiz/q1-circle-walk.png`（1080×1080）
- **投稿用リンク（X）**: `https://small-yokohama.vercel.app/q/circle-walk?src=x&post=q1`
- **投稿用リンク（LINE）**: `https://small-yokohama.vercel.app/q/circle-walk?src=line&post=q1`

### 投稿文例（X / Threads）
```text
【この横浜、どこだ？ Q1】
この丸い歩道橋、横浜のどこでしょう？

タップすると答えの場所がミニチュア地図で動き出します👇（少し引くと近くの名所との位置関係も分かります）
https://small-yokohama.vercel.app/q/circle-walk?src=x&post=q1
```

---

## 第2問：横浜赤レンガ倉庫（横浜に詳しくなくても答えやすい2問目）

- **添付する画像**: `docs/sns-quiz/q2-red-brick.png`（1080×1080）
- **投稿用リンク（X）**: `https://small-yokohama.vercel.app/q/red-brick?src=x&post=q2`
- **投稿用リンク（LINE）**: `https://small-yokohama.vercel.app/q/red-brick?src=line&post=q2`

### 投稿文例（X / Threads）
```text
【この横浜、どこだ？ Q2】
海に面したこの赤い屋根の建物、どこでしょう？

タップするとイラスト地図の中で答えと周囲のバス・客船が動き出します👇
https://small-yokohama.vercel.app/q/red-brick?src=x&post=q2
```

---

## 第3問：横浜港大さん橋国際客船ターミナル（造形が印象的な3問目）

- **添付する画像**: `docs/sns-quiz/q3-osanbashi.png`（1080×1080）
- **投稿用リンク（X）**: `https://small-yokohama.vercel.app/q/osanbashi?src=x&post=q3`
- **投稿用リンク（LINE）**: `https://small-yokohama.vercel.app/q/osanbashi?src=line&post=q3`

### 投稿文例（X / Threads）
```text
【この横浜、どこだ？ Q3】
波打つ木の屋根が海に突き出すこの場所、横浜のどこでしょう？

開くと答えの場所と東京湾を行き交う客船が動き出します👇
https://small-yokohama.vercel.app/q/osanbashi?src=x&post=q3
```

---

## 流入数・別スポット/乗り物タップ率の確認方法

各投稿の `src` / `post` パラメータはブラウザのセッションID（Cookieなし・個人識別情報なしの一時ID）とともに `/api/event` へ送られ、Vercel 本番ログに構造化JSON（`tag: "sy_evt"`）として記録されます。

手元のリポジトリで以下を実行すると、本番ログから投稿別の集計表をそのまま出力できます：

```powershell
# 過去7日間の Vercel 本番ログを集計
npm.cmd run stats:quiz

# 期間を変える場合（例: 過去30日 / 24時間）
npm.cmd run stats:quiz -- --since 30d
npm.cmd run stats:quiz -- --since 24h
```

集計される主な指標：
- **Opens (`map_open`)**: その投稿リンクから地図を開いたユニークセッション数
- **Explored (`explore_tap`)**: 地図を開いたあと、別の建物・名所・バス・電車・客船・飛行機・AIR CABIN・乗車モードを1回以上タップした人数
- **Tap Rate (`Explored / Opens`)**: 「開いたあとも街に興味を持って触ってくれた割合」
- **Zoom-out (`quiz_zoom_out`)**: 「少し引いて周りを見る」を押した人数
- **Targets**: タップされた対象の内訳（`feature` / `landmark` / `vehicle` / `portcall` / `train` 等）
