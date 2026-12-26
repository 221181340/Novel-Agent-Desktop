import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

test("Windows caption controls support hover, pointer, window state and close-to-tray in sandboxed Electron", {
  skip: process.platform !== "win32" || process.env.NOVEL_UI_TESTS !== "1",
  timeout: 60_000,
}, () => {
  const directory = mkdtempSync(path.join(tmpdir(), "pi-window-controls-"));
  try {
    for (const name of ["window-controls", "preload"]) {
      const source = readFileSync(new URL(`./${name}.ts`, import.meta.url), "utf8");
      const compiled = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      writeFileSync(path.join(directory, `${name}.js`), compiled.outputText);
    }
    const executable = createRequire(import.meta.url)("electron") as string;
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const result = spawnSync(executable, [
      path.resolve("electron/fixtures/window-controls.mjs"), directory,
    ], { env, encoding: "utf8", windowsHide: true, timeout: 55_000 });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /WINDOW_CONTROLS_OK/u);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
