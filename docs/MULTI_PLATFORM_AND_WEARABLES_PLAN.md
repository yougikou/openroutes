# OpenRoutes 多平台（iOS / Android）与可穿戴设备实施计划

> 基线版本：`v1.6.0`（Expo `^54.0.32`、Expo Router `~6.0.22`、React `19.1.0`、React Native `0.81.5`）
> 核心约束：无服务器（Serverless）架构不变（GitHub Issues 数据存储 + Cloudflare Worker OAuth/上传）、零常驻后端费用、Web PWA 持续可用不回退、严禁前端硬编码密钥、遵守 OpenStreetMap 瓦片使用策略、离线瓦片永久保留不自动按 7 天删除。

---

## 一、 现状审计（基于当前仓库真实代码）

### 1.1 已有可复用资产
- `app/`、`components/`、`utils/` 业务与 i18n（`en`/`zh`/`ja`）、主题（深浅色）、设计 Token、路线筛选与 GPX/GeoJSON 解析大部分可跨平台复用。
- `app.json` 已具备 `extra.eas.projectId`、`scheme: "oproutes"`、`platforms: ["ios", "android", "web"]`。
- `package.json` 已包含 `expo-dev-client`、`expo-location`、`expo-file-system`、`expo-sharing`、`expo-auth-session`、`expo-linking`、`expo-image`、`expo-image-picker`、`expo-document-picker`、`@turf/turf`。
- `components/screens/LandingPage.tsx` 已在非 Web 端自动 `Redirect` 到 `/app/`；`utils/FileHelper.ts` 已在非 Web 端接入 `expo-file-system` + `expo-sharing`。

### 1.2 阻塞 iOS / Android 的关键缺口
| 模块 | 当前文件 | 问题说明 |
| --- | --- | --- |
| 原生构建配置 | `app.json`、根目录 | 缺少 `eas.json`、`metro.config.js`、`ios.bundleIdentifier`、`android.package`、权限声明（定位/后台定位/相册/相机）。 |
| 依赖清理 | `package.json`、`ShareScreen.tsx` | `ShareScreen.tsx` 导入 `@xmldom/xmldom` 但 `package.json` 声明的是 `xmldom`（幻影依赖）；另存在 `react-native-fs`、`react-native-date-picker` 需确认是否冗余，避免 native prebuild 失败。 |
| 凭证安全存储 | `components/apis/StorageAPI.ts` | 目前 `github_access_token` 存在明文 `AsyncStorage`，原生端需升级为 `expo-secure-store`。 |
| OAuth 登录回跳 | `SettingScreen.tsx`、`GithubAuthScreen.tsx`、`worker/index.js` | Web 依赖默认回调页 + `window.location.href`/`window.close()`；原生端需 `expo-auth-session` + `oproutes://app/githubauth`（及 Worker 允许的原生回调校验）。 |
| 路线详情地图 | `components/screens/MapScreen.tsx` | 强依赖 `leaflet`、`react-leaflet`、`document.head`、`navigator.serviceWorker`、`window.alert`、`deviceorientation`；原生端目前直接返回“仅支持 Web”。 |
| 世界探索地图 | `components/screens/WorldMapScreen.tsx` | 强依赖 `leaflet`、`react-leaflet-cluster`；原生端目前仅返回占位提示。 |
| 离线瓦片与管理 | `app/app/(tabs)/offline.tsx`、`utils/offlineMapUtils.ts`、`utils/offlineTileRegistry.ts`、`RouteDetailScreen.tsx` | 依赖浏览器 Cache Storage（`caches.open('osm-tiles')`）与 `window.location.origin`；`RouteDetailScreen.tsx:303` 在原生端隐藏了离线保存按钮。 |
| 可穿戴设备 | 暂无 | Expo 不直接把 JS/RN 编译为 watchOS / Wear OS 界面，需分层实现（先 GPX 互通，再通过薄原生伴生 Target + Expo Config Plugin 接手表）。 |

---

## 二、 总体架构设计

