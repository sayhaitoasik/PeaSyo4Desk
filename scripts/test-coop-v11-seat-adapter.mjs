import assert from "node:assert/strict";
import { test } from "node:test";

import { CoopNativeSeatAdapter } from
  "../main/stream/coopNativeSeatAdapter.ts";

const state = (buttons = 0, leftX = 0, gyroX = 0) => ({
  buttons, leftX, gyroX,
  l2State: 0, r2State: 0,
  leftY: 0, rightX: 0, rightY: 0,
  gyroY: 0, gyroZ: 0,
  accelX: 0, accelY: 1, accelZ: 0,
  orientX: 0, orientY: 0, orientZ: 0, orientW: 1,
});

const snapshot = (
  slot, connected, buttons = 0, leftX = 0, gyroX = 0
) => ({
  slot,
  connected,
  state: state(buttons, leftX, gyroX),
});

const rig = () => {
  const calls = [];
  const adapter = new CoopNativeSeatAdapter({
    addPlayer: (seat, kind) =>
      calls.push(["join", seat, kind]),
    removePlayer: (seat) =>
      calls.push(["leave", seat]),
    sendController: (seat, data) =>
      calls.push(["send", seat, { ...data }]),
  });
  return { calls, adapter };
};

test("no transmission before session starts", () => {
  const { calls, adapter } = rig();
  adapter.onSnapshot(snapshot(0, true, 1));
  adapter.onSnapshot(snapshot(1, true, 2));
  assert.deepEqual(calls, []);
});

test("P1 input stays independent of P2 joining", () => {
  const { calls, adapter } = rig();
  adapter.start();
  adapter.onSnapshot(snapshot(0, true, 1, 200, 0.3));
  adapter.onSnapshot(snapshot(1, true, 2, -500));

  assert.equal(calls[0][0], "send");
  assert.equal(calls[0][1], 0);
  assert.equal(calls[0][2].gyro_x, 0.3);
  assert.deepEqual(calls[1], ["join", 1, "dualshock4"]);
  assert.equal(
    calls.filter(c => c[0] === "send" && c[1] === 1).length,
    0
  );
});

test("P2 input requires confirmed seat", () => {
  const { calls, adapter } = rig();
  adapter.start();

  adapter.onSnapshot(snapshot(1, true, 2));
  adapter.onSnapshot(snapshot(1, true, 4));
  adapter.onSeatJoined(1);
  adapter.onSnapshot(snapshot(1, true, 8, -700));

  assert.equal(
    calls.filter(c => c[0] === "join").length,
    1
  );
  assert.equal(calls.at(-1)[0], "send");
  assert.equal(calls.at(-1)[1], 1);
  assert.equal(calls.at(-1)[2].buttons, 8);
  assert.equal(calls.at(-1)[2].left_x, -700);
});

test("P2 disconnect releases input and seat", () => {
  const { calls, adapter } = rig();
  adapter.start();

  adapter.onSnapshot(snapshot(1, true, 2));
  adapter.onSeatJoined(1);
  adapter.onSnapshot(snapshot(1, true, 2));
  adapter.onSnapshot(snapshot(1, false));

  assert.deepEqual(calls.at(-1), ["leave", 1]);
  assert.equal(calls.at(-2)[0], "send");
  assert.equal(calls.at(-2)[1], 1);
  assert.equal(calls.at(-2)[2].buttons, 0);

  adapter.onSnapshot(snapshot(0, true, 16));
  assert.equal(calls.at(-1)[1], 0);
});

test("refusal prevents repeated join attempts", () => {
  const { calls, adapter } = rig();
  adapter.start();

  adapter.onSnapshot(snapshot(1, true, 2));
  adapter.onSeatRefused(1);
  adapter.onSnapshot(snapshot(1, true, 4));

  assert.equal(
    calls.filter(c => c[0] === "join").length,
    1
  );

  adapter.onSnapshot(snapshot(1, false));
  adapter.onSnapshot(snapshot(1, true, 4));

  assert.equal(
    calls.filter(c => c[0] === "join").length,
    2
  );
});

test("stop removes P2 without touching P1", () => {
  const { calls, adapter } = rig();
  adapter.start();

  adapter.onSnapshot(snapshot(1, true, 8));
  adapter.onSeatJoined(1);
  adapter.stop();

  assert.deepEqual(calls.at(-1), ["leave", 1]);
  assert.equal(calls.every(c => c[1] !== 0), true);
});
