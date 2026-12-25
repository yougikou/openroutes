import Foundation
import WatchConnectivity

/// iPhone-side React Native bridge matching NativeModules.OpenRoutesWear.
/// Link this file into the iOS host target when building with a paid Apple Developer account
/// alongside the OpenRoutesWatch watchOS target.
@objc(OpenRoutesWear)
final class OpenRoutesWatchBridge: NSObject, WCSessionDelegate {
    override init() {
        super.init()
        if WCSession.isSupported() {
            let session = WCSession.default
            session.delegate = self
            session.activate()
        }
    }

    @objc
    static func requiresMainQueueSetup() -> Bool {
        return false
    }

    @objc(isAvailable:rejecter:)
    func isAvailable(
        _ resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard WCSession.isSupported() else {
            resolve(false)
            return
        }
        let session = WCSession.default
        resolve(session.isPaired && session.isWatchAppInstalled)
    }

    @objc(sendRoutePackage:manifestJson:tileFilePaths:resolver:rejecter:)
    func sendRoutePackage(
        _ payloadJson: String,
        manifestJson: String,
        tileFilePaths: [String],
        resolver resolve: @escaping RCTPromiseResolveBlock,
        rejecter reject: @escaping RCTPromiseRejectBlock
    ) {
        guard WCSession.isSupported() else {
            resolve(["status": "unavailable", "message": "WatchConnectivity is not supported on this device."])
            return
        }
        let session = WCSession.default
        guard session.isPaired, session.isWatchAppInstalled else {
            resolve(["status": "not_paired", "message": "No paired Apple Watch with OpenRoutes installed."])
            return
        }

        do {
            try session.updateApplicationContext([
                "routePayload": payloadJson,
                "tileManifest": manifestJson,
            ])

            if let data = manifestJson.data(using: .utf8),
               let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
               let routeId = obj["routeId"] as? Int,
               let tiles = obj["tiles"] as? [[String: Any]] {
                for (index, tile) in tiles.enumerated() where index < tileFilePaths.count {
                    guard let fileName = tile["fileName"] as? String else { continue }
                    let rawPath = tileFilePaths[index]
                    let fileURL = rawPath.hasPrefix("file://")
                        ? (URL(string: rawPath) ?? URL(fileURLWithPath: rawPath))
                        : URL(fileURLWithPath: rawPath)
                    guard FileManager.default.fileExists(atPath: fileURL.path) else { continue }
                    session.transferFile(fileURL, metadata: [
                        "routeId": routeId,
                        "fileName": fileName,
                    ])
                }
            }

            resolve(["status": "sent"])
        } catch {
            resolve(["status": "error", "message": error.localizedDescription])
        }
    }

    func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {}

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        WCSession.default.activate()
    }
}
