// Node 22.15+ using the project TypeScript compiler. No console, controller or registration needed.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)("typescript");
const compileTS = source => ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022
  }
}).outputText;
const root = new URL("../main/",import.meta.url).href;
registerHooks({
  resolve(id,ctx,next) {
    if (ctx.parentURL?.startsWith(root) && id.startsWith(".") && !id.endsWith(".ts"))
      return next(id+".ts",ctx);
    return next(id,ctx);
  },
  load(url,ctx,next) {
    if(url.startsWith(root) && url.endsWith(".ts"))
      return {format:"module",shortCircuit:true,source:compileTS(readFileSync(new URL(url),"utf8"))};
    return next(url,ctx);
  }
});
for(const k of Object.keys(process.env)) if(k.startsWith("PEASYO_COOP_")) delete process.env[k];
const bus=new EventEmitter();
bus.devices=[];
const pads=new Map();
bus.openDevice=device=>{
  const pad=Object.assign(new EventEmitter(),{axes:{},buttons:{},closed:false,
    close(){this.closed=true;this.emit("close");}});
  pads.set(device.id,pad);
  return pad;
};
globalThis.__non_webpack_require__=name=>{
  assert.equal(name,"peasyo-sdl-lib");
  return {controller:bus};
};
const {createNodeGamepadDriver}=await import("../main/stream/gamepadDriver.ts");
function connect(id) {
  const device={id,name:"Wireless Controller"};
  bus.devices.push(device);
  bus.emit("deviceAdd",{device});
}
function unplug(id) {
  bus.devices=bus.devices.filter(d=>d.id!==id);
  bus.emit("deviceRemove",{device:{id}});
}
const p1=[],p2=[],callbacks=[],errors=[];
let leaves=0;
const port={
  addPlayer(slot,type,report) {
    assert.equal(slot,1);assert.equal(type,"dualshock4");
    callbacks.push(report);
    return true;
  },
  sendController(slot,state) {
    assert.equal(slot,1);assert.equal(state.controller_id,1);
    p2.push(state);return true;
  },
  removePlayer(slot) {assert.equal(slot,1);++leaves;}
};
const driver=createNodeGamepadDriver({onStateChange:s=>p1.push(s),onError:e=>errors.push(e)});
try {
  connect(0);
  assert.ok(driver.start());
  assert.equal(driver.attachCoopSeats(undefined),false);
  assert.ok(driver.attachCoopSeats(port));
  assert.equal(callbacks.length,0);
  connect(1);
  bus.emit("deviceAdd",{device:bus.devices[1]});
  assert.equal(callbacks.length,1);
  const a=pads.get(0),b=pads.get(1);
  b.buttons.a=true;b.emit("buttonDown");
  assert.equal(p2.length,0);
  callbacks[0]("joined");
  assert.equal(p2.length,0,"held Cross leaked into profile picker");
  b.buttons.a=false;b.emit("buttonUp");
  assert.equal(p2.at(-1).buttons,0);
  a.axes.leftX=-1;a.emit("axisMotion");
  b.axes.leftX=1;b.emit("axisMotion");
  assert.equal(p1.at(-1).leftX,-32768);
  assert.equal(p2.at(-1).left_x,32767);
  b.buttons.a=true;b.emit("buttonDown");
  assert.equal(p2.at(-1).buttons & 1,1);
  b.buttons.a=false;b.emit("buttonUp");
  assert.equal(p2.at(-1).buttons & 1,0);
  assert.equal(p1.at(-1).buttons,0);
  console.log("AUTO_JOIN_AND_INPUT_ISOLATION=PASS");
  unplug(0);
  b.axes.leftX=-1;b.emit("axisMotion");
  assert.equal(p1.at(-1).leftX,0);
  assert.equal(p2.at(-1).left_x,-32768);
  connect(2);
  assert.equal(callbacks.length,1);
  unplug(1);
  assert.equal(leaves,1);
  assert.equal(p2.at(-1).left_x,0);
  connect(3);
  const before=p2.length;
  callbacks[0]("joined");
  assert.equal(p2.length,before);
  callbacks[1]("refused");
  pads.get(3).emit("buttonDown");
  assert.equal(callbacks.length,2);
  unplug(3);connect(4);
  callbacks[2]("joined");
  assert.equal(p2.length,before+1);
  assert.deepEqual(errors,[]);
  console.log("DISCONNECT_REFUSAL_AND_REJOIN=PASS");
} finally {driver.stop();}
assert.equal(leaves,2);
assert.equal(bus.listenerCount("deviceAdd"),0);
// Both already present at start. A disconnect during an outstanding join
// must invalidate even a late success delivered after reattachment.
bus.devices=[];
connect(7);connect(8);
const baseline=p2.length;
try {
  assert.ok(driver.start());
  assert.equal(driver.attachCoopSeats({}),false);
  assert.ok(driver.attachCoopSeats(port));
  assert.equal(callbacks.length,4);
  unplug(8);connect(9);
  callbacks[3]("joined");
  assert.equal(p2.length,baseline);
  callbacks[4]("joined");
  assert.equal(p2.length,baseline+1);
  assert.equal(leaves,3);
  assert.deepEqual(errors,[]);
} finally {driver.stop();}
assert.equal(leaves,4);
console.log("PRECONNECTED_AND_STALE_CALLBACK=PASS");
bus.devices=[];
try {
  assert.ok(driver.start());
  connect(0);connect(1);
  pads.get(1).axes.leftX=1;pads.get(1).emit("axisMotion");
  assert.equal(p1.at(-1).leftX,32767);
  assert.equal(callbacks.length,5);
} finally {driver.stop();}
console.log("LEGACY_CONTROLLER_PATH=PASS");
console.log("V15_HOTPLUG_TEST_PASS");