```mermaid
flowchart TB
  subgraph Shared["共享业务逻辑 (TS / Expo)"]
    UI["Screens / i18n / Theme / Paper UI"]
    Geo["GeoDataAPI / offlineTileCoverage / routeFilename"]
    Auth["GitHubAPI + StorageAPI (平台抽象)"]
    WearProto["shared/wearProtocol.ts (紧凑路线协议)"]
  end

  subgraph Web["Web PWA (保持 GitHub Pages 不回退)"]
    WebMap["MapView.web.tsx (Leaflet)"]
    WebTile["offlineTileStore.web.ts (Cache API + SW)"]
    WebStore["StorageAPI.web.ts (AsyncStorage)"]
  end

  subgraph Mobile["iOS & Android (Expo Dev Build / EAS)"]
    NativeMap["MapView.native.tsx (MapLibre / Local Tiles)"]
    NativeTile["offlineTileStore.native.ts (expo-file-system)"]
    NativeStore["StorageAPI.native.ts (expo-secure-store)"]
    BgLoc["Background Location (expo-task-manager)"]
  end

  subgraph Wearables["可穿戴设备 (分层演进)"]
    GPX["Tier 0: 系统分享 GPX (Garmin / WorkOutDoors / COROS)"]
    WatchOS["Tier 1: Apple Watch (SwiftUI + WatchConnectivity)"]
    WearOS["Tier 1: Wear OS (Kotlin Compose + Data Layer)"]
    Health["Tier 2: HealthKit / Health Connect (导入轨迹)"]
  end

  UI --> WebMap & NativeMap
  Geo --> WebTile & NativeTile
  Auth --> WebStore & NativeStore
  NativeTile --> BgLoc
  WearProto --> WatchOS & WearOS
  Geo --> GPX
  WatchOS & WearOS --> Health
```

### 关键技术选型决策
1. **原生地图引擎**：推荐 **`@maplibre/maplibre-react-native`**（配合 `expo-dev-client` Development Build）。
   - 优点：原生 60fps 渲染、无 Google Maps API 计费（符合零托管成本原则）、支持 GeoJSON 路线图层与离线自定义 `file://` 光栅瓦片模板，且后续可无缝扩展矢量/MBTiles/PMTiles。
   - 兼容策略：采用 Expo/Metro 平台后缀拆分（`.web.tsx` / `.native.tsx`），**Web 端 `leaflet` 实现完全不动**。
2. **原生离线瓦片存储**：`expo-file-system` 文件目录（`documentDirectory/osm-tiles/{z}/{x}/{y}.png`）+ 路线 GeoJSON 文件（`documentDirectory/offline-routes/{routeNumber}.json`）+ 引用计数注册表（`AsyncStorage`）。
   - 延续现有产品原则：**已缓存有效瓦片永久保留，不因 7 天自动删除**（仅标记 `staleTileCount`）；请求 OSM 瓦片携带合法 `User-Agent: OpenRoutes/<version>`；保持用户交互触发缓存、零后台暴力抓取。
3. **可穿戴设备策略**：采用 **Tier 0 → Tier 1 → Tier 2** 渐进路线，避免一开始陷入双端原生手表维护泥潭。

---

## 三、 分阶段实施步骤（逐项推进）

> **推进原则（硬性红线）**：每完成一个 Phase，必须同时通过 `npm run typecheck`、`node --test`、Web `npm run predeploy`（确认 `dist/sw.js` 不含 `version.json` 且线上 **Web PWA 功能零破坏、零回退**），以及对应阶段的原生验证后，再进入下一 Phase。

### Phase 0：工程基线与构建配置（地基）
- [x] **0.1 清理与补齐依赖**：
  - 将 `@xmldom/xmldom` 显式加入 `package.json`（消除 `ShareScreen.tsx` 幻影依赖）。
  - 审查并移除原生无用或易冲突的遗留包（核查 `react-native-fs`、`react-native-date-picker` 在仓库内是否有真实引用）。
  - 新增 `expo-secure-store`（及 Phase 4 所需 `expo-task-manager`、`expo-web-browser`）。
- [x] **0.2 补齐 `app.json` 原生配置**：
  - 增加 `ios.bundleIdentifier`（`com.yougikou.openroutes`）与 `android.package`（`com.yougikou.openroutes`）。
  - 配置定位（前台/后台 `location`）、相册/文件访问权限文案（支持 `en`/`zh`/`ja` 本地化配置插件或 `infoPlist`）。
  - 配置 iOS Associated Domains / Android Intent Filters（用于 `oproutes://` 与 Universal/App Links）。
