package com.beaconlaserapp.beacon

import android.content.Context
import android.net.ConnectivityManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The Beacon this phone is connected to (saved), and the app's own settings. */
data class Server(val host: String, val port: Int, val token: String, val name: String) {
    val url get() = "http://$host:$port"
}

object Prefs {
    private fun p(c: Context) = c.getSharedPreferences("beacon", Context.MODE_PRIVATE)

    fun server(c: Context): Server? {
        val p = p(c)
        val host = p.getString("host", null) ?: return null
        val token = p.getString("token", null) ?: return null
        return Server(host, p.getInt("port", 8765), token, p.getString("name", host) ?: host)
    }

    fun saveServer(c: Context, s: Server) = p(c).edit()
        .putString("host", s.host).putInt("port", s.port)
        .putString("token", s.token).putString("name", s.name).apply()

    fun forgetServer(c: Context) = p(c).edit().remove("host").remove("token").apply()

    // Alerts while locked
    fun alertsOn(c: Context) = p(c).getBoolean("alerts", false)
    fun setAlertsOn(c: Context, on: Boolean) = p(c).edit().putBoolean("alerts", on).apply()
    fun sound(c: Context) = p(c).getString("sound", "chime") ?: "chime"
    fun setSound(c: Context, s: String) = p(c).edit().putString("sound", s).apply()
    fun evenSilent(c: Context) = p(c).getBoolean("silent", false)
    // Live status in the notification bar and on the lock screen (on by default)
    fun liveOn(c: Context) = p(c).getBoolean("live", true)
    fun setLiveOn(c: Context, on: Boolean) = p(c).edit().putBoolean("live", on).apply()
    fun setEvenSilent(c: Context, on: Boolean) = p(c).edit().putBoolean("silent", on).apply()
}

/** A Beacon found on the Wi-Fi. */
data class Found(val name: String, val host: String, val port: Int)

/**
 * Talking to Beacon's web app (the same API its web page uses). Every call
 * blocks: use them from a background thread.
 */
object BeaconApi {
    const val DEFAULT_PORT = 8765

    class Reply(val code: Int, val json: JSONObject, val cookie: String?)

    fun request(host: String, port: Int, path: String, token: String? = null,
                body: JSONObject? = null, timeoutMs: Int = 4000, readMs: Int = timeoutMs): Reply {
        val c = URL("http://$host:$port$path").openConnection() as HttpURLConnection
        try {
            c.connectTimeout = timeoutMs
            c.readTimeout = readMs
            c.useCaches = false
            c.instanceFollowRedirects = false
            if (token != null) c.setRequestProperty("Cookie", "beacon_session=$token")
            if (body != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.setRequestProperty("X-Beacon", "1")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = c.responseCode
            val stream = if (code < 400) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use { it.readText().take(65536) } ?: ""
            val json = try { JSONObject(text) } catch (e: Exception) { JSONObject() }
            val cookie = c.headerFields["Set-Cookie"]?.firstNotNullOfOrNull { h ->
                h.split(";").map { it.trim() }.firstOrNull { it.startsWith("beacon_session=") }
                    ?.substringAfter("=")?.takeIf { it.isNotEmpty() }
            }
            return Reply(code, json, cookie)
        } finally {
            c.disconnect()
        }
    }

    /** Log in with Beacon's web app password: the token, or throws with the reason. */
    fun login(host: String, port: Int, password: String, device: String): String {
        val r = try {
            request(host, port, "/api/login", body = JSONObject()
                .put("password", password).put("device", device), timeoutMs = 6000)
        } catch (e: Exception) {
            throw Exception("Can't reach Beacon at $host:$port. Is this phone on the same Wi-Fi?")
        }
        if (r.code == 200 && r.cookie != null) return r.cookie
        throw Exception(r.json.optString("message").ifEmpty { "Beacon said no (${r.code})." })
    }

    /** Beacon's name for the list ("Beacon on LAPTOP1"). */
    fun nameOf(json: JSONObject): String {
        val name = json.optString("name").ifEmpty { "Beacon" }.take(40)
        val pc = json.optString("host")
        return if (pc.isNotEmpty()) "$name on ${pc.take(40)}" else name
    }

    /** This phone's IPv4 addresses on its current network (Wi-Fi). */
    fun localAddresses(c: Context): List<Inet4Address> {
        val cm = c.getSystemService(ConnectivityManager::class.java) ?: return emptyList()
        val lp = cm.getLinkProperties(cm.activeNetwork) ?: return emptyList()
        return lp.linkAddresses.mapNotNull { it.address as? Inet4Address }
            .filter { !it.isLoopbackAddress }
    }

    /** Look for Beacons on the Wi-Fi: every address in this phone's /24, in parallel. */
    fun find(c: Context, ports: List<Int> = listOf(DEFAULT_PORT, DEFAULT_PORT + 1)): List<Found> {
        val hosts = localAddresses(c).flatMap { a ->
            val b = a.address
            (1..254).map { "${b[0].toInt() and 255}.${b[1].toInt() and 255}.${b[2].toInt() and 255}.$it" }
        }.distinct()
        val pool = Executors.newFixedThreadPool(64)
        try {
            val jobs = hosts.flatMap { h -> ports.map { p -> h to p } }.map { (h, p) ->
                pool.submit(Callable<Found?> {
                    try {
                        Socket().use { it.connect(InetSocketAddress(h, p), 600) }
                        val r = request(h, p, "/api/me", timeoutMs = 2000)
                        if (r.code == 200 && r.json.has("logged_in")) Found(nameOf(r.json), h, p) else null
                    } catch (e: Exception) {
                        null
                    }
                })
            }
            return jobs.mapNotNull { try { it.get(8, TimeUnit.SECONDS) } catch (e: Exception) { null } }
        } finally {
            pool.shutdownNow()
        }
    }

    /** "192.168.1.20:8765", "http://192.168.1.20:8765/" or a bare IP -> host and port. */
    fun parseAddress(text: String): Pair<String, Int>? {
        val t = text.trim().removePrefix("http://").removePrefix("https://").substringBefore("/")
        if (t.isEmpty()) return null
        val host = if (':' in t) t.substringBeforeLast(':') else t
        val port = if (':' in t) t.substringAfterLast(':').toIntOrNull() ?: return null else DEFAULT_PORT
        if (host.isEmpty() || port !in 1..65535) return null
        return host to port
    }
}
