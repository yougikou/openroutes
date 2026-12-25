import SwiftUI

struct WatchNavigationView: View {
    let route: WearRoutePayload
    let cachedTileCount: Int
    let status: OffRouteStatus?

    private func formatDistance(_ meters: Double) -> String {
        if meters < 1_000 {
            return "\(Int(meters.rounded())) m"
        }
        return String(format: "%.2f km", meters / 1_000.0)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text(route.title)
                    .font(.headline)
                    .lineLimit(2)

                if let status, status.isOffRoute {
                    Label("Off route · \(Int(status.distanceFromRouteM.rounded())) m", systemImage: "exclamationmark.triangle.fill")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.white)
                        .padding(6)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.red, in: RoundedRectangle(cornerRadius: 8))
                }

                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Remaining")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        Text(formatDistance(status?.remainingDistanceM ?? route.totalDistanceM))
                            .font(.title3.weight(.bold))
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text("Ascent")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        Text("\(Int(route.totalAscentM.rounded())) m")
                            .font(.body.weight(.semibold))
                    }
                }

                if let bearing = status?.bearingToNextWaypointDeg,
                   let wp = status?.nextWaypoint {
                    HStack(spacing: 8) {
                        Image(systemName: "location.north.fill")
                            .rotationEffect(.degrees(bearing))
                            .foregroundStyle(.green)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(wp.name)
                                .font(.caption.weight(.semibold))
                                .lineLimit(1)
                            if let dist = status?.distanceToNextWaypointM {
                                Text(formatDistance(dist))
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }

                Divider()

                Text("Map tiles: \(cachedTileCount)")
                    .font(.caption2)
                    .foregroundStyle(.secondary)

                Text("Use the native Apple Watch Workout app to record your track & heart rate.")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 4)
        }
    }
}
