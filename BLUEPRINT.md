# OpenRoutes Product & Architecture Blueprint (V2.0)

> 更新时间：2026-11-08  
> 适用范围：`openroutes` Web / PWA 与 Native（iOS / Android）全平台演进规划

---

## 1. 愿景与核心原则（Vision & Principles）

打造一个**完全免费、去中心化、由社区驱动**的户外路线共享平台（涵盖徒步 Hiking、步行 Walking、骑行 Cycling），依托 Serverless 与 **Git-as-Backend** 架构实现低成本可持续运营与用户数据自主。

核心原则：
1. **零强制付费与零中心化锁定**：不设私有数据库壁垒，路线数据以开放格式（GitHub Issues + GeoJSON）公开或受控存储于 GitHub 仓库。
2. **安全与隐私优先**：密钥不入客户端代码；坚持户外免责边界，并在工具层面帮助用户避免轨迹与照片泄露个人隐私。
3. **离线可靠、移动优先**：面向真实户外弱网/无网场景，确保路线信息、轨迹文件与地形参考在野外可用。
4. **可自托管（Self-hostable）**：任何人均可 Fork 代码与数据仓库，通过环境变量快速部署独立实例或个人户外日志。

---

## 2. 服务蓝图与用户旅程（Service Blueprint）

| 阶段 | 用户行为 | 系统交互（现状 / 规划） | 后端与自动化流程 |
| :--- | :--- | :--- | :--- |
| **Discover（发现）** | 浏览列表、关键词搜索、地图聚合查找与多维筛选。 | 列表页分页拉取 Issues；地图页加载 `routes-index.geojson` 并做客户端筛选与点聚合。<br>*(M3)* 统一列表页筛选排序与地图关键词搜索。 | `GET /repos/{owner}/{repo}/issues`<br>`raw.githubusercontent.com/.../assets/routes-index.geojson` |
| **View Detail（详情）** | 点击路线卡片或地图气泡查看详情。 | 展示标题、作者、距离、耗时、标签、封面与描述。<br>*(M1)* 补全 GPX/KML 导出与轨迹预览。<br>*(M3)* 展示累计爬升/下降与交互式海拔剖面图。 | 按 Issue ID 拉取详情及对应 `.geojson` 轨迹数据。 |
| **Offline（离线）** | 缓存路线地图用于野外无网浏览。 | Web/PWA 通过 Cache API 缓存外接矩形范围 OSM 瓦片。<br>*(M5)* 改为沿线走廊（Corridor）瓦片缓存 + GeoJSON/详情全量离线包 + 按路线精准清理存储。 | Service Worker (`map-tile-sw.js` + `workbox`) 与浏览器 Cache Storage / AsyncStorage。 |
| **Download（导出）** | 点击导出 GPX 或 KML。 | 客户端将 GeoJSON 实时转换为 GPX/KML 并触发下载或原生分享。 | 纯客户端转换（`togpx` / `geojson-to-kml`）。 |
| **Create & Publish（发布）** | 登录 GitHub，上传 GPX/KML 与照片，填写补充信息并发布。 | 自动解析日期、距离、耗时、起终点；GeoJSON 传至 `inbox` Release（Web 经 Worker 代理 CORS），图片传 Imgur，随后创建 Issue。<br>*(M2)* 图片去 Imgur 化并解决非仓库协作者投稿权限。<br>*(M3)* 支持首尾隐私脱敏裁剪、大轨迹抽稀与海拔统计提取。 | `POST /repos/{owner}/{repo}/issues`<br>Cloudflare Worker (`/exchange-token`, `/proxy-upload`) |
| **Ingest & Index（入库与索引）** | — | Issue 创建后触发 Action 转存 `assets/geojson/{id}.geojson`、重写 Issue 正文并删除 `inbox` 临时文件；定时任务生成 `routes-index.geojson`。<br>*(M2)* 改为 Issue 生命周期事件驱动即时增量更新（含关闭/编辑同步）与图片转存。 | GitHub Actions:<br>`update-file-to-issue.yml`<br>`generate-routes-index.yml` |
| **Engage（互动与生态）** | 评论路况、点赞收藏、切换数据源仓库。 | *(M4)* App 内查看与发布 Issue 评论/Reactions；设置页支持在社区库与个人私有库间切换。 | GitHub Comments / Reactions API & 动态数据源配置。 |

