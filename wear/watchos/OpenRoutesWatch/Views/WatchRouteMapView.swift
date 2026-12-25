import CoreLocation
import SwiftUI
import UIKit

struct WatchRouteMapView: View {
    let route: WearRoutePayload
    let tileManifest: WearTileManifest?
    let tileDirectory: URL
    let currentLocation: CLLocationCoordinate2D?

    @State private var crownZoom: Double = 14.5
    @FocusState private var isFocused: Bool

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

    private func drawTiles(
        context: inout GraphicsContext,
        size: CGSize,
        zoom: Int,
        scaleFactor: Double,
        centerWorld: (x: Double, y: Double)
    ) {
        guard let entries = tileManifest?.tiles else { return }
        let tileRenderSize = MercatorProjection.tileSize * scaleFactor
        let viewport = CGRect(origin: .zero, size: size)
        for entry in entries where entry.z == zoom {
            let url = tileDirectory.appendingPathComponent(entry.fileName)
            guard let image = UIImage(contentsOfFile: url.path) else { continue }
            let dx = Double(entry.x) * MercatorProjection.tileSize - centerWorld.x
            let dy = Double(entry.y) * MercatorProjection.tileSize - centerWorld.y
            let rect = CGRect(
                x: Double(size.width) * 0.5 + dx * scaleFactor,
                y: Double(size.height) * 0.5 + dy * scaleFactor,
                width: tileRenderSize,
                height: tileRenderSize
            )
            guard rect.intersects(viewport) else { continue }
            context.draw(Image(uiImage: image), in: rect)
        }
    }

    private func projectPoint(
        _ coord: CLLocationCoordinate2D,
        size: CGSize,
        zoom: Int,
        scaleFactor: Double,
        centerWorld: (x: Double, y: Double)
    ) -> CGPoint {
        let pt = MercatorProjection.latLngToWorldPixel(lat: coord.latitude, lng: coord.longitude, zoom: zoom)
        return CGPoint(
            x: Double(size.width) * 0.5 + (pt.x - centerWorld.x) * scaleFactor,
            y: Double(size.height) * 0.5 + (pt.y - centerWorld.y) * scaleFactor
        )
    }

    private func drawMap(context: inout GraphicsContext, size: CGSize) {
        let center = centerCoordinate
        let z = tileZoom
        let scaleFactor = pow(2.0, clampedZoom - Double(z))
        let centerWorld = MercatorProjection.latLngToWorldPixel(lat: center.latitude, lng: center.longitude, zoom: z)

        drawTiles(context: &context, size: size, zoom: z, scaleFactor: scaleFactor, centerWorld: centerWorld)

        let coords = route.coordinates
        if coords.count >= 2 {
            var path = Path()
            path.move(to: projectPoint(coords[0], size: size, zoom: z, scaleFactor: scaleFactor, centerWorld: centerWorld))
            for coord in coords.dropFirst() {
                path.addLine(to: projectPoint(coord, size: size, zoom: z, scaleFactor: scaleFactor, centerWorld: centerWorld))
            }
            context.stroke(path, with: .color(.green), lineWidth: 3)
        }

        for wp in route.waypoints {
            let coord = CLLocationCoordinate2D(latitude: wp.lat, longitude: wp.lng)
            let pt = projectPoint(coord, size: size, zoom: z, scaleFactor: scaleFactor, centerWorld: centerWorld)
            let dot = CGRect(x: pt.x - 3, y: pt.y - 3, width: 6, height: 6)
            context.fill(Path(ellipseIn: dot), with: .color(.orange))
        }

        if let currentLocation {
            let pt = projectPoint(currentLocation, size: size, zoom: z, scaleFactor: scaleFactor, centerWorld: centerWorld)
            let outer = CGRect(x: pt.x - 6, y: pt.y - 6, width: 12, height: 12)
            let inner = CGRect(x: pt.x - 4, y: pt.y - 4, width: 8, height: 8)
            context.fill(Path(ellipseIn: outer), with: .color(.white))
            context.fill(Path(ellipseIn: inner), with: .color(.blue))
        }
    }

    var body: some View {
        ZStack(alignment: .topLeading) {
            Canvas { context, size in
                drawMap(context: &context, size: size)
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
