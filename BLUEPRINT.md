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
| **Offline（离线）** | 保存路线数据，并在野外弱网/无网时使用已缓存的地图内容。 | Web/PWA 将路线 GeoJSON 存入 Cache API；沿线走廊用于查找浏览时已缓存的 OSM 瓦片，按路线记录并精准回收引用。标准 OSM 图源不执行预取；全覆盖离线地图需配置明确允许离线下载的图源。 | Service Worker (`map-tile-sw.js` + `workbox`) 与浏览器 Cache Storage / AsyncStorage。 |
| **Download（导出）** | 点击导出 GPX 或 KML。 | 客户端将 GeoJSON 实时转换为 GPX/KML 并触发下载或原生分享。 | 纯客户端转换（`togpx` / `geojson-to-kml`）。 |
| **Create & Publish（发布）** | 登录 GitHub，上传 GPX/KML 与照片，填写补充信息并发布。 | 自动解析日期、距离、耗时、起终点；照片在客户端缩放、压缩并剥离 EXIF；GeoJSON 与图片经 Worker 使用 GitHub App 安装令牌上传至 `inbox` Release，随后由投稿者凭自己的登录令牌创建 Issue。<br>*(M3)* 支持首尾隐私脱敏裁剪、大轨迹抽稀与海拔统计提取。 | `POST /repos/{owner}/{repo}/issues`<br>Cloudflare Worker (`/exchange-token`, `/upload`, `/cleanup`, `/labels`) |
| **Ingest & Index（入库与索引）** | — | Issue 创建后触发 Action 转存 GeoJSON 和图片至 `assets/geojson/{id}.geojson`、`assets/images/{id}.{ext}`，重写 Issue 正文并删除 `inbox` 临时文件；每日清理超过 7 天且未被 Issue 引用的孤儿附件；每日全量重建 `routes-index.geojson`，不做 Issue 生命周期即时更新。 | GitHub Actions:<br>`update-file-to-issue.yml`<br>`cleanup-inbox-assets.yml`<br>`generate-routes-index.yml` |
| **Engage（互动与生态）** | 评论路况、点赞收藏、切换数据源仓库。 | *(M4)* App 内查看与发布 Issue 评论/Reactions；设置页支持在社区库与个人私有库间切换。 | GitHub Comments / Reactions API & 动态数据源配置。 |

---

## 3. 系统架构演进（System Architecture）

### 3.1 当前状态（V1.x 基线）
* **前端框架**：Expo SDK 54（`expo-router` v6、React 19、React Native Web、React Native Paper MD3、FlashList v2、Reanimated 4），主要运行于 **Web / PWA**（部署于 GitHub Pages `/openroutes`），Native 地图与离线页当前为占位状态。
* **地图与地理计算**：Web 端基于 `leaflet` + `react-leaflet` + `react-leaflet-cluster`；地理处理基于 `@turf/turf`、`@mapbox/togeojson`、`togpx`、`geojson-to-kml`。
* **后端数据库**：GitHub Issues（`route` 标签 + YAML 正文存储结构化元数据）。
* **空间索引**：`assets` 分支 `routes-index.geojson`（每日定时任务生成，含起点 Point 坐标及基础属性）。
* **文件持久化流水线**：PWA 上传 GeoJSON 与图片至固定 Release (`inbox`) → GitHub Action (`update-file-to-issue.yml`) 转存至 `assets/geojson/{issueNumber}.geojson` 与 `assets/images/{issueNumber}.{ext}`，回写 Issue 正文为 Raw URL 并清理临时 Release assets；`cleanup-inbox-assets.yml` 每日回收超过 7 天、未被任何 Issue 引用的暂存附件。
* **认证与投稿网关**：Cloudflare Worker (`worker/index.js`) 安全保管 OAuth Client Secret 与 GitHub App 私钥，验证登录用户后使用安装令牌上传到 `inbox`；PWA 不接触 App 私钥。
* **图片存储**：图片与 GeoJSON 共用 GitHub Release 暂存和 GitHub `assets` 分支归档，不依赖 Imgur。
* **离线能力**：`workbox-build` 预缓存应用壳与静态资源，`public/map-tile-sw.js` 缓存正常浏览时请求的 OSM 瓦片并遵循响应缓存期限；离线路线保存 GeoJSON 与路线元数据，并记录/回收走廊范围内实际已有的瓦片。