- [x] **0.3 创建 `eas.json`**：
  - 配置 `development`（含 `developmentClient: true`）、`preview`（真机内测 APK/AdHoc）、`production`（App Store / Play Store）。
- [x] **0.4 创建/核查 `metro.config.js`**：
  - 确保 `.web.ts`/`.native.ts` 平台后缀解析正常，避免原生端打包 `leaflet`、`react-leaflet` 等 Web 专属包。
- [~] **0.5 验收标准**（`expo config --type public`、`typecheck`、`node --test` 33/33、Web `predeploy` 通过；`expo prebuild` / EAS dev build 留待安装原生包与真机环境后执行）：
  - `npx expo config --type public` 正常；`npm run typecheck`、`node --test`、`npm run predeploy` 全绿。
  - `eas build --profile development` 或本地 `npx expo prebuild --clean` 能成功生成无报错的 `ios/` 与 `android/` 工程（验证基线可编译）。

### Phase 1：认证与安全存储跨平台化
- [x] **1.1 `StorageAPI` 平台拆分**：
  - 新增 `components/apis/StorageAPI.web.ts`（保持现有 `AsyncStorage` 逻辑）。
  - 新增 `components/apis/StorageAPI.native.ts`（敏感 Key 如 `github_access_token` 使用 `expo-secure-store`，非敏感配置继续用 `AsyncStorage`）。
  - 保留统一导出接口 `storeData`、`readData`、`deleteData`。
- [~] **1.2 GitHub OAuth 原生闭环**（代码与 CSRF `state` 校验已完成；真机联调前需确认 GitHub OAuth App 允许 `oproutes://app/githubauth` 回调或配置 HTTPS bounce）：
  - 更新 `SettingScreen.tsx` 与 `GithubAuthScreen.tsx`：原生端使用 `expo-auth-session` / `expo-web-browser` 拉起 `ASWebAuthenticationSession` / Chrome Custom Tabs，通过 `oproutes://app/githubauth` 回跳并解析 `code` + `state` 防 CSRF。
  - 核查 `worker/index.js`：确保原生 token 交换不破坏现有 Web CORS 白名单，绝不在前端写入 `client_secret`（如改动 `worker/`，按 `AGENTS.md` 验证 Cloudflare Worker 部署）。
- [x] **1.3 设置页更新提示隔离**：
  - 保持 Web 端 `version.json` 网络检查与刷新按钮不变；原生端显示当前 App 版本号（`expo-constants`）及检查商店/EAS 更新入口（可选）。
- [~] **1.4 验收标准**（`typecheck`、`node --test` 39/39、Web `predeploy` 无 `SecureStore` 引用且无 `version.json` 预缓存通过；真机登录待 Development Build 实测）：
  - iOS / Android 真机或模拟器可完成 GitHub 登录、Token 重启持久化（SecureStore）、登出清除；Web PWA 登录回归通过。

### Phase 2：核心页面原生适配与离线存储抽象
- [x] **2.1 抽象离线瓦片存储层**：
  - 提取统一接口 `utils/offlineTileStore.ts`（types），拆分为：
    - `utils/offlineTileStore.web.ts`（封装现有 `caches.open('osm-tiles')`、`X-OpenRoutes-Cached-At`、无 7 天删除逻辑）。
    - `utils/offlineTileStore.native.ts`（基于 `expo-file-system`：`osm-tiles/{z}/{x}/{y}.png` + `offline-routes/{routeNumber}.json` + `AsyncStorage` 引用计数与磁盘大小统计）。
  - 抽离纯逻辑到共享模块，让 `offlineMapUtils.ts`、`offlineTileRegistry.ts` 不再直接引用 `window` / `caches`。
- [x] **2.2 开放原生端离线管理与下载入口**：
  - 移除 `app/app/(tabs)/offline.tsx` 的 `Platform.OS !== 'web'` 拦截，接入统一 `offlineTileStore`。
  - 移除 `components/screens/RouteDetailScreen.tsx:303` 的 `Platform.OS === 'web'` 限制。
