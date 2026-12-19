import { automaticPlayerTwo, isSecondSeatPort } from "./automaticPlayerTwo";
import { collectCoopLiveSnapshots, type CoopLiveSnapshot } from "./coopLiveSnapshots";
import {
  createTriggerNormalizerState,
  normalizeTriggerUnit,
  parseTriggerBinding,
  readTriggerUnitFromJoystickBinding,
  resetTriggerNormalizerState,
  type NativeTriggerBinding,
  type NativeTriggerAxisName,
  type TriggerNormalizerState,
} from "../gamepad/triggerNormalization";
import {
  parseDigitalButtonBinding,
  readDigitalButtonPressedFromJoystickBinding,
  type NativeDigitalButtonBinding,
} from "../gamepad/digitalButtonBindings";

declare const __non_webpack_require__: undefined | ((id: string) => any);
const runtimeRequire =
  typeof __non_webpack_require__ === "function"
    ? __non_webpack_require__
    : // eslint-disable-next-line no-eval
      (0, eval)("require");

const CONTROLLER_BUTTONS = {
  CROSS: 1 << 0,
  MOON: 1 << 1,
  BOX: 1 << 2,
  PYRAMID: 1 << 3,
  DPAD_LEFT: 1 << 4,
  DPAD_RIGHT: 1 << 5,
  DPAD_UP: 1 << 6,
  DPAD_DOWN: 1 << 7,
  L1: 1 << 8,
  R1: 1 << 9,
  L3: 1 << 10,
  R3: 1 << 11,
  OPTIONS: 1 << 12,
  SHARE: 1 << 13,
  TOUCHPAD: 1 << 14,
  PS: 1 << 15,
};

const CONTROLLER_ANALOG_BUTTONS = {
  L2: 1 << 16,
  R2: 1 << 17,
};
const TRIGGER_DEADZONE = 0.03;
const TRIGGER_DIGITAL_PRESS_STATE = 8;
const STARTUP_DEVICE_RESCAN_INTERVAL_MS = 250;
const STARTUP_DEVICE_RESCAN_WINDOW_MS = 5000;
const STATE_RECONCILE_INTERVAL_MS = 60;

type ControllerStateSnapshot = {
  buttons: number;
  l2State: number;
  r2State: number;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  // DS4_MOTION_STATE_V1
  gyroX: number;
  gyroY: number;
  gyroZ: number;
  accelX: number;
  accelY: number;
  accelZ: number;
  orientX: number;
  orientY: number;
  orientZ: number;
  orientW: number;
};

type NodeGamepadDriverOptions = {
  onStateChange: (state: ControllerStateSnapshot) => void;
  onCoopSnapshot?: (snapshot: CoopLiveSnapshot) => void;
  onError?: (error: Error) => void;
  onLog?: (message: string) => void;
  buttonMapping?: unknown;
};

type MutableControllerState = ControllerStateSnapshot;
type DeviceTriggerNormalizers = Record<NativeTriggerAxisName, TriggerNormalizerState>;
type DeviceTriggerBindings = Record<NativeTriggerAxisName, NativeTriggerBinding>;
type DeviceDigitalButtonBindings = Record<DeviceDigitalButtonBindingName, NativeDigitalButtonBinding>;

type NodeGamepadDriverRumbleRequest = {
  low?: unknown;
  high?: unknown;
  durationMs?: unknown;
};

const formatSdlErrorMessage = (error: unknown) => {
  return error instanceof Error ? error.message : String(error || "Unknown SDL error.");
};

const logIgnoredSdlError = (
  onLog: NodeGamepadDriverOptions["onLog"] | undefined,
  scope: string,
  error: unknown
) => {
  onLog?.(`node-sdl ${scope} ignored: ${formatSdlErrorMessage(error)}`);
};

const createIdleState = (): MutableControllerState => ({
  buttons: 0,
  l2State: 0,
  r2State: 0,
  leftX: 0,
  leftY: 0,
  rightX: 0,
  rightY: 0,
  gyroX: 0,
  gyroY: 0,
  gyroZ: 0,
  accelX: 0,
  accelY: 0,
  accelZ: 0,
  orientX: 0,
  orientY: 0,
  orientZ: 0,
  orientW: 1,
});

const cloneState = (state: MutableControllerState): ControllerStateSnapshot => ({
  buttons: state.buttons,
  l2State: state.l2State,
  r2State: state.r2State,
  leftX: state.leftX,
  leftY: state.leftY,
  rightX: state.rightX,
  rightY: state.rightY,
  gyroX: state.gyroX,
  gyroY: state.gyroY,
  gyroZ: state.gyroZ,
  accelX: state.accelX,
  accelY: state.accelY,
  accelZ: state.accelZ,
  orientX: state.orientX,
  orientY: state.orientY,
  orientZ: state.orientZ,
  orientW: state.orientW,
});

const copyState = (target: MutableControllerState, source: MutableControllerState) => {
  target.buttons = source.buttons;
  target.l2State = source.l2State;
  target.r2State = source.r2State;
  target.leftX = source.leftX;
  target.leftY = source.leftY;
  target.rightX = source.rightX;
  target.rightY = source.rightY;
  target.gyroX = source.gyroX;
  target.gyroY = source.gyroY;
  target.gyroZ = source.gyroZ;
  target.accelX = source.accelX;
  target.accelY = source.accelY;
  target.accelZ = source.accelZ;
  target.orientX = source.orientX;
  target.orientY = source.orientY;
  target.orientZ = source.orientZ;
  target.orientW = source.orientW;
};

const isSameState = (left: MutableControllerState, right: MutableControllerState) => {
  return (
    left.buttons === right.buttons &&
    left.l2State === right.l2State &&
    left.r2State === right.r2State &&
    left.leftX === right.leftX &&
    left.leftY === right.leftY &&
    left.rightX === right.rightX &&
    left.rightY === right.rightY &&
    left.gyroX === right.gyroX &&
    left.gyroY === right.gyroY &&
    left.gyroZ === right.gyroZ &&
    left.accelX === right.accelX &&
    left.accelY === right.accelY &&
    left.accelZ === right.accelZ &&
    left.orientX === right.orientX &&
    left.orientY === right.orientY &&
    left.orientZ === right.orientZ &&
    left.orientW === right.orientW
  );
};

const toSignedAxisValue = (value: unknown) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }

  const clamped = Math.max(-1, Math.min(1, numeric));
  if (clamped === -1) {
    return -32768;
  }
  return Math.trunc(clamped * 32767);
};

const toTriggerStateFromUnit = (value: number) => {
  const normalized = Math.max(0, Math.min(1, value));
  if (normalized <= TRIGGER_DEADZONE) {
    return 0;
  }

  return Math.max(0, Math.min(255, Math.round(normalized * 255)));
};

const toTriggerState = (value: unknown, normalizer: TriggerNormalizerState) => {
  const normalized = normalizeTriggerUnit(value, normalizer);
  return toTriggerStateFromUnit(normalized);
};

const isTriggerPressed = (value: unknown) => {
  if (typeof value === "boolean") {
    return value;
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return false;
  }

  if (numeric <= 1) {
    return numeric > TRIGGER_DEADZONE;
  }

  return numeric >= TRIGGER_DIGITAL_PRESS_STATE;
};

const DIGITAL_BUTTON_BINDING_NAMES = [
  "dpadLeft",
  "dpadRight",
  "dpadUp",
  "dpadDown",
  "a",
  "b",
  "x",
  "y",
  "guide",
  "back",
  "start",
  "leftStick",
  "rightStick",
  "leftShoulder",
  "rightShoulder",
  "touchpad",
] as const;

type DeviceDigitalButtonBindingName = (typeof DIGITAL_BUTTON_BINDING_NAMES)[number];