---

## 3. 系统架构演进（System Architecture）

### 3.1 当前状态（V1.x 基线）
* **前端框架**：Expo SDK 54（`expo-router` v6、React 19、React Native Web、React Native Paper MD3、FlashList v2、Reanimated 4），主要运行于 **Web / PWA**（部署于 GitHub Pages `/openroutes`），Native 地图与离线页当前为占位状态。
* **地图与地理计算**：Web 端基于 `leaflet` + `react-leaflet` + `react-leaflet-cluster`；地理处理基于 `@turf/turf`、`@mapbox/togeojson`、`togpx`、`geojson-to-kml`。
* **后端数据库**：GitHub Issues（`route` 标签 + YAML 正文存储结构化元数据）。
* **空间索引**：`assets` 分支 `routes-index.geojson`（每日定时任务生成，含起点 Point 坐标及基础属性）。
* **文件持久化流水线**：前端上传 `.geojson` 至固定 Release (`inbox`) → GitHub Action (`update-file-to-issue.yml`) 转存至 `assets/geojson/{issueNumber}.geojson` 并回写 Issue 正文为 Raw URL → 清理临时 Asset。
* **认证与跨域代理**：Cloudflare Worker (`worker/index.js`) 安全保管 `GITHUB_CLIENT_SECRET` 完成 OAuth Token 交换，并提供 `/proxy-upload` 转发上传请求。
* **图片存储**：Imgur 匿名 Client-ID（外链托管，存在失效、地区可访问性与非去中心化风险）。
* **离线能力**：`workbox-build` 预缓存应用壳与静态资源，`public/map-tile-sw.js` 拦截 `tile.openstreetmap.org` 写入 `osm-tiles` Cache Storage。

> 原 `BLUEPRINT.md` 中规划的 **Phase 1（Release Inbox 工作流与 Cloudflare Worker 安全认证）** 已全面落地，**Web 端地图点聚合筛选与 PWA 离线瓦片缓存**也已先行实现。

### 3.2 代码与架构现状体检（Baseline Audit）
在推进新特性前，经全库代码检查确认存在以下核心卡点与技术债：
1. **开放投稿权限死结（最关键架构瓶颈）**：当前向源仓库 Release (`inbox`) 上传资产需要仓库写入（Collaborator）权限。普通 GitHub 登录用户虽可创建 Issue，但在 `uploadGeoJsonFile` 阶段会失败，阻碍真正的社区开放投稿。
2. **第三方与合规单点风险**：
   * 图片强依赖 Imgur 硬编码匿名 Client-ID。
   * 离线地图直接批量抓取 `tile.openstreetmap.org`，存在违反 OSM Tile Usage Policy 被限流或封禁的风险；且 `deleteOfflineMap` 未清理对应缓存瓦片，会遗留孤儿存储。
3. **索引同步延迟与状态一致性**：`generate-routes-index.yml` 仅每日凌晨 3:00 JST 定时执行，新路线地图展示延迟最高达 24 小时；且增量模式下无法自动移除已 `closed` 的路线。
4. **TypeScript 与工程质量门禁缺失**：
   * 本地 `node_modules` 与 `package.json` 存在版本滞后；代码本身亦存在 `tsc` 编译错误（如 `HomeScreen.tsx` 对 `FlashList` v2 API 适配问题、`utils/FileHelper.ts` 使用已变更的 `expo-file-system` v19 旧 API、`MapScreen.tsx` `useRef` 参数缺失）。
   * 根目录残留测试脚本与截图（`verify_ui*.py`、`verification_*.png`、`web_server.log`）；`package.json` 保留有已弃用依赖（如 `leaflet.offline`）；`deploy.yml` 缺少 `tsc` / lint 前置门禁。
