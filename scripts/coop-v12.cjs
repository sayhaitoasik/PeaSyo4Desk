'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const net = require('node:net');
const dns = require('node:dns').promises;
function check(ok, label) { if (!ok) throw new Error(label); }
function options(args) {
  const [version='12', mode='offline', host='', duration=mode==='connection'?'2':'10',
    height='720',fps='30',kbps='6000'] = args;
  check(args.length<=7 && ['12','11.18'].includes(version),'VERSION_OR_ARGUMENTS');
  check(['offline','connection','media','p1','p2'].includes(mode),'MODE');
  check([duration,height,fps,kbps].every(x=>/^\d{1,5}$/.test(x)) &&
    +duration>=2 && +duration<=60 && ['720','1080'].includes(height) &&
    ['30','60'].includes(fps) && +kbps>=1000 && +kbps<=30000,'PROFILE');
  check(version==='12'||(args.length<=3 && ['offline','media'].includes(mode)),'V11_FIXED_PROFILE');
  check(mode==='offline'?args.length<=2:host.length>0,'HOST_OR_OFFLINE_ARGUMENTS');
  return {version,mode,host,duration,height,fps,kbps};
}
function filtered(s) {
  const number=/^(PLAYING_OBSERVATION_MS|VIDEO_PAYLOAD_UNITS|VIDEO_PAYLOAD_BYTES|AUDIO_PAYLOAD_UNITS|AUDIO_PAYLOAD_BYTES|STREAM_DESCRIPTIONS|VIDEO_GAPS|VIDEO_PROFILE_HEADERS|AUDIO_FORMAT_CHANGES|AUDIO_LOCK_MISSES|AUDIO_PACKET_LIMIT|AUDIO_BYTE_LIMIT|BRIDGE_(VIDEO|AUDIO)_(ACCEPTED|DROPS)|P2_REFUSALS)=\d+$/;
  const marker=/^(V11_LIVE_PROBE_(START|COMPLETE|FAILED|SELF_TEST_PASS)|V11_MEDIA_STATS_SELF_TEST_PASS|V12_HOST_SELF_TEST_PASS|LIVE_CONNECTION=NOT_ATTEMPTED|POWER_POLICY=DISCONNECT_ONLY|P2_JOIN=(ENABLED|DISABLED|NOT_ATTEMPTED)|SESSION_START=(ACCEPTED|REFUSED)|SESSION_STATE=(CONNECTING|PLAYING|LEAVING|ENDED)|(PLAYING_REACHED|MEDIA_PAYLOADS_RECEIVED|P1_NEUTRAL_ACCEPTED|P2_REQUEST_ACCEPTED|P2_JOIN_CONFIRMED|P2_REMOVE_REQUESTED)=(YES|NO)|SESSION_CLEANUP=COMPLETE|POWER_COMMANDS=NONE)$/;
  return s.split(/\r?\n/).filter(x=>number.test(x)||marker.test(x));
}
function run(exe,args,input) {
  const r=spawnSync(exe,args,{cwd:path.dirname(exe),input,timeout:150000,
    maxBuffer:1048576,encoding:'utf8',windowsHide:true});
  const lines=filtered((r.stdout||'')+'\n'+(r.stderr||''));
  for(const line of lines) console.log(line);
  console.log('PROBE_EXIT_CODE='+r.status);
  check(!r.error && r.status===0,'PROCESS_OR_PROBE');
  return lines;
}
async function main(args) {
  process.chdir(path.resolve(__dirname,'..'));
  const o=options(args);
  const base='/mnt/c/Users/Asik-Surface/Documents/PeaSyo-Coop-Test';
  const exe=path.join(base,'V'+o.version,'v11_live_session_probe.exe');
  check(fs.existsSync(exe),'EXE_MISSING');
  const self=run(exe,['--self-test']);
  check(self.includes('V11_MEDIA_STATS_SELF_TEST_PASS') &&
    self.includes('V11_LIVE_PROBE_SELF_TEST_PASS') &&
    self.includes('LIVE_CONNECTION=NOT_ATTEMPTED') &&
    self.includes('V12_HOST_SELF_TEST_PASS')===(o.version==='12'),'WRONG_BUILD');
  if(o.mode==='offline') return;
  const ip=net.isIPv4(o.host)?o.host:(await dns.lookup(o.host,{family:4})).address;
  check(net.isIPv4(ip),'IPV4');
  const command=o.version==='12'?['--test-live',ip,o.mode,o.duration,o.height,o.fps,o.kbps]:['--live',ip];
  const record=require('./coop-v11-local-native-bridge.js').realRecord();
  try {
    check(Buffer.isBuffer(record)&&record.length===54,'RECORD');
    console.log('LIVE_TEST='+o.mode);
    const lines=run(exe,command,record);
    check(lines.includes('PLAYING_REACHED=YES') && lines.includes('SESSION_CLEANUP=COMPLETE'),'SESSION');
    if(o.version==='12') {
      const counts=Object.fromEntries(lines.filter(x=>x.includes('=')).map(x=>x.split('=')));
      check(+counts.AUDIO_LOCK_MISSES + +counts.AUDIO_PACKET_LIMIT +
        +counts.AUDIO_BYTE_LIMIT === +counts.BRIDGE_AUDIO_DROPS,'DROP_ACCOUNTING');
    }
    if(o.mode==='media') check(lines.includes('MEDIA_PAYLOADS_RECEIVED=YES'),'MISSING_MEDIA');
    if(o.mode==='p1') check(lines.includes('P1_NEUTRAL_ACCEPTED=YES'),'INPUT');
    if(o.mode==='p2') check(lines.includes('P2_JOIN_CONFIRMED=YES'),'JOIN');
  } finally {record.fill(0);}
}
module.exports={options,filtered,main};
if(require.main===module) main(process.argv.slice(2)).catch(e=>{
  console.error('TEST_FAILED='+(/^[A-Z0-9_]{2,40}$/.test(e.message)?e.message:'LOCAL_INPUT_OR_DNS'));
  process.exitCode=1;
});
