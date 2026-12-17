#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const iniPath =
  "/mnt/c/Users/Asik-Surface/Documents/chiaki-ng-Default.ini";
const exportPath =
  "/mnt/c/Users/Asik-Surface/Documents/peasyo_export_1791056489433.json";

const norm = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");

function ensure(ok) {
  if (!ok) throw Error("Input validation failed");
}

function fields(value, result = []) {
  if (Array.isArray(value)) {
    for (const v of value) fields(v, result);
  } else if (value && typeof value === "object") {
    for (const [k,v] of Object.entries(value)) {
      if (v && typeof v === "object")
        fields(v, result);
      else if (typeof v === "string" || typeof v === "number")
        result.push({name:norm(k), value:String(v).trim()});
    }
  }
  return result;
}

function readIni() {
  const result = [];
  for (const line of fs.readFileSync(iniPath, "utf8").split(/\r?\n/)) {
    if (/^\s*[;#[]/.test(line)) continue;
    const i = line.indexOf("=");
    if (i < 0) continue;
    result.push({
      name:norm(line.slice(0,i)),
      value:line.slice(i+1).trim()
    });
  }
  return result;
}

function decryptPeasyo() {
  const source = fs.readFileSync("main/ipc/app.ts", "utf8");
  const m = source.match(/const TRANSFER_SECRET_KEY\s*=\s*"([^"]+)"/);
  ensure(m);

  const encoded = fs.readFileSync(exportPath, "utf8").trim();
  const data = Buffer.from(encoded, "base64");
  ensure(data.length > 32);
  ensure(data.subarray(0,8).toString("ascii") === "Salted__");

  const password = Buffer.from(m[1], "utf8");
  const salt = data.subarray(8,16);
  let prev = Buffer.alloc(0);
  let derived = Buffer.alloc(0);

  while (derived.length < 48) {
    prev = crypto.createHash("md5")
      .update(prev).update(password).update(salt).digest();
    derived = Buffer.concat([derived,prev]);
  }

  const decipher = crypto.createDecipheriv(
    "aes-256-cbc", derived.subarray(0,32),
    derived.subarray(32,48)
  );

  const plaintext = Buffer.concat([
    decipher.update(data.subarray(16)), decipher.final()
  ]);
  let parsed;
  try {
    parsed = JSON.parse(plaintext.toString("utf8"));
  } finally {
    plaintext.fill(0);
    password.fill(0);
    derived.fill(0);
  }
  ensure(Array.isArray(parsed.tokens) && Array.isArray(parsed.consoles));
  return parsed;
}

function qtBytes(value) {
  if (!value.startsWith("@ByteArray(") || !value.endsWith(")"))
    return null;
  const s = value.slice("@ByteArray(".length,-1);
  const bytes = [];
  const named = {
    a:7,b:8,f:12,n:10,r:13,t:9,v:11,
    "\\":92,'"':34,"'":39,"?":63
  };

  for (let i=0;i<s.length;) {
    if (s[i] !== "\\") {
      const n = s.charCodeAt(i++);
      if (n>255) return null;
      bytes.push(n);
      continue;
    }
    i++;
    if (i>=s.length) return null;
    const c=s[i++];
    if (c==="x") {
      let hex="";
      while (i<s.length && /[0-9a-f]/i.test(s[i]))
        hex+=s[i++];
      if (!hex) return null;
      bytes.push(parseInt(hex,16)&255);
    } else if (/[0-7]/.test(c)) {
      let oct=c;
      while (i<s.length && /[0-7]/.test(s[i]))
        oct+=s[i++];
      bytes.push(parseInt(oct,8)&255);
    } else if (Object.hasOwn(named,c)) {
      bytes.push(named[c]);
    }
    // Other Qt-escaped characters are skipped, as in V11.10.
  }
  return Buffer.from(bytes);
}

function b64(value) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) ||
      value.length%4!==0) return null;
  const b=Buffer.from(value,"base64");
  return b.toString("base64")===value ? b : null;
}

function pick(records,type) {
  return records.filter(({name}) => {
    if (type==="reg")
      return name.includes("registkey") ||
             name.includes("registrationkey");
    if (type==="rp")
      return !name.includes("regist") &&
        (name.endsWith("rpkey") ||
         name.endsWith("remoteplaykey") ||
         name==="morning");
    if (type==="account")
      return name.includes("accountid") || name.includes("encodedid");
    if (type==="mac")
      return ["macaddress","hostmac","servermac",
              "hardwareid","hostid"].some(x=>name.includes(x));
    if (type==="keytype")
      return name.includes("keytype");
    return false;
  }).map(x=>x.value);
}

