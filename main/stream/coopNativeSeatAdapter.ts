import {
  toNativeCoopState,
  type NativeControllerState,
} from "./coopStateBridge.ts";

import type { CoopLiveSnapshot } from "./coopLiveSnapshots";

/**
 * Future native multiplayer backend interface.
 * The existing peasyo-lib addon does NOT implement this.
 */
export interface NativeSeatPort {
  addPlayer(seat: 1, controller: "dualshock4"): void;
  removePlayer(seat: 1): void;
  sendController(
    seat: 0 | 1,
    state: NativeControllerState
  ): void;
}

export class CoopNativeSeatAdapter {
  private running = false;
  private requested = false;
  private joined = false;
  private refused = false;
  private readonly port: NativeSeatPort;

  constructor(port: NativeSeatPort) {
    this.port = port;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
  }

  stop(): void {
    if (!this.running) return;
    this.leaveP2();
    this.running = false;
    this.refused = false;
  }

  onSeatJoined(seat: number): void {
    if (
      this.running &&
      seat === 1 &&
      this.requested &&
      !this.refused
    ) {
      this.joined = true;
    }
  }

  onSeatRefused(seat: number): void {
    if (seat !== 1) return;
    this.joined = false;
    this.requested = false;
    this.refused = true;
  }

  onSeatLeft(seat: number): void {
    if (seat !== 1) return;
    this.joined = false;
    this.requested = false;
  }

  onSnapshot(snapshot: CoopLiveSnapshot): void {
    if (!this.running) return;

    if (snapshot.slot === 0) {
      if (snapshot.connected) {
        this.port.sendController(
          0,
          toNativeCoopState(0, snapshot.state)
        );
      }
      return;
    }

    if (!snapshot.connected) {
      this.leaveP2();
      this.refused = false;
      return;
    }

    if (!this.requested && !this.refused) {
      this.port.addPlayer(1, "dualshock4");
      this.requested = true;
    }

    if (this.joined) {
      this.port.sendController(
        1,
        toNativeCoopState(1, snapshot.state)
      );
    }
  }

  private leaveP2(): void {
    if (this.joined) {
      this.port.sendController(
        1,
        toNativeCoopState(1, {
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
          accelY: 1,
          accelZ: 0,
          orientX: 0,
          orientY: 0,
          orientZ: 0,
          orientW: 1,
        })
      );
    }

    if (this.requested) {
      this.port.removePlayer(1);
    }

    this.joined = false;
    this.requested = false;
  }
}
