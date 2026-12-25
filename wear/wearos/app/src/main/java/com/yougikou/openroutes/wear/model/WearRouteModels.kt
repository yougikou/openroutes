package com.yougikou.openroutes.wear.model

import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class LatLng(val lat: Double, val lng: Double)

data class WearWaypoint(
    val name: String,
    val lat: Double,
    val lng: Double,
    val eleM: Double? = null,
)

data class WearRouteBounds(
    val south: Double,
    val west: Double,
    val north: Double,
    val east: Double,
)

data class WearRoutePayload(
    val version: Int,
    val routeId: Int,
    val title: String,
    val updatedAt: Long,
    val totalDistanceM: Double,
    val totalAscentM: Double,
    val bounds: WearRouteBounds,
    val coordinates: List<LatLng>,
    val waypoints: List<WearWaypoint>,
) {
    companion object {
        fun fromJson(json: String): WearRoutePayload? = runCatching {
            val obj = JSONObject(json)
            val boundsObj = obj.getJSONObject("bounds")
            val coordsArray = obj.getJSONArray("simplifiedCoords")
            val coords = buildList {
                for (i in 0 until coordsArray.length()) {
                    val item = coordsArray.getJSONArray(i)
                    if (item.length() < 2) continue
                    val lng = item.getDouble(0)
                    val lat = item.getDouble(1)
                    if (!lng.isFinite() || !lat.isFinite() || abs(lng) > 180 || abs(lat) > 90) continue
                    add(LatLng(lat = lat, lng = lng))
                }
            }
            val wpsArray = obj.optJSONArray("waypoints")
            val waypoints = buildList {
                if (wpsArray != null) {
                    for (i in 0 until wpsArray.length()) {
                        val wp = wpsArray.getJSONObject(i)
                        add(
                            WearWaypoint(
                                name = wp.optString("name", "Waypoint ${i + 1}"),
                                lat = wp.getDouble("lat"),
                                lng = wp.getDouble("lng"),
                                eleM = if (wp.has("eleM") && !wp.isNull("eleM")) wp.getDouble("eleM") else null,
                            ),
                        )
                    }
                }
            }
            WearRoutePayload(
                version = obj.optInt("version", 1),
                routeId = obj.getInt("routeId"),
                title = obj.getString("title"),
                updatedAt = obj.optLong("updatedAt", 0L),
                totalDistanceM = obj.optDouble("totalDistanceM", 0.0),
                totalAscentM = obj.optDouble("totalAscentM", 0.0),
                bounds = WearRouteBounds(
                    south = boundsObj.getDouble("south"),
                    west = boundsObj.getDouble("west"),
                    north = boundsObj.getDouble("north"),
                    east = boundsObj.getDouble("east"),
                ),
                coordinates = coords,
                waypoints = waypoints,
            )
        }.getOrNull()
    }
}

data class WearMapTileEntry(
    val z: Int,
    val x: Int,
    val y: Int,
    val fileName: String,
    val sizeBytes: Int,
)

data class WearTileManifest(
    val version: Int,
    val routeId: Int,
    val minZoom: Int,
    val maxZoom: Int,
    val tiles: List<WearMapTileEntry>,
    val totalBytes: Int,
) {
    companion object {
        fun fromJson(json: String): WearTileManifest? = runCatching {
            val obj = JSONObject(json)
            val tilesArr = obj.getJSONArray("tiles")
            val tiles = buildList {
                for (i in 0 until tilesArr.length()) {
                    val item = tilesArr.getJSONObject(i)
                    val fileName = item.getString("fileName")
                    if (!Regex("""^\d{1,2}_\d+_\d+\.png$""").matches(fileName)) continue
                    add(
                        WearMapTileEntry(
                            z = item.getInt("z"),
                            x = item.getInt("x"),
                            y = item.getInt("y"),
                            fileName = fileName,
                            sizeBytes = item.optInt("sizeBytes", 0),
                        ),
                    )
                }
            }
            WearTileManifest(
                version = obj.optInt("version", 1),
                routeId = obj.getInt("routeId"),
                minZoom = obj.optInt("minZoom", 14),
                maxZoom = obj.optInt("maxZoom", 15),
                tiles = tiles,
                totalBytes = obj.optInt("totalBytes", 0),
            )
        }.getOrNull()
    }
}

