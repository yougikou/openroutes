---
name: openroutes-guardrails
version: 1.0.0
description: OpenRoutes 无服务器架构红线、GitHub Pages 静态托管规范、版本管理与 Cloudflare Worker 安全契约检查项
---

# OpenRoutes 架构红线与工程护栏

所有规划、编码、审查与测试智能体在改动 OpenRoutes 之前与交付之时，必须逐项核对本护栏。本文件与仓库根目录 [AGENTS.md](../../AGENTS.md) 保持一致，若存在冲突以 `AGENTS.md` 和用户最新指示为准。

## 1. 无服务器架构红线（零违规容忍）

- **前端托管**：静态站点部署至 GitHub Pages（`app.json` → `web.output: "static"`，构建产物 `dist/`）。
- **数据存储**：GitHub Issues 作为路线元数据存储（`components/apis/GitHubAPI.ts` 使用 `js-yaml` 解析/生成 Issue body），GitHub Releases（tag `inbox`）作为临时上传存储；配套自动化位于 `.github/workflows/update-file-to-issue.yml`、`.github/workflows/cleanup-inbox-assets.yml`、`.github/workflows/generate-routes-index.yml`。
- **边缘鉴权与上传代理**：Cloudflare Worker `github-auth-worker`（`worker/index.js`、`worker/wrangler.toml`，线上域名 `https://github-auth-worker.yougikou.workers.dev`）。
- **严禁事项**：
  1. 严禁引入任何需要常驻服务器、自建数据库或产生持续托管费用的后端依赖。
  2. 严禁在前端代码（`app/`、`components/`、`utils/`、`public/`）或 `worker/wrangler.toml` 中硬编码 Client Secret、GitHub App 私钥、Personal Access Token 或 Cloudflare API Token。
  3. 严禁提交 `.env`、`dist/` 或生成文件 `dist/version.json`。

## 2. GitHub Pages 静态路由与资源路径规范

任何涉及路由、PWA Manifest、Service Worker 或静态资源引用的改动，必须核对以下真实路径契约：

| 文件 | 必须保持的契约 |
| --- | --- |
| `app.json` | `expo.web.basePath: "openroutes"`、`expo.experiments.baseUrl: "/openroutes"`、`expo.web.scope: "/openroutes/app/"`、`expo.web.startUrl: "/openroutes/app/"`；`expo.scheme: "oproutes"` 仅用于原生深链，禁止用于 Web 路由。 |
| `public/manifest.json` | 图标路径以 `/openroutes/` 开头（`/openroutes/icon-192.png`、`/openroutes/icon-512.png`），`start_url` 与 `scope` 均为 `/openroutes/app/`。 |
| `public/.nojekyll` | 必须保留，防止 GitHub Pages Jekyll 忽略 `_expo/` 等下划线目录。 |
| `scripts/build-sw.js` | `navigateFallback: '/openroutes/index.html'`；`globIgnores` 必须包含 `'**/version.json'`；`importScripts` 必须保留 `['sw-custom.js', 'map-tile-sw.js']`；`maximumFileSizeToCacheInBytes` 当前为 `10 * 1024 * 1024`。 |
| `app/` (Expo Router) | 注意本仓库无 `src/` 目录，Web 路由入口位于 `app/index.tsx`、`app/view.tsx`、`app/en/index.tsx`、`app/zh/index.tsx` 与 `app/app/**`。新增页面不得假设站点部署在域根目录 `/`。 |
| `components/screens/SettingScreen.tsx` | 通过 `/openroutes/version.json?check=<timestamp>` 配合 `{ cache: 'no-store' }` 检查更新，并通过 `navigator.serviceWorker.getRegistration('/openroutes/')` 管理 SW。 |

## 3. 版本号与更新通知规则（同步自 `AGENTS.md`）

- 以下三处版本号必须严格一致（当前基线为 `1.3.1`）：
  1. `package.json` 的 `version`
  2. `package-lock.json` 的根 `version` 字段（`version` 与 `packages[""].version`）
  3. `app.json` 的 `expo.version`
- `scripts/write-version.js` 在 `npm run predeploy` 时校验 `package.json` 与 `app.json` 版本一致并生成 `dist/version.json`；**禁止**手改或提交 `dist/version.json`。
- 每次生产发布前按 SemVer 递增版本号（修复 patch、向后兼容功能 minor、破坏性变更 major）。
- `dist/version.json` 必须排除在 Workbox 预缓存之外；Settings 中的强制刷新流程**严禁**清除离线地图瓦片缓存（`osm-tiles`）及离线路线数据缓存（`offline-route-data`）。

