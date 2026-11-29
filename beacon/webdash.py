"""Beacon's web app: the status screen, stats and relay buttons in any browser
on the shop's network (phones, tablets, PCs), installable to the Home Screen.

Everything stays on the local network: the server answers only devices with a
private (LAN) address, serves every file itself (no fonts, scripts or images
from anywhere else), and talks to no outside service.

Security, in short:
- One shared password, stored only as a salted PBKDF2 hash (WebAuth).
- Each device that logs in gets its own random token in an HttpOnly,
  SameSite=Strict cookie; tokens are stored hashed and can be removed one by
  one (Settings › Phone & Wi-Fi) or all at once by changing the password.
- Wrong passwords lock that address out for longer and longer (up to 15 min).
- Requests from outside the LAN are refused; the Host header must be this
  PC's address or name (stops DNS rebinding); POSTs need a custom header and a
  matching Origin (stops other web pages acting with your cookie).
- A strict Content-Security-Policy and no framing.
Plain http on a LAN isn't encrypted on the Wi-Fi itself; WPA2/WPA3 Wi-Fi
encryption is what protects it there."""

import hashlib
import hmac
import ipaddress
import json
import mimetypes
import os
import secrets
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

COOKIE = "beacon_session"
COOKIE_AGE = 400 * 24 * 3600            # browsers cap cookies at about 400 days
MAX_BODY = 4096
MAX_DEVICES = 50
PBKDF2_ROUNDS = 310_000
MIN_PASSWORD = 6

# The app's files, served as they are (anything else is 404)
STATIC = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js",
          "/stats.js": "stats.js",
          "/app.css": "app.css", "/manifest.webmanifest": "manifest.webmanifest",
          "/icon-192.png": "icon-192.png", "/icon-512.png": "icon-512.png",
          "/apple-touch-icon.png": "apple-touch-icon.png", "/favicon.png": "favicon.png"}
MIME = {".webmanifest": "application/manifest+json", ".js": "text/javascript",
        ".css": "text/css", ".html": "text/html", ".png": "image/png"}
