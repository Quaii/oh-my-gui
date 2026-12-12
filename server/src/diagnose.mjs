// Run the installed compiler in a short-lived process. Never execute project
// programs, config scripts, compiler plugins, formatters or install commands.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const ts = createRequire(import.meta.url)(process.argv[3] || "typescript");

const root = fs.realpathSync(process.cwd());
const file = fs.realpathSync(process.argv[2]);
const libs = path.dirname(ts.getDefaultLibFilePath({}));
function within(candidate, base) {
  const relative = path.relative(base, candidate);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}
function allowed(name) {
  try {
    const real = fs.realpathSync(name);
    return within(real, root) || within(real, libs);
  } catch { return false; }
}
if (!within(file, root)) throw new Error("Outside project");
const readFile = name => allowed(name) && fs.statSync(name).isFile() && fs.statSync(name).size <= 4 * 1024 * 1024
  ? ts.sys.readFile(name) : undefined;
const fileExists = name => allowed(name) && ts.sys.fileExists(name);
const directoryExists = name => allowed(name) && ts.sys.directoryExists(name);
const config = ts.findConfigFile(path.dirname(file), fileExists);
let options = { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.NodeNext, jsx: ts.JsxEmit.Preserve };
if (config) {
  const loaded = ts.readConfigFile(config, readFile);
  if (loaded.error) throw new Error("Invalid tsconfig.json");
  const parsed = ts.parseJsonConfigFileContent(loaded.config, {
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames, readFile, fileExists,
    readDirectory: () => [],
  }, path.dirname(config), {}, config);
  options = { ...parsed.options };
}
Object.assign(options, { noEmit: true, skipLibCheck: true, allowJs: true, plugins: [], types: options.types ?? [] });
const service = ts.createLanguageService({
  getCompilationSettings: () => options,
  getCurrentDirectory: () => root,
  getDefaultLibFileName: config => ts.getDefaultLibFilePath(config),
  getScriptFileNames: () => [file],
  getScriptVersion: () => "1",
  getScriptSnapshot(name) {
    const content = readFile(name);
    return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content);
  },
  readFile, fileExists, directoryExists, getDirectories: () => [],
});
const errors = [...service.getSyntacticDiagnostics(file), ...service.getSemanticDiagnostics(file)];
console.log(JSON.stringify(errors.slice(0, 10).map(error => {
  const pos = error.file.getLineAndCharacterOfPosition(error.start ?? 0);
  return (pos.line + 1) + ":" + (pos.character + 1) + " TS" + error.code + " " +
    ts.flattenDiagnosticMessageText(error.messageText, " ").slice(0, 350);
})));
