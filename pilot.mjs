// Caller-side only. Run in an isolated Node 24+ environment with reviewed source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { advance, baseline, commitment, operation, entryPath, consumerPath } from "./workflow.mjs";

function blob(bytes) {
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
}

export async function runPilot(directory) {
  const [entry, consumer] = await Promise.all([entryPath, consumerPath].map(path => readFile(join(directory, path))));
  if (blob(await readFile(new URL(import.meta.url))) !== baseline.check || blob(entry) !== baseline.entry || blob(consumer) !== baseline.consumer) {
    return { status: "unverified", reason: "context_changed" };
  }
  const require = createRequire(join(resolve(directory), "package.json"));
  for (const [name, version] of Object.entries({typescript:"5.9.3",react:"19.3.1","react-dom":"19.3.1"})) {
    if (require(name + "/package.json").version !== version) throw Error("Unreviewed test dependency");
  }
  const ts = require("typescript");
  const React = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const shell = ({children}) => React.createElement("div",null,children);
  const decoration = () => null;
  const allowed = new Map([
    ["react/jsx-runtime", require("react/jsx-runtime")],
    ["next/link", {default:shell}], ["@/components/ui/button",{Button:shell}],
    ["@/components/ui/card",Object.fromEntries(["Card","CardContent","CardFooter","CardHeader","CardTitle"].map(k=>[k,shell]))],
    ["lucide-react",Object.fromEntries(["ArrowUpRight","CalendarRange","ExternalLink","Users"].map(k=>[k,decoration]))],
    ["./competition-recognition-badge",{CompetitionRecognitionBadge:decoration}],
    ["./competition-status-badge",{CompetitionStatusBadge:decoration}]
  ]);
  function compile(source, fileName) {
    const {outputText} = ts.transpileModule(source,{fileName,compilerOptions:{
      target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
    }});
    const exports = {};
    const compiled = compileFunction(outputText,["exports","require"],{filename:fileName});
    compiled(exports, name => {
      if (!allowed.has(name)) throw Error("Unreviewed consumer import");
      return allowed.get(name);
    });
    return exports;
  }
  allowed.set("@/lib/competition-date",compile(entry.toString(),"entry.ts"));
  const original = consumer.toString();
  function check(source) {
    const {CompetitionCard} = compile(source,"card.tsx");
    function value(fields) {
      const competition = {id:"demo", title:"练习赛", ctaType:"internal_only", ...fields};
      const html = renderToStaticMarkup(React.createElement(CompetitionCard,{competition}));
      const matches = [...html.matchAll(/<p[^>]*>报名时间<\/p><p>([^<]*)<\/p>/g)];
      assert.equal(matches.length,1);
      return matches[0][1];
    }
    assert.equal(value({registrationWindow:"秋季报名"}),"秋季报名");
    assert.equal(value({}),"待定");
    const display = value({registrationWindow:"秋季报名",registrationStartAt:"2030-01-10T09:30:00Z"});
    assert.match(display,/2030/);
    assert.match(display,/至 待定$/);
  }
  // A controlled business change in this disposable consumer only.
  const changed = original.replace("{formatRegistrationWindow(competition)}",
    "{competition.registrationWindow ?? formatRegistrationWindow(competition)}");
  assert.notEqual(changed,original);
  let positive = "passed";
  try { check(original); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; positive="failed"; }
  let negative = "accepted";
  try { check(changed); } catch (e) { if (!(e instanceof assert.AssertionError)) throw e; negative="rejected"; }
  const evidence = {target:baseline,operation,positive,negative};
  const changedTarget = {...baseline,consumer:blob(Buffer.from(changed))};
  const reused = advance({target:changedTarget,commitment,operation,evidence});
  assert.equal(reused.status,"unverified");
  return evidence;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runPilot(process.argv[2] ?? ".");
    console.log(JSON.stringify(result));
    if (result.status === "unverified") process.exitCode = 2;
    else if (result.positive !== "passed" || result.negative !== "rejected") process.exitCode = 1;
  } catch (error) {
    console.error(error.name === "AssertionError" ? "contract assertion failed" : "execution unavailable");
    process.exitCode = 1;
  }
}