const GAMEPAD_MAPPING_ACTIONS = [
  "A",
  "B",
  "X",
  "Y",
  "DPadUp",
  "DPadDown",
  "DPadLeft",
  "DPadRight",
  "LeftShoulder",
  "RightShoulder",
  "LeftThumb",
  "RightThumb",
  "LeftTrigger",
  "RightTrigger",
  "Menu",
  "View",
  "Nexus",
  "Touchpad",
] as const;

type GamepadMappingAction = (typeof GAMEPAD_MAPPING_ACTIONS)[number];

type GamepadButtonMapping = Record<GamepadMappingAction, number>;

type NativeButtonSource = {
  pressed: boolean;
  value: number;
};

const DEFAULT_GAMEPAD_BUTTON_MAPPING: GamepadButtonMapping = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  DPadUp: 12,
  DPadDown: 13,
  DPadLeft: 14,
  DPadRight: 15,
  LeftShoulder: 4,
  RightShoulder: 5,
  LeftThumb: 10,
  RightThumb: 11,
  LeftTrigger: 6,
  RightTrigger: 7,
  Menu: 9,
  View: 8,
  Nexus: 16,
  Touchpad: 17,
};

const GAMEPAD_MAPPING_ACTION_TO_MASK: Partial<Record<GamepadMappingAction, number>> = {
  A: CONTROLLER_BUTTONS.CROSS,
  B: CONTROLLER_BUTTONS.MOON,
  X: CONTROLLER_BUTTONS.BOX,
  Y: CONTROLLER_BUTTONS.PYRAMID,
  DPadUp: CONTROLLER_BUTTONS.DPAD_UP,
  DPadDown: CONTROLLER_BUTTONS.DPAD_DOWN,
  DPadLeft: CONTROLLER_BUTTONS.DPAD_LEFT,
  DPadRight: CONTROLLER_BUTTONS.DPAD_RIGHT,
  LeftShoulder: CONTROLLER_BUTTONS.L1,
  RightShoulder: CONTROLLER_BUTTONS.R1,
  LeftThumb: CONTROLLER_BUTTONS.L3,
  RightThumb: CONTROLLER_BUTTONS.R3,
  Menu: CONTROLLER_BUTTONS.OPTIONS,
  View: CONTROLLER_BUTTONS.SHARE,
  Nexus: CONTROLLER_BUTTONS.PS,
  Touchpad: CONTROLLER_BUTTONS.TOUCHPAD,
};

const normalizeGamepadButtonMapping = (value: unknown): GamepadButtonMapping => {
  const nextMapping: GamepadButtonMapping = { ...DEFAULT_GAMEPAD_BUTTON_MAPPING };

  if (value && typeof value === "object") {
    const raw = value as Record<string, unknown>;
    for (const action of GAMEPAD_MAPPING_ACTIONS) {
      const nextValue = Number(raw[action]);
      if (Number.isFinite(nextValue)) {
        const normalizedValue = Math.trunc(nextValue);
        if (normalizedValue === -1 || normalizedValue >= 0) {
          nextMapping[action] = normalizedValue;
        }
      }
    }
  }

  const usedButtons = new Set<number>();
  for (const action of GAMEPAD_MAPPING_ACTIONS) {
    const buttonIndex = nextMapping[action];
    if (buttonIndex < 0) {
      continue;
    }

    if (usedButtons.has(buttonIndex)) {
      nextMapping[action] = -1;
      continue;
    }

    usedButtons.add(buttonIndex);
  }

  return nextMapping;
};

const DIGITAL_BUTTON_BINDING_TO_INDEX: Record<DeviceDigitalButtonBindingName, number> = {
  dpadLeft: 14,
  dpadRight: 15,
  dpadUp: 12,
  dpadDown: 13,
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  guide: 16,
  back: 8,
  start: 9,
  leftStick: 10,
  rightStick: 11,
  leftShoulder: 4,
  rightShoulder: 5,
  touchpad: 17,
};

const toButtonSourceValue = (value: unknown) => {
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }

  if (numeric <= 1) {
    return numeric;
  }

  return Math.min(1, numeric / 255);
};

const setNativeButtonSource = (
  sources: Record<number, NativeButtonSource>,
  index: number,
  value: unknown
) => {
  const sourceValue = toButtonSourceValue(value);
  sources[index] = {
    pressed: sourceValue > 0,
    value: sourceValue,
  };
};

const setNativeTriggerButtonSource = (
  sources: Record<number, NativeButtonSource>,
  index: number,
  triggerState: number,
  buttonValue: unknown
) => {
  const triggerValue = Math.max(0, Math.min(1, triggerState / 255));
  const buttonSourceValue = isTriggerPressed(buttonValue) ? 1 : toButtonSourceValue(buttonValue);
  const sourceValue = Math.max(triggerValue, buttonSourceValue);
  sources[index] = {
    pressed: sourceValue > TRIGGER_DEADZONE,
    value: sourceValue,
  };
};

const getAxisValue = (axes: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    if (key in axes) {
      return axes[key];
    }
  }
  return 0;
};

const getButtonValue = (buttons: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    if (key in buttons) {
      return buttons[key];
    }
  }
  return false;
};

const buildNativeButtonSources = (
  buttons: Record<string, unknown>,
  l2State: number,
  r2State: number
) => {
  const sources: Record<number, NativeButtonSource> = {};

  setNativeButtonSource(sources, 0, getButtonValue(buttons, ["a", "cross", "0"]));
  setNativeButtonSource(sources, 1, getButtonValue(buttons, ["b", "circle", "1"]));
  setNativeButtonSource(sources, 2, getButtonValue(buttons, ["x", "square", "2"]));
  setNativeButtonSource(sources, 3, getButtonValue(buttons, ["y", "triangle", "3"]));
  setNativeButtonSource(sources, 4, getButtonValue(buttons, ["leftShoulder", "leftBumper", "l1", "4"]));
  setNativeButtonSource(sources, 5, getButtonValue(buttons, ["rightShoulder", "rightBumper", "r1", "5"]));
  setNativeTriggerButtonSource(
    sources,
    6,
    l2State,
    getButtonValue(buttons, ["leftTriggerButton", "leftTrigger", "6"])
  );
  setNativeTriggerButtonSource(
    sources,
    7,
    r2State,
    getButtonValue(buttons, ["rightTriggerButton", "rightTrigger", "7"])
  );
  setNativeButtonSource(sources, 8, getButtonValue(buttons, ["back", "share", "view", "8"]));
  setNativeButtonSource(sources, 9, getButtonValue(buttons, ["start", "menu", "options", "9"]));
  setNativeButtonSource(sources, 10, getButtonValue(buttons, ["leftStick", "leftThumb", "l3", "10"]));
  setNativeButtonSource(sources, 11, getButtonValue(buttons, ["rightStick", "rightThumb", "r3", "11"]));
  setNativeButtonSource(sources, 12, getButtonValue(buttons, ["dpadUp", "up", "12"]));
  setNativeButtonSource(sources, 13, getButtonValue(buttons, ["dpadDown", "down", "13"]));
  setNativeButtonSource(sources, 14, getButtonValue(buttons, ["dpadLeft", "left", "14"]));
  setNativeButtonSource(sources, 15, getButtonValue(buttons, ["dpadRight", "right", "15"]));
  setNativeButtonSource(sources, 16, getButtonValue(buttons, ["guide", "ps", "home", "16"]));
  setNativeButtonSource(sources, 17, getButtonValue(buttons, ["touchpad", "misc1", "17"]));

  return sources;
};

const resolveDeviceId = (device: any) => {
  const rawId = device?.id;
  if (rawId === null || rawId === undefined) {
    return "";
  }
  return String(rawId);
};

const clampUnit = (value: unknown) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Math.max(0, Math.min(1, numeric));
};

