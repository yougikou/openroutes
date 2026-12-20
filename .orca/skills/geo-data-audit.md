---
name: geo-data-audit
version: 1.0.0
description: OpenRoutes GPX/KML/GeoJSON 解析、坐标越界、空轨迹、Leaflet 大文件渲染性能与离线缓存策略专项审计清单
---

# Geo 数据与 Leaflet 离线渲染审计规范

本 Skill 用于排查与审查 OpenRoutes 的轨迹解析、空间计算、地图渲染及离线瓦片缓存链路。所有文件路径均为本仓库真实位置。

## 1. 核心代码锚点

| 链路 | 真实文件 | 关键函数 / 依赖 |
| --- | --- | --- |
| GPX / KML 导入解析 | `components/screens/ShareScreen.tsx` | `@mapbox/togeojson` (`toGeoJSON.gpx` / `toGeoJSON.kml`)、`@xmldom/xmldom` (`DOMParser`) |
| 轨迹校验与统计 | `components/apis/GeoDataAPI.ts` | `validateAndFixGeoJson`、`calculateDistance`（`@turf/turf`）、`calculateDuration`、`extractGpxMetadataDate`、`extractRecordDate`、`getStartEndPoint`、`estimateDurationFromDistance` |
| GPX / KML 导出 | `components/screens/RouteDetailScreen.tsx`、`components/screens/HomeScreen.tsx`、`utils/FileHelper.ts` | `togpx`、`geojson-to-kml`、`expo-file-system`、`expo-sharing` |
| 单路线地图渲染 | `components/screens/MapScreen.tsx` | `react-leaflet` `<GeoJSON>`、`leaflet` 动态 CSS（`unpkg.com/leaflet@1.9.4`） |
| 世界地图聚合 | `components/screens/WorldMapScreen.tsx` | `react-leaflet-cluster`、`leaflet.markercluster` |
| 离线走廊瓦片计算 | `utils/offlineTileCoverage.ts` | `getCorridorTileUrls`（`@turf/turf` `buffer` / `booleanIntersects` / `bbox`）、`splitRouteAtAntimeridian` |
| 离线下载与数据缓存 | `utils/offlineMapUtils.ts` | `osm-tiles`、`offline-route-data`（`/__openroutes/offline-route-data/{routeNumber}.json`）、`TILE_LIMIT = 10000` |
| 瓦片引用计数注册表 | `utils/offlineTileRegistry.ts` | `offline_tile_urls_by_route`（AsyncStorage + `withRegistryLock`）、`removeOfflineTileRefs`、`replaceOfflineTileRefs` |
| 瓦片 Service Worker | `public/map-tile-sw.js` | `OSM_TILE_HOSTS` 规范化至 `tile.openstreetmap.org`、TTL 校验、离线透明 SVG 占位 |
| 内存列表/详情缓存 | `utils/RouteCache.ts` | `getRouteCache`、`cacheRouteDetail`、`getCachedRouteDetail` |
| Worker 服务端上传校验 | `worker/index.js` | `MAX_UPLOAD_BYTES = 25 * 1024 * 1024`、`FeatureCollection` 校验 |

## 2. 审计检查清单

### A. GPX / KML / GeoJSON 解析健壮性
- [ ] 非法 XML、空文件、HTML 错误页或编码异常时，`DOMParser` + `toGeoJSON` 是否能安全捕获并向用户给出可读错误，而非抛出未捕获异常。
- [ ] 仅含 `Point` 航点（无 `LineString`）的 GPX：`validateAndFixGeoJson` 目前仅在 `tracks.length === 0 && points.length > 50` 时转换为 `LineString`，需检查点数 `<= 50` 或坐标缺失时的预期行为。
- [ ] `coordTimes` 与 `coordinates` 长度不一致、含非法日期字符串、乱序时间戳或跨时区时间时，`calculateDuration` 与 `extractGpxMetadataDate` 是否避免返回 `NaN` 或负时长。
- [ ] 命名空间差异（如 GPX 1.0/1.1 或带前缀标签）是否通过 `localName` 安全兼容。
- [ ] 导出的 GPX/KML（`togpx` / `geojson-to-kml`）在含空 `properties`、中文字符或特殊 XML 字符时是否正常。

