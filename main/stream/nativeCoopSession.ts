import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { isIPv4 } from "node:net";
import type { SecondSeatPort } from "./automaticPlayerTwo";
import type { ControllerStateSnapshot } from "./gamepadDriver";
import { toNativeCoopState, type NativeControllerState } from "./coopStateBridge";

type Callbacks = {
  onSeatRumble?(seat:0|1,left:number,right:number):void;
  onEvent(event: {name: "connected" | "quit"}): void;
  onVideoSample(sample: {data: Buffer; framesLost: number}): void;
  onAudioHeader(header: {channels: number; bits: number; rate: number; frameSize: number}): void;
  onAudioFrame(frame: {data: Buffer}): void;
};
type Profile = {height:number; maxFps:number; bitrate:number};
type Report = Parameters<SecondSeatPort["addPlayer"]>[2];

// The parent owns a single PS4 session. Never send registration bytes through
// arguments, environment variables, renderer messages or log streams.
function startup(ip: string, profile: Profile, record: Buffer) {
  if (!isIPv4(ip) || record.length !== 54 || record.toString("ascii",0,4)!=="P4R1" ||
      ![720,1080].includes(profile.height) || ![30,60].includes(profile.maxFps) ||
      !Number.isInteger(profile.bitrate) || profile.bitrate<1000 || profile.bitrate>30000)
    throw new Error("Unsupported native PS4 session parameters");
  const buffer=Buffer.alloc(74);
  buffer.write("PS15");
  buffer.set(ip.split(".").map(Number),4);
  buffer.writeUInt32LE(profile.height,8);
  buffer.writeUInt32LE(profile.maxFps,12);
  buffer.writeUInt32LE(profile.bitrate,16);
  record.copy(buffer,20);
  return buffer;
}

function command(tag: string, token=0, state?: NativeControllerState) {
  const b=Buffer.alloc(64);
  b[0]=tag.charCodeAt(0);
  b.writeUInt32LE(token,4);
  if (state) {
    b[1]=state.controller_id;
    b.writeUInt32LE(state.buttons,8);
    b[12]=state.l2; b[13]=state.r2;
    [state.left_x,state.left_y,state.right_x,state.right_y]
      .forEach((value,i)=>b.writeInt16LE(value,14+2*i));
    [state.gyro_x,state.gyro_y,state.gyro_z,state.accel_x,state.accel_y,state.accel_z,
      state.orient_x,state.orient_y,state.orient_z,state.orient_w]
      .forEach((value,i)=>b.writeFloatLE(value,24+4*i));
  }
  return b;
}

// A read may split either a header or a picture. Allocate each payload once.
export function readFrames(deliver: (tag:string,payload:Buffer)=>void) {
  const header=Buffer.alloc(5);
  let have=0, used=0, payload=Buffer.alloc(0);
  return (chunk:Buffer)=>{
    let offset=0;
    while(offset<chunk.length) {
      if(have<5) {
        const n=chunk.copy(header,have,offset,offset+5-have);
        offset+=n; have+=n;
        if(have<5) return;
        const size=header.readUInt32LE(1);
        const tag=String.fromCharCode(header[0]);
        const ok="CGQ".includes(tag)?size===0:"JRL".includes(tag)?size===4:
          tag==="M"?size===7:tag==="H"?size===16:tag==="A"?size>0 && size<=65536:
          tag==="V" && size>0 && size<=9*1024*1024;
        if(!ok) throw new Error("Invalid native frame");
        payload=Buffer.alloc(size);
        used=0;
      }
      const n=chunk.copy(payload,used,offset,offset+payload.length-used);
      offset+=n; used+=n;
      if(used===payload.length) {
        have=0;
        deliver(String.fromCharCode(header[0]),payload);
      }
    }
  };
}

export class NativeCoopSession {
  private child?: ChildProcessWithoutNullStreams;
  private initial: Buffer;
  private exe: string;
  private callbacks: Callbacks;
  private connected=false;
  private ended=false;
  private serial=0;
  private pending?: {token:number; report:Report; joined:boolean};
  private lastP1?: NativeControllerState;
  private timer?: ReturnType<typeof setTimeout>;
  private gaps=0;

  constructor(exe:string, ip:string, profile:Profile, record:Buffer, callbacks:Callbacks) {
    this.exe=exe;
    this.callbacks=callbacks;
    this.initial=startup(ip,profile,record);
  }

