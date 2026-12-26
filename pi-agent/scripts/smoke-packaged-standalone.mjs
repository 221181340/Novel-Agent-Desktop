import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptsDir, "..");
const releaseDir = join(projectRoot, "release");

function hasStandaloneServer(path) {
  return existsSync(join(path, "server.js"));
}

function findPackagedOutput() {
  if (!existsSync(releaseDir)) return null;

  if (process.platform === "win32") {
    const outputDir = join(releaseDir, "win-unpacked");
    const standaloneDir = join(outputDir, "resources", "standalone");
    const runtimeExecutable = join(outputDir, "Novel Agent Desktop.exe");
    return hasStandaloneServer(standaloneDir) && existsSync(runtimeExecutable)
      ? { standaloneDir, runtimeExecutable, templateRoot: join(outputDir, "resources", "novel-runtime-template") }
      : null;
  }

  if (process.platform === "linux") {
    const outputDir = join(releaseDir, "linux-unpacked");
    const standaloneDir = join(outputDir, "resources", "standalone");
    const runtimeExecutable = ["novel-agent-desktop", "Novel Agent Desktop"]
      .map((name) => join(outputDir, name))
      .find((path) => existsSync(path));
    return hasStandaloneServer(standaloneDir) && runtimeExecutable
      ? { standaloneDir, runtimeExecutable, templateRoot: join(outputDir, "resources", "novel-runtime-template") }
      : null;
  }

  const macDir = join(releaseDir, "mac");
  if (process.platform === "darwin" && existsSync(macDir)) {
    for (const entry of readdirSync(macDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.endsWith(".app")) continue;
      const appDir = join(macDir, entry.name, "Contents");
      const standaloneDir = join(appDir, "Resources", "standalone");
      const runtimeExecutable = join(appDir, "MacOS", entry.name.slice(0, -4));
      if (hasStandaloneServer(standaloneDir) && existsSync(runtimeExecutable)) {
        return { standaloneDir, runtimeExecutable, templateRoot: join(appDir, "Resources", "novel-runtime-template") };
      }
    }
  }

  return null;
}

const packagedOutput = findPackagedOutput();
if (!packagedOutput) {
  console.error(`smoke-packaged-standalone: packaged output not found under ${releaseDir}`);
  process.exit(1);
}

if (!existsSync(join(packagedOutput.templateRoot, "template-manifest.json"))) {
  console.error(`smoke-packaged-standalone: novel runtime template not found at ${packagedOutput.templateRoot}`);
  process.exit(1);
}

if (existsSync(join(packagedOutput.standaloneDir, "build", "novel-runtime-template"))) {
  throw new Error("Novel runtime template was packaged twice; it must exist only in resources/novel-runtime-template");
}

const manifest = JSON.parse(readFileSync(join(packagedOutput.templateRoot, "template-manifest.json"), "utf8"));
const forbiddenSegments = new Set([
  "books", "corpus", "data", "model-responses", "node_modules", "novel-projects",
  "run-logs", "runtime-logs", "sessions", "tests", "views",
]);
for (const file of manifest.files ?? []) {
  if (typeof file.relativePath !== "string"
    || file.relativePath.split("/").some((segment) => forbiddenSegments.has(segment.toLowerCase()))) {
    console.error(`smoke-packaged-standalone: forbidden or invalid runtime path: ${String(file.relativePath)}`);
    process.exit(1);
  }
}

const isolatedRoot = mkdtempSync(join(tmpdir(), "novel-packaged-smoke-"));
let result;
try {
  const workspaceRoot = join(isolatedRoot, "Novel-agent");
  const require = createRequire(import.meta.url);
  const { preparePackagedNovelWorkspace } = require(join(projectRoot, "electron", "dist", "novel-workspace.js"));
  const prepared = preparePackagedNovelWorkspace({
    templateRoot: packagedOutput.templateRoot,
    workspaceRoot,
  });
  if (prepared.copiedFiles !== manifest.files.length) {
    throw new Error(`workspace copied ${prepared.copiedFiles} files, expected ${manifest.files.length}`);
  }

  result = spawnSync(
    process.execPath,
    [
      join(scriptsDir, "smoke-standalone-server.mjs"),
      packagedOutput.standaloneDir,
      packagedOutput.runtimeExecutable,
    ],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        NOVEL_AGENT_WORKSPACE_ROOT: workspaceRoot,
        SMOKE_NOVEL_RUNTIME: "1",
      },
      stdio: "inherit",
      windowsHide: true,
    }
  );
} catch (error) {
  console.error(`smoke-packaged-standalone: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(isolatedRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

if (!result) process.exit(1);
if (result.error) {
  console.error(`smoke-packaged-standalone: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