data class OffRouteStatus(
    val distanceFromRouteM: Double,
    val isOffRoute: Boolean,
    val remainingDistanceM: Double,
    val nextWaypoint: WearWaypoint?,
    val distanceToNextWaypointM: Double?,
    val bearingToNextWaypointDeg: Double?,
)

object MercatorProjection {
    const val TILE_SIZE = 256.0
    private const val MAX_LAT = 85.0511287798066

    fun latLngToWorldPixel(lat: Double, lng: Double, zoom: Int): Pair<Double, Double> {
        val scale = TILE_SIZE * 2.0.pow(zoom.toDouble())
        val clamped = lat.coerceIn(-MAX_LAT, MAX_LAT)
        val sinLat = sin(clamped * PI / 180.0)
        val x = ((lng + 180.0) / 360.0) * scale
        val y = (0.5 - ln((1.0 + sinLat) / (1.0 - sinLat)) / (4.0 * PI)) * scale
        return x to y
    }
}

object RouteGeometryMath {
    const val DEFAULT_OFF_ROUTE_THRESHOLD_M = 50.0
    private const val EARTH_RADIUS_M = 6_371_000.0

    fun haversineM(a: LatLng, b: LatLng): Double {
        val dLat = (b.lat - a.lat) * PI / 180.0
        val dLng = (b.lng - a.lng) * PI / 180.0
        val lat1 = a.lat * PI / 180.0
        val lat2 = b.lat * PI / 180.0
        val h = sin(dLat / 2) * sin(dLat / 2) + cos(lat1) * cos(lat2) * sin(dLng / 2) * sin(dLng / 2)
        return 2.0 * EARTH_RADIUS_M * atan2(sqrt(h), sqrt(max(0.0, 1.0 - h)))
    }

    fun bearingDeg(from: LatLng, to: LatLng): Double {
        val lat1 = from.lat * PI / 180.0
        val lat2 = to.lat * PI / 180.0
        val dLng = (to.lng - from.lng) * PI / 180.0
        val y = sin(dLng) * cos(lat2)
        val x = cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(dLng)
        return (atan2(y, x) * 180.0 / PI + 360.0) % 360.0
    }

    private fun pointToSegmentM(p: LatLng, a: LatLng, b: LatLng): Double {
        val metersPerDegLat = EARTH_RADIUS_M * PI / 180.0
        val metersPerDegLng = metersPerDegLat * max(0.01, cos(p.lat * PI / 180.0))
        val ax = (a.lng - p.lng) * metersPerDegLng
        val ay = (a.lat - p.lat) * metersPerDegLat
        val bx = (b.lng - p.lng) * metersPerDegLng
        val by = (b.lat - p.lat) * metersPerDegLat
        val dx = bx - ax
        val dy = by - ay
        val lenSq = dx * dx + dy * dy
        if (lenSq <= 0.0001) return sqrt(ax * ax + ay * ay)
        val t = (-(ax * dx + ay * dy) / lenSq).coerceIn(0.0, 1.0)
        val cx = ax + t * dx
        val cy = ay + t * dy
        return sqrt(cx * cx + cy * cy)
    }

    fun computeOffRouteStatus(
        current: LatLng,
        route: WearRoutePayload,
        thresholdM: Double = DEFAULT_OFF_ROUTE_THRESHOLD_M,
    ): OffRouteStatus? {
        val coords = route.coordinates
        if (coords.size < 2) return null

        var minDist = Double.MAX_VALUE
        var closestSeg = 0
        for (i in 0 until coords.size - 1) {
            val d = pointToSegmentM(current, coords[i], coords[i + 1])
            if (d < minDist) {
                minDist = d
                closestSeg = i
            }
        }

        var remaining = haversineM(current, coords[closestSeg + 1])
        for (i in closestSeg + 1 until coords.size - 1) {
            remaining += haversineM(coords[i], coords[i + 1])
        }

        val nextWp = route.waypoints.minByOrNull { haversineM(current, LatLng(it.lat, it.lng)) }
        val wpCoord = nextWp?.let { LatLng(it.lat, it.lng) }
        return OffRouteStatus(
            distanceFromRouteM = minDist,
            isOffRoute = minDist > thresholdM,
            remainingDistanceM = remaining,
            nextWaypoint = nextWp,
            distanceToNextWaypointM = wpCoord?.let { haversineM(current, it) },
            bearingToNextWaypointDeg = wpCoord?.let { bearingDeg(current, it) },
        )
    }
}