## 4. Cloudflare Worker OAuth 与上传契约检查项

改动 `worker/index.js`、`worker/wrangler.toml` 或 `components/apis/GitHubAPI.ts` 时，逐项检查：

- **CORS 边界**：`CORS_ALLOWED_ORIGINS`（`worker/wrangler.toml` 当前为 `https://yougikou.github.io,http://localhost:8081,http://127.0.0.1:8081`）。必须校验 `Origin`（非法来源返回 `403`）、设置 `Vary: Origin`、正确处理 `OPTIONS` 预检请求，禁止擅自放开为 `*`。
- **环境变量边界**：
  - 公开前端变量（参考 `.env.example` 与 `.github/workflows/deploy.yml`）：`EXPO_PUBLIC_GITHUB_OWNER`、`EXPO_PUBLIC_GITHUB_REPO`、`EXPO_PUBLIC_GITHUB_CLIENT_ID`、`EXPO_PUBLIC_GITHUB_AUTH_WORKER_URL`（不含端点路径）、`EXPO_PUBLIC_GA_MEASUREMENT_ID`。
  - Worker Secret（仅在 Cloudflare 后台配置）：`GITHUB_CLIENT_SECRET`、`GITHUB_APP_PRIVATE_KEY`（以及后台配置的 `GITHUB_APP_ID`、`GITHUB_APP_INSTALLATION_ID`）。
- **端点契约**（`worker/index.js`）：
  1. `POST /exchange-token`：校验 `code` 为非空字符串，仅通过 Worker 向 `https://github.com/login/oauth/access_token` 交换 Token。
  2. `POST /upload?type=geojson|image&name=...`：必须校验 Bearer Token（调用 `api.github.com/user`）、触发 `UPLOAD_RATE_LIMITER`（当前 20 次 / 60 秒）、限制 `MAX_UPLOAD_BYTES`（25 MB）；GeoJSON 必须校验 `FeatureCollection` + `features` 数组；图片必须校验文件魔数（magic bytes）；上传至 `inbox` Release 后返回 HMAC-SHA256 签名的 `cleanupToken`。
  3. `POST /cleanup`：校验 Bearer Token、限流、请求体上限（32 KB）、`receipts` 数量（1~10）、HMAC 签名、归属用户 `userId` 及过期时间 `expiresAt`。
  4. `POST /labels`：校验 Bearer Token、限流、`issueNumber` 合法性、`type`（`hiking|walking|cycling`）和 `difficulty`（`easy|normal|moderate|hard`）白名单、Issue 创建者必须与当前用户一致，且 Issue body 必须匹配 `inbox` GeoJSON 链接。
- **CI 触发注意**：改动 `worker/**` 会额外触发 `.github/workflows/deploy-worker.yml`，合并至 `main` 后需确认 `Deploy to GitHub Pages` 与 `Deploy Cloudflare Worker` 均成功。

## 5. 移动端 / 桌面端 PWA 响应式与离线容错

- 涉及界面改动须同时兼顾移动端竖屏（`orientation: "portrait"`，安全区与底部 Tab 栏 `app/app/(tabs)/_layout.tsx`）与桌面端宽屏布局。
- 涉及地图或资源加载时必须保留 Web 与 Native 兼容分支（如 `Platform.OS === 'web'` 条件加载 Leaflet，参见 `components/screens/MapScreen.tsx`、`components/screens/WorldMapScreen.tsx`、`utils/offlineMapUtils.ts`、`utils/FileHelper.ts`）。
- 必须保留加载态、空态与弱网/离线降级体验，不因外部网络失败（如 GitHub API 限流、OSM 瓦片超时、unpkg CSS 不可达）造成白屏崩溃。

## 6. 仓库真实校验命令

本仓库当前 **Node 要求 `>=22.0.0`**（CI 使用 Node 22 + `npm ci`）。`package.json` 实际脚本如下：

- `npm run typecheck`：`tsc --noEmit`（注意 `tsconfig.json` 当前为 `"strict": false`，修改代码时应尽量避免隐式 `any`）
- `npm run predeploy`：`expo export -p web && node scripts/write-version.js && node scripts/build-sw.js`
- `npm run web`：`expo start --web`

> 注意：截至 `.orca` 自举时，仓库尚未配置 `lint` 或 `test` npm script，也未安装 Jest/Vitest/ESLint。任何智能体**不得**虚构 `npm run lint` 或 `npm test` 命令；如需执行单元测试，可使用 Node 22 内置 `node --test` 或先经协调者确认测试框架选型。
