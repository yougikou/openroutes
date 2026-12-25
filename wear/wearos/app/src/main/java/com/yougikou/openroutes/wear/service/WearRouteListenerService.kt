package com.yougikou.openroutes.wear.service

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataEventBuffer
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import com.yougikou.openroutes.wear.model.WearRoutePayload
import com.yougikou.openroutes.wear.model.WearTileManifest
import java.io.File

object WearRouteStorage {
    private const val ROOT_DIR = "watch-routes"
    private const val ACTIVE_ROUTE_FILE = "active-route.json"
    private val TILE_NAME_PATTERN = Regex("""^\d{1,2}_\d+_\d+\.png$""")

    private fun rootDir(context: Context): File = File(context.filesDir, ROOT_DIR).apply { mkdirs() }

    fun tileDir(context: Context, routeId: Int): File =
        File(rootDir(context), "$routeId/tiles").apply { mkdirs() }

    fun saveRouteJson(context: Context, json: String): WearRoutePayload? {
        val parsed = WearRoutePayload.fromJson(json) ?: return null
        File(rootDir(context), ACTIVE_ROUTE_FILE).writeText(json)
        return parsed
    }

    fun loadActiveRoute(context: Context): WearRoutePayload? {
        val file = File(rootDir(context), ACTIVE_ROUTE_FILE)
        if (!file.exists()) return null
        return WearRoutePayload.fromJson(file.readText())
    }

    fun saveManifestJson(context: Context, routeId: Int, json: String): WearTileManifest? {
        val parsed = WearTileManifest.fromJson(json) ?: return null
        val dir = File(rootDir(context), routeId.toString()).apply { mkdirs() }
        File(dir, "manifest.json").writeText(json)
        return parsed
    }

    fun loadManifest(context: Context, routeId: Int): WearTileManifest? {
        val file = File(rootDir(context), "$routeId/manifest.json")
        if (!file.exists()) return null
        return WearTileManifest.fromJson(file.readText())
    }

    fun saveTileBytes(context: Context, routeId: Int, fileName: String, bytes: ByteArray) {
        if (!TILE_NAME_PATTERN.matches(fileName)) return
        File(tileDir(context, routeId), fileName).writeBytes(bytes)
    }
}

class WearRouteListenerService : WearableListenerService() {
    override fun onDataChanged(dataEvents: DataEventBuffer) {
        for (event in dataEvents) {
            if (event.type != DataEvent.TYPE_CHANGED) continue
            val path = event.dataItem.uri.path ?: continue
            val dataMap = DataMapItem.fromDataItem(event.dataItem).dataMap

            when {
                path == "/openroutes/route" -> {
                    val routeJson = dataMap.getString("routePayload")
                    val manifestJson = dataMap.getString("tileManifest")
                    val route = routeJson?.let { WearRouteStorage.saveRouteJson(this, it) }
                    if (route != null && manifestJson != null) {
                        WearRouteStorage.saveManifestJson(this, route.routeId, manifestJson)
                    }
                }
                path.startsWith("/openroutes/tile/") -> {
                    val routeId = dataMap.getInt("routeId", 0)
                    val fileName = dataMap.getString("fileName") ?: continue
                    val asset = dataMap.getAsset("tile") ?: continue
                    if (routeId <= 0) continue
                    runCatching {
                        val fd = Tasks.await(Wearable.getDataClient(this).getFdForAsset(asset))
                        fd.inputStream.use { input ->
                            WearRouteStorage.saveTileBytes(this, routeId, fileName, input.readBytes())
                        }
                    }
                }
            }
        }
    }
}
