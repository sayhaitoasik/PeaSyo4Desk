"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {createHash}=require("node:crypto");
const {spawnSync}=require("node:child_process");
const assert=require("node:assert/strict");
const app=path.resolve("dist/win-unpacked");
const resources=path.join(app,"resources");
const unpacked=path.join(resources,"app.asar.unpacked");
const companion=path.join(resources,"coop-v15");
const addon="node_modules/peasyo-sdl-lib/sdl.node-v0.11.13-win32-x64";
const source=path.resolve("host-input");
const exe="PeaSyoCoopHost.exe";
function file(p) {
  const stat=fs.lstatSync(p);
  assert(stat.isFile() && stat.size>0,"Missing or empty file "+path.basename(p));
  return p;
}
function digest(p) {
  return createHash("sha256").update(fs.readFileSync(file(p))).digest("hex");
}
function desktop(compare) {
  file(path.join(app,"PeaSyo4Desk.exe"));
  file(path.join(resources,"app.asar"));
  for(const name of ["sdl.node","SDL2.dll"]) {
    const target=file(path.join(unpacked,addon,name));
    if(compare) assert.equal(digest(target),digest(path.join(addon,name)),"SDL package mismatch");
  }
  file(path.join(unpacked,"peasyo-lib/native/1.0.10/peasyo-lib.win32-x64-msvc.node"));
  file(path.join(resources,"ffmpeg-installer/win32-x64/ffmpeg.exe"));
  console.log("V15_DESKTOP_LAYOUT_PASS");
}
function bundle() {
  const files=fs.readdirSync("app",{recursive:true}).filter(x=>x.endsWith(".js"));
  file("app/background.js");
  const required=new Set(["onSeatRumble","COOP_BACKEND=NATIVE_PS4","PeaSyoCoopHost.exe","--app-session","coop-v15"]);
  for(const name of files){
    const data=fs.readFileSync(path.join("app",name));
    for(const marker of required) if(data.includes(marker)) required.delete(marker);
    if(!required.size) break;
  }
  assert.equal(required.size,0,"Missing co-op code in Electron output");
  console.log("V15_APP_BUNDLE_PASS");
}
function assemble() {
  desktop(false);
  const files=fs.readdirSync(source).filter(n=>/\.dll$/i.test(n));
  for(const name of ["SDL2.dll","libcrypto-3-x64.dll","libssl-3-x64.dll","libcurl.dll","libz.dll"])
    assert(files.some(f=>f.toLowerCase()===name.toLowerCase()),"Missing "+name);
  fs.mkdirSync(companion);
  for(const name of [...files,"v11_live_session_probe.exe"]){
    const from=file(path.join(source,name));
    const to=path.join(companion,name.endsWith(".exe")?exe:name);
    fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
    assert.equal(digest(from),digest(to));
  }
  const run=spawnSync(path.join(companion,exe),["--self-test"],{
    cwd:companion,encoding:"utf8",timeout:30000,windowsHide:true
  });
  assert.equal(run.status,0,"Packaged host self-test failed");
  const lines=run.stdout.split(/\r?\n/);
  for(const marker of ["V16_RUMBLE_HOST_PASS","V15_APP_HOST_SELF_TEST_PASS","V11_MEDIA_STATS_SELF_TEST_PASS",
    "LIVE_CONNECTION=NOT_ATTEMPTED","POWER_COMMANDS=NONE"]) assert(lines.includes(marker),marker);
  console.log("V15_PACKAGED_HOST_PASS");
  console.log("V15_PORTABLE_READY");
}
switch(process.argv[2]){
  case "--bundle":bundle();break;
  case "--desktop":desktop(true);break;
  case "--assemble":assemble();break;
  default:throw Error("Expected --bundle, --desktop or --assemble");
}
