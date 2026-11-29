// Conveyor line controller, step 1: run the conveyor's stepper motor.
// Arduino Uno or Nano + any STEP/DIR stepper driver (A4988, DRV8825,
// TMC2208/2209, TB6600, DM542...), a Run/Stop button and a relay on the
// galvo controller's foot-pedal jack.
//
// What it does now:
//   - Run / Stop the conveyor with a push button or from the computer
//   - Smooth speed-up and slow-down; adjustable speed and direction
//   - Fires the pedal relay ONLY when you type "pulse" (a test), and only
//     while the conveyor is stopped. Nothing fires by itself.
// Later: indexing one pocket at a time, Auto mode and Pedal mode.
//
// Computer control: Arduino IDE > Tools > Serial Monitor, 115200 baud,
// "Newline" line ending. Type one command per line:
//   run            start the conveyor
//   stop           slow down and stop
//   speed 800      set the speed in steps per second (50-8000)
//   dir 0 / dir 1  set the direction
//   pulse          test the pedal relay (one 0.15 s press)
//   status         show what it's doing
//   q              the same as one line for Beacon (see printMachineStatus)
//   help           list the commands
// Beacon (Settings > Conveyor) sends these same commands and installs this
// program on the board itself (Install on Arduino).

// ------------------------------------------------------------------ pins
const int STEP_PIN   = 3;   // driver STEP (PUL on TB6600/DM542)
const int DIR_PIN    = 4;   // driver DIR
const int EN_PIN     = 5;   // driver EN / ENA (leave unwired if your driver has none)
const int BUTTON_PIN = 2;   // Run/Stop push button to GND
const int ESTOP_PIN  = 7;   // e-stop: a normally-closed switch to GND (see USE_ESTOP)
const int RELAY_PIN  = 8;   // relay module IN, contacts on the pedal jack
const int LED_PIN    = 13;  // on-board LED: on while running

// -------------------------------------------------------------- settings
// Most drivers enable with LOW on EN (A4988, DRV8825, TMC22xx). The TB6600
// too, wired ENA+ to the pin and ENA- to GND: current through ENA switches
// the motor OFF. If the motor never turns, try false, or leave ENA unwired.
const bool ENABLE_ACTIVE_LOW = true;
// Many blue relay modules switch on when IN goes LOW. If the relay clicks
// at power-up and stays on, change this.
const bool RELAY_ACTIVE_LOW  = true;
// true once an e-stop is wired to ESTOP_PIN: then the conveyor only runs
// while the switch is closed (pressed e-stop or broken wire = stop).
const bool USE_ESTOP         = false;
// Hold the motor powered while stopped (keeps the belt from creeping, but
// the motor stays warm). false = power off when stopped.
const bool HOLD_WHEN_STOPPED = false;

const float MAX_SPEED   = 8000;   // steps/s, upper limit for "speed"
const float START_SPEED = 100;    // steps/s the ramp starts from
const float ACCEL       = 1600;   // steps/s per second (gentle; raise for snappier)
const unsigned long PEDAL_PRESS_MS = 150;

// ----------------------------------------------------------------- state
float targetSpeed = 800;          // what "run" goes to (steps/s)
float speedNow    = 0;            // current speed while ramping
bool  running     = false;        // wanted: true = run, false = stop
bool  forward     = true;
unsigned long lastStepUs = 0;
unsigned long lastRampUs = 0;
unsigned long stepCount  = 0;
String line;

void relayOn(bool on) {
  digitalWrite(RELAY_PIN, (on != RELAY_ACTIVE_LOW) ? HIGH : LOW);
}

void driverEnable(bool on) {
  digitalWrite(EN_PIN, (on != ENABLE_ACTIVE_LOW) ? HIGH : LOW);
}

bool estopOpen() {
  return USE_ESTOP && digitalRead(ESTOP_PIN) == HIGH;   // switch open = stopped
}

void startConveyor() {
  if (estopOpen()) { Serial.println(F("E-stop is open: not starting")); return; }
  if (!running) Serial.println(F("Running"));
  running = true;
  driverEnable(true);
  digitalWrite(DIR_PIN, forward ? HIGH : LOW);
  if (speedNow < START_SPEED) speedNow = START_SPEED;
}

void stopConveyor(bool now) {
  if (running) Serial.println(now ? F("Stopped at once") : F("Stopping"));
  running = false;
  if (now) speedNow = 0;
}

void pedalPulse() {
  if (speedNow > 0 || running) { Serial.println(F("Stop the conveyor before testing the pedal")); return; }
  if (estopOpen()) { Serial.println(F("E-stop is open: no pedal press")); return; }
  Serial.println(F("Pedal press"));
  relayOn(true);
  delay(PEDAL_PRESS_MS);
  relayOn(false);
}

