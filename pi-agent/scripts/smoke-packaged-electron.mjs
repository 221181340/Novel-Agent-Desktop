import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptsDir, "..");
const executable = path.resolve(
  process.argv[2] ?? path.join(projectRoot, "release", "win-unpacked", "Novel Agent Desktop.exe")
);
if (process.platform !== "win32" || !existsSync(executable)) {
  console.error(`smoke-packaged-electron: packaged Windows executable not found at ${executable}`);
  process.exit(1);
}

const isolatedRoot = mkdtempSync(path.join(tmpdir(), "novel-electron-cold-start-"));
const userData = path.join(isolatedRoot, "user-data");
const workspaceRoot = path.join(isolatedRoot, "Novel-agent");
const require = createRequire(import.meta.url);
const { killProcessTree } = require(path.join(projectRoot, "electron", "dist", "process-tree.js"));
const child = spawn(executable, [`--user-data-dir=${userData}`], {
  cwd: path.dirname(executable),
  env: {
    ...process.env,
    NOVEL_AGENT_WORKSPACE_ROOT: workspaceRoot,
  },
  stdio: "ignore",
  windowsHide: true,
});

function findLog(directory) {
  if (!existsSync(directory)) return null;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const candidate = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = findLog(candidate);
      if (nested) return nested;
    } else if (entry.isFile() && entry.name === "main.log") {
      return candidate;
    }
  }
  return null;
}

async function waitForReady() {
  const deadline = Date.now() + 45_000;
  let lastLogPath = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`desktop exited before becoming ready (code ${child.exitCode})`);
    lastLogPath = findLog(userData);
    if (lastLogPath) {
      const content = readFileSync(lastLogPath, "utf8");
      const portMatch = /Using port (?<port>\d+)/u.exec(content);
      if (portMatch?.groups?.port && content.includes("Next.js server is ready")) {
        return { port: Number(portMatch.groups.port), logPath: lastLogPath };
      }
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  }
  throw new Error(`desktop did not become ready within 45 seconds; log=${lastLogPath ?? "not-created"}`);
}

try {
  const { port, logPath } = await waitForReady();
  const page = await fetch(`http://127.0.0.1:${port}/novels`, { signal: AbortSignal.timeout(10_000) });
  const projectResponse = await fetch(`http://127.0.0.1:${port}/api/novel/projects`, {
    signal: AbortSignal.timeout(10_000),
  });
  const projects = await projectResponse.json();
  if (page.status !== 200 || projectResponse.status !== 200 || !Array.isArray(projects.projects)) {
    throw new Error(`desktop endpoints failed: novels=${page.status}, projects=${projectResponse.status}`);
  }
  if (!existsSync(path.join(workspaceRoot, ".novel-runtime-install.json"))) {
    throw new Error("desktop did not initialize the packaged novel workspace");
  }
  console.log(
    `smoke-packaged-electron: process ready, novels 200, novel projects 200 (${projects.projects.length}), log=${logPath}`
  );
} catch (error) {
  console.error(`smoke-packaged-electron: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  killProcessTree(child);
  await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
  rmSync(isolatedRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
