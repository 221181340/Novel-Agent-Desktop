import { spawn } from "node:child_process";
import { createRequire } from "node:module";

import { homedir } from "node:os";
import { join } from "node:path";

if (!process.env.PI_CODING_AGENT_DIR?.trim()) {
  process.env.PI_CODING_AGENT_DIR = join(homedir(), ".novel-agent-desktop", "agent");
}
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("start-next-with-proxy: a Next.js command is required");
  process.exit(1);
}

const require = createRequire(import.meta.url);
const nextBin = require.resolve("next/dist/bin/next");
const explicitProxy = process.env.PI_DESKTOP_PROXY?.trim();
const existingNoProxy = process.env.NO_PROXY ?? process.env.no_proxy ?? "";
const noProxy = [...new Set([
  ...existingNoProxy.split(",").map((entry) => entry.trim()).filter(Boolean),
  "127.0.0.1",
  "localhost",
  "::1",
])].join(",");

const child = spawn(process.execPath, [nextBin, ...args], {
  env: {
    ...process.env,
    ...(explicitProxy ? { HTTP_PROXY: explicitProxy, HTTPS_PROXY: explicitProxy } : {}),
    NODE_USE_ENV_PROXY: "1",
    NO_PROXY: noProxy,
  },
  stdio: "inherit",
  windowsHide: true,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

child.once("error", (error) => {
  console.error(`start-next-with-proxy: ${error.message}`);
  process.exitCode = 1;
});

child.once("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