### B. 坐标越界与空间几何边界
- [ ] 所有坐标必须符合 GeoJSON `[lng, lat]`（可选 `[lng, lat, ele]`）顺序，禁止与 Leaflet `[lat, lng]` 混淆。
- [ ] 纬度必须在 `[-90, 90]`（Web Mercator 瓦片投影限幅 `±85.0511287798066`，参见 `utils/offlineTileCoverage.ts`），经度必须在 `[-180, 180]`，并过滤 `NaN` / `Infinity` / `null`。
- [ ] 跨日期变更线（±180° 经线）的路线是否经过 `splitRouteAtAntimeridian` 处理，避免 `bbox` 横跨全球导致瓦片数量爆炸。
- [ ] `MultiLineString`、`LineString`、`GeometryCollection` 及混合要素（同时含 `Point` 与 `LineString`）在 `calculateDistance` 与 `getStartEndPoint` 中是否均被正确处理。

### C. 空轨迹与退化数据
- [ ] `features: []`、`geometry: null`、`coordinates: []`、仅 1 个点的 `LineString` 或首尾重合的零距离轨迹：
  - `getStartEndPoint` 返回 `{ start_point: null, end_point: null }` 时，UI 与地图 `fitBounds` 不得报错崩溃。
  - `calculateDistance` 返回 `0`、`estimateDurationFromDistance` 返回 `null` 时，卡片与详情页显示合理空态。
  - `getCorridorTileUrls` 对无可用 `LineString` 应抛明确错误且前端有提示兜底。
  - `estimateFitZoom`（`utils/offlineMapUtils.ts`）在 `lngDiff === 0` 或 `yFraction === 0` 时不发生除零或 `Infinity`。

### D. 大文件解析与 Leaflet 渲染性能
- [ ] **解析/字符串化开销**：关注 `components/apis/GeoDataAPI.ts` 中 `extractRecordDate` 对整份 `geojson` 执行 `JSON.stringify(geojson)` 的潜在内存/CPU 热点（大轨迹文件可达数 MB~25 MB）。
- [ ] **Leaflet 矢量渲染**：`components/screens/MapScreen.tsx` 使用 `<GeoJSON key={url} data={geoJsonData} />` 默认 SVG 渲染；审计数万点轨迹时是否出现主线程卡顿，是否需评估 Canvas renderer（`L.canvas()`）、轨迹抽稀（simplify）或异步解析。
- [ ] **世界地图海量点位**：检查 `components/screens/WorldMapScreen.tsx` 的 `react-leaflet-cluster` 聚合配置与筛选重渲染开销。
- [ ] **离线走廊计算上限**：检查 `utils/offlineTileCoverage.ts` 的 `DEFAULT_MAX_TILES = 10_000` 与 `ABSOLUTE_CANDIDATE_LIMIT = 2_000_000`，防止高缩放级别或超长轨迹阻塞 UI 线程。
- [ ] **上传体积边界**：前端上传与 Worker `MAX_UPLOAD_BYTES`（25 MB）一致，避免大文件在序列化/解码阶段 OOM。

### E. 离线与弱网缓存策略
- [ ] `public/map-tile-sw.js`：`a/b/c.tile.openstreetmap.org` 子域请求是否统一重写至 `tile.openstreetmap.org` 复用缓存；仅缓存 `status === 200` 且非 SVG 的图片响应；离线失败返回的透明 SVG 占位符不得写入 Cache Storage。
- [ ] `utils/offlineTileRegistry.ts`：删除某条离线路线时，通过 `withRegistryLock` 与 `cacheIdentity`（规范化 hostname、忽略 query/hash）保护仍被其他离线路线引用的共享瓦片不被误删；注册表 JSON 损坏时拒绝误删缓存。
- [ ] `utils/offlineMapUtils.ts`：离线路线 JSON 存入 `offline-route-data` 独立 Cache；更新应用时不得被刷新逻辑清空。
- [ ] `scripts/build-sw.js`：核对 `unpkg-libraries`（Leaflet CSS）、`github-raw-content`、`github-releases`、`github-objects` 的 `runtimeCaching` 策略与过期配额，确认 `version.json` 仍在 `globIgnores` 中。
- [ ] 弱网/断网切换：验证 `MapScreen.tsx`、`RouteDetailScreen.tsx` 与 `HomeScreen.tsx` 在 GitHub API 或 GeoJSON 下载失败时的错误提示、重试入口与离线缓存回退（`RouteCache` / `offline-route-data`）。

## 3. 审计输出分级

- **P0（阻塞/数据损坏/崩溃）**：白屏崩溃、跨用户误删缓存、上传绕过校验、无法打开路线。
- **P1（高风险边界/显著卡顿）**：合法 GPX 解析失败、±180° 越界爆炸、大轨迹主线程卡死、离线缓存失效。
- **P2（体验/健壮性建议）**：空态提示不友好、轻微冗余计算、缺少边界单元测试覆盖。