function accountValues(values) {
  const out=new Set();
  for (const original of values) {
    const s=original.replace(/^"|"$/g,"");
    if (/^[0-9]{1,20}$/.test(s)) {
      const n=BigInt(s);
      if (n>0n && n<=0xffffffffffffffffn) out.add(n.toString());
    }
    for (const b of [b64(s),qtBytes(s)]) {
      if (b?.length===8) {
        const n=b.readBigUInt64LE();
        if (n>0n) out.add(n.toString());
      }
    }
  }
  return out;
}

function macValues(values) {
  const out=new Set();
  for (const original of values) {
    const s=original.replace(/^"|"$/g,"").replace(/[:.-]/g,"");
    if (/^[0-9a-f]{12}$/i.test(s) && !/^0+$/.test(s))
      out.add(s.toLowerCase());
    for (const b of [qtBytes(original),b64(original)]) {
      if (b?.length===6 && b.some(x=>x!==0))
        out.add(b.toString("hex"));
    }
  }
  return out;
}

function oneIntersection(a,b) {
  const both=[...a].filter(x=>b.has(x));
  ensure(both.length===1);
  return both[0];
}

function matchingKey(a,b,type) {
  const q=pick(a,type).map(qtBytes).filter(x=>x?.length===16);
  const p=pick(b,type).map(b64).filter(x=>x?.length===16);
  ensure(q.length===1 && p.length===1);
  ensure(q[0].equals(p[0]));
  const key=Buffer.from(p[0]);
  q[0].fill(0);
  p[0].fill(0);
  return key;
}

function realRecord() {
  const chiaki=readIni();
  const data=decryptPeasyo();
  const peasyo=fields(data);

  const account=BigInt(oneIntersection(
    accountValues(pick(chiaki,"account")),
    accountValues(pick(fields(data.tokens),"account"))
  ));
  const mac=oneIntersection(
    macValues(pick(chiaki,"mac")),
    macValues(pick(fields(data.consoles),"mac"))
  );
  const types=new Set(pick(chiaki,"keytype").filter(x=>/^\d+$/.test(x)));
  ensure(types.size===1);
  const keyType=BigInt([...types][0]);
  ensure(keyType<=0xffffffffn);

  const registration=matchingKey(chiaki,peasyo,"reg");
  const remote=matchingKey(chiaki,peasyo,"rp");

  const record=Buffer.alloc(54);
  record.write("P4R1",0,"ascii");
  record.writeBigUInt64LE(account,4);
  Buffer.from(mac,"hex").copy(record,12);
  record.writeUInt32LE(Number(keyType),18);
  registration.copy(record,22);
  remote.copy(record,38);
  registration.fill(0);
  remote.fill(0);
  return record;
}

function syntheticRecord() {
  const record=Buffer.alloc(54);
  record.write("P4R1",0,"ascii");
  record.writeBigUInt64LE(41n,4);
  record[12]=2; record[17]=1; record[18]=1;
  for (let i=0;i<16;i++) {
    record[22+i]=i+1;
    record[38+i]=i+17;
  }
  return record;
}

function run(exe,args,input) {
  const child=spawnSync(exe,args,{
    input,
    encoding:"utf8",
    timeout:30000,
    maxBuffer:65536,
    windowsHide:true
  });
  ensure(!child.error && child.status===0);
  ensure(child.stdout.includes("V11_NATIVE_REGISTRATION_PASS"));
  ensure(child.stdout.includes("PAIRING=RECOGNIZED"));
  ensure(child.stdout.includes("LIVE_CONNECTION=NOT_ATTEMPTED"));
  return child.stdout;
}

function main() {
  const mode=process.argv[2];
  const exe=process.argv[3];
  ensure(["--synthetic","--real"].includes(mode));
  ensure(exe && fs.existsSync(exe));

  const self=run(exe,["--self-test"]);
  ensure(self.includes("INPUT_MODE=SYNTHETIC"));

  let record;
  try {
    record=mode==="--real" ? realRecord() : syntheticRecord();
    const result=run(exe,["--stdin"],record);
    ensure(result.includes("INPUT_MODE=LOCAL_STDIN"));

    console.log("V11_LOCAL_NATIVE_BRIDGE_PASS");
    console.log("REGISTRATION_SOURCE_VALIDATED="+
      (mode==="--real"?"REAL_LOCAL_EXPORTS":"SYNTHETIC"));
    console.log("ACCOUNT=RECOGNIZED");
    console.log("CONSOLE=RECOGNIZED");
    console.log("PAIRING=RECOGNIZED");
    console.log("CREDENTIAL_VALUES_PRINTED=NO");
    console.log("CREDENTIAL_FILE_CREATED=NO");
    console.log("LIVE_CONNECTION=NOT_ATTEMPTED");
  } finally {
    if (record) record.fill(0);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (_) {
    console.error("V11_LOCAL_NATIVE_BRIDGE_FAILED");
    console.error("ERROR_DETAILS=SUPPRESSED");
    process.exitCode=1;
  }
}

module.exports = {
  realRecord,
  syntheticRecord,
  decryptPeasyo
};
