package com.yougikou.openroutes.wearbridge

import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Asset
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.io.File

/**
 * Android phone-side React Native bridge matching NativeModules.OpenRoutesWear.
 * Register OpenRoutesWearPackage in MainApplication when linking Wear OS Data Layer sync.
 */
class OpenRoutesWearModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "OpenRoutesWear"

    @ReactMethod
    fun isAvailable(promise: Promise) {
        Thread {
            runCatching {
                val nodes = Tasks.await(Wearable.getNodeClient(reactContext).connectedNodes)
                promise.resolve(nodes.isNotEmpty())
            }.onFailure {
                promise.resolve(false)
            }
        }.start()
    }

    @ReactMethod
    fun sendRoutePackage(
        payloadJson: String,
        manifestJson: String,
        tileFilePaths: ReadableArray,
        promise: Promise,
    ) {
        Thread {
            try {
                val nodes = Tasks.await(Wearable.getNodeClient(reactContext).connectedNodes)
                if (nodes.isEmpty()) {
                    val map = Arguments.createMap().apply {
                        putString("status", "not_paired")
                        putString("message", "No connected Wear OS watch detected.")
                    }
                    promise.resolve(map)
                    return@Thread
                }

                val dataClient = Wearable.getDataClient(reactContext)
                val routeRequest = PutDataMapRequest.create("/openroutes/route").apply {
                    dataMap.putString("routePayload", payloadJson)
                    dataMap.putString("tileManifest", manifestJson)
                    dataMap.putLong("sentAt", System.currentTimeMillis())
                }.asPutDataRequest().setUrgent()
                Tasks.await(dataClient.putDataItem(routeRequest))

                val manifestObj = JSONObject(manifestJson)
                val routeId = manifestObj.optInt("routeId", 0)
                val tilesArr = manifestObj.optJSONArray("tiles")
                if (routeId > 0 && tilesArr != null) {
                    for (i in 0 until minOf(tilesArr.length(), tileFilePaths.size())) {
                        val fileName = tilesArr.getJSONObject(i).optString("fileName", "")
                        val rawPath = tileFilePaths.getString(i) ?: continue
                        val file = if (rawPath.startsWith("file://")) {
                            Uri.parse(rawPath).path?.let(::File)
                        } else {
                            File(rawPath)
                        }
                        if (file == null || !file.exists() || fileName.isEmpty()) continue
                        val asset = Asset.createFromBytes(file.readBytes())
                        val tileRequest = PutDataMapRequest.create("/openroutes/tile/$routeId/$fileName").apply {
                            dataMap.putInt("routeId", routeId)
                            dataMap.putString("fileName", fileName)
                            dataMap.putAsset("tile", asset)
                            dataMap.putLong("sentAt", System.currentTimeMillis())
                        }.asPutDataRequest().setUrgent()
                        Tasks.await(dataClient.putDataItem(tileRequest))
                    }
                }

                promise.resolve(Arguments.createMap().apply { putString("status", "sent") })
            } catch (error: Exception) {
                promise.resolve(Arguments.createMap().apply {
                    putString("status", "error")
                    putString("message", error.message ?: "Wear OS sync failed.")
                })
            }
        }.start()
    }
}
