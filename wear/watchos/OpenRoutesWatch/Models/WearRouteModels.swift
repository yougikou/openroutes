import CoreLocation
import Foundation

struct WearWaypoint: Codable, Identifiable, Equatable {
    var id: String { "\(name)-\(lat)-\(lng)" }
    let name: String
    let lat: Double
    let lng: Double
    let eleM: Double?
}

struct WearRouteBounds: Codable, Equatable {
    let south: Double
    let west: Double
    let north: Double
    let east: Double
}

struct WearRoutePayload: Codable, Identifiable, Equatable {
    var id: Int { routeId }
    let version: Int
    let routeId: Int
    let title: String
    let updatedAt: Double
    let totalDistanceM: Double
    let totalAscentM: Double
    let bounds: WearRouteBounds
    /// Each element is [lng, lat] or [lng, lat, eleM] matching shared/wearProtocol.ts.
    let simplifiedCoords: [[Double]]
    let waypoints: [WearWaypoint]

    var coordinates: [CLLocationCoordinate2D] {
        simplifiedCoords.compactMap { entry in
            guard entry.count >= 2 else { return nil }
            let lng = entry[0]
            let lat = entry[1]
            guard lng.isFinite, lat.isFinite, abs(lng) <= 180, abs(lat) <= 90 else { return nil }
            return CLLocationCoordinate2D(latitude: lat, longitude: lng)
        }
    }
}

struct WearMapTileEntry: Codable, Identifiable, Equatable {
    var id: String { fileName }
    let z: Int
    let x: Int
    let y: Int
    let fileName: String
    let sizeBytes: Int
}

struct WearTileManifest: Codable, Equatable {
    let version: Int
    let routeId: Int
    let minZoom: Int
    let maxZoom: Int
    let tiles: [WearMapTileEntry]
    let totalBytes: Int
}

struct OffRouteStatus: Equatable {
    let distanceFromRouteM: Double
    let isOffRoute: Bool
    let remainingDistanceM: Double?
    let nextWaypoint: WearWaypoint?
    let distanceToNextWaypointM: Double?
    let bearingToNextWaypointDeg: Double?
}

enum MercatorProjection {
    static let tileSize: Double = 256.0
    private static let maxLat: Double = 85.0511287798066

    static func latLngToWorldPixel(lat: Double, lng: Double, zoom: Int) -> (x: Double, y: Double) {
        let scale = tileSize * pow(2.0, Double(zoom))
        let clampedLat = max(-maxLat, min(maxLat, lat))
        let sinLat = sin(clampedLat * .pi / 180.0)
        let x = ((lng + 180.0) / 360.0) * scale
        let y = (0.5 - log((1.0 + sinLat) / (1.0 - sinLat)) / (4.0 * .pi)) * scale
        return (x, y)
    }
}

enum RouteGeometryMath {
    static let defaultOffRouteThresholdM: Double = 50.0
    private static let earthRadiusM: Double = 6_371_000.0

    static func haversineDistanceM(_ a: CLLocationCoordinate2D, _ b: CLLocationCoordinate2D) -> Double {
        let dLat = (b.latitude - a.latitude) * .pi / 180.0
        let dLng = (b.longitude - a.longitude) * .pi / 180.0
        let lat1 = a.latitude * .pi / 180.0
        let lat2 = b.latitude * .pi / 180.0
        let h = sin(dLat / 2) * sin(dLat / 2)
            + cos(lat1) * cos(lat2) * sin(dLng / 2) * sin(dLng / 2)
        return 2.0 * earthRadiusM * atan2(sqrt(h), sqrt(max(0.0, 1.0 - h)))
    }

    static func bearingDeg(from a: CLLocationCoordinate2D, to b: CLLocationCoordinate2D) -> Double {
        let lat1 = a.latitude * .pi / 180.0
        let lat2 = b.latitude * .pi / 180.0
        let dLng = (b.longitude - a.longitude) * .pi / 180.0
        let y = sin(dLng) * cos(lat2)
        let x = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(dLng)
        let raw = atan2(y, x) * 180.0 / .pi
        return (raw + 360.0).truncatingRemainder(dividingBy: 360.0)
    }

    private static func pointToSegmentDistanceM(
        p: CLLocationCoordinate2D,
        a: CLLocationCoordinate2D,
        b: CLLocationCoordinate2D
    ) -> Double {
        let refLatRad = p.latitude * .pi / 180.0
        let metersPerDegLat = earthRadiusM * .pi / 180.0
        let metersPerDegLng = metersPerDegLat * max(0.01, cos(refLatRad))

        let ax = (a.longitude - p.longitude) * metersPerDegLng
        let ay = (a.latitude - p.latitude) * metersPerDegLat
        let bx = (b.longitude - p.longitude) * metersPerDegLng
        let by = (b.latitude - p.latitude) * metersPerDegLat
        let dx = bx - ax
        let dy = by - ay
        let lenSq = dx * dx + dy * dy
        if lenSq <= 0.0001 {
            return sqrt(ax * ax + ay * ay)
        }
        let t = max(0.0, min(1.0, -(ax * dx + ay * dy) / lenSq))
        let cx = ax + t * dx
        let cy = ay + t * dy
        return sqrt(cx * cx + cy * cy)
    }

    static func computeOffRouteStatus(
        coordinate: CLLocationCoordinate2D,
        route: WearRoutePayload,
        thresholdM: Double = defaultOffRouteThresholdM
    ) -> OffRouteStatus? {
        let coords = route.coordinates
        guard coords.count >= 2 else { return nil }

        var minDist = Double.greatestFiniteMagnitude
        var closestSegmentIndex = 0
        for index in 0..<(coords.count - 1) {
            let d = pointToSegmentDistanceM(p: coordinate, a: coords[index], b: coords[index + 1])
            if d < minDist {
                minDist = d
                closestSegmentIndex = index
            }
        }

        var remaining = haversineDistanceM(coordinate, coords[closestSegmentIndex + 1])
        if closestSegmentIndex + 1 < coords.count - 1 {
            for index in (closestSegmentIndex + 1)..<(coords.count - 1) {
                remaining += haversineDistanceM(coords[index], coords[index + 1])
            }
        }

        let nextWp = route.waypoints.min { left, right in
            haversineDistanceM(coordinate, CLLocationCoordinate2D(latitude: left.lat, longitude: left.lng))
                < haversineDistanceM(coordinate, CLLocationCoordinate2D(latitude: right.lat, longitude: right.lng))
        }
        let wpCoord = nextWp.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lng) }

        return OffRouteStatus(
            distanceFromRouteM: minDist,
            isOffRoute: minDist > thresholdM,
            remainingDistanceM: remaining,
            nextWaypoint: nextWp,
            distanceToNextWaypointM: wpCoord.map { haversineDistanceM(coordinate, $0) },
            bearingToNextWaypointDeg: wpCoord.map { bearingDeg(from: coordinate, to: $0) }
        )
    }
}
