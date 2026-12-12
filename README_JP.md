# OpenRoutes - 分散型アウトドアログ 🌲🚵‍♂️

自然を探索し、足跡を記録する。完全無料で、データはあなたの手に。

[![日本語](https://img.shields.io/badge/lang-日本語-green.svg)](./README_JP.md)
[![English](https://img.shields.io/badge/lang-English-blue.svg)](./README_EN.md)
[![中文](https://img.shields.io/badge/lang-中文-red.svg)](./README.md)

[🌐 公式サイトへ](https://yougikou.github.io/openroutes/)

## 🌟 OpenRoutes とは？

OpenRoutes は、React Native (Expo) で構築された **サーバーレス (Serverless)** のアウトドア・ルート共有プラットフォームです。

他のプラットフォームと異なり、**GitHub をデータベースとして使用します**。つまり：
- **完全無料**：サブスクリプション費用も、広告もありません。
- **データの自律性**：ルートデータは閉鎖的なプライベートサーバーではなく、公開された GitHub リポジトリに保存されます。
- **コミュニティ主導**：各 Issue がルートであり、各 Comment が交流です。

## 📖 ユーザーガイド：使い方

分散型のアウトドアの旅を始めるための簡単な3ステップ。

### 1. GitHub アカウントを接続する 🔗
画面下部の **設定** タブをタップし、**接続** をタップしてログインします。
- **なぜログインが必要ですか？** 悪用を防ぎ、API制限を回避するために、身元確認が必要です。
- **権限の説明**：ルートの投稿やコメントができるように、Issue の読み書き権限が必要です。

### 2. ルートを探す (Explore) 🗺️
ホーム画面で、コミュニティが共有したハイキングやサイクリングのルートを閲覧できます。
- **マップモード**：リスト内のルートをタップすると、詳細な地図ページに入ります。
- **データのダウンロード**：**GPX** または **KML** ファイルのエクスポートに対応しており、時計や GPS デバイスにインポートできます。

### 3. 足跡を共有する (Share) 📝
画面下部の **Share** (共有) タブをタップして、記録をアップロードします。
- **ファイルのアップロード**：`.gpx` または `.kml` ファイルを選択します。
- **自動解析**：システムが距離、上昇量、所要時間を自動的に計算します。
- **写真の追加**：写真を投稿できます。送信前に画像を縮小・圧縮し、EXIF メタデータを削除します。
- **公開**：送信ボタンをタップすると、あなたのルートが自動的に GitHub Issue として生成されます！

---

## 🔒 データはどのように保存されますか？

OpenRoutes は独自の **Git-as-Backend** アーキテクチャを採用しています：

1.  **ルートメタデータ (Metadata)**：タイトル、説明、難易度などの情報は、**GitHub Issue** の本文に (YAML 形式で) 保存されます。
2.  **ルートファイル (GeoJSON)**：投稿時は **GitHub Releases** (`inbox`) に一時保存し、Action が `assets` ブランチへ移します。
3.  **画像 (Images)**：画像も同じ GitHub の一時保存・アーカイブ処理を使い、最終的に `assets/images` に保存します。Imgur は使用しません。

---

## 🛠️ デプロイと開発ガイド

開発者の方、または独自の OpenRoutes インスタンスをデプロイしたい方は、以下の手順を参考にしてください。

### 前提条件
-   Node.js (v22+ 推奨)
-   npm

### インストール
```bash
npm install
```

### 環境設定

#### ローカル開発 (`.env`)
`.env.example` を `.env` にコピーし、データソースと認証ゲートウェイを設定します：

```ini
# データソースとなる GitHub リポジトリの所有者 (例: yougikou)
EXPO_PUBLIC_GITHUB_OWNER=your_github_username
# データソースとなる GitHub リポジトリ名 (例: openroutes-data)
EXPO_PUBLIC_GITHUB_REPO=your_repo_name
# GitHub OAuth アプリの公開 Client ID
EXPO_PUBLIC_GITHUB_CLIENT_ID=your_github_oauth_client_id
# 対応する Cloudflare Worker のルート URL（パスは付けない）
EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL=https://your-worker.your-account.workers.dev
```

#### GitHub Actions Secrets (CI/CD 用)
GitHub Actions で自動ビルドを行う場合、リポジトリ設定で Secrets を追加する必要があります：

- `EXPO_PUBLIC_GITHUB_OWNER`: データソースのユーザー名
- `EXPO_PUBLIC_GITHUB_REPO`: データソースのリポジトリ名
- `EXPO_PUBLIC_GITHUB_CLIENT_ID`: GitHub OAuth アプリの公開 Client ID
- `EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL`: Cloudflare Worker のルート URL
- `ACCESS_TOKEN`: (オプション) データソースがプライベートリポジトリや別リポジトリにある場合、読み書き権限を持つ PAT が必要です。

`EXPO_PUBLIC_GITHUB_CLIENT_ID` と `EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL` も GitHub Actions Variables（または Secrets）に設定してください。セルフホスト時は `worker/wrangler.toml` で Worker の OAuth Client ID、データリポジトリ、`CORS_ALLOWED_ORIGINS` を設定します。

### プロジェクトの実行
```bash
# Web 版を起動
npm run web

# iOS / Android を起動 (Expo Go が必要)
npm run ios
npm run android
```

---

## 🚀 ロードマップ (Roadmap)

私たちは、最も純粋なアウトドアコミュニティを作ることに尽力しています。以下は開発ロードマップです：

### ✅ 第1フェーズ：コア機能 (完了)
- [x] **GitHub ログインと認証**：安全な OAuth フロー。
- [x] **GPX/KML 解析**：フロントエンドでの距離と時間の自動計算。
- [x] **地図の可視化**：Leaflet ベースのインタラクティブマップ。
- [x] **Issue CMS**：GitHub Issue を利用したコンテンツ管理。
- [x] **PWA サポート**：スマホのホーム画面にインストールでき、基本機能をオフラインで利用可能。
- [x] **多言語対応**：日本語、英語、中国語の切り替えに対応。
- [x] **スマートフィルタリング**：種類、難易度、距離、時間でルートを絞り込み。

### ✅ 第2フェーズ：分散投稿と体験の向上 (完了)
- [x] **GitHub 画像ストレージ**：画像を縮小・圧縮し、EXIF を削除して `assets` ブランチへ保存。Imgur は使用しません。
- [x] **オープン投稿**：GitHub ユーザーが Worker 経由で投稿できます。ユーザーごとの頻度制限と、公開前に確実に失敗した投稿の一時ファイル削除に対応。
- [x] **セルフホスト設定**：OAuth Client ID、Worker URL、CORS 許可元をデプロイごとに設定可能。
- [x] **オフラインルートの保存とダークモード**：ルートの GeoJSON を保存し、沿線タイルの参照を整理します。標準 OSM 地図は通常の閲覧時のみキャッシュし、事前取得は行いません。
- [x] **ルート索引を毎日全件再生成**：即時更新は行わず、新規・クローズ済みルートは次回の日次実行後に反映されます。

### 🔮 第3フェーズ：エコシステムの拡張 (将来)
- [ ] **マルチリポジトリ対応**：ユーザーが設定でデータソースを切り替えられるようにします（例：「自分のプライベートリポジトリを見る」vs「コミュニティの厳選を見る」）。
- [ ] **ソーシャル機能**：アプリ内で Issue コメントを直接レンダリングし、「いいね」や議論をサポート。
- [ ] **イベントの組織**：Issue ベースのイベント申し込み機能。

---

### ❤️ 開発の初志
大自然はすべての人のものです。私たちは、質の高いアウトルート情報が有料の壁によって遮られるべきではないと信じています。OpenRoutes は、ハイキング、サイクリング、探検を愛するすべての友人のために作られました。情報を自由に流し、足跡を山川に広げましょう。