SECURITY_HEADERS = {
    "Content-Security-Policy": ("default-src 'self'; script-src 'self'; style-src 'self'; "
                                "img-src 'self' data:; connect-src 'self'; manifest-src 'self'; "
                                "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
}


def local_addresses():
    """This PC's LAN IPv4 address: the one the default route uses, so virtual
    adapters (e.g. VirtualBox's 192.168.56.1) don't show. Else any others.
    The route lookup sends no packet."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.254.254.254", 1))
        ip = s.getsockname()[0]
        s.close()
        if not ip.startswith(("127.", "0.")):
            return [ip]
    except OSError:
        pass
    out = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in out and not ip.startswith(("127.", "169.254.")):
                out.append(ip)
    except OSError:
        pass
    return out or ["127.0.0.1"]


# Exactly the address ranges home and shop networks use (not Python's wider
# "private", which also counts reserved documentation ranges)
LAN_NETWORKS = [ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16",
    "::1/128", "fc00::/7", "fe80::/10")]


def is_local(ip):
    """True for an address on this computer or the local network."""
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if getattr(a, "ipv4_mapped", None):
        a = a.ipv4_mapped
    return any(a in n for n in LAN_NETWORKS)


def device_label(user_agent, given=""):
    """A readable device name: what the app sent, or a guess from the browser."""
    given = "".join(c for c in str(given) if c.isprintable()).strip()[:40]
    if given:
        return given
    ua = user_agent or ""
    for key, name in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"),
                      ("Windows", "Windows PC"), ("Macintosh", "Mac"), ("Linux", "Linux PC")):
        if key in ua:
            return name
    return "Device"


class WebAuth:
    """The shared password and the logged-in devices, kept in their own file
    (webapp-auth.json in Beacon's data folder) so the server thread never
    touches the app's settings. Thread-safe."""

    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        self.data = {"password": None, "devices": {}}
        try:
            with open(path, encoding="utf-8") as f:
                got = json.load(f)
            if isinstance(got, dict):
                self.data["password"] = got.get("password")
                self.data["devices"] = got.get("devices") or {}
        except (OSError, ValueError):
            pass
        self._failures = {}         # ip -> (count, locked_until)
        self._dirty_seen = 0.0

    def _save(self):
        tmp = self.path + ".tmp"
        try:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.data, f)
            os.replace(tmp, self.path)
        except OSError:
            pass

    @staticmethod
    def _hash_password(password, salt=None):
        salt = salt or secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)
        return {"salt": salt.hex(), "hash": digest.hex(), "rounds": PBKDF2_ROUNDS}

    def password_set(self):
        return bool(self.data.get("password"))

    def set_password(self, password):
        """Set the shared password; every device is logged out."""
        if len(password) < MIN_PASSWORD:
            raise ValueError(f"Use at least {MIN_PASSWORD} characters.")
        with self._lock:
            self.data["password"] = self._hash_password(password)
            self.data["devices"] = {}
            self._save()

    def check_password(self, password):
        p = self.data.get("password")
        if not p:
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"),
                                     bytes.fromhex(p["salt"]), int(p.get("rounds", PBKDF2_ROUNDS)))
        return hmac.compare_digest(digest.hex(), p["hash"])

    # --- brute-force protection
    def locked_for(self, ip):
        """Seconds this address must still wait before another try (0 = may try)."""
        count, until = self._failures.get(ip, (0, 0))
        return max(0, int(until - time.time()))

    def note_failure(self, ip):
        count, _ = self._failures.get(ip, (0, 0))
        count += 1
        # 5 free tries, then 30 s, 60 s, 120 s ... up to 15 minutes
        wait = 0 if count < 5 else min(900, 30 * 2 ** (count - 5))
        self._failures[ip] = (count, time.time() + wait)

    def note_success(self, ip):
        self._failures.pop(ip, None)

    # --- devices
    @staticmethod
    def _token_key(token):
        return hashlib.sha256(token.encode("ascii", "ignore")).hexdigest()

    def new_device(self, name, ip):
        """Log a device in: returns its new token (only its hash is stored)."""
        token = secrets.token_urlsafe(32)
        now = time.time()
        with self._lock:
            devices = self.data["devices"]
            if len(devices) >= MAX_DEVICES:             # drop the longest-unused one
                oldest = min(devices, key=lambda k: devices[k].get("seen", 0))
                devices.pop(oldest, None)
            devices[self._token_key(token)] = {"name": name, "created": now, "seen": now, "ip": ip}
            self._save()
        return token

    def device_for(self, token):
        """The device record for a token, or None; refreshes its last-seen
        time (saved at most once a minute)."""
        if not token or not self.data.get("password"):
            return None
        key = self._token_key(token)
        with self._lock:
            d = self.data["devices"].get(key)
            if d is None:
                return None
            d["seen"] = time.time()
            if time.time() - self._dirty_seen > 60:
                self._dirty_seen = time.time()
                self._save()
            return dict(d, key=key)

    def remove_device(self, key):
        with self._lock:
            if self.data["devices"].pop(key, None) is not None:
                self._save()

    def remove_all(self):
        with self._lock:
            self.data["devices"] = {}
            self._save()

    def devices(self):
        """[(key, record)], most recently seen first."""
        with self._lock:
            items = [(k, dict(v)) for k, v in self.data["devices"].items()]
        return sorted(items, key=lambda kv: kv[1].get("seen", 0), reverse=True)


