// Exercise the real driver with fake SDL devices and a deterministic timer.
import "./coop-v15-loader.mjs";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
for(const k of Object.keys(process.env))
  if(/^PEASYO_(COOP|DS4)_/.test(k)) delete process.env[k];
const bus=Object.assign(new EventEmitter(),{devices:[]});
const pulses=[];
const pads=new Map(), samples=new Map(), sensors=new Set(), timers=new Map();
bus.openDevice=({id})=>{
  const pad=Object.assign(new EventEmitter(),{axes:{},buttons:{},
    hasRumble:true,rumble(low,high,ms){pulses.push([id,low,high,ms]);},
    close(){this.closed=true;this.emit("close");}});
  pads.set(id,pad);
  return pad;
};
bus.hasMotionSensor=id=>id!==9;
bus.setMotionSensorEnabled=(id,name,on)=>{
  const key=id+"/"+name;
  if(on) sensors.add(key); else sensors.delete(key);
};
bus.getMotionSensorData=(id,name)=>{
  assert(sensors.has(id+"/"+name));
  const sample=samples.get(id);
  if(!sample) throw Error("simulated sensor failure");
  return sample[name];
};
function sample(id,x,y=1){
  samples.set(id,{gyroscope:{x,y:0,z:0},accelerometer:{x:0,y:y*9.80665,z:0}});
}
function add(id){
  const device={id,name:"Wireless Controller"};
  bus.devices.push(device);
  bus.emit("deviceAdd",{device});
}
function remove(id){
  bus.devices=bus.devices.filter(d=>d.id!==id);
  bus.emit("deviceRemove",{device:{id}});
}
const tick=()=>{for(const [fn,ms] of timers) if(ms===33) fn();};
const near=(x,y)=>assert(Math.abs(x-y)<1e-6);
const one=[],two=[],events=[],errors=[];
const port={
  addPlayer(seat,kind,reply){events.push("join");reply("joined");return true;},
  removePlayer(){events.push("leave");},
  sendController(seat,state){two.push(state);return true;}
};
globalThis.__non_webpack_require__=name=>{
  assert.equal(name,"peasyo-sdl-lib");return {controller:bus};
};
const {createNodeGamepadDriver}=await import("../main/stream/gamepadDriver.ts");
const platform=Object.getOwnPropertyDescriptor(process,"platform");
const original={setInterval,clearInterval};
let driver;
try {
  Object.defineProperty(process,"platform",{value:"win32"});
  driver=createNodeGamepadDriver({onStateChange:s=>one.push(s),onError:e=>errors.push(e)});
  Object.defineProperty(process,"platform",platform);
  globalThis.setInterval=(fn,ms)=>{timers.set(fn,ms);return fn;};
  globalThis.clearInterval=fn=>timers.delete(fn);
  add(0);sample(0,0.01);
  assert(driver.start());
  assert(driver.attachCoopSeats(port));
  tick();assert.equal(events.length,0);
  add(7);sample(7,-0.02);
  assert.equal(sensors.size,4);
  for(let i=0;i<95;i++) tick();
  near(one.at(-1).gyroX,0);near(two.at(-1).gyro_x,0);
  sample(0,1.01,0.25);sample(7,-2.02,-0.5);tick();
  near(one.at(-1).gyroX,1);near(one.at(-1).accelY,0.25);
  near(two.at(-1).gyro_x,-2);near(two.at(-1).accel_y,-0.5);
  const count=one.length;
  const b=pads.get(7);
  b.buttons.a=true;b.axes.rightX=1;b.emit("buttonDown");
  assert.equal(two.at(-1).buttons&1,1);assert.equal(two.at(-1).right_x,32767);
  near(two.at(-1).gyro_x,-2);assert.equal(one.length,count);
  console.log("INDEPENDENT_CALIBRATION_AND_MOTION=PASS");
  driver.seatRumble(0,255,0);
  driver.seatRumble(1,0,255,{rumble_intensity:2});
  driver.seatRumble(0,0,0);
  driver.seatRumble(1,255,255,{rumble:false});
  assert.deepEqual(pulses,[[0,0,1,180],[7,0.6,0,180],[0,0,0,0]]);
  console.log("SDL_RUMBLE_SEAT_INTENSITY_AND_STOP=PASS");
  const stale=[...timers].filter(([,ms])=>ms===33).at(-1)[0];
  remove(7);assert.equal(sensors.size,2);
  driver.seatRumble(1,255,255);
  assert.equal(pulses.length,3,"absent P2 rumble leaked to P1");
  assert.equal(two.at(-1).gyro_x,0);assert.equal(two.at(-1).buttons,0);
  add(7);sample(7,3,0);
  const before=two.length;
  stale();assert.equal(two.length,before);
  tick();near(two.at(-1).gyro_x,3);near(two.at(-1).accel_y,0);
  samples.delete(7);tick();assert.equal(sensors.size,2);
  near(two.at(-1).gyro_x,0);near(two.at(-1).accel_y,1);
  sample(0,2.01);tick();near(one.at(-1).gyroX,2);
  remove(7);add(9);
  pads.get(9).buttons.a=true;pads.get(9).emit("buttonDown");
  assert.equal(two.at(-1).buttons&1,1);
  assert.deepEqual(events,["join","leave","join","leave","join"]);
  console.log("SENSOR_FAILURE_AND_P2_RECONNECT=PASS");
  driver.stop();
  assert.equal(sensors.size,0);assert.equal(timers.size,0);
  bus.devices=[];add(0);add(7);sample(7,-1);
  assert(driver.start());assert(driver.attachCoopSeats(port));tick();
  near(two.at(-1).gyro_x,-1);
  remove(0);sample(7,2);tick();
  near(two.at(-1).gyro_x,2);near(one.at(-1).gyroX,0);
  assert.deepEqual(errors,[]);
  console.log("PRECONNECTED_AND_P1_DISCONNECT=PASS");
} finally {
  driver?.stop();
  Object.defineProperty(process,"platform",platform);
  Object.assign(globalThis,original);
}
assert.equal(sensors.size,0);assert.equal(timers.size,0);
console.log("V15_DUAL_MOTION_PASS");