void printStatus() {
  Serial.print(running ? F("running") : (speedNow > 0 ? F("stopping") : F("stopped")));
  Serial.print(F(", speed ")); Serial.print((int)speedNow);
  Serial.print(F(" of ")); Serial.print((int)targetSpeed);
  Serial.print(F(" steps/s, dir ")); Serial.print(forward ? 1 : 0);
  Serial.print(F(", steps ")); Serial.print(stepCount);
  if (USE_ESTOP) { Serial.print(F(", e-stop ")); Serial.print(estopOpen() ? F("OPEN") : F("ok")); }
  Serial.println();
}

// For Beacon: one line it can parse, answering "q":
//   Q,<run|stopping|stop>,<speed>,<target>,<dir 0|1>,<steps>,<estop ok|open|off>
void printMachineStatus() {
  Serial.print(F("Q,"));
  Serial.print(running ? F("run") : (speedNow > 0 ? F("stopping") : F("stop")));
  Serial.print(','); Serial.print((int)speedNow);
  Serial.print(','); Serial.print((int)targetSpeed);
  Serial.print(','); Serial.print(forward ? 1 : 0);
  Serial.print(','); Serial.print(stepCount);
  Serial.print(','); Serial.println(!USE_ESTOP ? F("off") : (estopOpen() ? F("open") : F("ok")));
}

void handleCommand(String cmd) {
  cmd.trim();
  cmd.toLowerCase();
  if (cmd == "run") startConveyor();
  else if (cmd == "stop") stopConveyor(false);
  else if (cmd.startsWith("speed ")) {
    float v = cmd.substring(6).toFloat();
    if (v < 50 || v > MAX_SPEED) { Serial.println(F("Speed must be 50-8000")); return; }
    targetSpeed = v;
    Serial.print(F("Speed ")); Serial.println((int)v);
  }
  else if (cmd == "dir 0" || cmd == "dir 1") {
    bool f = cmd.endsWith("1");
    if (f != forward && speedNow > 0) { Serial.println(F("Stop before changing direction")); return; }
    forward = f;
    digitalWrite(DIR_PIN, forward ? HIGH : LOW);
    Serial.print(F("Direction ")); Serial.println(forward ? 1 : 0);
  }
  else if (cmd == "pulse") pedalPulse();
  else if (cmd == "status" || cmd == "?") printStatus();
  else if (cmd == "q") printMachineStatus();
  else if (cmd == "help" || cmd.length() == 0) {
    Serial.println(F("Commands: run, stop, speed <50-8000>, dir 0|1, pulse, status"));
  }
  else { Serial.print(F("Unknown command: ")); Serial.println(cmd); }
}

void setup() {
  // Outputs to their safe state before they become outputs: relay off, driver off
  relayOn(false);
  pinMode(RELAY_PIN, OUTPUT);
  driverEnable(false);
  pinMode(EN_PIN, OUTPUT);
  pinMode(STEP_PIN, OUTPUT);
  pinMode(DIR_PIN, OUTPUT);
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(ESTOP_PIN, INPUT_PULLUP);
  digitalWrite(DIR_PIN, HIGH);
  Serial.begin(115200);
  Serial.println(F("Conveyor ready. Type help."));
}

void loop() {
  unsigned long now = micros();

  // Commands from the computer
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') { if (line.length()) handleCommand(line); line = ""; }
    else if (line.length() < 40) line += c;
  }

  // Run/Stop button, with debounce
  static bool lastButton = HIGH;
  static unsigned long buttonAt = 0;
  bool b = digitalRead(BUTTON_PIN);
  if (b != lastButton && millis() - buttonAt > 40) {
    buttonAt = millis();
    lastButton = b;
    if (b == LOW) { if (running) stopConveyor(false); else startConveyor(); }
  }

  // E-stop: stop at once, no slowing down
  if (estopOpen() && (running || speedNow > 0)) stopConveyor(true);

  // Ramp the speed toward the target (or to zero when stopping), every 2 ms
  if (now - lastRampUs >= 2000) {
    float dt = (now - lastRampUs) / 1e6;
    lastRampUs = now;
    float goal = running ? targetSpeed : 0;
    if (speedNow < goal) speedNow = min(goal, speedNow + ACCEL * dt);
    else if (speedNow > goal) {
      speedNow = max(goal, speedNow - ACCEL * dt);
      if (!running && speedNow < START_SPEED) speedNow = 0;
    }
    if (speedNow == 0 && !running && !HOLD_WHEN_STOPPED) driverEnable(false);
  }

  // One step whenever the interval for the current speed has passed
  if (speedNow > 0) {
    unsigned long interval = (unsigned long)(1e6 / speedNow);
    if (now - lastStepUs >= interval) {
      lastStepUs = now;
      digitalWrite(STEP_PIN, HIGH);
      delayMicroseconds(6);          // the TB6600 needs at least ~2.5-5 us
      digitalWrite(STEP_PIN, LOW);
      stepCount++;
    }
  }
  digitalWrite(LED_PIN, speedNow > 0 ? HIGH : LOW);
}
