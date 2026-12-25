package com.yougikou.openroutes.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import androidx.compose.runtime.rememberCoroutineScope
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.yougikou.openroutes.wear.model.LatLng
import com.yougikou.openroutes.wear.model.RouteGeometryMath
import com.yougikou.openroutes.wear.model.WearRoutePayload
import com.yougikou.openroutes.wear.model.WearTileManifest
import com.yougikou.openroutes.wear.service.WearRouteStorage
import com.yougikou.openroutes.wear.ui.WatchNavigationScreen
import com.yougikou.openroutes.wear.ui.WatchRouteMapScreen
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var activeRoute by mutableStateOf<WearRoutePayload?>(null)
    private var activeManifest by mutableStateOf<WearTileManifest?>(null)
    private var currentLocation by mutableStateOf<LatLng?>(null)
    private var lastOffRouteAlertMs = 0L

    private val fusedClient by lazy { LocationServices.getFusedLocationProviderClient(this) }

    private val locationCallback = object : LocationCallback() {
        override fun onLocationResult(result: LocationResult) {
            val loc = result.lastLocation ?: return
            if (loc.hasAccuracy() && loc.accuracy > 100f) return
            val coord = LatLng(loc.latitude, loc.longitude)
            currentLocation = coord
            checkOffRouteAlert(coord)
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { grants ->
        if (grants[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        ) {
            startLocationUpdates()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        refreshRoute()
        ensureLocationPermission()

        setContent {
            MaterialTheme {
                val route = activeRoute
                if (route == null) {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color.Black)
                            .padding(20.dp),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text("OpenRoutes", color = Color(0xFF00E676), fontSize = 15.sp, fontWeight = FontWeight.Bold)
                        Text(
                            text = "Send a route from the Android app to view it offline here.",
                            color = Color.LightGray,
                            fontSize = 11.sp,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.padding(top = 6.dp),
                        )
                    }
                } else {
                    val pagerState = rememberPagerState(pageCount = { 2 })
                    val scope = rememberCoroutineScope()
                    val status = currentLocation?.let { RouteGeometryMath.computeOffRouteStatus(it, route) }
                    HorizontalPager(state = pagerState) { page ->
                        when (page) {
                            0 -> WatchNavigationScreen(
                                route = route,
                                cachedTileCount = activeManifest?.tiles?.size ?: 0,
                                status = status,
                                onOpenMap = { scope.launch { pagerState.animateScrollToPage(1) } },
                                onOpenNativeWorkout = { openNativeWorkoutApp() },
                            )
                            else -> WatchRouteMapScreen(
                                route = route,
                                manifest = activeManifest,
                                tileDirectory = WearRouteStorage.tileDir(this@MainActivity, route.routeId),
                                currentLocation = currentLocation,
                            )
                        }
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshRoute()
    }

    override fun onDestroy() {
        super.onDestroy()
        fusedClient.removeLocationUpdates(locationCallback)
    }

    private fun refreshRoute() {
        val loaded = WearRouteStorage.loadActiveRoute(this)
        activeRoute = loaded
        activeManifest = loaded?.let { WearRouteStorage.loadManifest(this, it.routeId) }
    }

    private fun ensureLocationPermission() {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (fine == PackageManager.PERMISSION_GRANTED || coarse == PackageManager.PERMISSION_GRANTED) {
            startLocationUpdates()
        } else {
            permissionLauncher.launch(
                arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION),
            )
        }
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates() {
        val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5_000L)
            .setMinUpdateDistanceMeters(5f)
            .build()
        runCatching { fusedClient.requestLocationUpdates(req, locationCallback, Looper.getMainLooper()) }
    }

    private fun checkOffRouteAlert(coord: LatLng) {
        val route = activeRoute ?: return
        val status = RouteGeometryMath.computeOffRouteStatus(coord, route) ?: return
        if (!status.isOffRoute) return
        val now = System.currentTimeMillis()
        if (now - lastOffRouteAlertMs < 30_000L) return
        lastOffRouteAlertMs = now
        val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
        vibrator.vibrate(VibrationEffect.createOneShot(400L, VibrationEffect.DEFAULT_AMPLITUDE))
    }

    private fun openNativeWorkoutApp() {
        val candidates = listOf(
            "com.google.android.apps.fitness",
            "com.samsung.android.wear.shealth",
            "com.google.android.wearable.healthservices",
        )
        for (pkg in candidates) {
            val intent = packageManager.getLaunchIntentForPackage(pkg)
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                startActivity(intent)
                return
            }
        }
        Toast.makeText(this, "Open your watch's native Workout app to record.", Toast.LENGTH_LONG).show()
    }
}