5. **户外功能与交互细节缺口**：
   * 实测 `assets/geojson/*.geojson` 已普遍包含 3D 高程坐标（`[lon, lat, elevation]`）和 `coordTimes`，但尚未提取爬升/下降数据与海拔剖面图；原始每秒打点文件体积偏大（例如 6.2 km 轨迹约 790 KB），缺少客户端抽稀与起终点隐私脱敏。
   * `GeoDataAPI.ts` 的 `calculateDistance` 漏掉 `MultiLineString`；`HomeScreen` 通过 URL 传递完整路线 JSON；`RouteDetailScreen` 缺少 GPX/KML 下载入口与内嵌轨迹预览；i18n 存在硬编码与局部错译（如搜索框硬编码日文、日语 `share_upload_img` 误填为中文 `'图像'`）。
   * Worker 配置（`workerUrl`、`GITHUB_CLIENT_ID`）硬编码且 CORS 为 `"*"`，不利于他人 Fork 自托管。

### 3.3 目标架构（V2.0 Target Architecture）
* **全量 Git-native 存储**：GeoJSON 与压缩/脱敏后的图片统一持久化在数据源仓库 `assets` 分支（或用户授权仓库），彻底移除 Imgur 依赖。
* **受控开放投稿网关**：引入可审计、防滥用的开放投稿链路（Worker + GitHub App 受控中继，或 Fork/Gist + PR 自动校验合并），使普通社区用户无需源仓库写权限即可安全分享路线。
* **事件驱动索引管道**：Issue `opened` / `edited` / `closed` / `reopened` 实时触发索引增量同步，`routes-index.geojson` 扩展高程爬升、封面缩略图与互动统计字段。
* **户外专业数据管线**：客户端解析阶段完成 `3D 高程提取 + 坐标精度规整/抽稀 + 首尾隐私模糊 + EXIF 剥离`。
* **模块化配置与多源生态**：环境变量与本地配置解耦数据源仓库、Worker 地址与认证参数；支持多仓库数据源切换及完整 Native 移动端闭环。

---

## 4. 后续开发蓝图与里程碑（Roadmap & Milestones）

### Milestone 1：工程基线加固与核心体验补齐（Stability & Polish）
**目标**：清零编译错误与工程垃圾，建立 CI 质量门禁，修复已上线页面的功能断层与本地化瑕疵。

* **工程卫生与 CI 门禁**
  - [x] 同步依赖并修复全部 TypeScript 错误（适配 `FlashList` v2、升级 `utils/FileHelper.ts` 至 `expo-file-system` v19 新 API、修复 `MapScreen.tsx` 等类型问题）。
  - [x] 清理根目录遗留的测试脚本与截图产物（`verify_ui*.py`、`verification_*.png`、`web_server.log`）并补充 `.gitignore` 规则。
  - [x] 清理 `package.json` 中已弃用的冗余依赖（如 `leaflet.offline` 等）。
  - [x] 在 `.github/workflows/deploy.yml` 中增加 `npx tsc --noEmit` 检查作为部署前置门禁。
* **核心功能修复与交互一致化**
  - [ ] 修复 `GeoDataAPI.ts` 中 `calculateDistance` 对 `MultiLineString` 轨迹的兼容。
  - [ ] 统一详情页路由跳转方式：`HomeScreen` 改为与地图页一致的 `id` 参数跳转（可辅以内存缓存预填充，避免超长 JSON 污染 URL）。
  - [ ] 在 `RouteDetailScreen.tsx` 补充 **GPX / KML 导出按钮**、**内嵌轨迹缩略预览**以及**在 GitHub 查看原 Issue** 入口。
  - [ ] 全局扫描并修复 i18n 遗漏与错译（清理 `HomeScreen.tsx` 搜索框硬编码文案、修正 `supportedLanguages.ts` 日语 `'图像'` 错译、统一弹窗按钮与加载态文案）。
  - [ ] 基于 `components/theme.ts` 接入 Material Design 3 **深色模式（Dark Mode）**（支持跟随系统与设置页手动切换）。

**验收标准（DoD）**：`npx tsc --noEmit` 零报错；GitHub Pages 构建流水线自带类型校验；Web/PWA 列表页与详情页核心功能对等，深浅主题切换正常。

