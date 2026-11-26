// Caller-side only. Run in an isolated Node 24+ environment with reviewed source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { baseline, entryPath, consumerPath } from "./workflow.mjs";

function blob(bytes) {
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
}

export async function runPilot(directory) {
  const [entry, consumer] = await Promise.all([entryPath, consumerPath].map(path => readFile(join(directory, path))));
  if (blob(await readFile(new URL(import.meta.url))) !== baseline.check || blob(entry) !== baseline.entry || blob(consumer) !== baseline.consumer) {
    return { status: "unverified", reason: "context_changed" };
  }
  const temp = await mkdtemp(join(tmpdir(), "registration-check-"));
  try {
    const path = join(temp, "entry.mts");
    await writeFile(path, entry);
    const { formatRegistrationWindow } = await import(pathToFileURL(path));
    const legacy = { registrationWindow: "秋季报名" };
    const dated = { ...legacy, registrationStartAt: "2030-01-10T09:30:00Z" };
    function check(format) {
      assert.equal(format(legacy), legacy.registrationWindow);
      assert.equal(format({}), "待定");
      const display = format(dated);
      assert.match(display, /2030/);
      assert.match(display, /至 待定$/);
    }
    let positive = "passed";
    try { check(formatRegistrationWindow); }
    catch (error) { if (!(error instanceof assert.AssertionError)) throw error; positive = "failed"; }
    // Deliberate consumer deviation: always prefer the old label when present.
    let negative = "accepted";
    try { check(row => row.registrationWindow ?? formatRegistrationWindow(row)); }
    catch (error) { if (!(error instanceof assert.AssertionError)) throw error; negative = "rejected"; }
    return { target: baseline, operation: "registration-window/v1", positive, negative };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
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
