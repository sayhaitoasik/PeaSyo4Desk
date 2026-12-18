import { toNativeCoopState, type NativeControllerState } from "./coopStateBridge";
import type { ControllerStateSnapshot } from "./gamepadDriver";

// Supplied by the owner of the playing session. P1 retains its existing
// setControllerState path, including keyboard mixing and calibrated motion.
export interface SecondSeatPort {
  addPlayer(seat: 1, kind: "dualshock4",
    report: (event: "joined" | "refused" | "left") => void): boolean;
  removePlayer(seat: 1): void;
  sendController(seat: 1, state: NativeControllerState): boolean;
}

export const isSecondSeatPort = (port: unknown): port is SecondSeatPort =>
  !!port && ["addPlayer", "removePlayer", "sendController"].every(
    key => typeof (port as Record<string, unknown>)[key] === "function"
  );

export function automaticPlayerTwo(
  port: SecondSeatPort,
  idle: ControllerStateSnapshot,
  reportError: (error: Error) => void
) {
  let phase: "absent" | "waiting" | "release" | "ready" | "blocked" = "absent";
  let generation = 0;
  let latest: ControllerStateSnapshot | undefined;
  let last: NativeControllerState | undefined;
  const neutral = { ...idle, accelY: 1 };

  function send(state: ControllerStateSnapshot) {
    const next = toNativeCoopState(1, state);
    if (last && (Object.keys(next) as (keyof NativeControllerState)[])
      .every(key => next[key] === last![key])) return;
    try {
      if (port.sendController(1, next)) last = next;
      else last = undefined; // Retry on reconciliation, even if input is unchanged.
    } catch {
      last = undefined;
      reportError(new Error("P2 input submission failed"));
    }
  }

  function flush() {
    if (!latest) return;
    if (phase === "release") {
      // A held button used to wake the pad must never confirm a PS4 profile.
      if (latest.buttons || latest.l2State || latest.r2State ||
          [latest.leftX, latest.leftY, latest.rightX, latest.rightY]
            .some(v => Math.abs(v) > 9000)) return;
      phase = "ready";
    }
    if (phase === "ready") send(latest);
  }

  function update(state: ControllerStateSnapshot) {
    latest = { ...state };
    if (phase === "absent") {
      const current = ++generation;
      phase = "waiting";
      try {
        const accepted = port.addPlayer(1, "dualshock4", event => {
          if (current !== generation || phase === "blocked") return;
          if (event === "joined" && phase === "waiting") {
            phase = "release";
            flush();
          } else if (event === "refused" || event === "left") {
            phase = "blocked"; // No join storm. Retry only on a fresh attachment.
            last = undefined;
          }
        });
        if (!accepted && current === generation) phase = "blocked";
      } catch {
        phase = "blocked";
        reportError(new Error("P2 join request failed"));
      }
    }
    flush();
  }

  function detach() {
    const old = phase;
    ++generation;
    phase = "absent";
    latest = undefined;
    if (old === "ready" || old === "release") send(neutral);
    last = undefined;
    if (old !== "absent" && old !== "blocked") {
      try { port.removePlayer(1); }
      catch { reportError(new Error("P2 removal request failed")); }
    }
  }
  return { update, detach };
}
