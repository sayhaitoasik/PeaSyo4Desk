import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { collectCoopLiveSnapshots } from
  "../main/stream/coopLiveSnapshots.ts";

import { toNativeCoopState } from
  "../main/stream/coopStateBridge.ts";

const state = (changes = {}) => ({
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
  ...changes,
});

test("P1 and P2 live snapshots remain separate", () => {
  const p1 = state({
    buttons: 1,
    leftX: 250,
    gyroX: 0.3,
  });

  const p2 = state({
    buttons: 4,
    leftX: -500,
  });

  const [a, b] = collectCoopLiveSnapshots(p1, p2);

  assert.equal(a.slot, 0);
  assert.equal(b.slot, 1);
  assert.equal(a.connected, true);
  assert.equal(b.connected, true);

  const native1 = toNativeCoopState(a.slot, a.state);
  const native2 = toNativeCoopState(b.slot, b.state);

  assert.equal(native1.buttons, 1);
  assert.equal(native2.buttons, 4);
  assert.equal(native1.left_x, 250);
  assert.equal(native2.left_x, -500);
  assert.equal(native1.gyro_x, 0.3);
});

test("P2 changes never mutate P1", () => {
  const p1 = state({ buttons: 8 });
  const p2 = state({ buttons: 16 });

  const [a, b] = collectCoopLiveSnapshots(p1, p2);

  p2.buttons = 32;
  b.state.buttons = 64;

  assert.equal(a.state.buttons, 8);
  assert.equal(p1.buttons, 8);
  assert.equal(b.slot, 1);
});

test("disconnection produces neutral isolated state", () => {
  const [p1, p2] = collectCoopLiveSnapshots(
    state({ buttons: 2 }),
    null
  );

  assert.equal(p1.connected, true);
  assert.equal(p2.connected, false);
  assert.equal(p2.state.buttons, 0);
  assert.equal(p2.state.orientW, 1);
});

test("V9 remains opt-in and diagnostic only", () => {
  const driver = readFileSync(
    "main/stream/gamepadDriver.ts", "utf8"
  );
  const session = readFileSync(
    "main/stream/session.ts", "utf8"
  );

  assert.match(driver, /COOP_V9_LIVE_BRIDGE/);
  assert.match(
    driver,
    /PEASYO_COOP_V9_DIAGNOSTIC/
  );
  assert.match(driver, /coopPlayer2Enabled/);
  assert.match(driver, /emitCoopV9Snapshots\(\)/);

  assert.match(session, /onCoopSnapshot:/);
  assert.match(session, /toNativeCoopState/);
  assert.match(session, /node-sdl coop V9 bridge:/);
});

test("P1 and P2 analog fields survive conversion", () => {
  const [a, b] = collectCoopLiveSnapshots(
    state({
      l2State: 120,
      rightY: 800,
      gyroY: 0.6,
    }),
    state({
      r2State: 230,
      rightY: -900,
    })
  );

  const p1 = toNativeCoopState(0, a.state);
  const p2 = toNativeCoopState(1, b.state);

  assert.equal(p1.l2, 120);
  assert.equal(p1.right_y, 800);
  assert.equal(p1.gyro_y, 0.6);

  assert.equal(p2.r2, 230);
  assert.equal(p2.right_y, -900);
});

test("V9 WebCodec callback is registered", () => {
  const webcodec = readFileSync(
    "main/stream/webcodecSession.ts",
    "utf8"
  );

  assert.match(webcodec, /COOP_V9_WEBCODEC_BRIDGE/);
  assert.match(webcodec, /onCoopSnapshot:/);
  assert.match(webcodec, /PEASYO_COOP_V9_DIAGNOSTIC/);
  assert.match(webcodec, /toNativeCoopState/);
  assert.match(webcodec, /node-sdl coop V9 bridge:/);
});
