import CoreLocation
import Foundation
import WatchConnectivity
import WatchKit

@MainActor
final class WatchSessionManager: NSObject, ObservableObject {
    @Published var activeRoute: WearRoutePayload?
    @Published var activeManifest: WearTileManifest?
    @Published var lastSyncError: String?

    private var lastOffRouteAlertAt: Date?
    private let alertCooldownSeconds: TimeInterval = 30
    private let fileManager = FileManager.default

    private var routesRootURL: URL {
        let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask)[0]
        return docs.appendingPathComponent("watch-routes", isDirectory: true)
    }

    private var activeRouteURL: URL {
        routesRootURL.appendingPathComponent("active-route.json")
    }

    override init() {
        super.init()
        loadPersistedRoute()
    }

    func activate() {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        session.delegate = self
        session.activate()
    }

    func tileDirectory(for routeId: Int) -> URL {
        routesRootURL.appendingPathComponent("\(routeId)/tiles", isDirectory: true)
    }

    func offRouteStatus(for coordinate: CLLocationCoordinate2D?) -> OffRouteStatus? {
        guard let coordinate, let route = activeRoute else { return nil }
        return RouteGeometryMath.computeOffRouteStatus(coordinate: coordinate, route: route)
    }

    func checkOffRouteAlert(coordinate: CLLocationCoordinate2D?) {
        guard let status = offRouteStatus(for: coordinate), status.isOffRoute else { return }
        let now = Date()
        if let last = lastOffRouteAlertAt, now.timeIntervalSince(last) < alertCooldownSeconds {
            return
        }
        lastOffRouteAlertAt = now
        WKInterfaceDevice.current().play(.directionDown)
    }

    private func loadPersistedRoute() {
        guard let data = try? Data(contentsOf: activeRouteURL),
              let route = try? JSONDecoder().decode(WearRoutePayload.self, from: data) else {
            return
        }
        activeRoute = route
        let manifestURL = routesRootURL.appendingPathComponent("\(route.routeId)/manifest.json")
        if let manifestData = try? Data(contentsOf: manifestURL),
           let manifest = try? JSONDecoder().decode(WearTileManifest.self, from: manifestData) {
            activeManifest = manifest
        }
    }

    private func persistRouteJson(_ json: String) {
        guard let data = json.data(using: .utf8),
              let route = try? JSONDecoder().decode(WearRoutePayload.self, from: data) else {
            lastSyncError = "Invalid route payload"
            return
        }
        do {
            try fileManager.createDirectory(at: routesRootURL, withIntermediateDirectories: true)
            try data.write(to: activeRouteURL, options: .atomic)
            activeRoute = route
            let manifestURL = routesRootURL.appendingPathComponent("\(route.routeId)/manifest.json")
            if let manifestData = try? Data(contentsOf: manifestURL),
               let manifest = try? JSONDecoder().decode(WearTileManifest.self, from: manifestData) {
                activeManifest = manifest
            } else if activeManifest?.routeId != route.routeId {
                activeManifest = nil
            }
            lastSyncError = nil
        } catch {
            lastSyncError = error.localizedDescription
        }
    }

    private func persistManifestJson(_ json: String) {
        guard let data = json.data(using: .utf8),
              let manifest = try? JSONDecoder().decode(WearTileManifest.self, from: data) else {
            return
        }
        let dir = routesRootURL.appendingPathComponent("\(manifest.routeId)", isDirectory: true)
        do {
            try fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: dir.appendingPathComponent("manifest.json"), options: .atomic)
            if activeRoute?.routeId == manifest.routeId {
                activeManifest = manifest
            }
        } catch {
            lastSyncError = error.localizedDescription
        }
    }

    private func saveIncomingTile(from sourceURL: URL, routeId: Int, fileName: String) {
        // Restrict fileName strictly to flat "<z>_<x>_<y>.png" to avoid path traversal.
        guard fileName.range(of: #"^\d{1,2}_\d+_\d+\.png$"#, options: .regularExpression) != nil else {
            return
        }
        let targetDir = tileDirectory(for: routeId)
        let targetURL = targetDir.appendingPathComponent(fileName)
        do {
            try fileManager.createDirectory(at: targetDir, withIntermediateDirectories: true)
            if fileManager.fileExists(atPath: targetURL.path) {
                try fileManager.removeItem(at: targetURL)
            }
            try fileManager.copyItem(at: sourceURL, to: targetURL)
        } catch {
            lastSyncError = error.localizedDescription
        }
    }
}

extension WatchSessionManager: WCSessionDelegate {
    nonisolated func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        if let error {
            Task { @MainActor in
                self.lastSyncError = error.localizedDescription
            }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        let routeJson = applicationContext["routePayload"] as? String
        let manifestJson = applicationContext["tileManifest"] as? String
        Task { @MainActor in
            if let routeJson { self.persistRouteJson(routeJson) }
            if let manifestJson { self.persistManifestJson(manifestJson) }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        let routeJson = userInfo["routePayload"] as? String
        let manifestJson = userInfo["tileManifest"] as? String
        Task { @MainActor in
            if let routeJson { self.persistRouteJson(routeJson) }
            if let manifestJson { self.persistManifestJson(manifestJson) }
        }
    }

    nonisolated func session(_ session: WCSession, didReceive file: WCSessionFile) {
        let metadata = file.metadata ?? [:]
        guard let routeId = metadata["routeId"] as? Int,
              let fileName = metadata["fileName"] as? String else {
            return
        }
        let tempCopy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".png")
        do {
            try FileManager.default.copyItem(at: file.fileURL, to: tempCopy)
        } catch {
            return
        }
        Task { @MainActor in
            defer { try? FileManager.default.removeItem(at: tempCopy) }
            self.saveIncomingTile(from: tempCopy, routeId: routeId, fileName: fileName)
        }
    }
}
