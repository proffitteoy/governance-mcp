// In-process TypeScript loader for the socket-free pilot. Run the complete
// reviewed test module with the checkout's locked compiler and dependencies.
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const root = process.cwd();
const fromCheckout = Module.createRequire(path.join(root, "package.json"));
const ts = fromCheckout("typescript");
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  const resolved = name.startsWith("@/") ? path.join(root, "src", name.slice(2)) : name;
  return resolveFilename.call(this, resolved, ...args);
};
function compile(mod, filename) {
  const source = fs.readFileSync(filename, "utf8");
  const result = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  mod._compile(result.outputText, filename);
}
require.extensions[".ts"] = compile;
require.extensions[".tsx"] = compile;
fromCheckout("./tests/form-models.test.ts");
