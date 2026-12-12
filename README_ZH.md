# openroutes
推荐适合徒步旅行、骑自行车、散步等健康活动的路线，应该免费向所有人开放。

[![日本語](https://img.shields.io/badge/lang-日本語-green.svg)](./README.md)
[![English](https://img.shields.io/badge/lang-English-blue.svg)](./README_EN.md)
[![中文](https://img.shields.io/badge/lang-中文-red.svg)](./README_ZH.md)

[演示网站](https://yougikou.github.io/openroutes/)

### 项目概况
OpenRoutes 是一个基于 React Native (Expo) 构建的无服务器路线分享平台。
旨在利用 **GitHub Issues** 作为后端数据库，构建一个完全免费的生态系统。

### 架构
-   **前端:** React Native / Expo (支持 Web, iOS, Android)
-   **数据库:** GitHub Issues (元数据, 描述, 评论)
-   **认证:** GitHub OAuth
-   **存储 (当前):**
    -   图片和 GeoJSON: GitHub Releases (`inbox`) 临时暂存 -> GitHub `assets` 分支归档
    -   图片上传前会缩放、压缩并去除 EXIF，不使用 Imgur 图床

### 开发环境设置

#### 前置条件
-   Node.js (建议 v22+)
-   npm

#### 安装
```bash
npm install
```

#### 环境配置

#### 本地开发 (`.env`)
复制 `.env.example` 为 `.env`，并设置以下变量：

```ini
# 数据源 GitHub 仓库的所有者用户名
EXPO_PUBLIC_GITHUB_OWNER=your_github_username
# 数据源 GitHub 仓库名称
EXPO_PUBLIC_GITHUB_REPO=your_repo_name
# GitHub OAuth 应用的公开 Client ID
EXPO_PUBLIC_GITHUB_CLIENT_ID=your_github_oauth_client_id
# 对应的 Cloudflare Worker 根 URL（不要附加路径）
EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL=https://your-worker.your-account.workers.dev
```

#### GitHub Actions 配置
如果你使用 CI/CD (GitHub Actions)，在仓库的 Settings > Secrets and variables > Actions 中配置：

- **必须**
    - `EXPO_PUBLIC_GITHUB_OWNER`: 数据源的 GitHub 用户名。
    - `EXPO_PUBLIC_GITHUB_REPO`: 数据源的仓库名称。
- `EXPO_PUBLIC_GITHUB_CLIENT_ID`: GitHub OAuth 应用的公开 Client ID（Variable 或 Secret）。
- `EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL`: Cloudflare Worker 根 URL（Variable 或 Secret）。

- **可选 (当数据源仓库与应用仓库不同时)**
    - `ACCESS_TOKEN`: 拥有数据源仓库写入权限的个人访问令牌 (PAT)。
        - **Classic PAT:** `repo` (完全控制)
        - **Fine-grained PAT:** `Contents` (读写) 和 `Workflows` (读写)

标准 OpenStreetMap 瓦片仅在正常浏览地图时缓存；离线路线保存轨迹数据和已缓存的沿线瓦片，不会向 OSM 服务预取地图瓦片。

#### 运行
```bash
# Web 运行
npm run web

# iOS / Android (需要 Expo Go)
npm run ios
npm run android
```

### 开发目的
因为喜欢接触自然，并为这类积极健康的爱好，需要各种安全且质量高的路线信息。虽然查看了多种服务，但对于那些需要付费的服务总是感到不满意……

如果信息是由徒步旅行用户收集的，那么应该免费提供。

### 目标“全免费”
- 尽可能使用免费服务构建无服务器服务（以Github为主）
- 尽可能保持功能的简单，容易技术升级
- 能够轻松搜索、分享徒步旅行、步行、骑行路线信息
- 即使没有人使用，也可以作为个人路线记录使用
- 由于本人主要是在日本的山谷，溪流的徒步记录，所以目前默认语言为日语，支持中文和英文

### 路线投稿与归档
- 用户登录 GitHub 后选择 GPX/KML 文件，前端解析路线信息并可选上传压缩后的封面照片。
- Cloudflare Worker 使用 GitHub App 凭据将文件暂存至 GitHub Release；Issue 创建后，Action 将文件归档到 `assets` 分支并更新链接。
- 路线空间索引每日全量重建；Issue 变更不会即时刷新地图索引。
