package com.yougikou.openroutes.wear.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.CompactButton
import androidx.wear.compose.material.Text
import com.yougikou.openroutes.wear.model.LatLng
import com.yougikou.openroutes.wear.model.MercatorProjection
import com.yougikou.openroutes.wear.model.WearRoutePayload
import com.yougikou.openroutes.wear.model.WearTileManifest
import java.io.File
import kotlin.math.pow
import kotlin.math.roundToInt

@Composable
fun WatchRouteMapScreen(
    route: WearRoutePayload,
    manifest: WearTileManifest?,
    tileDirectory: File,
    currentLocation: LatLng?,
) {
    var zoom by remember { mutableFloatStateOf(14.5f) }
    val tileZoom = zoom.roundToInt().coerceIn(13, 16)
    val center = currentLocation ?: LatLng(
        lat = (route.bounds.south + route.bounds.north) / 2.0,
        lng = (route.bounds.west + route.bounds.east) / 2.0,
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black),
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val scaleFactor = 2.0.pow((zoom - tileZoom).toDouble())
            val (centerX, centerY) = MercatorProjection.latLngToWorldPixel(center.lat, center.lng, tileZoom)

            fun toScreen(coord: LatLng): Offset {
                val (wx, wy) = MercatorProjection.latLngToWorldPixel(coord.lat, coord.lng, tileZoom)
                return Offset(
                    x = (size.width / 2f + ((wx - centerX) * scaleFactor)).toFloat(),
                    y = (size.height / 2f + ((wy - centerY) * scaleFactor)).toFloat(),
                )
            }

            // Draw synced z14-z15 offline PNG tiles underneath the track.
            val tileRenderPx = (MercatorProjection.TILE_SIZE * scaleFactor).roundToInt()
            manifest?.tiles?.filter { it.z == tileZoom }?.forEach { entry ->
                val file = File(tileDirectory, entry.fileName)
                if (!file.exists()) return@forEach
                val bitmap = BitmapFactory.decodeFile(file.absolutePath) ?: return@forEach
                val originX = (size.width / 2f + ((entry.x * MercatorProjection.TILE_SIZE - centerX) * scaleFactor)).roundToInt()
                val originY = (size.height / 2f + ((entry.y * MercatorProjection.TILE_SIZE - centerY) * scaleFactor)).roundToInt()
                drawImage(
                    image = bitmap.asImageBitmap(),
                    dstOffset = IntOffset(originX, originY),
                    dstSize = IntSize(tileRenderPx, tileRenderPx),
                )
            }

            if (route.coordinates.size >= 2) {
                val path = Path().apply {
                    val start = toScreen(route.coordinates.first())
                    moveTo(start.x, start.y)
                    route.coordinates.drop(1).forEach { coord ->
                        val pt = toScreen(coord)
                        lineTo(pt.x, pt.y)
                    }
                }
                drawPath(path = path, color = Color(0xFF00BA63), style = Stroke(width = 6f))
            }

            route.waypoints.forEach { wp ->
                drawCircle(
                    color = Color(0xFFFF9800),
                    radius = 6f,
                    center = toScreen(LatLng(wp.lat, wp.lng)),
                )
            }

            currentLocation?.let { loc ->
                val pt = toScreen(loc)
                drawCircle(color = Color.White, radius = 10f, center = pt)
                drawCircle(color = Color(0xFF2979FF), radius = 7f, center = pt)
            }
        }

        Text(
            text = "z$tileZoom · ${manifest?.tiles?.size ?: 0}",
            color = Color.White,
            fontSize = 10.sp,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 8.dp)
                .background(Color(0x99000000)),
        )

        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CompactButton(onClick = { zoom = (zoom - 0.5f).coerceAtLeast(13f) }, modifier = Modifier.size(32.dp)) {
                Text("-", fontSize = 14.sp)
            }
            CompactButton(onClick = { zoom = (zoom + 0.5f).coerceAtMost(16f) }, modifier = Modifier.size(32.dp)) {
                Text("+", fontSize = 14.sp)
            }
        }
    }
}
