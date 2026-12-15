import type { ControllerStateSnapshot } from "./gamepadDriver";

export type CoopLiveSnapshot = {
  slot: 0 | 1;
  connected: boolean;
  state: ControllerStateSnapshot;
};

const IDLE: ControllerStateSnapshot = {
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
};

/**
 * Collect independent copies of both selected controller states.
 * No forwarding to a Remote Play session occurs here.
 */
export const collectCoopLiveSnapshots = (
  player1: Readonly<ControllerStateSnapshot> | null,
  player2: Readonly<ControllerStateSnapshot> | null
): readonly [CoopLiveSnapshot, CoopLiveSnapshot] => [
  {
    slot: 0,
    connected: player1 !== null,
    state: { ...(player1 ?? IDLE) },
  },
  {
    slot: 1,
    connected: player2 !== null,
    state: { ...(player2 ?? IDLE) },
  },
];
