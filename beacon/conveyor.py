"""The conveyor controller: conveyor_line.ino on its own Arduino (Uno or Nano),
over USB at 115200 baud.

Beacon sends it the same plain-text commands a person can type in the Arduino
IDE's Serial Monitor ("run", "stop", "speed 800", "dir 1", "pulse") and asks
for its state with "q" twice a second. The board answers one line:

    Q,<run|stopping|stop>,<speed>,<target>,<dir 0|1>,<steps>,<estop ok|open|off>

The board times the motor by itself; Beacon only starts, stops and adjusts it,
so a busy PC never makes the conveyor stutter. pyserial is imported by the
caller's check (HAVE_SERIAL in laser_status_app); this module only needs it
once a port is opened."""

import threading
import time

BAUD = 115200
POLL = 0.5                  # seconds between state requests
NO_PROGRAM_AFTER = 5.0      # an open port that never answers "q" has another program


def parse_state(line):
    """The board's "Q,..." line as a dict, or None for anything else."""
    parts = line.strip().split(",")
    if len(parts) != 7 or parts[0] != "Q" or parts[1] not in ("run", "stopping", "stop"):
        return None
    try:
        speed, target, direction, steps = (int(p) for p in parts[2:6])
    except ValueError:
        return None
    return {"state": parts[1], "speed": speed, "target": target, "dir": direction,
            "steps": steps, "estop": parts[6], "time": time.time()}


class ConveyorLink(threading.Thread):
    """Keeps the USB link to the conveyor board: opens the chosen port,
    sends queued commands, polls the state, reconnects after an unplug, and
    lets go of the port while Install on Arduino uses it (hold). Every
    failure only updates `status`; nothing here raises into the app."""

    def __init__(self):
        super().__init__(daemon=True)
        self.enabled = False
        self.port = ""
        self.speed = 800            # sent to the board on every (re)connect
        self.direction = 1
        self.status = "Off"
        self.connected = False
        self.state = None           # last parse_state() result
        self.hold = False           # Install on Arduino is using the port: stay off it
        self.held = threading.Event()   # set once the port is closed for `hold`
        self.stop_evt = threading.Event()
        self.wake = threading.Event()
        self._cmds = []
        self._lock = threading.Lock()
        self._ser = None
        self._open_port = None
        self._buf = b""
        self._opened_at = 0.0

    def send(self, command):
        """Queue one command (e.g. "run") and send it now."""
        with self._lock:
            self._cmds.append(command)
        self.wake.set()

    def _close(self, send_stop=False):
        """Close the port; send_stop first stops the conveyor (when the user
        switches the conveyor off, or Beacon quits)."""
        if self._ser is not None:
            try:
                if send_stop:
                    self._ser.write(b"stop\n")
                    self._ser.flush()
                self._ser.close()
            except Exception:
                pass
        self._ser, self._open_port, self.connected, self.state = None, None, False, None

    def _read(self):
        """Read what the board sent and keep the newest state line."""
        data = self._ser.read(512)
        if not data:
            return
        self._buf = (self._buf + data)[-2048:]
        *lines, self._buf = self._buf.split(b"\n")
        for line in lines:
            got = parse_state(line.decode("ascii", "ignore"))
            if got:
                self.state = got

    def run(self):
        import serial               # only reached when the app found pyserial
        while not self.stop_evt.is_set():
            if self.hold:
                self._close()
                self.held.set()
                self.status = "Installing the conveyor program…"
                self.wake.wait(0.2)
                self.wake.clear()
                continue
            self.held.clear()
            if not self.enabled or not self.port:
                self._close(send_stop=True)
                self.status = "Off" if not self.enabled else "Choose the conveyor's port"
                self.stop_evt.wait(0.5)
                continue
            if self._ser is not None and self.port != self._open_port:
                self._close(send_stop=True)
            if self._ser is None:
                try:
                    self.status = f"Connecting to {self.port}..."
                    self._ser = serial.Serial(self.port, BAUD, timeout=0)
                    time.sleep(2.0)                 # the board restarts when the port opens
                    self._ser.reset_input_buffer()
                    self._open_port, self._buf = self.port, b""
                    self.connected, self._opened_at = True, time.time()
                    with self._lock:                # the board starts with its defaults
                        self._cmds[:0] = [f"speed {int(self.speed)}", f"dir {int(self.direction)}"]
                except Exception:
                    self._close()
                    self.status = f"Can't open {self.port}"
                    self.stop_evt.wait(2)
                    continue
            try:
                with self._lock:
                    cmds, self._cmds = self._cmds, []
                out = "".join(c + "\n" for c in cmds) + "q\n"
                self._ser.write(out.encode("ascii"))
                self._read()
            except Exception:
                self._close()
                self.status = "Conveyor unplugged"
                self.stop_evt.wait(1)
                continue
            if self.state is None and time.time() - self._opened_at > NO_PROGRAM_AFTER:
                self.status = (f"Connected on {self._open_port}, but the board isn't running the "
                               "conveyor program. Press Install on Arduino below.")
            elif self.state is not None:
                self.status = f"Connected on {self._open_port}"
            self.wake.wait(POLL)
            self.wake.clear()
        self._close(send_stop=True)
