import SwiftUI

@main
struct OpenRoutesWatchApp: App {
    @StateObject private var sessionManager = WatchSessionManager()
    @StateObject private var locationTracker = WatchLocationTracker()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(sessionManager)
                .environmentObject(locationTracker)
                .onAppear {
                    sessionManager.activate()
                    locationTracker.requestPermissionAndStart()
                }
        }
    }
}

struct ContentView: View {
    @EnvironmentObject private var sessionManager: WatchSessionManager
    @EnvironmentObject private var locationTracker: WatchLocationTracker

    var body: some View {
        Group {
            if let route = sessionManager.activeRoute {
                TabView {
                    WatchRouteMapView(
                        route: route,
                        tileManifest: sessionManager.activeManifest,
                        tileDirectory: sessionManager.tileDirectory(for: route.routeId),
                        currentLocation: locationTracker.currentCoordinate
                    )
                    WatchNavigationView(
                        route: route,
                        cachedTileCount: sessionManager.activeManifest?.tiles.count ?? 0,
                        status: sessionManager.offRouteStatus(for: locationTracker.currentCoordinate)
                    )
                }
                .tabViewStyle(.page)
            } else {
                VStack(spacing: 8) {
                    Image(systemName: "map")
                        .font(.title2)
                        .foregroundStyle(.green)
                    Text("OpenRoutes")
                        .font(.headline)
                    Text("Send a route from the iPhone app to view it offline here.")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .padding()
            }
        }
        .onChange(of: locationTracker.currentCoordinate?.latitude) { _, _ in
            sessionManager.checkOffRouteAlert(coordinate: locationTracker.currentCoordinate)
        }
    }
}