---

### Milestone 2：去中心化存储与开放投稿闭环（Zero-Imgur & Open Contribution）
**目标**：消除对 Imgur 的依赖实现 100% Git 存储，打通普通非协作者用户的路线投稿流程，实现空间索引准实时更新。

* **图片存储迁移（去 Imgur 化）**
  - [ ] 前端上传图片前自动执行压缩（限制长边尺寸与 WebP/JPEG 质量）并剥离 EXIF 隐私元数据（拍摄地点、设备信息等）。
  - [ ] 图片接入暂存与入库流水线，由 Action 转存至 `assets/images/{issueNumber}/` 并自动回写 Issue 正文为 GitHub Raw URL，彻底下线 Imgur API 调用。
* **开放社区投稿架构升级**
  - [ ] 解决“非 Collaborator 用户无法向 `inbox` Release 上传文件”的权限问题（参考决策：优先通过 **Cloudflare Worker + GitHub App** 验证登录用户身份与文件大小/格式后代为暂存，或提供 **用户 Gist / Fork + PR** 纯 Git 备选模式）。
  - [ ] 在 Action 与 Worker 端加入基本风控：GeoJSON 结构合法性校验、单文件大小限制、单用户频次限制（Rate Limiting）。
* **索引实时化与自托管解耦**
  - [ ] 重构 `update-file-to-issue.yml` 与 `generate-routes-index.yml`：路线入库完成或 Issue 状态变更（`edited`、`closed`、`reopened`）时即时增量更新/剔除 `routes-index.geojson`，保留每日 `cron` 作为全量兜底校对。
  - [ ] 将 `workerUrl` 与 `GITHUB_CLIENT_ID` 抽离为 `EXPO_PUBLIC_*` 配置项；收紧 `worker/index.js` 的 `Access-Control-Allow-Origin` 白名单配置。

**验收标准（DoD）**：任意普通 GitHub 登录用户无需仓库管理员授权即可成功提交带图路线；发布后数分钟内即可在“浏览”和“地图查找”中检索到，且路线关闭后自动从地图索引移除。

---

### Milestone 3：户外专业体验与轨迹隐私保护（Outdoor Core & Privacy）
**目标**：围绕真实户外行前规划与分享安全，补齐高程立体分析、隐私脱敏和全站统一筛选检索。

* **高程统计与海拔剖面图**
  - [ ] 扩展 `GeoDataAPI.ts`：从 GPX/KML 的 3D 坐标中提取海拔数据，计算**累计爬升（Elevation Gain）**、**累计下降（Elevation Loss）**、最高/最低海拔，并写入 Issue YAML 元数据及 `routes-index.geojson`。
  - [ ] 在 `RouteDetailScreen.tsx` 与地图浏览页新增**交互式海拔剖面图**，支持滑动剖面图时与地图轨迹位置联动。
* **上传前隐私脱敏与数据轻量化**
  - [ ] **起终点隐私保护圈**：在 `ShareScreen.tsx` 提供开关与半径选项（如裁剪首尾 200m–500m），保护上传者住宅或隐私出发点。
  - [ ] **轨迹抽稀与发布前预览**：基于 `@turf/turf` 提供可选抽稀（如 Douglas-Peucker `simplify` 与坐标小数位规整），在保证肉眼精度前提下将动辄近 MB 的原始秒级轨迹压缩至合理体积，并在提交前渲染地图预览确认。
* **全站检索与地图交互增强**
  - [ ] 为 `HomeScreen.tsx` 增加与地图页对齐的类型、难度、距离、时长筛选栏与排序方式（最新、距离、热度）。
  - [ ] 为 `WorldMapScreen.tsx` 增加关键词/地点快速定位搜索，并在选中路线卡片时支持直接在地图上叠加高亮整条轨迹线。

**验收标准（DoD）**：路线详情可查看海拔曲线与爬升数据；发布前可预览轨迹并一键裁剪起终点隐私路段；列表与地图搜索体验打通。

---

