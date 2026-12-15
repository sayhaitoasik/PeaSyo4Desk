import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

import { toNativeCoopState } from
  "../main/stream/coopStateBridge.ts";

const snapshot = (overrides = {}) => ({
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
  ...overrides,
});

test("bridge matches existing PeaSyo4Desk state fields", () => {
  const driver = readFileSync(
    "main/stream/gamepadDriver.ts", "utf8"
  );
  const declaration = driver.match(
    /type ControllerStateSnapshot = \{([\s\S]*?)\n\};/
  );

  assert.ok(declaration, "ControllerStateSnapshot missing");

  for (const key of Object.keys(snapshot())) {
    assert.match(
      declaration[1],
      new RegExp(`\\b${key}: number;`)
    );
  }

  assert.match(driver, /COOP_PLAYER2_ASSIGNMENT_V4/);
});

test("two DS4 snapshots map to independent slots", () => {
  const p1 = snapshot({
    buttons: 0x10,
    leftX: 100,
    gyroX: 0.25,
    accelY: 0.98,
  });

  const p2 = snapshot({
    buttons: 0x20,
    leftX: -200,
    gyroX: -0.5,
    accelY: 1.02,
  });

  const a = toNativeCoopState(0, p1);
  const b = toNativeCoopState(1, p2);

  assert.equal(a.controller_id, 0);
  assert.equal(b.controller_id, 1);

  assert.equal(a.buttons, 0x10);
  assert.equal(b.buttons, 0x20);

  assert.equal(a.left_x, 100);
  assert.equal(b.left_x, -200);

  assert.equal(a.gyro_x, 0.25);
  assert.equal(b.gyro_x, -0.5);

  assert.equal(a.accel_y, 0.98);
  assert.equal(b.accel_y, 1.02);

  const changedP2 = toNativeCoopState(1, {
    ...p2,
    buttons: 0x40,
    gyroX: 1.25,
  });

  assert.equal(changedP2.buttons, 0x40);
  assert.equal(changedP2.gyro_x, 1.25);

  // The earlier P1 snapshot must be unchanged.
  assert.equal(a.buttons, 0x10);
  assert.equal(a.gyro_x, 0.25);
});

test("analog trigger bits are safely separated", () => {
  const state = toNativeCoopState(1, snapshot({
    buttons: 0x30001,
    l2State: 127,
    r2State: 255,
  }));

  assert.equal(state.buttons, 1);
  assert.equal(state.l2, 127);
  assert.equal(state.r2, 255);
});

test("axis values and invalid numbers are sanitized", () => {
  const state = toNativeCoopState(0, snapshot({
    leftX: 50000,
    rightY: -50000,
    l2State: 999,
    gyroX: Number.NaN,
    orientW: Number.NaN,
  }));

  assert.equal(state.left_x, 32767);
  assert.equal(state.right_y, -32768);
  assert.equal(state.l2, 255);
  assert.equal(state.gyro_x, 0);
  assert.equal(state.orient_w, 1);
});

test("invalid native controller slots are rejected", () => {
  assert.throws(
    () => toNativeCoopState(2, snapshot()),
    RangeError
  );
});
