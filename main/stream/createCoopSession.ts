import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { isIPv4 } from "node:net";
import path from "node:path";
import { NativeCoopSession } from "./nativeCoopSession";

function decode(value: unknown, size: number) {
  if(typeof value!=="string") return;
  const text=value.trim();
  if(text.length===size*2 && /^[0-9a-f]+$/i.test(text)) return Buffer.from(text,"hex");
  const data=Buffer.from(text,"base64");
  if(data.length===size && data.toString("base64")===text) return data;
  data.fill(0);
}

function decodeAccount(value: unknown) {
  // Accept canonical Base64 or a lossless decimal account ID. A numeric
  // account string is decimal, never a guess at raw hex byte order.
  if(typeof value!=="string") return;
  const text=value.trim();
  if(/^[0-9]{1,20}$/.test(text)) {
    const id=BigInt(text);
    if(id===0n || id>0xffffffffffffffffn) return;
    const account=Buffer.alloc(8);
    account.writeBigUInt64LE(id);
    return account;
  }
  return decode(text,8);
}

// Only the type number is cached. Bind it to one exact registration,
// excluding the four type bytes so a missing type can be looked up.
export function typeFile(root:string, record:Buffer) {
  const id=createHash("sha256").update(record.subarray(0,18))
    .update(record.subarray(22)).digest("hex");
  return path.join(root,"PeaSyo-Coop","v15-types",id+".bin");
}

// Use the selected console and signed-in account only. Never scan other records.
export function registration(options:any, consoleInfo:any, localRoot?:string) {
  const account=decodeAccount(options.psnAccountId);
  const mac=decode(String(consoleInfo?.serverMac ?? "").replace(/[:-]/g,""),6);
  const rawType=consoleInfo?.rpKeyType;
  const type=typeof rawType==="string" && /^[0-9]{1,10}$/.test(rawType)
    ? Number(rawType) : rawType;
  const reg=decode(options.registKey,16) ?? decode(consoleInfo?.rpRegistKeyRaw,16);
  const rp=decode(options.morning,16);
  try {
    const missing=rawType===undefined && options.ps5===false &&
      consoleInfo?.isPs5!==true && !!localRoot && path.isAbsolute(localRoot);
    if(!account?.some(Boolean) || !mac?.some(Boolean) ||
       (!missing && (!Number.isInteger(type) || type<0 || type>0xffffffff)) ||
       !reg?.some(Boolean) || !rp?.some(Boolean)) return;
    const record=Buffer.alloc(54);
    record.write("P4R1");
    account.copy(record,4); mac.copy(record,12);
    reg.copy(record,22); rp.copy(record,38);
    if(missing) {
      try {
        const saved=readFileSync(typeFile(localRoot!,record));
        if(saved.length!==4) throw Error();
        saved.copy(record,18);
      } catch {
        record.fill(0);
        return;
      }
    } else record.writeUInt32LE(type,18);
    return record;
  } finally { account?.fill(0); mac?.fill(0); reg?.fill(0); rp?.fill(0); }
}

export function eligible(options:any, autoRemote:boolean, kernel:string, input?:string) {
  const p=options.videoProfile;
  return !autoRemote && !options.autoRemote && options.ps5===false &&
    kernel==="node" && input==="h264" && [720,1080].includes(p?.height) &&
    [30,60].includes(p?.maxFps) && Number.isInteger(p?.bitrate) &&
    p.bitrate>=1000 && p.bitrate<=30000;
}

export async function createCoopSession(options:any, consoleInfo:any, autoRemote:boolean,
  kernel:string, input:string | undefined, callbacks:ConstructorParameters<typeof NativeCoopSession>[4],
  log:(message:string)=>void) {
  if(process.platform!=="win32" || !process.resourcesPath) return;
  // Only the separate portable co-op package ships this companion.
  const exe=path.join(process.resourcesPath,"coop-v15","PeaSyoCoopHost.exe");
  if(!existsSync(exe)) return;
  if(!eligible(options,autoRemote,kernel,input)) {
    log("COOP_BACKEND=ORIGINAL_PROFILE_OR_ROUTE");
    return;
  }
  const record=registration(options,consoleInfo,process.env.LOCALAPPDATA);
  if(!record) {
    log("COOP_BACKEND=ORIGINAL_REGISTRATION_FORMAT");
    return;
  }
  try {
    const host=options.host;
    const ip=isIPv4(host)?host:(await lookup(host,{family:4})).address;
    const session=new NativeCoopSession(exe,ip,options.videoProfile,record,callbacks);
    log("COOP_BACKEND=NATIVE_PS4");
    return session;
  } catch {
    log("COOP_BACKEND=ORIGINAL_PREPARATION");
    return;
  } finally { record.fill(0); }
}