const clampDurationMs = (value: unknown) => {
  const numeric = Math.round(Number(value) || 0);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 0;
  }
  return Math.max(0, Math.min(5000, numeric));
};

const getControllerMapping = (controller: any, device?: any) => {
  return controller?.device?.mapping ?? device?.mapping ?? null;
};

const createDeviceTriggerNormalizers = (mapping: unknown): DeviceTriggerNormalizers => ({
  leftTrigger: createTriggerNormalizerState(mapping, "leftTrigger"),
  rightTrigger: createTriggerNormalizerState(mapping, "rightTrigger"),
});

const createDeviceTriggerBindings = (mapping: unknown): DeviceTriggerBindings => ({
  leftTrigger: parseTriggerBinding(mapping, "leftTrigger"),
  rightTrigger: parseTriggerBinding(mapping, "rightTrigger"),
});

const createDeviceDigitalButtonBindings = (mapping: unknown): DeviceDigitalButtonBindings => ({
  dpadLeft: parseDigitalButtonBinding(mapping, "dpadLeft"),
  dpadRight: parseDigitalButtonBinding(mapping, "dpadRight"),
  dpadUp: parseDigitalButtonBinding(mapping, "dpadUp"),
  dpadDown: parseDigitalButtonBinding(mapping, "dpadDown"),
  a: parseDigitalButtonBinding(mapping, "a"),
  b: parseDigitalButtonBinding(mapping, "b"),
  x: parseDigitalButtonBinding(mapping, "x"),
  y: parseDigitalButtonBinding(mapping, "y"),
  guide: parseDigitalButtonBinding(mapping, "guide"),
  back: parseDigitalButtonBinding(mapping, "back"),
  start: parseDigitalButtonBinding(mapping, "start"),
  leftStick: parseDigitalButtonBinding(mapping, "leftStick"),
  rightStick: parseDigitalButtonBinding(mapping, "rightStick"),
  leftShoulder: parseDigitalButtonBinding(mapping, "leftShoulder"),
  rightShoulder: parseDigitalButtonBinding(mapping, "rightShoulder"),
  touchpad: parseDigitalButtonBinding(mapping, "touchpad"),
});

const resetDeviceTriggerNormalizers = (
  normalizers: DeviceTriggerNormalizers,
  mapping: unknown
) => {
  resetTriggerNormalizerState(normalizers.leftTrigger, mapping, "leftTrigger");
  resetTriggerNormalizerState(normalizers.rightTrigger, mapping, "rightTrigger");
};

const resetDeviceTriggerBindings = (
  bindings: DeviceTriggerBindings,
  mapping: unknown
) => {
  bindings.leftTrigger = parseTriggerBinding(mapping, "leftTrigger");
  bindings.rightTrigger = parseTriggerBinding(mapping, "rightTrigger");
};

const resetDeviceDigitalButtonBindings = (
  bindings: DeviceDigitalButtonBindings,
  mapping: unknown
) => {
  for (const buttonName of DIGITAL_BUTTON_BINDING_NAMES) {
    bindings[buttonName] = parseDigitalButtonBinding(mapping, buttonName);
  }
};

