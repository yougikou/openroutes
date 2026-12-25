import CoreLocation
import SwiftUI
import UIKit

struct WatchRouteMapView: View {
    let route: WearRoutePayload
    let tileManifest: WearTileManifest?
    let tileDirectory: URL
    let currentLocation: CLLocationCoordinate2D?

    @State private var crownZoom: Double = 14.5
    @State private var isFocused = false

    private var clampedZoom: Double {
        max(13.0, min(16.0, crownZoom))
    }

    private var tileZoom: Int {
        Int(clampedZoom.rounded())
    }

    private var centerCoordinate: CLLocationCoordinate2D {
        if let currentLocation {
            return currentLocation
        }
        return CLLocationCoordinate2D(
            latitude: (route.bounds.south + route.bounds.north) / 2.0,
            longitude: (route.bounds.west + route.bounds.east) / 2.0
        )
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Canvas { context, size in
                let center = centerCoordinate
                let z = tileZoom
                let scaleFactor = pow(2.0, clampedZoom - Double(z))
                let centerWorld = MercatorProjection.latLngToWorldPixel(lat: center.latitude, lng: center.longitude, zoom: z)

                func toCanvas(_ coord: CLLocationCoordinate2D) -> CGPoint {
                    let pt = MercatorProjection.latLngToWorldPixel(lat: coord.latitude, lng: coord.longitude, zoom: z)
                    return CGPoint(
                        x: size.width / 2.0 + (pt.x - centerWorld.x) * scaleFactor,
                        y: size.height / 2.0 + (pt.y - centerWorld.y) * scaleFactor
                    )
                }

                // Draw synced offline map tiles underneath the route polyline.
                if let entries = tileManifest?.tiles {
                    let tileRenderSize = MercatorProjection.tileSize * scaleFactor
                    for entry in entries where entry.z == z {
                        let url = tileDirectory.appendingPathComponent(entry.fileName)
                        guard let image = UIImage(contentsOfFile: url.path) else { continue }
                        let originX = size.width / 2.0 + (Double(entry.x) * MercatorProjection.tileSize - centerWorld.x) * scaleFactor
                        let originY = size.height / 2.0 + (Double(entry.y) * MercatorProjection.tileSize - centerWorld.y) * scaleFactor
                        let rect = CGRect(x: originX, y: originY, width: tileRenderSize, height: tileRenderSize)
                        guard rect.intersects(CGRect(origin: .zero, size: size)) else { continue }
                        context.draw(Image(uiImage: image), in: rect)
                    }
                }

                // Draw route track line.
                let coords = route.coordinates
                if coords.count >= 2 {
                    var path = Path()
                    path.move(to: toCanvas(coords[0]))
                    for coord in coords.dropFirst() {
                        path.addLine(to: toCanvas(coord))
                    }
                    context.stroke(path, with: .color(.green), lineWidth: 3)
                }

                // Draw waypoint markers.
                for wp in route.waypoints {
                    let pt = toCanvas(CLLocationCoordinate2D(latitude: wp.lat, longitude: wp.lng))
                    let dot = CGRect(x: pt.x - 3, y: pt.y - 3, width: 6, height: 6)
                    context.fill(Path(ellipseIn: dot), with: .color(.orange))
                }

                // Draw current location marker.
                if let currentLocation {
                    let pt = toCanvas(currentLocation)
                    let outer = CGRect(x: pt.x - 6, y: pt.y - 6, width: 12, height: 12)
                    let inner = CGRect(x: pt.x - 4, y: pt.y - 4, width: 8, height: 8)
                    context.fill(Path(ellipseIn: outer), with: .color(.white))
                    context.fill(Path(ellipseIn: inner), with: .color(.blue))
                }
            }
            .background(Color.black)
            .focusable(true)
            .focused($isFocused)
            .digitalCrownRotation($crownZoom, from: 13.0, through: 16.0, by: 0.25, sensitivity: .medium, isContinuous: false, isHapticFeedbackEnabled: true)
            .onAppear { isFocused = true }

            HStack(spacing: 4) {
                Text("z\(tileZoom)")
                    .font(.caption2.weight(.semibold))
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(.ultraThinMaterial, in: Capsule())
                if let count = tileManifest?.tiles.count, count > 0 {
                    Text("\(count)")
                        .font(.caption2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.ultraThinMaterial, in: Capsule())
                }
            }
            .padding(6)
        }
    }
}
