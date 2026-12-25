package com.yougikou.openroutes.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.Text
import com.yougikou.openroutes.wear.model.OffRouteStatus
import com.yougikou.openroutes.wear.model.WearRoutePayload
import kotlin.math.roundToInt

private fun formatDistance(meters: Double): String =
    if (meters < 1_000.0) "${meters.roundToInt()} m" else String.format("%.2f km", meters / 1_000.0)

@Composable
fun WatchNavigationScreen(
    route: WearRoutePayload,
    cachedTileCount: Int,
    status: OffRouteStatus?,
    onOpenMap: () -> Unit,
    onOpenNativeWorkout: () -> Unit,
) {
    ScalingLazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .padding(horizontal = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        item {
            Text(
                text = route.title,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
            )
        }
        if (status?.isOffRoute == true) {
            item {
                Text(
                    text = "Off route · ${status.distanceFromRouteM.roundToInt()} m",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFFFF5252),
                    textAlign = TextAlign.Center,
                )
            }
        }
        item {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = formatDistance(status?.remainingDistanceM ?: route.totalDistanceM),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFF00E676),
                )
                Text(
                    text = "Ascent ${route.totalAscentM.roundToInt()} m · Tiles $cachedTileCount",
                    fontSize = 10.sp,
                    color = Color.LightGray,
                )
            }
        }
        status?.nextWaypoint?.let { wp ->
            item {
                val distText = status.distanceToNextWaypointM?.let { formatDistance(it) } ?: ""
                val bearingText = status.bearingToNextWaypointDeg?.let { "${it.roundToInt()}°" } ?: ""
                Text(
                    text = "${wp.name} · $distText $bearingText",
                    fontSize = 11.sp,
                    color = Color(0xFFFFCC80),
                    textAlign = TextAlign.Center,
                )
            }
        }
        item {
            Chip(
                onClick = onOpenMap,
                label = { Text("Open Map") },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        item {
            Chip(
                onClick = onOpenNativeWorkout,
                label = { Text("Watch Workout") },
                secondaryLabel = { Text("Use native tracker") },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}