- [ ] **2.3 分享页（`ShareScreen.tsx`）原生验证**：
  - 实测 iOS / Android 文件选择器（`.gpx`/`.kml`/`.geojson`）、缺失 `size` 的 Android SAF URI 字节校验、图片压缩（`expo-image-manipulator`）及上传 Cloudflare Worker 链路。
  - 修复原生端键盘遮挡（`KeyboardAvoidingView`）与安全区细节。
- [ ] **2.4 导航与安全区细节**：
  - 核查 `app/app/(tabs)/_layout.tsx` 在 iOS Dynamic Island / Home Indicator 与 Android 三键/手势导航栏下的 `insets` 间距。
  - 确认 `HomeScreen.tsx` 与 `RouteDetailScreen.tsx` 深链接（`oproutes://app/detail?id=...`）可用。
- [~] **2.5 验收标准**（代码拆分与 `typecheck` / `node --test` 41/41 / Web `predeploy` 已通过；原生地图与真机验证随 Phase 3 完成）：
  - 无地图环境下，原生端全部 5 个 Tab 可浏览、筛选、查看详情、登录、分享并管理离线元数据；Web 端无回归。

### Phase 3：原生地图引擎与 `z14–z18` 离线采集（核心里程碑）
- [x] **3.1 安装并接入 `@maplibre/maplibre-react-native`**：（已新增 `MapScreen.native.tsx` / `WorldMapScreen.native.tsx`，Web 端 Leaflet 原文件零改动）
  - 拆分 `components/map/RouteMapView.web.tsx`（保留现有 Leaflet）与 `components/map/RouteMapView.native.tsx`（MapLibre 原生视图）。
  - 拆分 `components/map/WorldMapView.web.tsx`（保留 Leaflet Cluster）与 `components/map/WorldMapView.native.tsx`（MapLibre 原生 GeoJSON 聚合 Source）。
- [x] **3.2 原生定位与指南针**：（已在 `MapScreen.native.tsx` / `WorldMapScreen.native.tsx` 接入 `expo-location`）
  - 用 `expo-location`（`watchPositionAsync` + `watchHeadingAsync`）替代 `navigator.geolocation` 与 `deviceorientation`，支持“跟随 + 朝向旋转”。
- [x] **3.3 原生端离线瓦片加载与采集（`z14–z18` 极简 HUD）**：（已复用 `offlineTileCoverage.ts`、`offlineTileStore.native.ts` 与 `User-Agent: OpenRoutes/1.6.0`）
  - 复用现有纯函数（`utils/offlineTileCoverage.ts`：`getCorridorTileUrls`、`summarizeOfflineLevels`、`findNearestMissingTile`、`isTileCacheStale`）。
  - 复用极简 3 行 HUD 设计（标题 + `地图 z{n}` + 刷新/折叠 + 总进度条 + `z14`–`z18` 并排直出按钮 + 绿色实线/橙色虚线网格覆盖层）。
  - Tile 请求经过原生代理/自定义协议或受控下载写入 `offlineTileStore.native.ts`（发送合法 `User-Agent: OpenRoutes/<version>`，遵守 OSM 政策，已缓存瓦片永久保留不自动按 7 天删除）。
- [ ] **3.4 离线断网验证**：
  - 开启飞行模式后打开已保存路线：路线轨迹（GeoJSON）与已缓存 `z14–z18` 瓦片完整秒开，零闪退、零白屏。
- [~] **3.5 验收标准**（代码、`expo config`、`typecheck`、50/50 单测、Web `predeploy` 零泄漏已通过；待通过 `.github/workflows/build-native.yml` 构建真机 APK/IPA 实测飞行模式）：
  - iOS 与 Android 真机在在线/飞行模式下均可流畅拖动缩放、`z14–z18` 进度准确上涨、离线正常查看路线。

### Phase 4：徒步后台记录与偏航提醒（连接手表的前提）
- [x] **4.1 后台 GPS 记录服务**：（已实现 `utils/hikeRecorder.native.ts` + `MapScreen.native.tsx` 控件，待真机 30 分钟实测）
  - 接入 `expo-task-manager` + `expo-location`（`startLocationUpdatesAsync` + iOS `showsBackgroundLocationIndicator` + Android 前台服务通知）。
  - 本地持久化当前记录点（防止系统杀进程丢失山行轨迹），支持暂停/继续/结束并转为 `ShareScreen` 草稿 GPX。
