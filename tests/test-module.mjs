import { readFileSync } from 'node:fs';
import ts from 'typescript';

export const ES2022 = ts.ScriptTarget.ES2022;

export function transpileSource(path, target) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target },
  }).outputText;
}

export function loadInCurrentRealm(path, require) {
  const exports = {};
  new Function('require', 'exports', transpileSource(path))(require, exports);
  return exports;
}
