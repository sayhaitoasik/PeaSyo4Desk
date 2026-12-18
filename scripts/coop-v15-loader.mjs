import {createRequire,registerHooks} from "node:module";
import {readFileSync} from "node:fs";
const ts=createRequire(import.meta.url)("typescript");
const root=new URL("../main/",import.meta.url).href;
registerHooks({
  resolve(id,ctx,next) {
    if(ctx.parentURL?.startsWith(root) && id.startsWith(".") && !id.endsWith(".ts"))
      return next(id+".ts",ctx);
    return next(id,ctx);
  },
  load(url,ctx,next){
    if(!url.startsWith(root) || !url.endsWith(".ts")) return next(url,ctx);
    return {format:"module",shortCircuit:true,source:ts.transpileModule(
      readFileSync(new URL(url),"utf8"),
      {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}
    ).outputText};
  }
});
