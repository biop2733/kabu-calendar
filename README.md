# 月イベント

株の月ごとのイベントと、年ごとの記録・ルール・格言を、PC とスマホのブラウザで読み書きするツール。

- 画面は `index.html` 1ファイル（GitHub Pages で配る）
- データは利用者が別に用意する非公開リポジトリの JSON。読み書きは GitHub の API を使う
- 外部ライブラリ・CDN・Web フォントは使わない

## ビルド

```bash
node build.js
```

- `src/` の各ファイルを `build.js` の `FILES` の順につなぎ、`index.html` を書く
- `index.html` は生成物。手で直さない
- 禁止の書き方（`innerHTML` など）やトップレベルの名前の重複があると、書かずに終了コード1

## 試験

```bash
node --test "tests/*.test.js"
```

- Node.js の標準テスト機能だけを使う（`npm install` は要らない）
- 試験の見本データ（`tests/fixtures.js`）は架空のもの
