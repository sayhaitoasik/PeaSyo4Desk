import "./coop-v15-loader.mjs";
import assert from "node:assert/strict";
import {once} from "node:events";
import {resolve} from "node:path";
const {verifyPlayback}=await import("./coop-v15-playback.mjs");
const {NativeCoopSession,readFrames}=await import("../main/stream/nativeCoopSession.ts");
const {automaticPlayerTwo}=await import("../main/stream/automaticPlayerTwo.ts");
const {registration,eligible}=await import("../main/stream/createCoopSession.ts");
const options={ps5:false,psnAccountId:Buffer.alloc(8,3).toString("base64"),
  registKey:Buffer.alloc(16,4).toString("base64"),morning:Buffer.alloc(16,5).toString("base64"),
  videoProfile:{height:720,maxFps:30,bitrate:6000}};
const consoleInfo={serverMac:"02:11:22:33:44:55",rpKeyType:2};
const sample=registration(options,consoleInfo);
assert.equal(sample.length,54);
assert.equal(sample.toString("hex",12,18),"021122334455");
assert.equal(sample.readUInt32LE(18),2);
assert.ok(sample.subarray(22,38).every(x=>x===4) && sample.subarray(38).every(x=>x===5));
assert.equal(registration(options,{}),undefined);
const decimal=registration({...options,psnAccountId:"1234567890123456"},{...consoleInfo,rpKeyType:"2"});
assert.equal(decimal.readBigUInt64LE(4),1234567890123456n);
assert.equal(registration({...options,psnAccountId:"18446744073709551616"},consoleInfo),undefined);
assert.equal(registration(options,{...consoleInfo,rpKeyType:""}),undefined);
assert.equal(registration({...options,morning:"invalid"},consoleInfo),undefined);
assert.equal(eligible(options,false,"node","h264"),true);
assert.equal(eligible(options,true,"node","h264"),false);
assert.equal(eligible({...options,ps5:true},false,"node","h264"),false);
assert.equal(eligible(options,false,"web","h264"),false);
assert.equal(eligible(options,false,"node","hevc"),false);
console.log("REGISTRATION_AND_FALLBACK=PASS");
const got=[];
const feed=readFrames((t,b)=>got.push([t,...b]));
for(const b of [86,3,0,0,0,7,8,9,67,0,0,0,0]) feed(Buffer.from([b]));
feed(Buffer.from([65,1,0,0,0,10,71,0,0,0,0]));
assert.deepEqual(got,[["V",7,8,9],["C"],["A",10],["G"]]);
assert.throws(()=>feed(Buffer.from([86,255,255,255,255])));
console.log("BOUNDED_FRAME_PARSER=PASS");

const idle={buttons:0,l2State:0,r2State:0,leftX:0,leftY:0,rightX:0,rightY:0,
  gyroX:0,gyroY:0,gyroZ:0,accelX:0,accelY:1,accelZ:0,orientX:0,orientY:0,orientZ:0,orientW:1};
const profile={height:720,maxFps:30,bitrate:6000};
const record=Buffer.alloc(54);
record.write("P4R1");
assert.ok(process.argv[2],"Supply compiled local fixture");
const exe=resolve(process.argv[2]);
let seen=[],errors=[],video=[],audio=[],headers=[];
const pulses=[];
const session=new NativeCoopSession(exe,"192.0.2.10",profile,record,{
  onEvent:e=>seen.push(e.name),
  onSeatRumble:(...args)=>pulses.push(args),
  onVideoSample:v=>video.push([v.framesLost,...v.data]),
  onAudioHeader:h=>headers.push(h),
  onAudioFrame:a=>audio.push(...a.data)
});
const player=automaticPlayerTwo(session.coopSeats,idle,e=>errors.push(e));
async function waitFor(test) {
  for(let i=0;i<300;i++){
    if(test()) return;
    if(seen.includes("quit")) break;
    await new Promise(r=>setTimeout(r,10));
  }
  throw Error("Session test timeout");
}
session.setControllerState({...idle,leftX:-32768,l2State:42,gyroZ:1.25});
session.start();
record.fill(0);
const done=once(session.child,"close");
try {
  await waitFor(()=>seen[0]==="connected" && audio.length===320);
  assert.deepEqual(headers,[{channels:2,bits:16,rate:48000,frameSize:480}]);
  assert.equal(video.length,2);
  assert.deepEqual(video.map(v=>v[0]),[1,0]);
  assert.equal(audio.length,320);
  verifyPlayback(video.map(v=>Buffer.from(v.slice(1))),Buffer.from(audio),headers[0]);
  console.log("SYNTHETIC_MEDIA_CALLBACKS=PASS");
  for(let round=0;round<2;round++){
    player.update(idle);
    await waitFor(()=>session.pending?.joined && pulses.length>=round+2);
    assert.deepEqual(pulses[0],[0,255,17]);
    assert.deepEqual(pulses[round+1],[1,0,round+1]);
    session.receive("M",Buffer.from([round,0,0,0,1,255,255]));
    session.receive("M",Buffer.from([0,0,0,0,2,255,255]));
    assert.equal(pulses.length,round+2,"stale or invalid rumble");
    player.update({...idle,buttons:0x1ffff,leftX:32767,leftY:-2345,rightX:4567,rightY:-32768,
      l2State:77,r2State:203,gyroX:-1.5,gyroY:2,gyroZ:-3.25,
      accelX:0.25,accelY:-0.75,accelZ:0.5});
    player.detach();
  }
  assert.deepEqual(errors,[]);
  session.stop();
  assert.deepEqual(await done,[0,null]);
  assert.deepEqual(seen,["connected"]);
  assert.equal(session.initial.every(v=>v===0),true);
  console.log("RUMBLE_PIPE_AND_STALE_TOKEN=PASS");
  console.log("P1_P2_NATIVE_PIPE_ROUNDTRIP=PASS");
  console.log("P2_BUTTONS_TRIGGERS_AXES_AND_MOTION=PASS");
  console.log("TWO_JOIN_REMOVE_ROUNDS=PASS");
  console.log("V15_SESSION_FIXTURE_PASS");
} finally {session.close();}
