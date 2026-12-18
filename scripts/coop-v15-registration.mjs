import "./coop-v15-loader.mjs";
import {createRequire} from "node:module";
import {mkdirSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import assert from "node:assert/strict";
const {registration,typeFile}=await import("../main/stream/createCoopSession.ts");
const bridge=createRequire(import.meta.url)("./coop-v11-local-native-bridge.js");
const result=(name,value)=>console.log(name+"="+(value?"YES":"NO"));
const root="/mnt/c/Users/Asik-Surface/AppData/Local";

function equalRecord(options,entry,dir,reference) {
  const candidate=registration(options,entry,dir);
  try { return candidate?.equals(reference)===true; }
  finally { candidate?.fill(0); }
}

function check(data,reference,dir,prepare,report=result) {
  const defaults=data.tokens.filter(t=>t?.is_default===true);
  const account=defaults.length===1?defaults[0]:data.tokens.length===1?data.tokens[0]:undefined;
  const id=String(account?.userInfo?.account_id || account?.account_id || "").trim();
  report("DEFAULT_ACCOUNT_AVAILABLE",!!id);
  if(!id || reference.length!==54 || reference.toString("ascii",0,4)!=="P4R1") return false;
  const matches=[];
  for(const entry of data.consoles) {
    if(!entry || entry.isPs5===true) continue;
    const options={ps5:false,psnAccountId:id,registKey:entry.rpRegistKey||entry.registKey,
      morning:entry.rpKey||entry.morning};
    if(!options.registKey || !options.morning) continue;
    const missing=entry.rpKeyType===undefined;
    // Use V14 only for this comparison. Never override an explicit type.
    const probe=missing?{...entry,rpKeyType:reference.readUInt32LE(18)}:entry;
    if(equalRecord(options,probe,undefined,reference)) matches.push({entry,options,missing});
  }
  report("UNIQUE_REFERENCE_MATCH",matches.length===1);
  if(matches.length!==1) return false;
  const [{entry,options,missing}]=matches;
  report("KEY_TYPE_PRESENT",!missing);
  if(missing && prepare) {
    const file=typeFile(dir,reference);
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    try {
      writeFileSync(file,reference.subarray(18,22),{flag:"wx",mode:0o600});
      report("TYPE_METADATA_CREATED",true);
    } catch(error) {
      if(error.code!=="EEXIST") throw error;
      report("TYPE_METADATA_CREATED",false);
    }
  }
  // Rebuild using the unmodified export through the same lookup as the app.
  const ok=equalRecord(options,entry,dir,reference);
  report("APP_RECORD_MATCH",ok);
  return ok;
}

function synthetic(reference) {
  const dir=mkdtempSync(join(tmpdir(),"coop15-"));
  try {
    const pad={serverMac:"02:00:00:00:00:01",
      rpRegistKey:reference.toString("base64",22,38),rpKey:reference.toString("base64",38)};
    const data={tokens:[{account_id:"41",is_default:true}],consoles:[pad]};
    const test=(consoles,prepare=true)=>check({...data,consoles},reference,dir,prepare,()=>{});
    assert(test([{...pad,rpKeyType:1}]));
    assert(!test([pad],false));
    assert(!test([pad,pad]));
    assert(!test([{...pad,rpKeyType:2}]));
    assert(!test([{...pad,rpKeyType:""}]));
    assert(!test([{...pad,rpKey:pad.rpRegistKey}]));
    assert(!test([pad],false));
    assert(test([pad]) && test([pad]) && test([pad],false));
    const o={ps5:false,psnAccountId:"41",registKey:pad.rpRegistKey,morning:pad.rpKey};
    for(const changes of [{ps5:true},{psnAccountId:"42"},{morning:o.registKey},{registKey:o.morning}])
      assert.equal(registration({...o,...changes},pad,dir),undefined);
    for(const changes of [{serverMac:"020000000002"},{rpKeyType:null},{rpKeyType:""}])
      assert.equal(registration(o,{...pad,...changes},dir),undefined);
    writeFileSync(typeFile(dir,reference),Buffer.alloc(3));
    assert(!test([pad]));
    console.log("TYPE_LOOKUP_ISOLATION=PASS");
    return true;
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

let reference;
try {
  const mode=process.argv[2];
  if(!["--synthetic","--local","--prepare"].includes(mode)) throw Error();
  const fake=mode==="--synthetic";
  reference=fake?bridge.syntheticRecord():bridge.realRecord();
  const ok=fake?synthetic(reference):check(bridge.decryptPeasyo(),reference,root,mode==="--prepare");
  result(fake?"SYNTHETIC_MATCH":"V14_V15_REGISTRATION_MATCH",ok);
  if(!ok) process.exitCode=2;
} catch {
  console.error("REGISTRATION_CHECK=INPUT_OR_METADATA_ERROR");
  process.exitCode=1;
} finally {
  reference?.fill(0);
  console.log("CREDENTIAL_VALUES_PRINTED=NO");
  console.log("PS4_CONNECTION=NOT_ATTEMPTED");
}