class Dashboard:
    """The web app's server. get_state() and get_stats() return dicts for the
    app (called from server threads, so they must only read snapshots);
    command(name, data) is handed to the UI thread. `files` is the folder with
    the app's files; `auth` is a WebAuth."""

    def __init__(self, name, get_state, command, files="", auth=None, get_stats=None):
        self.name, self.get_state, self.command = name, get_state, command
        self.get_stats = get_stats or (lambda: {})
        self.files = files
        self.auth = auth
        self.server = None
        self.port = None
        self.error = ""
        # Live events (a job finished) for devices that play a sound. Only the
        # latest is kept: a device that wasn't listening right then misses it
        # on purpose, nothing is saved up for later.
        self._events = threading.Condition()
        self.event_seq = 0
        self.event = None

    EVENT_WAIT = 25         # seconds an /api/events request waits for something new

    def post_event(self, kind, **info):
        """Tell the listening devices that something happened (any thread)."""
        with self._events:
            self.event_seq += 1
            self.event = dict(info, kind=kind, seq=self.event_seq, at=time.time())
            self._events.notify_all()

    def wait_event(self, after):
        """The latest event once there's one newer than `after` (or after
        EVENT_WAIT seconds, or at once if `after` isn't the current number,
        e.g. Beacon restarted)."""
        with self._events:
            if after == self.event_seq:
                self._events.wait_for(lambda: self.event_seq != after or self.server is None,
                                      timeout=self.EVENT_WAIT)
            return {"seq": self.event_seq, "event": self.event, "now": time.time()}

    def running(self):
        return self.server is not None

    def start(self, port, pin=None):
        """(Re)start the server on all network interfaces at `port`. False (with
        the reason in self.error) if the port can't be used. `pin` is ignored
        (the old PIN became the password; see the app)."""
        self.stop()
        dash = self
        host_names = {socket.gethostname().lower(), socket.gethostname().lower() + ".local",
                      "localhost"}

        class Handler(BaseHTTPRequestHandler):
            timeout = 15                    # a stalled client can't hold a thread forever
            server_version = "Beacon"
            sys_version = ""

            def log_message(self, *a):
                pass

            # --- checks shared by every request
            def _client_ok(self):
                return is_local(self.client_address[0])

            def _host_ok(self):
                """The Host header must be this PC (an IP literal or its name),
                never some other domain pointed at it."""
                host = (self.headers.get("Host") or "").strip().lower()
                if host.startswith("["):
                    host = host[1:host.find("]")] if "]" in host else host
                elif host.count(":") == 1:
                    host = host.split(":")[0]
                if not host:
                    return False
                try:
                    ipaddress.ip_address(host)
                    return True
                except ValueError:
                    return host in host_names

            def _origin_ok(self):
                """POSTs must come from Beacon's own page."""
                if self.headers.get("X-Beacon") != "1":
                    return False
                origin = self.headers.get("Origin")
                return origin is None or urlparse(origin).netloc.lower() == \
                    (self.headers.get("Host") or "").lower()

            def _device(self):
                if dash.auth is None:
                    return None
                cookie = self.headers.get("Cookie") or ""
                for part in cookie.split(";"):
                    k, _, v = part.strip().partition("=")
                    if k == COOKIE:
                        return dash.auth.device_for(v)
                return None

            def _send(self, code, body, ctype="application/json", extra=None, cache="no-store"):
                data = body.encode("utf-8") if isinstance(body, str) else body
                self.send_response(code)
                self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith(
                    ("text/", "application/json", "application/manifest")) else ""))
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", cache)
                for k, v in SECURITY_HEADERS.items():
                    self.send_header(k, v)
                for k, v in (extra or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)

            def _json(self, code, obj, extra=None):
                self._send(code, json.dumps(obj), extra=extra)

            def _gate(self):
                """Refuse anything not from the LAN or not addressed to this PC.
                Returns True if the request may go on."""
                if not self._client_ok():
                    self._json(403, {"error": "local network only"})
                    return False
                if not self._host_ok():
                    self._json(421, {"error": "wrong host"})
                    return False
                return True

            # --- routes
            def do_HEAD(self):
                self.do_GET()

            def do_GET(self):
                if not self._gate():
                    return
                path = urlparse(self.path).path
                if path in STATIC:
                    return self._static(STATIC[path])
                if path == "/api/me":
                    dev = self._device()
                    return self._json(200, {"name": dash.name, "logged_in": dev is not None,
                                            "host": socket.gethostname()[:40],
                                            "device": dev and dev["name"],
                                            "password_set": bool(dash.auth and dash.auth.password_set())})
                if path == "/api/events":
                    if self._device() is None:
                        return self._json(401, {"error": "login"})
                    try:
                        after = int(parse_qs(urlparse(self.path).query).get("after", ["-1"])[0])
                    except ValueError:
                        after = -1
                    return self._json(200, dash.wait_event(after))
                if path in ("/api/state", "/api/stats"):
                    if self._device() is None:
                        return self._json(401, {"error": "login"})
                    data = dash.get_state() if path == "/api/state" else dash.get_stats()
                    return self._json(200, data)
                self._json(404, {"error": "not found"})

            def do_POST(self):
                try:
                    n = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    n = -1
                if n < 0 or n > MAX_BODY:
                    self.close_connection = True
                    return self._json(413, {"error": "too large"})
                raw = self.rfile.read(n)    # read before any refusal, so it's a clean answer
                if not self._gate():
                    return
                if not self._origin_ok():
                    return self._json(403, {"error": "bad origin"})
                try:
                    data = json.loads(raw or b"{}")
                    if not isinstance(data, dict):
                        raise ValueError
                except ValueError:
                    return self._json(400, {"error": "bad request"})
                path = urlparse(self.path).path
                ip = self.client_address[0]
                if path == "/api/login":
                    auth = dash.auth
                    if auth is None or not auth.password_set():
                        return self._json(403, {"error": "no password",
                                                "message": "Set a password in Beacon first: "
                                                           "Settings › Phone & Wi-Fi."})
                    wait = auth.locked_for(ip)
                    if wait:
                        return self._json(429, {"error": "locked", "wait": wait,
                                                "message": f"Too many tries. Wait {wait} s."})
                    if not auth.check_password(str(data.get("password", ""))[:200]):
                        auth.note_failure(ip)
                        return self._json(401, {"error": "wrong",
                                                "message": "Wrong password."})
                    auth.note_success(ip)
                    token = auth.new_device(device_label(self.headers.get("User-Agent"),
                                                         data.get("device")), ip)
                    cookie = (f"{COOKIE}={token}; Path=/; Max-Age={COOKIE_AGE}; HttpOnly; "
                              "SameSite=Strict")
                    return self._json(200, {"ok": True}, {"Set-Cookie": cookie})
                dev = self._device()
                if dev is None:
                    return self._json(401, {"error": "login"})
                if path == "/api/logout":
                    dash.auth.remove_device(dev["key"])
                    return self._json(200, {"ok": True}, {
                        "Set-Cookie": f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"})
                if path == "/api/conveyor" and data.get("action") in (
                        "toggle", "faster", "slower", "flip"):
                    dash.command("conveyor", {"action": data["action"]})
                    return self._json(200, {"ok": True})
                if path == "/api/relay" and isinstance(data.get("index"), int):
                    dash.command("relay", {"index": data["index"]})
                    return self._json(200, {"ok": True})
                self._json(404, {"error": "not found"})

            def _static(self, name):
                path = os.path.join(dash.files, name)
                try:
                    with open(path, "rb") as f:
                        body = f.read()
                except OSError:
                    return self._json(404, {"error": "not found"})
                ext = os.path.splitext(name)[1]
                ctype = MIME.get(ext) or mimetypes.guess_type(name)[0] or "application/octet-stream"
                self._send(200, body, ctype, cache="no-cache")

        try:
            self.server = ThreadingHTTPServer(("0.0.0.0", int(port)), Handler)
        except OSError as e:
            self.server, self.error = None, f"Port {port} is in use or blocked ({e.strerror})."
            return False
        self.server.daemon_threads = True
        self.port, self.error = int(port), ""
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return True

    def stop(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()
            self.server = None
            with self._events:              # let waiting /api/events requests go
                self._events.notify_all()

    def urls(self):
        """The addresses to open on a phone or PC on the same network."""
        if not self.server:
            return []
        return [f"http://{ip}:{self.port}" for ip in local_addresses()]