> 原 `BLUEPRINT.md` 中规划的 **Phase 1（Release Inbox 工作流与 Cloudflare Worker 安全认证）** 已全面落地，**Web 端地图点聚合筛选与 PWA 离线瓦片缓存**也已先行实现。

### 3.2 代码与架构现状体检（Baseline Audit）
在推进新特性前，经全库代码检查确认存在以下核心卡点与技术债：
1. **开放投稿风控**：Worker 使用 GitHub App 安装令牌、登录验证、文件格式/大小校验与用户级限流；客户端可回滚确定失败的投稿，定时 Action 清理超过 7 天且未被 Issue 引用的暂存附件。
2. **地图图源限制**：此前离线地图会向 `tile.openstreetmap.org` 批量预取瓦片，违反其使用政策。当前已停止预取，并修复按路线的瓦片引用回收；完整离线底图仍需选用明确允许离线下载的图源。
3. **索引同步延迟（已接受）**：`generate-routes-index.yml` 每日凌晨 3:00 JST 全量重建，新路线显示与已关闭路线移除可能延迟最多 24 小时；按 2026-12-13 决定，不实现即时更新。
4. **TypeScript 与工程质量门禁缺失**：
   * 本地 `node_modules` 与 `package.json` 存在版本滞后；代码本身亦存在 `tsc` 编译错误（如 `HomeScreen.tsx` 对 `FlashList` v2 API 适配问题、`utils/FileHelper.ts` 使用已变更的 `expo-file-system` v19 旧 API、`MapScreen.tsx` `useRef` 参数缺失）。
   * 根目录残留测试脚本与截图（`verify_ui*.py`、`verification_*.png`、`web_server.log`）；`package.json` 保留有已弃用依赖（如 `leaflet.offline`）；`deploy.yml` 缺少 `tsc` / lint 前置门禁。
5. **户外功能与交互细节缺口**：
   * 实测 `assets/geojson/*.geojson` 已普遍包含 3D 高程坐标（`[lon, lat, elevation]`）和 `coordTimes`，但尚未提取爬升/下降数据与海拔剖面图；原始每秒打点文件体积偏大（例如 6.2 km 轨迹约 790 KB），缺少客户端抽稀与起终点隐私脱敏。
   * `GeoDataAPI.ts` 的 `calculateDistance` 漏掉 `MultiLineString`；`HomeScreen` 通过 URL 传递完整路线 JSON；`RouteDetailScreen` 缺少 GPX/KML 下载入口与内嵌轨迹预览；i18n 存在硬编码与局部错译（如搜索框硬编码日文、日语 `share_upload_img` 误填为中文 `'图像'`）。
   * Worker 地址与 OAuth Client ID 原先硬编码在客户端；CORS 虽已使用固定白名单，但缺少可按部署配置的来源列表。

### 3.3 目标架构（V2.0 Target Architecture）
* **全量 Git-native 存储**：GeoJSON 与压缩/脱敏后的图片统一持久化在数据源仓库 `assets` 分支（或用户授权仓库），彻底移除 Imgur 依赖。
* **受控开放投稿网关**：Worker + GitHub App 安装令牌验证投稿者，限制请求频率、文件大小与格式后代传至 `inbox`；确定失败时回滚上传，定时清理未被 Issue 引用的孤儿附件。
* **每日空间索引**：每日从所有开放的 `route` Issues 全量重建 `routes-index.geojson`；Issue 变更不触发即时更新，因此索引最长延迟约 24 小时。后续可扩展高程爬升、封面缩略图与互动统计字段。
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
  - [x] 修复 `GeoDataAPI.ts` 中 `calculateDistance` 对 `MultiLineString` 轨迹的兼容。
  - [x] 统一详情页路由跳转方式：`HomeScreen` 改为与地图页一致的 `id` 参数跳转（通过 Issue 编号与内存缓存预填充，避免超长 JSON 污染 URL）。
  - [x] 在 `RouteDetailScreen.tsx` 补充 **GPX / KML 导出按钮**、**内嵌轨迹缩略预览**以及**在 GitHub 查看原 Issue** 入口。
  - [x] 全局扫描并修复 i18n 遗漏与错译（搜索/加载/错误提示统一本地化，修正日语图片文案，并补齐主题选项文案）。
  - [x] 基于 `components/theme.ts` 接入 Material Design 3 **深色模式（Dark Mode）**（跟随系统或在设置页手动切换）。

**验收标准（DoD）**：`npx tsc --noEmit` 零报错；GitHub Pages 构建流水线自带类型校验；Web/PWA 列表页与详情页核心功能对等，深浅主题切换正常。

