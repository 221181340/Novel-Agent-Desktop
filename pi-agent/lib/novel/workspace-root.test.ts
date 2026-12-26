import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  LEGACY_NOVEL_WORKSPACE_ROOT_ENV,
  NOVEL_WORKSPACE_ROOT_ENV,
  resolveNovelWorkspaceRoot,
} from "./workspace-root.ts";

test("uses an explicit novel workspace only when it is absolute and contains novel-projects", async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), "novel-workspace-root-"));
  try {
    const workspaceRoot = path.join(base, "Novel-agent");
    await mkdir(path.join(workspaceRoot, "novel-projects"), { recursive: true });

    assert.equal(
      await resolveNovelWorkspaceRoot({
        environment: { [NOVEL_WORKSPACE_ROOT_ENV]: workspaceRoot },
        fallbackCandidates: [],
      }),
      workspaceRoot,
    );
    assert.equal(
      await resolveNovelWorkspaceRoot({
        environment: { [NOVEL_WORKSPACE_ROOT_ENV]: "relative-path" },
        fallbackCandidates: [workspaceRoot],
      }),
      null,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});

test("keeps the legacy workspace environment variable as a migration fallback", async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), "novel-workspace-legacy-"));
  try {
    const workspaceRoot = path.join(base, "Novel-agent");
    await mkdir(path.join(workspaceRoot, "novel-projects"), { recursive: true });
    assert.equal(
      await resolveNovelWorkspaceRoot({
        environment: { [LEGACY_NOVEL_WORKSPACE_ROOT_ENV]: workspaceRoot },
        fallbackCandidates: [],
      }),
      workspaceRoot,
    );

    const notDirectory = path.join(base, "file.txt");
    await writeFile(notDirectory, "not a workspace");
    assert.equal(
      await resolveNovelWorkspaceRoot({
        environment: { [LEGACY_NOVEL_WORKSPACE_ROOT_ENV]: notDirectory },
        fallbackCandidates: [],
      }),
      null,
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
