import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
const ts=createRequire(import.meta.url)("typescript");

// Exercise the actual functions in each session module without importing Electron.
// Only queue endpoints, decoder writes and runtime session globals are substituted.
function playback(path,web) {
  const src=readFileSync(new URL("../main/stream/"+path+".ts",import.meta.url),"utf8");
  function take(name) {
    const start=src.indexOf("const "+name+" = ");
    const end=src.indexOf(name==="OGG_CRC_TABLE"?"\n})();":"\n};",start);
    assert.ok(start>=0 && end>start,name);
    return src.slice(start,src.indexOf(";",end)+1);
  }
  const names=["OGG_CRC_TABLE","oggCrc","buildOpusHeadPacket","buildOpusTagsPacket",
    "writeOggPage","dispatchAudioFrame","inspectVideoSample","dispatchVideoSample"];
  if(web) names.push("buildEncodedVideoSamplePacket","dispatchEncodedVideoSample");
  const source=names.map(take).join("\n")+"\n({dispatchVideoSample,dispatchAudioFrame,writeOggPage,buildOpusHeadPacket,buildOpusTagsPacket,inspectVideoSample"+(web?",buildEncodedVideoSamplePacket":"")+"})";
  const code=ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
  const pages=[],packets=[],raw=[];
  const ctx={Buffer,queuedVideoSampleIdNext:0,streamVideoConfig:{inputFormat:"h264"},
    cachedVideoConfigSample:null,waitingForVideoSyncFrame:false,
    streamDebugCounters:{cachedVideoConfigSampleCount:0},streamDebugLog(){},
    isCompressedVideoTransportActive:()=>web,ffmpegInput:{writable:true},
    enqueueVideoSample:s=>raw.push(s.data),pendingVideoSamples:[],pendingVideoSampleBytes:0,
    shouldResyncVideoDecoderOnBacklog:()=>false,trimPendingEncodedVideoSampleQueue(){},
    flushPendingEncodedVideoSample(){},enqueuePendingEncodedVideoSample:s=>packets.push(s),
    audioDecoderInput:{},audioHeaderInfo:{},oggSerial:123,oggSeq:0,oggGranule:0n,
    writeAudioInput:b=>{pages.push(b);return true;}};
  const api=runInNewContext(code,ctx,{timeout:2000});
  return {api,ctx,pages,packets,raw};
}

function decode(format,input,args) {
  const r=spawnSync("ffmpeg",["-nostdin","-hide_banner","-loglevel","error","-xerror",
    "-f",format,"-i","pipe:0",...args,"pipe:1"],{input,timeout:10000});
  if(r.error?.code==="ENOENT") return null;
  assert.equal(r.status,0,"FFmpeg decode failed: "+format);
  return r.stdout;
}

export function verifyPlayback(video,audio,h) {
  let decoded=true;
  for(const name of ["session","webcodecSession"]) {
    const web=name==="webcodecSession";
    const {api,ctx,pages,packets,raw}=playback(name,web);
    const [config,picture]=video;
    const c=api.inspectVideoSample(config),v=api.inspectVideoSample(picture);
    assert.ok(c.hasConfig && !c.hasSlice && v.hasSlice && v.isSyncFrame && !v.hasConfig);
    for(const chunk of video) api.dispatchVideoSample(chunk);
    let annexB;
    if(web) {
      assert.equal(packets.length,1);
      const encoded=api.buildEncodedVideoSamplePacket(packets[0]);
      assert.equal(encoded[0]&1,1);
      annexB=encoded.subarray(5);
    } else annexB=Buffer.concat(raw);
    assert.deepEqual(annexB,Buffer.concat(video));
    ctx.audioHeaderInfo=h;
    ctx.audioFrameSamples=h.frameSize;
    api.writeOggPage(api.buildOpusHeadPacket(h.channels,h.rate),2,0n);
    api.writeOggPage(api.buildOpusTagsPacket(),0,0n);
    for(let i=0;i<audio.length;i+=80) api.dispatchAudioFrame(audio.subarray(i,i+80));
    assert.equal(pages.length,6);
    assert.equal(pages.at(-1).readBigUInt64LE(6),1920n);
    const frame=decode("h264",annexB,["-frames:v","1","-pix_fmt","rgb24","-f","rawvideo"]);
    const pcm=decode("ogg",Buffer.concat(pages),["-f","s16le"]);
    if(frame && pcm) {
      assert.ok(frame.length===64*48*3 && frame[2]>200 && frame[0]<20);
      assert.ok(pcm.length===1920*2*2 && pcm.some(b=>b!==0));
    } else decoded=false;
    console.log((web?"WEBCODECS_PACKET":"FFMPEG_PACKET")+"_AND_OPUS=PASS");
  }
  console.log("FFMPEG_DECODE="+(decoded?"PASS":"SKIPPED_FFMPEG_UNAVAILABLE"));
}
