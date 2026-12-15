import type { ControllerStateSnapshot } from "./gamepadDriver";

export type CoopControllerSlot = 0 | 1;

export type NativeControllerState = {
  controller_id: CoopControllerSlot;
  buttons: number;
  l2: number;
  r2: number;
  left_x: number;
  left_y: number;
  right_x: number;
  right_y: number;
  gyro_x: number;
  gyro_y: number;
  gyro_z: number;
  accel_x: number;
  accel_y: number;
  accel_z: number;
  orient_x: number;
  orient_y: number;
  orient_z: number;
  orient_w: number;
};

const finite = (value: number, fallback = 0): number =>
  Number.isFinite(value) ? value : fallback;

const integer = (
  value: number,
  minimum: number,
  maximum: number
): number =>
  Math.max(
    minimum,
    Math.min(maximum, Math.trunc(finite(value)))
  );

/**
 * Convert a real PeaSyo4Desk ControllerStateSnapshot into
 * the native core's field representation.
 *
 * controller_id is a separate routing envelope: the native
 * ControllerState struct itself does not contain this field.
 *
 * No console connection or controller forwarding occurs here.
 */
export const toNativeCoopState = (
  slot: CoopControllerSlot,
  source: Readonly<ControllerStateSnapshot>
): NativeControllerState => {
  if (slot !== 0 && slot !== 1) {
    throw new RangeError("Invalid co-op controller slot");
  }

  return {
    controller_id: slot,

    // The native core supports 16 digital button bits.
    // PeaSyo4Desk also has L2/R2 indicator bits 16 and 17.
    buttons: (finite(source.buttons) >>> 0) & 0xffff,

    // Analog pressure is transported independently.
    l2: integer(source.l2State, 0, 255),
    r2: integer(source.r2State, 0, 255),

    left_x: integer(source.leftX, -32768, 32767),
    left_y: integer(source.leftY, -32768, 32767),
    right_x: integer(source.rightX, -32768, 32767),
    right_y: integer(source.rightY, -32768, 32767),

    // Preserve the established calibrated motion values.
    gyro_x: finite(source.gyroX),
    gyro_y: finite(source.gyroY),
    gyro_z: finite(source.gyroZ),

    // The existing driver normally supplies acceleration in g.
    accel_x: finite(source.accelX),
    accel_y: finite(source.accelY, 1),
    accel_z: finite(source.accelZ),

    orient_x: finite(source.orientX),
    orient_y: finite(source.orientY),
    orient_z: finite(source.orientZ),
    orient_w: finite(source.orientW, 1),
  };
};
