package re.clet.pebblestrava

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.MediaStore
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class GpsService : Service() {

    private lateinit var locationManager: LocationManager
    private lateinit var messenger: PebbleMessenger
    private lateinit var store: RideStore
    private var rideId = 0L        // id of the ride being recorded (0 = none)
    private var lastHr = 0         // latest HR sample, also outside a ride
    private var gpsStarted    = false
    private var gpsRateActive = false          // true = active recording rate (1s/1m)
    private var lastGpsFix: Boolean? = null    // last fix state sent to watch; null = never sent

    // Route following (phase 3): the phone computes the guidance, the watch only shows it.
    private var navigator: Guide? = null
    private var nodeTracker: NodeTracker? = null   // next junction, for routes over a node network
    private var stopTracker: StopTracker? = null   // next stop chosen in the planner (café, own stop...)
    private var lastStop: StopTracker.Info? = null
    private val autoPause = AutoPause()            // pause while standing at a stop
    private var routeName = ""
    private var navNameSent = false
    private var lastNavState = Constants.NAV_NONE
    private var navTick = 0

    companion object {
        private const val TAG = "GpsService"
        const val ACTION_PEBBLE_DATA  = "re.clet.pebblestrava.PEBBLE_DATA"
        const val ACTION_STOP_SELF    = "re.clet.pebblestrava.STOP_SELF"
        const val EXTRA_CMD_ACTION    = "cmd_action"
        const val EXTRA_CMD_SPORT     = "cmd_sport"
        const val EXTRA_HR_BPM        = "hr_bpm"
        const val EXTRA_CRED_URL      = "cred_url"
        const val EXTRA_CRED_SECRET   = "cred_secret"
        const val EXTRA_CRED_EMAIL    = "cred_email"
        const val EXTRA_GPS_ACCURACY       = "gps_accuracy"
        const val EXTRA_UNITS              = "units"
        const val EXTRA_DOWNLOAD_SUBFOLDER = "download_subfolder"
        const val EXTRA_ROUTE_PICK         = "route_pick"

        // Mirrors the instance-level workout state so PebbleListenerService (a separate
        // Service instance, same process) can decide whether to keep this service alive
        // when the watchapp closes — see onAppClosed() in PebbleListenerService.
        @Volatile var currentWorkoutState: Int = Constants.STATUS_NONE
            private set

        private const val RESUME_MAX_AGE_MS = 6 * 60 * 60 * 1000L   // 6 h
    }

    @Volatile private var isUploading = false

    // Credential retry — resends CRED_REQUEST every 5 s until creds arrive or service stops.
    // No retry cap: if the user opens the watch app late, the next send will succeed.
    private val credRetryHandler = Handler(Looper.getMainLooper())
    private val credRetryRunnable: Runnable = object : Runnable {
        override fun run() {
            if ((prefs().getString(Constants.PREF_WORKER_URL, "") ?: "").isNotEmpty()) return
            Log.d(TAG, "Credential request retry")
            messenger.sendCredRequest()
            credRetryHandler.postDelayed(this, 5000)
        }
    }

    private val trackpoints = mutableListOf<RideStore.Trackpoint>()
    private val hrSamples   = mutableListOf<RideStore.HrSample>()

    private var isActive      = false
    private var sport         = Constants.SPORT_CYCLING
    private var gpsTickLimit  = Constants.GPS_SEND_EVERY  // overridden per-sport at CMD_START
    private var gpsAccuracy   = 25f   // accuracy threshold in meters, from SETTINGS_GPS_ACCURACY
    private var imperial      = false // false = metric, true = imperial
    private var totalDistM    = 0.0
    private var lastLat       = Double.NaN
    private var lastLon       = Double.NaN
    private var gpsTick       = 0
    private var lastSpeedCms  = 0
    private var smoothSpeed   = -1f   // m/s, -1 = none yet
    private var lastFixTime   = 0L

    // Elapsed active time — tracked here (not just on the watch) so a workout survives
    // the watchapp being closed/reopened. accumulatedElapsedMs freezes on pause/stop;
    // activeStartMs marks when the current active segment began.
    private var activeStartMs        = 0L
    private var accumulatedElapsedMs = 0L
    private var workoutState = Constants.STATUS_NONE
        set(value) { field = value; currentWorkoutState = value; LiveRide.state = value }

    private fun currentElapsedMs(): Long =
        accumulatedElapsedMs + if (isActive) (System.currentTimeMillis() - activeStartMs) else 0L

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(loc: Location) = handleLocation(loc)
        @Deprecated("Deprecated in API 29") override fun onStatusChanged(p: String?, s: Int, e: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {
            sendGpsFixIfChanged(false)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        LiveRide.elapsed = { currentElapsedMs() }
        super.onCreate()
        Log.d(TAG, "onCreate")
        locationManager = getSystemService(LOCATION_SERVICE) as LocationManager
        messenger = PebbleMessenger(this)
        store = RideStore(this)
        createNotificationChannel()
        ServiceCompat.startForeground(
            this,
            Constants.NOTIF_ID,
            buildNotification("Waiting for Pebble…"),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0,
        )
        restoreRide()
        requestCredentials()
    }

    /**
     * If Android killed the process mid-ride, START_STICKY restarts this service and we
     * continue the ride from disk. The timer keeps running from the original start, since
     * the user kept moving while the app was gone. Rides older than RESUME_MAX_AGE_MS are
     * closed as "interrupted" instead (still exportable from the ride list).
     */
    private fun restoreRide() {
        val rec = store.findRecording() ?: return
        val data = store.readData(rec.id)
        val lastActivity = maxOf(data.points.lastOrNull()?.time ?: 0L, rec.activeStartMs, rec.id)
        if (System.currentTimeMillis() - lastActivity > RESUME_MAX_AGE_MS ||
            rec.workoutState == Constants.STATUS_NONE) {
            Log.w(TAG, "Closing stale ride ${rec.id} as interrupted")
            store.markInterrupted(rec.id)
            return
        }
        Log.w(TAG, "Resuming ride ${rec.id} after restart (${data.points.size} points)")
        rideId = rec.id
        sport = rec.sport
        LiveRide.sport = sport
        gpsTickLimit = if (sport == Constants.SPORT_WALKING) 10 else Constants.GPS_SEND_EVERY
        trackpoints.clear(); trackpoints.addAll(data.points)
        hrSamples.clear();   hrSamples.addAll(data.hr)
        lastHr = data.hr.lastOrNull()?.hr ?: 0
        totalDistM = distanceOf(data.points)
        LiveRide.reset(); for (p in data.points) LiveRide.addTrack(p.lat, p.lon)
        LiveRide.hr = lastHr; LiveRide.distM = totalDistM.toInt()
        accumulatedElapsedMs = rec.accumulatedElapsedMs
        activeStartMs = rec.activeStartMs
        isActive = rec.workoutState == Constants.STATUS_ACTIVE
        workoutState = rec.workoutState
        lastLat = Double.NaN
        smoothSpeed = -1f
        lastLon = Double.NaN
        gpsTick = 0
        store.reopen(rideId)
        loadActiveRoute()
        setGpsRate(isActive)
        updateNotification(if (isActive) "Recording ${sportWord()}… (resumed)" else "Paused")
    }

    private fun sportWord() = when (sport) {
        Constants.SPORT_CYCLING -> "ride"; Constants.SPORT_RUNNING -> "run"; else -> "walk"
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Log.d(TAG, "onStartCommand action=${intent?.action} gpsStarted=$gpsStarted")

        if (intent?.action == ACTION_STOP_SELF) {
            if (!isUploading) stopSelf()
            // If uploading, the finally block in uploadAsync() will call stopSelf() when done.
            return START_NOT_STICKY
        }

        if (!gpsStarted) startGps()

        if (intent?.action == ACTION_PEBBLE_DATA) {
            val cmdAction = intent.getIntExtra(EXTRA_CMD_ACTION, -1)
            if (cmdAction >= 0) {
                val sportVal = intent.getIntExtra(EXTRA_CMD_SPORT, Constants.SPORT_RUNNING)
                val accVal   = intent.getIntExtra(EXTRA_GPS_ACCURACY, -1)
                if (accVal == 15 || accVal == 25 || accVal == 50) gpsAccuracy = accVal.toFloat()
                val unitsVal = intent.getIntExtra(EXTRA_UNITS, -1)
                if (unitsVal == 0 || unitsVal == 1) imperial = (unitsVal == 1)
                // Route chosen in the watch's route menu ("" = ride without a route).
                if (cmdAction == Constants.CMD_START || cmdAction == Constants.CMD_ROUTE) intent.getStringExtra(EXTRA_ROUTE_PICK)?.let { pick ->
                    val id = if (pick.isNotEmpty() && RouteStore(this).load(pick) != null) pick else ""
                    prefs().edit().putString(Constants.PREF_ACTIVE_ROUTE, id).apply()
                }
                handleCmd(cmdAction, sportVal, byWatch = true)
            }
            val hr = intent.getIntExtra(EXTRA_HR_BPM, 0)
            if (hr > 0) {
                lastHr = hr
                LiveRide.hr = hr
                if (workoutState != Constants.STATUS_NONE) {
                    val sample = RideStore.HrSample(hr, System.currentTimeMillis())
                    hrSamples.add(sample)
                    store.appendHr(sample)
                }
            }

            val subfolder = intent.getStringExtra(EXTRA_DOWNLOAD_SUBFOLDER)
            if (subfolder != null) prefs().edit().putString(Constants.PREF_DOWNLOAD_SUBFOLDER, subfolder).apply()

            val url    = intent.getStringExtra(EXTRA_CRED_URL)
            val secret = intent.getStringExtra(EXTRA_CRED_SECRET)
            val email  = intent.getStringExtra(EXTRA_CRED_EMAIL)
            if (url != null || secret != null || email != null) {
                // Credentials received from watch — cancel any pending retry
                credRetryHandler.removeCallbacks(credRetryRunnable)
                if (url    != null) prefs().edit().putString(Constants.PREF_WORKER_URL,    url).apply()
                if (secret != null) prefs().edit().putString(Constants.PREF_WORKER_SECRET, secret).apply()
                if (email  != null) prefs().edit().putString(Constants.PREF_USER_EMAIL,    email).apply()
                val u = url    ?: prefs().getString(Constants.PREF_WORKER_URL,    "") ?: ""
                val s = secret ?: prefs().getString(Constants.PREF_WORKER_SECRET, "") ?: ""
                if (u.isNotEmpty() && s.isNotEmpty()) pingWorker(u, s)
            }
        } else {
            // Started by onAppOpened or MainActivity — (re-)request credentials.
            // This fires every time the watch app opens, ensuring we request creds even
            // when the service was already running from a previous MainActivity start.
            requestCredentials()
        }

        return START_STICKY
    }

    override fun onDestroy() {
        credRetryHandler.removeCallbacks(credRetryRunnable)
        stopGps()
        // A ride still in progress stays "recording" on disk and resumes on the next start.
        store.closeWriter()
        messenger.close()
        super.onDestroy()
    }

    // === GPS rate management ===
    // activeMode=true  → 1s / 1m  (accurate tracking while recording)
    // activeMode=false → 5s / 10m (idle: just need fix-status indication)

    @SuppressLint("MissingPermission")
    private fun setGpsRate(activeMode: Boolean) {
        if (activeMode == gpsRateActive && gpsStarted) return
        locationManager.removeUpdates(locationListener)
        val minTime = if (activeMode) 1000L else 5000L
        val minDist = if (activeMode) 1f    else 10f
        Log.d(TAG, "setGpsRate active=$activeMode (${minTime}ms/${minDist}m)")
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER, minTime, minDist, locationListener, Looper.getMainLooper()
                )
            } else {
                Log.w(TAG, "GPS_PROVIDER disabled")
                sendGpsFixIfChanged(false)
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER, minTime, minDist, locationListener, Looper.getMainLooper()
                )
            }
            gpsStarted    = true
            gpsRateActive = activeMode
        } catch (e: Exception) {
            Log.e(TAG, "setGpsRate failed: $e")
        }
    }

    private fun startGps() = setGpsRate(false)   // start at idle rate; switches to active on CMD_START

    private fun stopGps() {
        locationManager.removeUpdates(locationListener)
        gpsStarted    = false
        gpsRateActive = false
    }

    // Only sends to watch when fix state actually changes — avoids redundant BLE traffic
    private fun sendGpsFixIfChanged(hasFix: Boolean) {
        if (hasFix == lastGpsFix) return
        lastGpsFix = hasFix
        messenger.sendGpsFix(hasFix)
    }

    private fun handleLocation(loc: Location) {
        Log.d(TAG, "location provider=${loc.provider} lat=${loc.latitude} lon=${loc.longitude} acc=${loc.accuracy}")
        val lat = loc.latitude
        val lon = loc.longitude
        val alt = loc.altitude
        val spd = if (loc.hasSpeed()) loc.speed else 0f  // m/s

        LiveRide.onFix(LiveRide.Pos(lat, lon, if (loc.hasAccuracy()) loc.accuracy else 0f,
            if (loc.hasBearing() && spd > 1.0f) loc.bearing.toInt() else -1, System.currentTimeMillis()))

        // Record last fix time and accuracy for the companion UI
        prefs().edit()
            .putLong(Constants.PREF_LAST_GPS_TIME, System.currentTimeMillis())
            .putFloat(Constants.PREF_LAST_GPS_ACC, loc.accuracy)
            .apply()

        if (isActive) {
            if (loc.hasAccuracy() && loc.accuracy > gpsAccuracy) return

            var derived = -1f
            if (!lastLat.isNaN()) {
                val d = haversine(lastLat, lastLon, lat, lon)
                if (d < 150) totalDistM += d   // ignore GPS jumps > 150 m
                val dt = (loc.time - lastFixTime) / 1000f
                if (d < 150 && dt > 0.5f && dt < 30f) derived = (d / dt).toFloat()
            }
            lastFixTime = loc.time
            lastLat = lat
            lastLon = lon
            val tp = RideStore.Trackpoint(lat, lon, alt, System.currentTimeMillis())
            trackpoints.add(tp)
            LiveRide.addTrack(lat, lon)
            store.appendPoint(tp)

            // Some phones give no speed with the fix: then distance / time since the last fix.
            // Light smoothing so one bad fix does not make the number jump.
            val raw = if (loc.hasSpeed()) spd else if (derived >= 0f) derived else 0f
            smoothSpeed = if (smoothSpeed < 0f) raw else smoothSpeed * 0.4f + raw * 0.6f
            if (smoothSpeed < 0.3f) smoothSpeed = 0f   // standing still: show 0, not GPS drift
            lastSpeedCms = (smoothSpeed * 100).toInt()
            LiveRide.speedCms = lastSpeedCms
            LiveRide.onDistance(totalDistM.toInt(), currentElapsedMs())
            updateNav(lat, lon, if (loc.hasBearing() && spd > 1.0f) loc.bearing.toInt() else -1)
            val st = lastStop
            if (st != null && autoPause.onActive(System.currentTimeMillis(), if (st.here) st.index else -1,
                    smoothSpeed, lat, lon)) {
                autoPauseAt(st.name)
                return
            }

            gpsTick++
            if (gpsTick == 1 || gpsTick >= gpsTickLimit) {
                if (gpsTick >= gpsTickLimit) gpsTick = 0
                messenger.sendGps(
                    hasFix    = true,
                    distanceM = totalDistM.toInt(),
                    speedCms  = lastSpeedCms
                )
                lastGpsFix = true   // sendGps bundles GPS_HAS_FIX=true
            }
        } else {
            if (workoutState == Constants.STATUS_PAUSED && autoPause.isPaused) {
                val pLat = autoPause.pausedLat
                val pLon = autoPause.pausedLon
                if (autoPause.onPaused(lat, lon, if (loc.hasAccuracy()) loc.accuracy else 999f)) {
                    autoResume(pLat, pLon)
                    return
                }
            }
            // Pre/post-workout: only notify watch when fix status changes
            sendGpsFixIfChanged(true)
        }
    }

    /** byWatch: the rider pressed a button (then an automatic pause no longer applies). */
    private fun handleCmd(action: Int, sportVal: Int, byWatch: Boolean = false) {
        if (byWatch && (action == Constants.CMD_PAUSE || action == Constants.CMD_RESUME)) autoPause.forget()
        when (action) {
            Constants.CMD_START -> {
                // The screen set for this sport (the watch can switch to another one later).
                ScreenSets.activateForSport(this, sportVal)
                messenger.sendScreens(WatchScreensActivity.load(this).toBytes(), ScreenSets.load(this).watchText())
                sport        = sportVal
                LiveRide.reset(); LiveRide.sport = sportVal
                // Walking is a slow activity — send GPS to watch every 10 s to save BLE
                gpsTickLimit = if (sportVal == Constants.SPORT_WALKING) 10 else Constants.GPS_SEND_EVERY
                isActive     = true
                totalDistM = 0.0
                lastLat    = Double.NaN
                smoothSpeed = -1f
                lastLon    = Double.NaN
                gpsTick    = 0
                trackpoints.clear()
                hrSamples.clear()
                accumulatedElapsedMs = 0L
                activeStartMs        = System.currentTimeMillis()
                workoutState = Constants.STATUS_ACTIVE
                rideId = activeStartMs
                store.begin(rideId, sport)
                autoPause.reset()
                loadActiveRoute()
                setGpsRate(true)   // switch to high-rate GPS
                updateNotification("Recording ${sportWord()}…")
            }
            Constants.CMD_STOP -> {
                accumulatedElapsedMs = currentElapsedMs()
                isActive = false
                workoutState = Constants.STATUS_NONE
                clearNav()
                setGpsRate(false)  // back to idle rate
                updateNotification("Uploading GPX…")
                if (trackpoints.isEmpty()) {
                    if (rideId != 0L) store.delete(rideId)
                    rideId = 0L
                    messenger.sendUploadStatus(Constants.UPLOAD_ERROR, "No GPS data")
                    updateNotification("No GPS data")
                    return
                }
                uploadAsync()
            }
            Constants.CMD_PAUSE -> {
                accumulatedElapsedMs = currentElapsedMs()
                isActive = false
                workoutState = Constants.STATUS_PAUSED
                lastLat  = Double.NaN
                smoothSpeed = -1f
                lastLon  = Double.NaN
                if (rideId != 0L) store.saveState(rideId, workoutState, accumulatedElapsedMs, activeStartMs)
                setGpsRate(false)  // conserve battery while paused
                updateNotification("Paused")
            }
            Constants.CMD_RESUME -> {
                activeStartMs = System.currentTimeMillis()
                isActive = true
                workoutState = Constants.STATUS_ACTIVE
                gpsTick  = 0
                if (rideId != 0L) store.saveState(rideId, workoutState, accumulatedElapsedMs, activeStartMs)
                setGpsRate(true)   // full rate again
                updateNotification("Recording ${sportWord()}…")
            }
            Constants.CMD_CANCEL -> {
                isActive = false
                workoutState = Constants.STATUS_NONE
                trackpoints.clear()
                hrSamples.clear()
                totalDistM = 0.0
                accumulatedElapsedMs = 0L
                if (rideId != 0L) store.delete(rideId)
                rideId = 0L
                clearNav()
                setGpsRate(false)
                updateNotification("Cancelled")
            }
            Constants.CMD_ROUTE -> {
                // Another route chosen on the watch during a ride: only the guidance changes,
                // the recording (track, time, distance) goes on as it was.
                if (workoutState == Constants.STATUS_NONE) return
                clearNav()
                loadActiveRoute()
                Log.d(TAG, "Route switched during the ride to '${if (navigator != null) routeName else "none"}'")
            }
            Constants.CMD_STATUS -> {
                messenger.sendStatus(
                    state     = workoutState,
                    sport     = sport,
                    elapsedS  = (currentElapsedMs() / 1000).toInt(),
                    distanceM = totalDistM.toInt(),
                    speedCms  = lastSpeedCms,
                    hrBpm     = lastHr,
                    hasFix    = lastGpsFix ?: false,
                    screens   = WatchScreensActivity.load(this).toBytes(),
                    sets      = ScreenSets.load(this).watchText(),
                    routes    = watchRoutes(),
                    healthSince = HealthStore(this).since,
                )
                syncNewRoutes()
                // The watch app was (re)opened: resend the route name with the next guidance.
                navNameSent = false
            }
        }
    }

    // === Route following ===

    private fun watchRoutes(): String = WatchRoutes.encode(
        WatchRoutes.fromStore(RouteStore(this).list()),
        prefs().getString(Constants.PREF_ACTIVE_ROUTE, "") ?: "")

    @Volatile private var routeSyncing = false

    /**
     * Fetches routes saved on the site that the phone does not have yet, so they show up
     * in the watch's route menu, and routes that changed on the site since the phone's copy
     * (a stop added, turned round, drawn again): the copy here is what the ride follows.
     * Sends the new list to the watch when something was added.
     */
    private fun syncNewRoutes() {
        if (routeSyncing) return
        val server = ServerClient(this)
        if (!server.isPaired) return
        routeSyncing = true
        Thread {
            try {
                val local = RouteStore(this).list().filter { it.remoteId.isNotEmpty() }.associateBy { it.remoteId }
                val dayAgo = System.currentTimeMillis() - 24 * 3600_000L
                // New routes, and routes without junctions not checked for a day (the site may
                // have its junction copy by now).
                val added = server.listRoutes().filter { r ->
                    val l = local[r.id]
                    l == null || (l.nodes.isEmpty() && l.points.size > 1 && l.nodesCheckedAt < dayAgo) ||
                        (r.updatedAt.isNotEmpty() && l.remoteUpdatedAt != r.updatedAt)
                }.count { server.downloadRoute(it.id, it.name, it.updatedAt) != null }
                if (added > 0) messenger.sendRoutes(watchRoutes())
            } catch (e: Exception) {
                Log.w(TAG, "route sync failed: ${e.message}")
            } finally {
                routeSyncing = false
            }
        }.start()
    }

    /** Loads the route picked in the app (RoutesActivity), if any. */
    private fun loadActiveRoute() {
        navigator = null
        nodeTracker = null
        stopTracker = null
        lastStop = null
        lastNavState = Constants.NAV_NONE
        navNameSent = false
        navTick = 0
        val id = prefs().getString(Constants.PREF_ACTIVE_ROUTE, "") ?: ""
        if (id.isEmpty()) return
        val route = RouteStore(this).load(id) ?: return
        if (route.points.isEmpty()) return
        // One point = a target without a route: the watch compass points to it.
        navigator = if (route.points.size == 1) TargetNavigator(route.points[0])
                    else try { Navigator(route.points) } catch (e: Exception) { null }
        routeName = route.name
        val nav = navigator
        if (nav != null) LiveRide.setRoute(route, (nav as? Navigator)?.totalM ?: 0.0)
        if (nav is Navigator) {
            // The site measured "at" along the full route; the phone's line is simplified.
            val full = routeLengthM(route.points)
            val scale = if (full > 0) nav.totalM / full else 1.0
            if (route.nodes.size >= 2) nodeTracker = NodeTracker(route.nodes, scale)
            if (route.stops.isNotEmpty()) stopTracker = StopTracker(route.stops, scale)
        }
        Log.d(TAG, "Following '${route.name}' (${route.points.size} points)")
    }

    private fun updateNav(lat: Double, lon: Double, courseDeg: Int) {
        val nav = navigator ?: return
        val g = nav.update(lat, lon)
        navTick++
        // The next stop on every fix: the automatic pause needs to know when the rider is there.
        val stop = (nav as? Navigator)?.let { n ->
            stopTracker?.update(n.totalM - g.distEndM, g.state != Constants.NAV_OFF_ROUTE, lat, lon)
        }
        lastStop = stop
        val alert = stopTracker?.alert ?: 0
        if (alert == StopTracker.ALERT_NEAR && stop != null) updateNotification("Bijna bij ${stop.name}")
        else if (alert == StopTracker.ALERT_ARRIVED && stop != null) updateNotification("Aangekomen bij ${stop.name}")
        // Every 2nd fix (~2 s), and at once when the state changes (off route, finished) or at a stop.
        if (alert == 0 && g.state == lastNavState && navNameSent && navTick < 2) return
        navTick = 0
        lastNavState = g.state
        val node = (nav as? Navigator)?.let { n ->
            nodeTracker?.update(n.totalM - g.distEndM, g.state != Constants.NAV_OFF_ROUTE, lat, lon)
        }
        val path = nav.localPath()
        LiveRide.nav = g; LiveRide.courseDeg = courseDeg; LiveRide.path = path; LiveRide.node = node; LiveRide.stop = stop
        LiveRide.routeName = routeName
        messenger.sendNav(g, courseDeg, if (navNameSent) null else routeName, path, node, stop, alert)
        navNameSent = true
    }

    /** Standing still at a stop: pause the ride, as if the rider pressed pause on the watch. */
    private fun autoPauseAt(name: String) {
        Log.d(TAG, "Auto-pause at '$name'")
        handleCmd(Constants.CMD_PAUSE, sport)
        sendStatusToWatch(StopTracker.ALERT_PAUSED, name)
        updateNotification("Gepauzeerd bij $name")
    }

    /** Riding on after an automatic pause. The stretch from the stop is counted as ridden. */
    private fun autoResume(fromLat: Double, fromLon: Double) {
        Log.d(TAG, "Auto-resume")
        handleCmd(Constants.CMD_RESUME, sport)
        lastLat = fromLat
        lastLon = fromLon
        sendStatusToWatch(StopTracker.ALERT_RESUMED, lastStop?.name ?: "")
    }

    private fun sendStatusToWatch(alert: Int, stopName: String) = messenger.sendStatus(
        state = workoutState, sport = sport, elapsedS = (currentElapsedMs() / 1000).toInt(),
        distanceM = totalDistM.toInt(), speedCms = lastSpeedCms, hrBpm = lastHr,
        hasFix = lastGpsFix ?: false, stopAlert = alert, stopName = stopName)

    private fun clearNav() {
        if (navigator != null) messenger.sendNav(null, -1, null)
        LiveRide.nav = null; LiveRide.path = emptyList(); LiveRide.node = null; LiveRide.stop = null; LiveRide.routeName = ""
        LiveRide.setRoute(null)
        navigator = null
        nodeTracker = null
        stopTracker = null
        lastStop = null
        lastNavState = Constants.NAV_NONE
    }

    // === Credentials ===

    private fun requestCredentials() {
        val url    = prefs().getString(Constants.PREF_WORKER_URL,    "") ?: ""
        val secret = prefs().getString(Constants.PREF_WORKER_SECRET, "") ?: ""
        if (url.isNotEmpty() && secret.isNotEmpty()) {
            credRetryHandler.removeCallbacks(credRetryRunnable)
            pingWorker(url, secret)
        } else {
            // Send initial request and keep retrying every 5 s until the watch responds.
            // The loop stops itself when prefs contain a URL, or is cancelled on service destroy.
            credRetryHandler.removeCallbacks(credRetryRunnable)
            messenger.sendCredRequest()
            credRetryHandler.postDelayed(credRetryRunnable, 5000)
        }
    }

    private fun pingWorker(url: String, secret: String) {
        Thread {
            try {
                val conn = URL("$url/ping").openConnection() as HttpURLConnection
                conn.setRequestProperty("Authorization", "Bearer $secret")
                conn.connectTimeout = 8000
                conn.readTimeout    = 8000
                val ok = conn.responseCode == 200
                conn.disconnect()
                messenger.sendWorkerStatus(ok)
            } catch (e: Exception) {
                messenger.sendWorkerStatus(false)
            }
        }.start()
    }

    // === Upload ===

    private fun uploadAsync() {
        messenger.sendUploadStatus(Constants.UPLOAD_PENDING)
        isUploading = true
        Thread {
            try {
                val activityName = buildActivityName()
                val durationS    = movingDurationS(trackpoints)
                val avgHr        = avgHrOf(hrSamples)
                val desc         = GpxBuilder.desc(totalDistM, durationS, avgHr, imperial)
                val gpx          = GpxBuilder.build(activityName, sport, desc, trackpoints, hrSamples)
                val startDate    = SimpleDateFormat("yyyy-MM-dd", Locale.US).also {
                    it.timeZone = TimeZone.getTimeZone("UTC")
                }.format(Date(trackpoints.first().time))
                val filename = GpxBuilder.fileName(activityName, trackpoints.first().time)

                // Ride list first: even if the Downloads copy fails, the ride is kept.
                if (rideId != 0L) store.finish(rideId, activityName, totalDistM, durationS, avgHr)
                rideId = 0L
                saveGpxToDownloads(filename, gpx)
                messenger.sendUploadStatus(Constants.UPLOAD_SUCCESS)
                updateNotification("GPX saved ✓")

                val url    = prefs().getString(Constants.PREF_WORKER_URL,    "") ?: ""
                val secret = prefs().getString(Constants.PREF_WORKER_SECRET, "") ?: ""
                val email  = prefs().getString(Constants.PREF_USER_EMAIL,    "") ?: ""
                if (url.isNotEmpty() && secret.isNotEmpty() && email.isNotEmpty()) {
                    uploadToWorker(url, secret, email, gpx, activityName, desc, startDate)
                }

                // Upload to sport.zegmaarmanu.be (also any earlier rides still waiting).
                try {
                    val n = ServerClient(this).syncRides()
                    if (n > 0) updateNotification("GPX saved ✓ · online ✓")
                } catch (e: Exception) {
                    Log.w("GpsService", "Server sync failed", e)
                }
            } catch (e: Exception) {
                Log.e("GpsService", "Save/upload error", e)
                messenger.sendUploadStatus(Constants.UPLOAD_ERROR, "Save failed")
                updateNotification("Save failed")
            } finally {
                isUploading = false
                Handler(Looper.getMainLooper()).postDelayed({ stopSelf() }, 500)
            }
        }.start()
    }

    private fun saveGpxToDownloads(filename: String, gpx: String) {
        val subfolder = (prefs().getString(Constants.PREF_DOWNLOAD_SUBFOLDER, "") ?: "").trim().trimStart('/').trimEnd('/')
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val relativePath = if (subfolder.isNotEmpty()) "Download/$subfolder/" else "Download/"
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, filename)
                put(MediaStore.Downloads.MIME_TYPE, "application/gpx+xml")
                put(MediaStore.Downloads.RELATIVE_PATH, relativePath)
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw Exception("MediaStore insert returned null")
            contentResolver.openOutputStream(uri)?.use { it.write(gpx.toByteArray()) }
                ?: throw Exception("Could not open output stream")
        } else {
            val base = android.os.Environment.getExternalStoragePublicDirectory(
                android.os.Environment.DIRECTORY_DOWNLOADS)
            val dir = if (subfolder.isNotEmpty()) java.io.File(base, subfolder) else base
            dir.mkdirs()
            java.io.File(dir, filename).writeText(gpx)
        }
    }

    private fun uploadToWorker(
        url: String, secret: String, email: String,
        gpx: String, activityName: String, desc: String, startDate: String
    ) {
        try {
            val body = JSONObject().apply {
                put("gpx",       gpx)
                put("sport",     when (sport) { Constants.SPORT_CYCLING -> "ride"; Constants.SPORT_RUNNING -> "run"; else -> "walk" })
                put("name",      activityName)
                put("desc",      desc)
                put("startDate", startDate)
                put("email",     email)
            }.toString()

            val conn = URL("$url/upload").openConnection() as HttpURLConnection
            conn.requestMethod = "POST"
            conn.doOutput      = true
            conn.setRequestProperty("Content-Type",  "application/json")
            conn.setRequestProperty("Authorization", "Bearer $secret")
            conn.connectTimeout = 15000
            conn.readTimeout    = 15000
            conn.outputStream.write(body.toByteArray(Charsets.UTF_8))

            val code = conn.responseCode
            conn.disconnect()
            if (code == 200) {
                updateNotification("GPX saved & emailed ✓")
            } else {
                Log.w("GpsService", "Worker upload failed: HTTP $code")
                updateNotification("Saved — email failed ($code)")
            }
        } catch (e: Exception) {
            Log.w("GpsService", "Worker upload error", e)
            updateNotification("Saved — email failed")
        }
    }

    // === GPX builder ===

    private fun buildActivityName(): String {
        val hour = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
        val tod  = when { hour < 12 -> "Morning"; hour < 17 -> "Afternoon"; else -> "Evening" }
        val type = when (sport) {
            Constants.SPORT_CYCLING -> "Ride"
            Constants.SPORT_RUNNING -> "Run"
            else                    -> "Walk"
        }
        val first = trackpoints.firstOrNull()
        val city  = if (first != null) reverseGeocode(first.lat, first.lon) else null
        return "${if (city != null) "$city " else ""}$tod $type"
    }

    private fun reverseGeocode(lat: Double, lon: Double): String? {
        return try {
            @Suppress("DEPRECATION")
            android.location.Geocoder(this, Locale.ENGLISH)
                .getFromLocation(lat, lon, 1)
                ?.firstOrNull()?.locality
        } catch (e: Exception) { null }
    }

    // === Notification ===

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                Constants.NOTIF_CHANNEL_ID,
                "GPS Tracking",
                NotificationManager.IMPORTANCE_LOW
            ).also { it.description = "Good Vibes Sports HUB GPS" }
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        // During an activity the notification opens the live screen, otherwise the app.
        val open = if (workoutState != Constants.STATUS_NONE) LiveActivity::class.java else MainActivity::class.java
        val intent = PendingIntent.getActivity(this, 0,
            Intent(this, open).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this, Constants.NOTIF_CHANNEL_ID)
            .setContentTitle("Good Vibes Sports HUB")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentIntent(intent)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java)
            .notify(Constants.NOTIF_ID, buildNotification(text))
    }

    private fun prefs() = getSharedPreferences(Constants.PREFS_NAME, Context.MODE_PRIVATE)
}