  private write(data:Buffer) {
    const input=this.child?.stdin;
    if(!this.connected || this.ended || !input?.writable) return false;
    if(input.writableLength>64*1024) { this.finish(true); return false; }
    input.write(data);
    return true;
  }

  readonly coopSeats: SecondSeatPort = {
    addPlayer: (seat,kind,report)=>{
      if(seat!==1 || kind!=="dualshock4" || this.pending) return false;
      const token=++this.serial;
      if(!this.write(command("J",token))) return false;
      this.pending={token,report,joined:false};
      return true;
    },
    removePlayer: seat=>{
      if(seat!==1 || !this.pending) return;
      const token=this.pending.token;
      this.pending=undefined;
      this.write(command("L",token));
    },
    sendController: (seat,state)=>{
      const p=this.pending;
      return seat===1 && state.controller_id===1 && !!p?.joined &&
        this.write(command("I",p.token,state));
    }
  };

  setControllerState(state:ControllerStateSnapshot) {
    this.lastP1=toNativeCoopState(0,state);
    if(this.connected) this.write(command("I",0,this.lastP1));
  }

  private receive(tag:string,b:Buffer) {
    if(this.ended) return;
    if(tag==="C") {
      if(this.connected) throw new Error("Duplicate session start");
      clearTimeout(this.timer);
      this.connected=true;
      if(this.lastP1) this.write(command("I",0,this.lastP1));
      this.callbacks.onEvent({name:"connected"});
    } else if(tag==="Q") this.finish(true);
    else if(tag==="M") {
      const seat=b[4], token=b.readUInt32LE(0);
      if(!this.connected || (seat!==0 && seat!==1)) return;
      if(seat===0 ? token!==0 : !this.pending?.joined || token!==this.pending.token) return;
      try { this.callbacks.onSeatRumble?.(seat,b[5],b[6]); }
      catch { /* Optional motor output must never interrupt a stream. */ }
    }
    else if(tag==="G") ++this.gaps;
    else if(tag==="V") {
      this.callbacks.onVideoSample({data:b,framesLost:this.gaps});
      this.gaps=0;
    } else if(tag==="H") {
      this.callbacks.onAudioHeader({channels:b.readUInt32LE(0),bits:b.readUInt32LE(4),
        rate:b.readUInt32LE(8),frameSize:b.readUInt32LE(12)});
    } else if(tag==="A") this.callbacks.onAudioFrame({data:b});
    else {
      const current=this.pending;
      if(!current || current.token!==b.readUInt32LE(0)) return;
      if(tag==="J") current.joined=true;
      else this.pending=undefined;
      current.report(tag==="J"?"joined":tag==="L"?"left":"refused");
    }
  }

  start() {
    if(this.child || this.ended) throw new Error("Session already used");
    const read=readFrames((tag,b)=>this.receive(tag,b));
    try {
      const child=this.child=spawn(this.exe,["--app-session"],{windowsHide:true});
      const fail=()=>this.finish(true);
      this.timer=setTimeout(fail,85000);
      child.on("error",fail);
      child.stdin.on("error",fail);
      child.stdout.on("error",fail);
      child.stderr.on("error",fail);
      child.stderr.resume();
      child.stdout.on("data",(chunk:Buffer)=>{
        try { read(chunk); } catch { fail(); }
      });
      child.once("close",()=>{
        this.child=undefined;
        this.initial.fill(0);
        fail();
        clearTimeout(this.timer);
      });
      child.stdin.write(this.initial,()=>{this.initial.fill(0);});
    } catch {
      this.initial.fill(0);
      this.finish(false);
      throw new Error("Native session launch failed");
    }
  }

  private finish(notify:boolean) {
    if(this.ended) return;
    this.ended=true;
    this.connected=false;
    this.pending=undefined;
    clearTimeout(this.timer);
    const child=this.child;
    if(child) {
      if(child.stdin.writable) child.stdin.end(command("Q"));
      this.timer=setTimeout(()=>{if(this.child===child) child.kill();},3000);
    } else this.initial.fill(0);
    if(notify) this.callbacks.onEvent({name:"quit"});
  }
  gotoBed(){ throw new Error("Co-op mode supports disconnect only. The console remains awake."); }
  stop(){ this.finish(false); }
  close(){ this.stop(); }
  join(){ /* Child cleanup is asynchronous. All callbacks are gated by ended. */ }
}
