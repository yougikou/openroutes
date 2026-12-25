# OpenRoutes Wearable Companions

This directory contains the dual-platform wearable companion skeletons aligned with `shared/wearProtocol.ts`:

- **Apple Watch (`wear/watchos/`)** — SwiftUI watchOS 10+ app (`com.yougikou.openroutes.watchkitapp`), `WatchConnectivity` receiver, offline `z14–z15` tile + route polyline `Canvas` map, Digital Crown zoom, off-route haptic alert, and native Workout guidance.
- **Wear OS (`wear/wearos/`)** — Jetpack Compose for Wear OS app (`com.yougikou.openroutes.wear`), Wearable Data Layer listener, offline `z14–z15` tile + route polyline `Canvas` map, off-route vibration alert, and native Workout launcher.

## Design principles

1. **Shared compact protocol (`shared/wearProtocol.ts`)**:
   - Route polyline simplified under **48 KB** (`WearRoutePayload`, max 30 waypoints).
   - Map tiles strictly limited to **already-cached phone tiles** at `z14–z15`, capped at **64 tiles / 4 MB** per route (`selectWatchTileEntries`). No background OSM prefetching is performed.
2. **Delegate track recording to native watch workouts**:
   - Watch apps focus on offline route viewing, map positioning, remaining distance, next waypoint arrow, and off-route haptics.
   - Track/heart-rate recording is delegated to the watch's native Workout app (Apple Workout / Wear OS Fitness / Samsung Health).
3. **Zero Web PWA impact**:
   - Phone-side sync is split via `utils/wearSync.web.ts` (zero-dependency stub) and `utils/wearSync.native.ts`.

## Phone-side native bridges (to link during full signed builds)

- **iOS**: Copy/link `wear/watchos/iOSBridge/OpenRoutesWatchBridge.swift` & `OpenRoutesWatchBridge.m` into the iOS host target and embed the `OpenRoutesWatch` target with a matching App Group / paid Apple Developer provisioning profile.
- **Android**: Register `OpenRoutesWearPackage` from `wear/wearos/androidBridge/` inside `MainApplication` and add `com.google.android.gms:play-services-wearable` to the phone Gradle dependencies.

## CI builds

Run the standalone GitHub Actions workflow `.github/workflows/build-wearables.yml` via `workflow_dispatch`:

- `platform: wearos` — builds `openroutes-wearos-debug` APK on `ubuntu-latest` (no paid account needed).
- `platform: watchos` — generates `OpenRoutesWatch.xcodeproj` via XcodeGen and builds an unsigned `watchsimulator` artifact on `macos-15`.
- `platform: all` — builds both.