export const createNodeGamepadDriver = (options: NodeGamepadDriverOptions) => {
  const onStateChange = options.onStateChange;
  const onError = options.onError;
  const onLog = options.onLog;
  const userButtonMapping = normalizeGamepadButtonMapping(options.buttonMapping);

  let started = false;
  let sdl: any = null;
  // DS4_CONTROLLER_MOTION_CAPTURE_V1
  // Both seats use the same calibration and sampling policy.
  const motionCaptureEnabled =
    process.platform === "win32" &&
    process.env.PEASYO_DS4_GYRO_PROBE !== "0";

  // Each seat owns its sensor handles, stationary bias, tap gate and timer.
  const createMotionCapture = (seat: 0 | 1) => {
    let generation = 0;
    let motionTimer: ReturnType<typeof setInterval> | null = null;
    let motionDeviceId: string | null = null;
    let motionInstanceId: number | null = null;
    let latestMotionState: MutableControllerState | null = null;

    const stopMotionCapture = () => {
      ++generation;
      if (motionTimer) clearInterval(motionTimer);
      motionTimer = null;

      if (sdl?.controller && motionInstanceId !== null) {
        for (const sensor of ["gyroscope", "accelerometer"]) {
          try {
            sdl.controller.setMotionSensorEnabled(
              motionInstanceId, sensor, false
            );
          } catch {
            // Controller may have disconnected.
          }
        }
      }

      motionDeviceId = null;
      motionInstanceId = null;
      latestMotionState = null;
    };

    const startMotionCapture = (deviceId: string, instanceId: unknown) => {
      if (!motionCaptureEnabled || !Number.isInteger(instanceId)) return;
      if (motionTimer || motionInstanceId !== null) return;

      try {
        if (!sdl?.controller?.hasMotionSensor) {
          onLog?.("node-sdl motion API unavailable");
          return;
        }

        const id = Number(instanceId);
        const gyro = sdl.controller.hasMotionSensor(id, "gyroscope");
        const accel = sdl.controller.hasMotionSensor(id, "accelerometer");

        onLog?.(
          `node-sdl motion support ${deviceId}: gyro=${gyro} accel=${accel}`
        );

        if (!gyro || !accel) return;

        sdl.controller.setMotionSensorEnabled(id, "gyroscope", true);
        motionDeviceId = deviceId;
        motionInstanceId = id;
        sdl.controller.setMotionSensorEnabled(id, "accelerometer", true);

        // DS4_TAP_GATE_V4 - opt-in experimental mode.
        const tapGateEnabled =
          process.env.PEASYO_DS4_TAP_GATE === "1";
        const tapThreshold = 8;
        const tapHoldMs = 250;

        let previousRawAccel:
          { x: number; y: number; z: number } | null = null;
        let baselineAccel:
          { x: number; y: number; z: number } | null = null;
        let tapActiveUntil = 0;
        let tapTriggerCount = 0;

        // V5: optional stationary gyroscope bias calibration.
        const gyroCalibrationEnabled =
          process.env.PEASYO_DS4_GYRO_CALIBRATE !== "0";

        const calibrationTargetSamples = 90;
        let calibrationSamples = 0;
        let calibrationSumX = 0;
        let calibrationSumY = 0;
        let calibrationSumZ = 0;
        let gyroBias: { x: number; y: number; z: number } | null = null;

        onLog?.(
          `node-sdl gyro calibration: enabled=${gyroCalibrationEnabled}`
        );

        onLog?.(
          `node-sdl tap gate: enabled=${tapGateEnabled} ` +
          `threshold=${tapThreshold} holdMs=${tapHoldMs}`
        );

        let lastLog = 0;

        const current = ++generation;
        motionTimer = setInterval(() => {
          if (current !== generation) return;
          try {
            const g = sdl.controller.getMotionSensorData(
              id, "gyroscope"
            );
            const a = sdl.controller.getMotionSensorData(
              id, "accelerometer"
            );

            const state = deviceStates.get(deviceId);

            if (state) {
              const rawAccel = {
                x: Number(a.x) || 0,
                y: Number(a.y) || 0,
                z: Number(a.z) || 0,
              };

              if (!baselineAccel) {
                baselineAccel = { ...rawAccel };
              }

              let tapActive = false;

              if (tapGateEnabled) {
                const delta = previousRawAccel
                  ? Math.hypot(
                      rawAccel.x - previousRawAccel.x,
                      rawAccel.y - previousRawAccel.y,
                      rawAccel.z - previousRawAccel.z
                    )
                  : 0;

                const now = Date.now();

                if (delta >= tapThreshold) {
                  tapActiveUntil = now + tapHoldMs;
                  tapTriggerCount++;
                }

                tapActive = now < tapActiveUntil;
              }

              // Read original SDL gyro values without changing axes.
              const rawGyro = {
                x: Number(g.x) || 0,
                y: Number(g.y) || 0,
                z: Number(g.z) || 0,
              };

              if (gyroCalibrationEnabled && !gyroBias) {
                const gyroMagnitude = Math.hypot(
                  rawGyro.x, rawGyro.y, rawGyro.z
                );

                const accelMagnitude = Math.hypot(
                  rawAccel.x, rawAccel.y, rawAccel.z
                );

                const accelChange = previousRawAccel
                  ? Math.hypot(
                      rawAccel.x - previousRawAccel.x,
                      rawAccel.y - previousRawAccel.y,
                      rawAccel.z - previousRawAccel.z
                    )
                  : Infinity;

                // Accept only consecutive stationary samples.
                const stationary =
                  gyroMagnitude < 0.05 &&
                  accelMagnitude > 8.5 &&
                  accelMagnitude < 11.0 &&
                  accelChange < 0.35;

                if (stationary) {
                  calibrationSamples++;
                  calibrationSumX += rawGyro.x;
                  calibrationSumY += rawGyro.y;
                  calibrationSumZ += rawGyro.z;

                  if (calibrationSamples >= calibrationTargetSamples) {
                    gyroBias = {
                      x: calibrationSumX / calibrationSamples,
                      y: calibrationSumY / calibrationSamples,
                      z: calibrationSumZ / calibrationSamples,
                    };

                    onLog?.(
                      "node-sdl gyro calibration complete: " +
                      JSON.stringify({
                        samples: calibrationSamples,
                        bias: gyroBias,
                      })
                    );
                  }
                } else {
                  calibrationSamples = 0;
                  calibrationSumX = 0;
                  calibrationSumY = 0;
                  calibrationSumZ = 0;
                }
              }

              previousRawAccel = rawAccel;

              // Preserve all real motion, including gentle
              // rotations and sudden impacts.
              const correctedGyro = gyroBias
                ? {
                    x: rawGyro.x - gyroBias.x,
                    y: rawGyro.y - gyroBias.y,
                    z: rawGyro.z - gyroBias.z,
                  }
                : rawGyro;

              state.gyroX = !tapGateEnabled || tapActive
                ? correctedGyro.x : 0;
              state.gyroY = !tapGateEnabled || tapActive
                ? correctedGyro.y : 0;
              state.gyroZ = !tapGateEnabled || tapActive
                ? correctedGyro.z : 0;

              const effectiveAccel =
                !tapGateEnabled || tapActive
                  ? rawAccel
                  : baselineAccel;

              // V6 diagnostic: compare SDL m/s^2 with g units.
              // Disabled by default until the native contract is verified.
              const accelInG =
                process.env.PEASYO_DS4_ACCEL_G !== "0";
              const accelScale = accelInG ? 1 / 9.80665 : 1;

              state.accelX = effectiveAccel.x * accelScale;
              state.accelY = effectiveAccel.y * accelScale;
              state.accelZ = effectiveAccel.z * accelScale;

              // Identity quaternion until orientation fusion is added.
              state.orientX = 0;
              state.orientY = 0;
              state.orientZ = 0;
              state.orientW = 1;

              latestMotionState = cloneState(state);

              if (seat === 1) {
                if (deviceId === lockedPlayerTwoId) second?.update(state);
              } else emitActiveDeviceState();
            }

            const now = Date.now();
            if (now - lastLog >= 1000) {
              lastLog = now;
              onLog?.(
                `node-sdl motion ${deviceId}: ` +
                JSON.stringify({ gyro: g, accel: a })
              );
            }
          } catch (error) {
            onLog?.(`node-sdl motion error: ${String(error)}`);
            stopMotionCapture();
            const state = deviceStates.get(deviceId);
            if (state) {
              Object.assign(state, { gyroX: 0, gyroY: 0, gyroZ: 0,
                accelX: 0, accelY: 1, accelZ: 0, orientX: 0, orientY: 0, orientZ: 0, orientW: 1 });
              if (seat === 1 && deviceId === lockedPlayerTwoId) second?.update(state);
              else if (seat === 0) emitActiveDeviceState();
            }
          }
        }, 33);

        onLog?.(`node-sdl motion capture started: ${deviceId}`);
      } catch (error) {
        onLog?.(`node-sdl motion setup failed: ${String(error)}`);
        stopMotionCapture();
      }
    };

    return {
      start: startMotionCapture, stop: stopMotionCapture,
      get deviceId() { return motionDeviceId; },
      get latest() { return latestMotionState; }
    };
  };
  const primaryMotion = createMotionCapture(0);
  const secondaryMotion = createMotionCapture(1);
  const startSecondaryMotion = (id: string) => {
    if (!second || id !== lockedPlayerTwoId || id === lockedPlayerOneId) return;
    const state = deviceStates.get(id);
    if (!state) return;
    state.accelY = 1;
    secondaryMotion.start(id, Number(id));
  };

  const controllerInstances = new Map<string, any>();
  const joystickInstances = new Map<string, any>();
  const deviceStates = new Map<string, MutableControllerState>();
  const deviceTriggerNormalizers = new Map<string, DeviceTriggerNormalizers>();
  const deviceTriggerBindings = new Map<string, DeviceTriggerBindings>();
  const deviceDigitalButtonBindings = new Map<string, DeviceDigitalButtonBindings>();
  const lastEmittedState = createIdleState();
  const idleState = createIdleState();
  let hasLastEmittedState = false;
  let activeDeviceId: string | null = null;
  let startupRescanTimer: ReturnType<typeof setTimeout> | null = null;
  let startupRescanDeadline = 0;
  let stateReconcileTimer: ReturnType<typeof setInterval> | null = null;

  // COOP_PLAYER1_LOCK_V2
  // Opt-in diagnostic routing. Normal mode remains unchanged.
  const diagnosticLock = process.env.PEASYO_COOP_LOCK === "1";
  let coopLockEnabled = diagnosticLock;
  let second: ReturnType<typeof automaticPlayerTwo> | undefined;
  const coopPlayer1PathMatch =
    (process.env.PEASYO_COOP_P1_PATH_MATCH || "").trim().toLowerCase();
  let lockedPlayerOneId: string | null = null;

  // COOP_PLAYER2_ASSIGNMENT_V4
  // Track Player 2 independently; do not forward to Remote Play.
  const coopPlayer2PathMatch =
    (process.env.PEASYO_COOP_P2_PATH_MATCH || "")
      .trim().toLowerCase();
  let coopPlayer2Enabled =
    coopLockEnabled && coopPlayer2PathMatch.length > 0;
  let lockedPlayerTwoId: string | null = null;

  // COOP_DIAGNOSTIC_V1
  // Observe independently tracked controllers without changing input.
  const coopDiagnosticEnabled =
    process.env.PEASYO_COOP_DIAGNOSTIC === "1";
  let lastCoopDiagnosticAt = 0;

  const findJoystickDevice = (deviceId: string) => {
    const devices = Array.isArray(sdl?.joystick?.devices) ? sdl.joystick.devices : [];
    return devices.find((device: any) => resolveDeviceId(device) === deviceId) ?? null;
  };

  const openJoystick = (deviceId: string) => {
    const joystickDevice = findJoystickDevice(deviceId);
    if (!joystickDevice || !sdl?.joystick?.openDevice) {
      return null;
    }

    try {
      return sdl.joystick.openDevice(joystickDevice);
    } catch (error: any) {
      onLog?.(
        `node-sdl joystick sidecar open failed: ${deviceId} (${error?.message || String(error)})`
      );
      return null;
    }
  };

  const resolveTriggerState = (
    controllerValue: unknown,
    joystick: any,
    binding: NativeTriggerBinding,
    normalizer: TriggerNormalizerState
  ) => {
    const joystickValue = readTriggerUnitFromJoystickBinding(binding, joystick);
    if (joystickValue !== null) {
      return toTriggerStateFromUnit(joystickValue);
    }

    return toTriggerState(controllerValue, normalizer);
  };

  const applyJoystickDigitalButtonSources = (
    sources: Record<number, NativeButtonSource>,
    joystick: any,
    digitalButtonBindings: DeviceDigitalButtonBindings
  ) => {
    if (!joystick) {
      return;
    }

    for (const buttonName of DIGITAL_BUTTON_BINDING_NAMES) {
      const pressed = readDigitalButtonPressedFromJoystickBinding(
        digitalButtonBindings[buttonName],
        joystick
      );
      if (pressed === null) {
        continue;
      }

      setNativeButtonSource(sources, DIGITAL_BUTTON_BINDING_TO_INDEX[buttonName], pressed);
    }
  };

  const applyUserButtonMapping = (
    state: MutableControllerState,
    sources: Record<number, NativeButtonSource>
  ) => {
    state.buttons = 0;
    state.l2State = 0;
    state.r2State = 0;

    for (const action of GAMEPAD_MAPPING_ACTIONS) {
      const sourceIndex = userButtonMapping[action];
      if (sourceIndex < 0) {
        continue;
      }

      const source = sources[sourceIndex];
      if (!source?.pressed) {
        continue;
      }

      if (action === "LeftTrigger") {
        state.l2State = Math.max(state.l2State, Math.round(source.value * 255));
        state.buttons |= CONTROLLER_ANALOG_BUTTONS.L2;
        continue;
      }

      if (action === "RightTrigger") {
        state.r2State = Math.max(state.r2State, Math.round(source.value * 255));
        state.buttons |= CONTROLLER_ANALOG_BUTTONS.R2;
        continue;
      }

      const mask = GAMEPAD_MAPPING_ACTION_TO_MASK[action];
      if (mask) {
        state.buttons |= mask;
      }
    }
  };

  const emitState = (sourceState: MutableControllerState) => {
    if (second && lockedPlayerTwoId && deviceStates.get(lockedPlayerTwoId) === sourceState) {
      second.update(sourceState);
      return;
    }
    if (coopLockEnabled && sourceState !== idleState) {
      if (!lockedPlayerOneId ||
          deviceStates.get(lockedPlayerOneId) !== sourceState) {
        return;
      }
    }

    const nextState = cloneState(sourceState);

    // DS4_MOTION_SHARED_SOURCE_V1
    // Motion belongs to the physical sensor, not the
    // currently active controller input interface.
    const latestMotionState = primaryMotion.latest;
    if (latestMotionState) {
      nextState.gyroX = latestMotionState.gyroX;
      nextState.gyroY = latestMotionState.gyroY;
      nextState.gyroZ = latestMotionState.gyroZ;
      nextState.accelX = latestMotionState.accelX;
      nextState.accelY = latestMotionState.accelY;
      nextState.accelZ = latestMotionState.accelZ;
      nextState.orientX = latestMotionState.orientX;
      nextState.orientY = latestMotionState.orientY;
      nextState.orientZ = latestMotionState.orientZ;
      nextState.orientW = latestMotionState.orientW;
    }

    if (nextState.l2State > 0) {
      nextState.buttons |= CONTROLLER_ANALOG_BUTTONS.L2;
    }
    if (nextState.r2State > 0) {
      nextState.buttons |= CONTROLLER_ANALOG_BUTTONS.R2;
    }

    if (hasLastEmittedState && isSameState(nextState, lastEmittedState)) {
      return;
    }

    copyState(lastEmittedState, nextState);
    hasLastEmittedState = true;
    onStateChange(nextState);
  };

  const emitActiveDeviceState = () => {
    if (coopLockEnabled) {
      const selected = lockedPlayerOneId
        ? deviceStates.get(lockedPlayerOneId)
        : null;

      emitState(selected ?? idleState);
      return;
    }

    if (activeDeviceId) {
      const activeState = deviceStates.get(activeDeviceId);
      if (activeState) {
        emitState(activeState);
        return;
      }
    }

    const firstEntry = deviceStates.entries().next().value as [string, MutableControllerState] | undefined;
    if (firstEntry) {
      activeDeviceId = firstEntry[0];
      emitState(firstEntry[1]);
      return;
    }

    emitState(idleState);
  };

  const syncStateFromControllerInstance = (
    controller: any,
    joystick: any,
    state: MutableControllerState,
    triggerBindings: DeviceTriggerBindings,
    triggerNormalizers: DeviceTriggerNormalizers,
    digitalButtonBindings: DeviceDigitalButtonBindings
  ) => {
    state.buttons = 0;
    state.l2State = 0;
    state.r2State = 0;
    state.leftX = 0;
    state.leftY = 0;
    state.rightX = 0;
    state.rightY = 0;

    const rawAxes = controller?.axes;
    const axes = rawAxes && typeof rawAxes === "object"
      ? (rawAxes as Record<string, unknown>)
      : {};
    const rawButtons = controller?.buttons;
    const buttons = rawButtons && typeof rawButtons === "object"
      ? (rawButtons as Record<string, unknown>)
      : {};

    state.leftX = toSignedAxisValue(getAxisValue(axes, ["leftStickX", "leftX", "0"]));
    state.leftY = toSignedAxisValue(getAxisValue(axes, ["leftStickY", "leftY", "1"]));
    state.rightX = toSignedAxisValue(getAxisValue(axes, ["rightStickX", "rightX", "2"]));
    state.rightY = toSignedAxisValue(getAxisValue(axes, ["rightStickY", "rightY", "3"]));

    state.l2State = resolveTriggerState(
      getAxisValue(axes, ["leftTrigger", "lt", "4"]),
      joystick,
      triggerBindings.leftTrigger,
      triggerNormalizers.leftTrigger
    );
    state.r2State = resolveTriggerState(
      getAxisValue(axes, ["rightTrigger", "rt", "5"]),
      joystick,
      triggerBindings.rightTrigger,
      triggerNormalizers.rightTrigger
    );

    // Rebuild mapped digital buttons from the raw joystick sidecar when
    // available. This avoids relying solely on controller button edge events,
    // which can miss D-Pad hat transitions on some SDL backends.
    const nativeButtonSources = buildNativeButtonSources(buttons, state.l2State, state.r2State);
    applyJoystickDigitalButtonSources(nativeButtonSources, joystick, digitalButtonBindings);
    applyUserButtonMapping(state, nativeButtonSources);
  };

  // DS4_MOTION_LIFECYCLE_V1
  const closeController = (deviceId: string) => {
    if (primaryMotion.deviceId === deviceId) primaryMotion.stop();
    if (secondaryMotion.deviceId === deviceId) secondaryMotion.stop();
    const controller = controllerInstances.get(deviceId);
    const joystick = joystickInstances.get(deviceId);
    onLog?.(`node-sdl controller disconnected: ${deviceId}`);
    if (controller && !controller.closed) {
      try {
        controller.close();
      } catch {
        // ignore close failures
      }
    }
    if (joystick && !joystick.closed) {
      try {
        joystick.close();
      } catch {
        // ignore close failures
      }
    }
    controllerInstances.delete(deviceId);
    joystickInstances.delete(deviceId);
    deviceStates.delete(deviceId);
    if (lockedPlayerTwoId === deviceId) {
      lockedPlayerTwoId = null;
      second?.detach();
      onLog?.(`node-sdl coop P2 disconnected: ${deviceId}`);
    }
    if (lockedPlayerOneId === deviceId) {
      lockedPlayerOneId = null;
      onLog?.(`node-sdl coop P1 disconnected: ${deviceId}`);
    }
    deviceTriggerNormalizers.delete(deviceId);
    deviceTriggerBindings.delete(deviceId);
    deviceDigitalButtonBindings.delete(deviceId);
    if (activeDeviceId === deviceId) {
      activeDeviceId = null;
    }
    emitActiveDeviceState();
  };

  const clearStartupRescanTimer = () => {
    if (!startupRescanTimer) {
      return;
    }

    clearTimeout(startupRescanTimer);
    startupRescanTimer = null;
  };

  const logSensorDevices = (reason: string) => {
    try {
      const devices = sdl?.sensor?.devices;
      if (!Array.isArray(devices)) {
        onLog?.(`node-sdl sensors (${reason}): sensor API unavailable`);
        return;
      }

      const summary = devices.map((sensorDevice: any) => ({
        id: sensorDevice?.id,
        _index: sensorDevice?._index,
        name: sensorDevice?.name,
        type: sensorDevice?.type,
        side: sensorDevice?.side,
      }));

      onLog?.(`node-sdl sensors (${reason}): ${JSON.stringify(summary)}`);
    } catch (error: any) {
      onLog?.(
        `node-sdl sensor enumeration failed (${reason}): ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  };


  // Temporary DS4 motion diagnostic. Does not forward controller motion.
  const startSensorProbe = () => {
    const opened: any[] = [];
    const counts = new Map<string, number>();
    const lastSampleAt = new Map<string, number>();
    let finished = false;

    const finish = () => {
      if (finished) return;
      finished = true;

      for (const sensor of opened) {
        try {
          if (!sensor.closed) sensor.close();
        } catch (error: any) {
          onLog?.(`node-sdl sensor probe close error: ${String(error)}`);
        }
      }

      onLog?.(
        `node-sdl sensor probe finished: ${JSON.stringify(
          Object.fromEntries(counts)
        )}`
      );
    };

    try {
      const devices = sdl?.sensor?.devices;
      if (!Array.isArray(devices)) {
        onLog?.("node-sdl sensor probe: API unavailable");
        return;
      }

      for (const device of devices) {
        if (device.type !== "gyroscope" && device.type !== "accelerometer") {
          continue;
        }

        const key = `${device.type}:${device.id}`;

        try {
          const sensor = sdl.sensor.openDevice(device);
          opened.push(sensor);
          counts.set(key, 0);

          onLog?.(`node-sdl sensor probe opened: ${key}`);

          sensor.on("update", () => {
            if (finished) return;

            counts.set(key, (counts.get(key) || 0) + 1);

            const now = Date.now();
            if (now - (lastSampleAt.get(key) || 0) < 1000) {
              return;
            }

            lastSampleAt.set(key, now);

            try {
              const data = sensor.data;
              onLog?.(
                `node-sdl sensor sample ${key}: ${JSON.stringify(data)}`
              );
            } catch (error: any) {
              onLog?.(
                `node-sdl sensor sample error ${key}: ${String(error)}`
              );
            }
          });
        } catch (error: any) {
          onLog?.(
            `node-sdl sensor probe open failed ${key}: ${String(error)}`
          );
        }
      }

      if (opened.length === 0) {
        finish();
        return;
      }

      // Read sensors directly, independently of SDL update events.
      for (const delay of [1500, 5000, 9000]) {
        setTimeout(() => {
          if (finished) return;

          for (const sensor of opened) {
            const device = sensor.device;
            const key = `${device.type}:${device.id}`;

            try {
              const data = sensor.data;
              onLog?.(
                `node-sdl sensor direct-read ${key}: ${JSON.stringify(data)}`
              );
            } catch (error: any) {
              onLog?.(
                `node-sdl sensor direct-read failed ${key}: ${String(error)}`
              );
            }
          }
        }, delay);
      }

      // Stop automatically after 12 seconds.
      setTimeout(finish, 12000);
    } catch (error: any) {
      onLog?.(`node-sdl sensor probe error: ${String(error)}`);
      finish();
    }
  };

  const openController = (device: any) => {
    const deviceId = resolveDeviceId(device);
    if (!deviceId || controllerInstances.has(deviceId) || !sdl?.controller?.openDevice) {
      return;
    }

    try {
      onLog?.(
        `node-sdl controller descriptor: ${JSON.stringify({
          id: device?.id,
          _index: device?._index,
          name: device?.name,
          type: device?.type,
          guid: device?.guid,
          path: device?.path,
        })}`
      );
      logSensorDevices(`controller-open:${deviceId}`);
      const controller = sdl.controller.openDevice(device);
      onLog?.(`node-sdl controller connected: ${deviceId} (${String(device?.name || "unknown")})`);
      controllerInstances.set(deviceId, controller);

      // COOP_P1_MOTION_SOURCE_V3
      // In co-op lock mode, wait until the selected P1
      // interface is identified before starting motion.
      if (!coopLockEnabled) {
        primaryMotion.start(deviceId, device?.id);
      }

      const joystick = openJoystick(deviceId);
      if (joystick) {
        joystickInstances.set(deviceId, joystick);
      }
      const triggerNormalizers = createDeviceTriggerNormalizers(
        getControllerMapping(controller, device)
      );
      const triggerBindings = createDeviceTriggerBindings(getControllerMapping(controller, device));
      const digitalButtonBindings = createDeviceDigitalButtonBindings(
        getControllerMapping(controller, device)
      );
      deviceTriggerNormalizers.set(deviceId, triggerNormalizers);
      deviceTriggerBindings.set(deviceId, triggerBindings);
      deviceDigitalButtonBindings.set(deviceId, digitalButtonBindings);
      const controllerState = createIdleState();
      deviceStates.set(deviceId, controllerState);
      syncStateFromControllerInstance(
        controller,
        joystick,
        controllerState,
        triggerBindings,
        triggerNormalizers,
        digitalButtonBindings
      );
      if (coopLockEnabled && !lockedPlayerOneId &&
          (second || String(device?.path || "").toLowerCase()
            .includes(coopPlayer1PathMatch))) {
        lockedPlayerOneId = deviceId;
        activeDeviceId = deviceId;

        onLog?.(
          `node-sdl coop P1 locked: ${deviceId} ` +
          `(${String(device?.path || "unknown")})`
        );

        // Only the selected P1 interface may own motion
        // in experimental co-op lock mode.
        onLog?.(
          `node-sdl coop P1 motion source selected: ${deviceId}`
        );
        primaryMotion.start(deviceId, device?.id);
      }

      if (coopPlayer2Enabled && !lockedPlayerTwoId &&
          deviceId !== lockedPlayerOneId &&
          (second || String(device?.path || "").toLowerCase()
            .includes(coopPlayer2PathMatch))) {
        lockedPlayerTwoId = deviceId;
        startSecondaryMotion(deviceId);
        second?.update(controllerState);
        onLog?.(
          `node-sdl coop P2 assigned: ${deviceId} ` +
          `(${String(device?.path || "unknown")})`
        );
      }

      if (!coopLockEnabled && !activeDeviceId) {
        activeDeviceId = deviceId;
      }

      emitActiveDeviceState();

      controller.on("axisMotion", () => {
        const state = deviceStates.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) return;
        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      controller.on("buttonDown", () => {
        const state = deviceStates.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) return;
        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      controller.on("buttonUp", () => {
        const state = deviceStates.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) return;
        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      controller.on("remap", () => {
        const state = deviceStates.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        const mapping = getControllerMapping(controller, device);
        resetDeviceTriggerNormalizers(
          triggerNormalizers,
          mapping
        );
        resetDeviceTriggerBindings(triggerBindings, mapping);
        resetDeviceDigitalButtonBindings(digitalButtonBindings, mapping);
        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        onLog?.(`node-sdl controller remapped: ${deviceId}`);
        emitState(state);
      });

      controller.on("close", () => {
        if (controllerInstances.get(deviceId) !== controller) return;
        if (primaryMotion.deviceId === deviceId) primaryMotion.stop();
        if (secondaryMotion.deviceId === deviceId) secondaryMotion.stop();
        controllerInstances.delete(deviceId);
        const joystick = joystickInstances.get(deviceId);
        if (joystick && !joystick.closed) {
          try {
            joystick.close();
          } catch {
            // ignore close failures
          }
        }
        joystickInstances.delete(deviceId);
        deviceStates.delete(deviceId);
        if (lockedPlayerTwoId === deviceId) {
          lockedPlayerTwoId = null;
          second?.detach();
          onLog?.(`node-sdl coop P2 disconnected: ${deviceId}`);
        }
        if (lockedPlayerOneId === deviceId) {
          lockedPlayerOneId = null;
          onLog?.(`node-sdl coop P1 disconnected: ${deviceId}`);
        }
        deviceTriggerNormalizers.delete(deviceId);
        deviceTriggerBindings.delete(deviceId);
        deviceDigitalButtonBindings.delete(deviceId);
        if (activeDeviceId === deviceId) {
          activeDeviceId = null;
        }
        emitActiveDeviceState();
      });

      joystick?.on("axisMotion", () => {
        const state = deviceStates.get(deviceId);
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      joystick?.on("buttonDown", () => {
        const state = deviceStates.get(deviceId);
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      joystick?.on("buttonUp", () => {
        const state = deviceStates.get(deviceId);
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      joystick?.on("hatMotion", () => {
        const state = deviceStates.get(deviceId);
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        const joystick = joystickInstances.get(deviceId) ?? null;
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        syncStateFromControllerInstance(
          controller,
          joystick,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        if (!coopLockEnabled) {
          activeDeviceId = deviceId;
        }
        emitState(state);
      });

      joystick?.on("close", () => {
        const state = deviceStates.get(deviceId);
        const triggerBindings = deviceTriggerBindings.get(deviceId);
        const triggerNormalizers = deviceTriggerNormalizers.get(deviceId);
        const digitalButtonBindings = deviceDigitalButtonBindings.get(deviceId);
        joystickInstances.delete(deviceId);
        if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
          return;
        }

        syncStateFromControllerInstance(
          controller,
          null,
          state,
          triggerBindings,
          triggerNormalizers,
          digitalButtonBindings
        );
        emitState(state);
      });
    } catch (error: any) {
      onError?.(
        error instanceof Error
          ? error
          : new Error(String(error || "Failed to open node-sdl controller device."))
      );
    }
  };

  const handleDeviceAdd = (event: any) => {
    openController(event?.device);
  };

  const handleDeviceRemove = (event: any) => {
    closeController(resolveDeviceId(event?.device));
  };

  const getDiscoveredDevices = () => {
    return Array.isArray(sdl?.controller?.devices) ? sdl.controller.devices : [];
  };

  const syncDiscoveredDevices = () => {
    for (const device of getDiscoveredDevices()) {
      openController(device);
    }
  };

  const scheduleStartupDeviceRescan = () => {
    clearStartupRescanTimer();

    if (!started) {
      return;
    }

    startupRescanDeadline = Date.now() + STARTUP_DEVICE_RESCAN_WINDOW_MS;

    const run = () => {
      startupRescanTimer = null;

      if (!started) {
        return;
      }

      syncDiscoveredDevices();

      if (controllerInstances.size > 0 || Date.now() >= startupRescanDeadline) {
        if (controllerInstances.size > 0) {
          onLog?.(
            `node-sdl controller startup rescan resolved ${controllerInstances.size} controller(s)`
          );
        }
        return;
      }

      startupRescanTimer = setTimeout(run, STARTUP_DEVICE_RESCAN_INTERVAL_MS);
    };

    startupRescanTimer = setTimeout(run, STARTUP_DEVICE_RESCAN_INTERVAL_MS);
  };

  const clearStateReconcileTimer = () => {
    if (!stateReconcileTimer) {
      return;
    }
    clearInterval(stateReconcileTimer);
    stateReconcileTimer = null;
  };

  // COOP_V9_LIVE_BRIDGE - diagnostic only.
  // P1 and P2 snapshots are never sent through the PS4 stream here.
  const emitCoopV9Snapshots = () => {
    if (
      !coopLockEnabled ||
      !coopPlayer2Enabled ||
      process.env.PEASYO_COOP_V9_DIAGNOSTIC !== "1" ||
      !options.onCoopSnapshot
    ) {
      return;
    }

    const player1 = lockedPlayerOneId
      ? deviceStates.get(lockedPlayerOneId) ?? null
      : null;

    const player2 = lockedPlayerTwoId
      ? deviceStates.get(lockedPlayerTwoId) ?? null
      : null;

    const snapshots = collectCoopLiveSnapshots(player1, player2);

    for (const snapshot of snapshots) {
      try {
        options.onCoopSnapshot(snapshot);
      } catch (error) {
        onLog?.(
          "node-sdl coop V9 diagnostic callback failed: " +
          String(error)
        );
      }
    }
  };

  const reconcileActiveDeviceStateFromSnapshot = () => {
    if (!started) {
      return;
    }

    if (coopPlayer2Enabled && lockedPlayerTwoId) {
      const p2Id = lockedPlayerTwoId;
      const p2Controller = controllerInstances.get(p2Id);
      const p2State = deviceStates.get(p2Id);
      const p2Joystick = joystickInstances.get(p2Id) ?? null;
      const p2Bindings = deviceTriggerBindings.get(p2Id);
      const p2Normalizers = deviceTriggerNormalizers.get(p2Id);
      const p2DigitalBindings = deviceDigitalButtonBindings.get(p2Id);

      if (p2Controller && p2State && p2Bindings &&
          p2Normalizers && p2DigitalBindings) {
        syncStateFromControllerInstance(
          p2Controller,
          p2Joystick,
          p2State,
          p2Bindings,
          p2Normalizers,
          p2DigitalBindings
        );
        second?.update(p2State);
      }
    }

    if (coopDiagnosticEnabled &&
        Date.now() - lastCoopDiagnosticAt >= 1000) {
      lastCoopDiagnosticAt = Date.now();

      const devices = Array.from(deviceStates.entries()).map(
        ([deviceId, state]) => ({
          deviceId,
          active: deviceId === activeDeviceId,
          buttons: state.buttons,
          leftX: state.leftX,
          leftY: state.leftY,
          rightX: state.rightX,
          rightY: state.rightY,
        })
      );

      onLog?.(
        "node-sdl coop diagnostic: " +
        JSON.stringify({ count: devices.length, devices })
      );

      if (coopPlayer2Enabled) {
        const p2State = lockedPlayerTwoId
          ? deviceStates.get(lockedPlayerTwoId)
          : null;

        onLog?.(
          "node-sdl coop P2 state: " +
          JSON.stringify({
            deviceId: lockedPlayerTwoId,
            connected: Boolean(p2State),
            buttons: p2State?.buttons ?? 0,
            l2State: p2State?.l2State ?? 0,
            r2State: p2State?.r2State ?? 0,
            leftX: p2State?.leftX ?? 0,
            leftY: p2State?.leftY ?? 0,
            rightX: p2State?.rightX ?? 0,
            rightY: p2State?.rightY ?? 0,
          })
        );
      }
    }

    const entry = getActiveControllerEntry();
    if (!entry) {
      emitCoopV9Snapshots();
      return;
    }

    const state = deviceStates.get(entry.deviceId);
    const triggerBindings = deviceTriggerBindings.get(entry.deviceId);
    const triggerNormalizers = deviceTriggerNormalizers.get(entry.deviceId);
    const digitalButtonBindings = deviceDigitalButtonBindings.get(entry.deviceId);
    const joystick = joystickInstances.get(entry.deviceId) ?? null;
    if (!state || !triggerBindings || !triggerNormalizers || !digitalButtonBindings) {
      return;
    }

    // Periodic full snapshot reconciliation reduces sticky inputs when a
    // buttonUp event is occasionally missed by the native event stream.
    syncStateFromControllerInstance(
      entry.controller,
      joystick,
      state,
      triggerBindings,
      triggerNormalizers,
      digitalButtonBindings
    );
    activeDeviceId = entry.deviceId;
    emitState(state);
    emitCoopV9Snapshots();
  };

  const getActiveControllerEntry = () => {
    if (coopLockEnabled) {
      const selectedId = lockedPlayerOneId;
      const selected = selectedId
        ? controllerInstances.get(selectedId)
        : null;

      return selectedId && selected
        ? { deviceId: selectedId, controller: selected }
        : null;
    }

    if (activeDeviceId) {
      const controller = controllerInstances.get(activeDeviceId);
      if (controller) {
        return {
          deviceId: activeDeviceId,
          controller,
        };
      }
    }

    const firstEntry = controllerInstances.entries().next().value as [string, any] | undefined;
    if (!firstEntry) {
      return null;
    }

    activeDeviceId = firstEntry[0];
    return {
      deviceId: firstEntry[0],
      controller: firstEntry[1],
    };
  };

  const start = () => {
    if (coopLockEnabled && !coopPlayer1PathMatch) {
      onError?.(
        new Error(
          "Co-op P1 lock requires PEASYO_COOP_P1_PATH_MATCH."
        )
      );
      return false;
    }

    if (started) {
      syncDiscoveredDevices();
      emitActiveDeviceState();
      return true;
    }

    try {
      sdl = runtimeRequire("peasyo-sdl-lib");
    } catch (error: any) {
      onError?.(
        error instanceof Error
          ? error
          : new Error(String(error || "Failed to load peasyo-sdl-lib."))
      );
      return false;
    }

    if (!sdl?.controller) {
      onError?.(new Error("Invalid peasyo-sdl-lib controller module."));
      return false;
    }

    sdl.controller.on("deviceAdd", handleDeviceAdd);
    sdl.controller.on("deviceRemove", handleDeviceRemove);

    started = true;
    logSensorDevices("startup");
    startSensorProbe();

    const devices = getDiscoveredDevices();
    onLog?.(`node-sdl detected controller devices: ${devices.length}`);
    for (const device of devices) {
      openController(device);
    }

    clearStateReconcileTimer();
    stateReconcileTimer = setInterval(
      reconcileActiveDeviceStateFromSnapshot,
      STATE_RECONCILE_INTERVAL_MS
    );

    scheduleStartupDeviceRescan();
    emitActiveDeviceState();
    return true;
  };

  // Called only by a connected, seat-capable session. Keep legacy input
  // untouched on the stock addon. Never promote P2 when P1 goes away.
  const attachCoopSeats = (port: unknown) => {
    if (!started || second || !isSecondSeatPort(port)) return false;
    second = automaticPlayerTwo(port, createIdleState(), error => onError?.(error));
    coopLockEnabled = true;
    coopPlayer2Enabled = true;
    const ids = Array.from(controllerInstances.keys());
    lockedPlayerOneId = ids[0] ?? null;
    lockedPlayerTwoId = ids[1] ?? null;
    activeDeviceId = lockedPlayerOneId;
    if (primaryMotion.deviceId && primaryMotion.deviceId !== lockedPlayerOneId) primaryMotion.stop();
    if (lockedPlayerTwoId) startSecondaryMotion(lockedPlayerTwoId);
    if (lockedPlayerOneId && !primaryMotion.deviceId)
      primaryMotion.start(lockedPlayerOneId, Number(lockedPlayerOneId));
    hasLastEmittedState = false;
    emitActiveDeviceState();
    reconcileActiveDeviceStateFromSnapshot();
    return true;
  };

  const stop = () => {
    secondaryMotion.stop();
    second?.detach();
    second = undefined;
    if (!started) {
      return;
    }

    sdl?.controller?.removeListener?.("deviceAdd", handleDeviceAdd);
    sdl?.controller?.removeListener?.("deviceRemove", handleDeviceRemove);
    clearStartupRescanTimer();
    clearStateReconcileTimer();
    primaryMotion.stop();

    for (const deviceId of Array.from(controllerInstances.keys())) {
      closeController(deviceId);
    }
    controllerInstances.clear();
    joystickInstances.clear();
    deviceStates.clear();
    deviceTriggerNormalizers.clear();
    deviceTriggerBindings.clear();
    deviceDigitalButtonBindings.clear();
    activeDeviceId = null;
    lockedPlayerOneId = null;
    lockedPlayerTwoId = null;
    coopLockEnabled = diagnosticLock;
    coopPlayer2Enabled = diagnosticLock && coopPlayer2PathMatch.length > 0;
    sdl = null;
    started = false;

    hasLastEmittedState = false;
    copyState(lastEmittedState, idleState);
    onStateChange(cloneState(idleState));
  };

  const rumble = (data: NodeGamepadDriverRumbleRequest, seat?: 0 | 1) => {
    const id = seat === 0 ? lockedPlayerOneId : lockedPlayerTwoId;
    const entry = seat === undefined ? getActiveControllerEntry()
      : second && id ? {deviceId:id, controller:controllerInstances.get(id)} : null;
    if (!entry) {
      return {
        ok: false,
        reason: "no-native-controller",
      };
    }
    if (!entry.controller?.hasRumble || typeof entry.controller?.rumble !== "function") {
      return {
        ok: false,
        reason: "native-controller-rumble-unsupported",
        deviceId: entry.deviceId,
      };
    }

    const low = clampUnit(data?.low ?? 0);
    const high = clampUnit(data?.high ?? 0);
    const durationMs = clampDurationMs(data?.durationMs);

    try {
      const rumbleResult = entry.controller.rumble(low, high, durationMs);
      if (rumbleResult && typeof rumbleResult.catch === "function") {
        rumbleResult.catch((error: unknown) => {
          logIgnoredSdlError(onLog, "controller rumble", error);
        });
      }
    } catch (error) {
      logIgnoredSdlError(onLog, "controller rumble", error);
      return {
        ok: false,
        reason: "native-controller-rumble-ignored",
        deviceId: entry.deviceId,
      };
    }
    onLog?.(
      `node-sdl controller rumble: ${entry.deviceId} low=${low.toFixed(2)} high=${high.toFixed(
        2
      )} duration=${durationMs}ms`
    );

    return {
      ok: true,
      deviceId: entry.deviceId,
      low,
      high,
      durationMs,
    };
  };

  // Direct SDL output preserves seat identity instead of using the active
  // controller for both players. Match PeaSyo's native intensity levels.
  const seatRumble = (seat: 0 | 1, left: number, right: number,
      settings?: {rumble?:boolean; rumble_intensity?:unknown} | null) => {
    if (!started || !second || (seat !== 0 && seat !== 1) || settings?.rumble === false) return;
    const level = Math.round(Number(settings?.rumble_intensity));
    const gain = level >= 1 && level <= 5 ? [0,0.35,0.6,1,1.2,1.4][level] : 1;
    const high = clampUnit(left * gain / 255);
    const low = clampUnit(right * gain / 255);
    // Bound a lost stop message. Explicit zero commands stop immediately.
    return rumble({low, high, durationMs: low || high ? 180 : 0}, seat);
  };

  return {
    start,
    stop,
    seatRumble,
    rumble,
    attachCoopSeats,
  };
};

export type { ControllerStateSnapshot };
