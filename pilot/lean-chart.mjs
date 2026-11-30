// Runs only inside the disposable VM, under the supervisor's unprivileged user.
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {parseFacts} from "../pstack/skills/statechart/scripts/lean/frontends/facts.ts";
import {compileLean} from "../pstack/skills/statechart/scripts/lean/pipeline.ts";

const [theorem,tactics] = process.argv.slice(2);
const scratch=mkdtempSync(join(tmpdir(),"governance-lean-chart-"));
try {
  const setup=join(scratch,"setup.json"),output=join(scratch,"facts.ndjson");
  writeFileSync(setup,JSON.stringify({name:"Main",isModule:false,importArts:{},dynlibs:[],plugins:[],options:{}}));
  execFileSync("/opt/lean-chart/bin/lean",["--memory=768","--threads=1","--timeout=2000000","--run",
    fileURLToPath(new URL("../pstack/skills/statechart/scripts/lean/Extract.lean",import.meta.url)),
    setup,output,"Main.lean",theorem],{cwd:"/vercel/sandbox",env:process.env,maxBuffer:65536});
  const facts=parseFacts(readFileSync(output,"utf8"));
  const compiled=compileLean(facts,{tactics:tactics==="--tactics"});
  process.stdout.write(JSON.stringify({target:facts.target,lean:facts.lean,exitCode:compiled.exit,
    artifacts:Object.fromEntries(compiled.files)}));
  process.exitCode=compiled.exit;
} catch(error) {
  process.stderr.write(String(error.stderr??error.message??"Chart extraction failed").slice(0,8192));
  process.exitCode=2;
} finally {
  rmSync(scratch,{recursive:true,force:true});
}
