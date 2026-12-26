const { homedir } = require("node:os");
const path = require("node:path");
const { preparePackagedNovelWorkspace } = require("../electron/dist/novel-workspace.js");

const workspaceRoot = process.env.NOVEL_AGENT_WORKSPACE_ROOT?.trim() || path.join(homedir(), "Novel-Agent-Workspace");
if (!path.isAbsolute(workspaceRoot)) throw new Error("Use an absolute workspace path");
const prepared = preparePackagedNovelWorkspace({
  templateRoot: path.resolve(__dirname, "../build/novel-runtime-template"),
  workspaceRoot,
});
console.log("Workspace ready:", prepared.workspaceRoot);