- [x] **4.2 实时计算引擎（纯 TS，可单测）**：（已实现 `utils/hikeTracking.ts` + `tests/hike-tracking.test.ts`）
  - 复用 `@turf/turf` 实时计算：当前位置到路线最近距离（`pointToLineDistance`）、累计爬升、剩余距离、下一航点方位角。
  - 提供偏航阈值提醒（如偏离路线 >50m 触发本地震动/通知）。
- [~] **4.3 验收标准**（代码与单测已通过；待 v1.8.0 真机 APK/IPA 除虫与 30 分钟锁屏徒步实测）：
  - 锁屏徒步测试 30 分钟以上持续记录轨迹不中断、耗电可控、偏航可触发震动提醒。

---

### Phase 5：可穿戴设备 — Tier 0（零原生手表维护，最快落地）
- [x] **5.1 标准化 GPX 导出**：（已实现纯 TS `utils/gpxExport.ts`，待按需接入 `RouteDetailScreen.tsx` 按钮）
  - 优化 `RouteDetailScreen.tsx` 导出功能，确保 GPX 包含完整 `<trk>`、`<ele>`、`<wpt>`（起点/终点/关键航点）及合法 `<metadata><name>`。
  - 明确支持系统分享一键发送到 **WorkOutDoors（Apple Watch）**、**Garmin Connect**、**COROS**、**YAMAP / ヤマレコ** 等第三方手表生态。
- [ ] **5.2 验收标准**：
  - iPhone / Android 导出的 `.gpx` 可无报错导入 Garmin Connect 或 WorkOutDoors 并在手表上显示轨迹与航点。

### Phase 6：可穿戴设备 — 共享数据协议与轨迹精简层
- [x] **6.1 定义紧凑同步协议**（`shared/wearProtocol.ts`）：
  - 字段：`{ routeId, title, updatedAt, simplifiedCoords, totalDistanceM, totalAscentM, waypoints, bounds }`。
  - 使用 `@turf/simplify`（Douglas-Peucker）将路线精简到适合蓝牙低带宽传输的大小（建议单条 **< 50 KB**，航点 ≤ 30 个）。
- [x] **6.2 单元测试**：（`tests/wear-protocol.test.ts` 已纳入 50/50 通过）
  - 覆盖精简后首尾点保留、跨 ±180° 坐标、空路线防御、序列化体积上限。

### Phase 7：可穿戴设备 — Tier 1a Apple Watch（watchOS）
- [ ] **7.1 搭建 watchOS 伴生 Target**：
  - 通过本地 **Expo Module**（`modules/openroutes-watch/`）封装 `WatchConnectivity`（`WCSession`）+ Config Plugin 自动挂载 `ios/OpenRoutesWatch` SwiftUI Target。
  - 手机 → 手表：通过 `updateApplicationContext` / `transferUserInfo` 推送当前离线/选中路线（手机锁屏或在背包中也能接收）。
  - 手表 → 手机：回传录制的轨迹文件（`transferFile`），自动进入手机 `ShareScreen` 草稿。
- [ ] **7.2 SwiftUI 手表界面（登山极简高对比）**：
  - **导航视图**：指北针/下一航点方向箭头、剩余距离、当前海拔、简化路线缩略图。
  - **偏航提醒**：偏离 >50m 时触发 `WKInterfaceDevice.play(.directionDown)` 强震动提示。
  - **徒步记录**（可选）：`HKWorkoutSession` + `CoreLocation` 独立记录 GPS 与心率，同步回手机。
  - **Complication / Widget**：表盘一键直达当前路线。
- [ ] **7.3 验收标准**：
  - 真机 Apple Watch 在 iPhone 开启飞行模式下仍可显示路线导航、海拔与偏航震动；录制的轨迹可回传至 iPhone。

