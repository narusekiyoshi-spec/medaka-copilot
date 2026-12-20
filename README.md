# Medaka Copilot v0.1
AI-assisted resource registration and discovery platform for medaka research

メダカ系統の登録案を作り、研究者がどの語で見つけられるかを試す非公式プロトタイプ。正式な寄託、公開、DB照合、外部AIへの送信は行いません。架空データだけでお試しください。

## 3分で試す

1. GitHubの Code → Download ZIP で取得し、展開して index.html をブラウザで開きます。app.js も同じ場所に置きます。サーバーやAPIキーは不要です。
2. Finderで「体色」「retinal」などを検索します。系統名を押すと詳細が開きます。スペース区切りはAND検索です。
3. 新規登録 → カテゴリー選択 → 入力例を使う → 登録項目を確認する。架空の寄託者名と公開希望を入力し、抽出候補を原文と照合します。
4. プレビューで「JSONを保存」してから「Finderで試す」を選択します。ページを再読み込みすると追加分は消えます。保存した登録案はFinder下部から再読込できます。

JSONには連絡先とファイル名も含まれます。実データの入力、Gitへの登録や外部共有は避けてください。添付ファイル本体は処理しません。日本語・英語の記述を受け付けますが、候補抽出は主に日本語の定型表現に対応する簡易規則です。検索は文字列照合で、意味検索や翻訳はしません。

## Quick start

Extract the ZIP and open index.html locally. Search the fictional records or select Register → 入力例を使う (load example). Review suggestions, enter a fictional depositor, choose a disclosure preference and export a draft. No application is submitted. Use synthetic data only.

## 開発

Node.js 20以降で npm ci → npx playwright install chromium → npm test。src、schemas、data の変更時は npm run build で app.js を再生成してください。HTML、サンプル、生成物を一緒に管理します。

- [設計・データ仕様](design/architecture.md)
- [登録スキーマ](schemas/) / [テスト](tests/)
- [将来の情報抽出プロンプト](prompts/extract_metadata.md)