### Milestone 4：GitHub 原生社交与多数据源生态（Community & Multi-Repo）
**目标**：充分利用 GitHub Issues 的社区互动能力，并实现“个人私密户外日志”与“公共路线社区”的自由切换。

* **App 内社区互动闭环**
  - [ ] 在 `RouteDetailScreen.tsx` 集成 GitHub Comments 与 Reactions：支持读取近期路况讨论（如封路、塌方、水源提示），登录用户可直接在 App 内点赞与发表评论。
  - [ ] 支持本地“收藏 / 想去”路线列表（可选同步至 GitHub）。
* **多数据源仓库切换（Multi-Repo Support）**
  - [ ] 在 `SettingScreen.tsx` 支持管理多个数据源仓库（如切换“官方社区共享库”、“地区俱乐部库”或“我的私人路线库”）。
  - [ ] 切换数据源后，自动隔离并刷新列表缓存、地图索引和分享目标仓库，配套一键 Fork/初始化个人数据仓库指引。
* **作者自管理能力**
  - [ ] 支持路线作者在 App 内对已发布路线进行元数据修订或归档（关闭 Issue）。

**验收标准（DoD）**：App 内可完成路线评论与点赞；用户可在设置页配置并无感切换多个公开或私有 GitHub 数据源仓库。

---

### Milestone 5：离线地图工程化与原生移动端上线（Offline Resilience & Native App）
**目标**：保障野外断网下的高可用性与图源合规，同时打破当前“仅限 Web”的平台边界，实现 iOS / Android 原生交付。

* **离线地图架构升级**
  - [ ] **沿线走廊（Corridor）瓦片计算**：将 `offlineMapUtils.ts` 的瓦片计算由“整块外接矩形（Bounding Box）”优化为“轨迹沿线缓冲区（Buffered Corridor）”，显著减少长距离斜向路线的无效瓦片数与下载体积。
  - [ ] **全量离线与精准回收**：下载离线包时同步持久化 GeoJSON 轨迹与路线详情元数据（保证完全断网下可查看详情与完整轨迹）；引入瓦片引用计数或按路线隔离命名空间，使 `deleteOfflineMap` 真正释放磁盘存储。
  - [ ] **户外多地形图层**：支持切换公开合规的户外等高线图源（如 OpenTopoMap、日本国土地理院 GSI 地形图等，并在设置或缓存时提示图源使用限制）。
* **Native App（iOS / Android）落地**
  - [ ] 打通 `oproutes://` Deep Link 与 `expo-auth-session`，完成原生端 GitHub OAuth 登录与回跳闭环。
  - [ ] 落地原生端地图组件（评估 `@maplibre/maplibre-react-native` 矢量/离线包方案，或受控原生 WebView 容器），解除 `MapScreen`、`WorldMapScreen`、`offline.tsx` 的 Web-only 限制。
  - [ ] 补齐原生端图标、启动页、权限引导弹窗与 EAS Build 打包流程，完善“商店就绪（Store-ready）”体验。

**验收标准（DoD）**：纯飞行模式下可从“离线地图”Tab 浏览完整详情与轨迹地形，删除缓存后存储空间可观测下降；iOS / Android 原生构建包可完整跑通浏览、地图查找、离线缓存与发布流程。

---

## 5. 待敲定的核心技术决策（Open Decisions）

在正式启动 **Milestone 2** 与 **Milestone 5** 前，需明确以下架构取舍：
1. **开放投稿权限实现路径（M2）**：
   - *推荐方案*：Cloudflare Worker + GitHub App（对普通用户零门槛，体验最好，需在 Worker 加入体积与频率校验防滥用）。
   - *备选方案*：用户将 GeoJSON 存至个人 Gist 或 Fork 仓库提 PR，由主库 Action 审核合并（完全去中心化零风控负担，但用户操作步骤偏重）。
2. **原生端地图技术选型（M5）**：
   - *方案 A*：`@maplibre/maplibre-react-native`（性能最佳、支持原生离线矢量瓦片，但需维护原生编译环境）。
   - *方案 B*：轻量化 WebView + Leaflet 复用现有 Web 地图与缓存生态（开发成本最低，适合小团队快速上架）。
