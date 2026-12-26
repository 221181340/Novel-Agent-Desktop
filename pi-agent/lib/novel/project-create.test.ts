import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createNovelProject, deleteNovelProject, renameNovelProject } from "./project-create.ts";

test("creates long and short projects with the authoritative legacy layout", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-create-"));
  try {
    const longProject = await createNovelProject({
      workspaceRoot,
      moduleType: "long-fiction",
      title: "雾中来信",
    });
    const shortProject = await createNovelProject({
      workspaceRoot,
      moduleType: "short-fiction",
      title: "空隙",
    });

    assert.equal(longProject.projectId, "雾中来信");
    assert.equal(shortProject.projectId, "空隙");
    assert.equal(longProject.moduleType, "long-fiction");
    assert.equal(shortProject.moduleType, "short-fiction");

    const longManifest = JSON.parse(await readFile(path.join(longProject.projectPath, "project.json"), "utf8"));
    const shortManifest = JSON.parse(await readFile(path.join(shortProject.projectPath, "project.json"), "utf8"));
    assert.equal(longManifest.premise_contract_required, true);
    assert.equal(longManifest.long_creation_profile, "short-craft-v1");
    assert.equal(longManifest.long_learning_release, undefined);
    assert.equal(longManifest.long_learning_manifest_sha256, undefined);
    assert.equal(longManifest.long_chapter_planning_mode, "volume");
    assert.equal(longManifest.long_context_projection, "source-bound-v3");
    assert.equal(shortManifest.premise_contract_required, undefined);
    assert.equal(shortManifest.story_mode, "short");
    for (const key of Object.keys(longManifest).filter(key => key.startsWith("long_"))) assert.equal(shortManifest[key], undefined);

    assert.equal((await stat(path.join(longProject.projectPath, "planning", "volumes"))).isDirectory(), true);
    assert.equal((await stat(path.join(shortProject.projectPath, "planning", "chapter-outline"))).isDirectory(), true);
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("new long projects bind the verified active release while existing projects keep their binding", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-active-learning-"));
  const learningRoot = path.join(workspaceRoot, "novel-domains/long-form/learning");
  try {
    const bindings: Array<{ releaseId: string; manifestSha256: string }> = [];
    for (const releaseId of ["reviewed-v8", "reviewed-v9"]) {
      const releaseRoot = path.join(learningRoot, "releases", releaseId);
      await mkdir(releaseRoot, { recursive: true });
      const manifest = JSON.stringify({ schemaVersion: "long-learning-release-v1", runtimeDomain: "long", originDomain: "mixed", status: "active", releaseId });
      await writeFile(path.join(releaseRoot, "manifest.json"), manifest);
      const binding = { releaseId, manifestSha256: createHash("sha256").update(manifest).digest("hex") };
      bindings.push(binding);
      await writeFile(path.join(learningRoot, "active-learning-index.json"), JSON.stringify({ schemaVersion: "long-learning-active-pointer-v1", runtimeDomain: "long", ...binding }));
      const created = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: releaseId });
      const persisted = JSON.parse(await readFile(path.join(created.projectPath, "project.json"), "utf8"));
      assert.equal(persisted.long_learning_release, binding.releaseId);
      assert.equal(persisted.long_learning_manifest_sha256, binding.manifestSha256);
    }
    const reused = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "reviewed-v8" });
    const persisted = JSON.parse(await readFile(path.join(reused.projectPath, "project.json"), "utf8"));
    assert.equal(persisted.long_learning_release, bindings[0].releaseId);
    assert.equal(persisted.long_learning_manifest_sha256, bindings[0].manifestSha256);
    await writeFile(path.join(learningRoot, "releases/reviewed-v9/manifest.json"), "{}");
    await assert.rejects(createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "corrupt" }), /binding is invalid/u);
    await assert.rejects(stat(path.join(workspaceRoot, "novel-projects/corrupt")), { code: "ENOENT" });
    // Short projects never consult the long library.
    await createNovelProject({ workspaceRoot, moduleType: "short-fiction", title: "short" });
    await writeFile(path.join(learningRoot, "active-learning-index.json"), JSON.stringify({ schemaVersion: "long-learning-active-pointer-v1", runtimeDomain: "long", releaseId: "../escape", manifestSha256: "0".repeat(64) }));
    await assert.rejects(createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "escape" }), /Invalid active/u);
    await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "reviewed-v8" });
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("creates a new stable id instead of reusing a same-title project of another module", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-create-collision-"));
  try {
    const first = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "同名" });
    const second = await createNovelProject({ workspaceRoot, moduleType: "short-fiction", title: "同名" });
    assert.equal(first.projectId, "同名");
    assert.equal(second.projectId, "同名-2");
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("renaming a current long project preserves its persisted runtime configuration", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-rename-runtime-"));
  try {
    const created = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "旧长篇" });
    const file = path.join(created.projectPath, "project.json");
    const before = JSON.parse(await readFile(file, "utf8"));
    before.long_creation_profile = "short-craft-v1";
    before.long_learning_release = "long-craft-reviewed-local-v6";
    before.long_learning_manifest_sha256 = "15452acb6ecbbb1da51ffb044425064cc956cda5f1428d02d53043d1c202cca9";
    before.long_chapter_planning_mode = "volume";
    before.long_context_projection = "source-bound-v3";
    await writeFile(file, JSON.stringify(before));
    await renameNovelProject({ workspaceRoot, moduleType: "long-fiction", projectId: created.projectId, title: "新长篇" });
    const after = JSON.parse(await readFile(file, "utf8"));
    for (const key of Object.keys(before).filter(key => key.startsWith("long_"))) assert.equal(after[key], before[key]);
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("reusing a legacy long project does not migrate or rewrite its runtime", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-reuse-legacy-"));
  const projectPath = path.join(workspaceRoot, "novel-projects", "legacy");
  try {
    await mkdir(projectPath, { recursive: true });
    const original = JSON.stringify({ schema_version: "1.0", project_id: "legacy", title: "旧长篇", created_at: "2026-08-30T00:00:00.000Z", updated_at: "2026-08-30T00:00:00.000Z" });
    await writeFile(path.join(projectPath, "project.json"), original);
    const reused = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "旧长篇", projectId: "legacy" });
    assert.equal(reused.projectPath, projectPath);
    assert.equal(await readFile(path.join(projectPath, "project.json"), "utf8"), original);
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("deletes only the selected novel project and clears its current pointer", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-delete-"));
  try {
    const keep = await createNovelProject({ workspaceRoot, moduleType: "long-fiction", title: "保留" });
    const remove = await createNovelProject({ workspaceRoot, moduleType: "short-fiction", title: "删除" });

    await deleteNovelProject({ workspaceRoot, moduleType: "short-fiction", projectId: remove.projectId });
    await assert.rejects(() => stat(remove.projectPath));
    assert.equal((await stat(keep.projectPath)).isDirectory(), true);
    await assert.rejects(() => deleteNovelProject({ workspaceRoot, moduleType: "short-fiction", projectId: "../保留" }));
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("renames a novel project without changing its stable id or directory", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-rename-"));
  try {
    const created = await createNovelProject({ workspaceRoot, moduleType: "short-fiction", title: "旧标题" });
    const renamed = await renameNovelProject({ workspaceRoot, moduleType: "short-fiction", projectId: created.projectId, title: "新标题" });
    assert.equal(renamed.projectId, created.projectId);
    assert.equal(renamed.projectPath, created.projectPath);
    assert.equal(renamed.title, "新标题");
    const manifest = JSON.parse(await readFile(path.join(created.projectPath, "project.json"), "utf8"));
    assert.equal(manifest.title, "新标题");
    assert.equal(manifest.project_id, created.projectId);
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});

test("deletes legacy long projects whose manifest omits inferred mode fields", async () => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "novel-delete-legacy-"));
  const projectPath = path.join(workspaceRoot, "novel-projects", "legacy-project");
  try {
    await mkdir(projectPath, { recursive: true });
    await writeFile(path.join(projectPath, "project.json"), JSON.stringify({
      schema_version: "1.0",
      project_id: "legacy-project",
      title: "旧项目",
      created_at: "2026-08-30T00:00:00.000Z",
      updated_at: "2026-08-30T00:00:00.000Z",
    }));

    await deleteNovelProject({
      workspaceRoot,
      moduleType: "long-fiction",
      projectId: "legacy-project",
    });

    await assert.rejects(() => stat(projectPath));
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true });
  }
});