---

### Milestone 2：去中心化存储与开放投稿闭环（Zero-Imgur & Open Contribution）
**目标**：消除对 Imgur 的依赖实现 GitHub 存储，打通普通非协作者用户的路线投稿流程，并完善投稿风控与自托管配置。

* **图片存储迁移（去 Imgur 化）**
  - [x] 前端上传图片前缩放至最长边不超过 1600px、压缩为 JPEG，并通过重新编码剥离 EXIF 元数据。
  - [x] 图片接入暂存与入库流水线，由 Action 转存至 `assets/images/{issueNumber}.{ext}` 并自动回写 Issue 正文为 GitHub Raw URL，彻底下线 Imgur API 调用。
* **开放社区投稿架构升级**
  - [x] 解决“非 Collaborator 用户无法向 `inbox` Release 上传文件”的权限问题：Cloudflare Worker + GitHub App 验证登录用户身份及文件格式/大小后代为暂存。
  - [x] 使用 Cloudflare Rate Limiting binding 按 GitHub 用户限制投稿请求（每分钟 20 次；按 Cloudflare 边缘位置近似计数）。
  - [x] 上传成功但 Issue 创建确定失败时，使用用户绑定的短期签名回执清理本次 `inbox` 文件；归档成功后仍由 Action 清理暂存文件。另每日回收超过 7 天且未被任何 Issue 引用的孤儿附件；仍被 Issue 引用的文件会保留以便恢复。
* **自托管配置**
  - [x] 将 Worker 地址和 GitHub OAuth Client ID 改为 `EXPO_PUBLIC_*` 配置项，并提供 `.env.example`。
  - [x] 将 Worker CORS 来源白名单改为部署配置 `CORS_ALLOWED_ORIGINS`，默认不允许任何浏览器来源。

> **路线索引策略（2026-12-13 决定）**：放弃 Issue 生命周期事件触发的即时增量更新。继续使用每日定时生成与手动全量重建；路线入库、编辑或关闭后可能要等到下一次定时运行才反映在地图索引中。

**验收标准（DoD）**：普通 GitHub 用户可提交图片与路线；图片压缩并剥离 EXIF；失败的未发布上传可清理；Worker 对用户限流并只接受配置的站点来源。路线索引继续按每日计划更新。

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
  - [x] **沿线走廊（Corridor）瓦片计算**：采用轨迹缓冲区与瓦片相交计算，支持跨日期变更线分段、墨卡托坐标裁剪与数量上限；沿线瓦片数用于查找本地已有缓存。
  - [x] **路线数据与精准回收**：保存 GeoJSON 轨迹与路线详情元数据；按路线维护瓦片引用，删除路线时仅清理无其他路线引用的瓦片。
  - [ ] **合规离线底图**：接入明确允许离线下载的图源或自托管瓦片服务后，再启用沿线预取和完整离线底图；标准 OSM 图源只缓存正常浏览请求。
  - [ ] **户外多地形图层**：支持切换允许相应使用方式的户外等高线图源（如 OpenTopoMap、日本国土地理院 GSI 地形图等，并显示图源使用限制）。
* **Native App（iOS / Android）落地**
  - [ ] 打通 `oproutes://` Deep Link 与 `expo-auth-session`，完成原生端 GitHub OAuth 登录与回跳闭环。
  - [ ] 落地原生端地图组件（评估 `@maplibre/maplibre-react-native` 矢量/离线包方案，或受控原生 WebView 容器），解除 `MapScreen`、`WorldMapScreen`、`offline.tsx` 的 Web-only 限制。
  - [ ] 补齐原生端图标、启动页、权限引导弹窗与 EAS Build 打包流程，完善“商店就绪（Store-ready）”体验。

**验收标准（DoD）**：纯飞行模式下可从“离线地图”Tab 浏览完整详情与轨迹地形，删除缓存后存储空间可观测下降；iOS / Android 原生构建包可完整跑通浏览、地图查找、离线缓存与发布流程。

---

## 5. 待敲定的核心技术决策（Open Decisions）

在正式启动 **Milestone 5** 前，需明确以下架构取舍：
1. **原生端地图技术选型（M5）**：
   - *方案 A*：`@maplibre/maplibre-react-native`（性能最佳、支持原生离线矢量瓦片，但需维护原生编译环境）。
   - *方案 B*：轻量化 WebView + Leaflet 复用现有 Web 地图与缓存生态（开发成本最低，适合小团队快速上架）。