### Phase 8：可穿戴设备 — Tier 1b Wear OS（Android 手表）
- [ ] **8.1 搭建 Wear OS 伴生模块**：
  - 通过本地 **Expo Module**（`modules/openroutes-wear/`）封装 Google **Wearable Data Layer API**（`DataClient`、`MessageClient`、`ChannelClient`）+ Config Plugin 挂载 `android/wear` Kotlin Compose 模块。
  - 复用与 watchOS 相同的 `wearProtocol.ts` JSON 协议。
- [ ] **8.2 Jetpack Compose for Wear OS 界面**：
  - 导航视图（圆屏适配、高对比大字号、手套可操作）、剩余距离、航点箭头、偏航震动提醒（`VibrationEffect`）。
  - Wear OS Tile & Complication 快速启动。
  - 独立 GPS 记录并通过 `ChannelClient` 回传手机草稿 GPX。
- [ ] **8.3 验收标准**：
  - Wear OS 模拟器与真机可在手机断网状态下查看 synced 路线、触发偏航震动并回传轨迹。

### Phase 9：可穿戴设备 — Tier 2 健康平台互通（可选）与上架发布
- [ ] **9.1 HealthKit（iOS）/ Health Connect（Android）导入**：
  - 可选读取用户授权的历史徒步记录/心率，一键生成 `ShareScreen` 发布草稿（严格补充隐私声明）。
- [ ] **9.2 Garmin / COROS 官方合作评估（可选）**：
  - 仅在获得官方开发者/Partner API 授权时对接直推；否则维持 Tier 0 标准 `.gpx` 分享。
- [ ] **9.3 商店合规与发布**：
  - 准备隐私政策（定位、后台定位、相机/相册、健康数据声明）、App Store / Google Play 截图、分级与审查演示账号。
  - 遵循 `AGENTS.md`：同步递增 `package.json`、`package-lock.json`、`app.json` 版本号；使用 `eas build --profile production` 与 `eas submit` 发布 TestFlight / Google Play 内测 → 正式版。

---

## 四、 风险与避坑清单

1. **Expo Go 不可用阶段**：从 Phase 1（`expo-secure-store` 调试）及 Phase 3（`@maplibre/maplibre-react-native`）起，必须使用 **Expo Development Build**（`eas build --profile development` 或本地 Xcode/Android Studio 编译），不要用 Expo Go。
2. **Mac / Xcode 与签名依赖**：Apple Watch（Phase 7）必须使用 macOS + Xcode + Apple Developer 付费账号（支持 WatchConnectivity App Group 与 Push/HealthKit Entitlement）；Android Wear OS（Phase 8）可用 Android Studio 模拟器先验。
3. **Web PWA 零回退**：所有原生改动通过 `.web.*` / `.native.*` 隔离，每次合并均验证 `npm run predeploy` 与 `dist/sw.js` 不含 `version.json`。
4. **OSM 瓦片合规与流量**：移动端原生请求 OSM 必须携带合法 `User-Agent`；不得内置全自动批量爬虫抓取。若后续用户量上升，可评估用户自选离线瓦片包（MBTiles/PMTiles）或社区友好瓦片源，避免违反免费服务条款。
5. **电量与内存**：山地离线记录优先采用自适应 GPS 采样间隔（静止降频），手表端简化轨迹 `<50 KB`，避免蓝牙传输超时或耗电过快。
6. **版本同步纪律**：按 `AGENTS.md` 始终保持 `package.json`、`package-lock.json`、`app.json` 版本号一致，且绝不提交密钥或生成产物（`dist/`、签名证书、`.jks`/`.p12`）。

---

## 五、 建议的近期执行顺序（MVP 优先）

如果希望最快拿到**能上山实测的 iOS / Android 真机 App**：
1. 先连续完成 **Phase 0 → Phase 1 → Phase 2 → Phase 3**（核心：登录 + 离线 `z14–z18` 原生地图）。
2. 同步带上 **Phase 5（Tier 0 GPX 互通）**，立刻就能配合 Garmin / WorkOutDoors 上山使用。
3. 再推进 **Phase 4（后台记录 + 偏航提醒）**。
4. 最后按你常用的手表生态，优先选 **Phase 7（Apple Watch）** 或 **Phase 8（Wear OS）** 落地。
