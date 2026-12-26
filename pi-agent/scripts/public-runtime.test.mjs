import { createFeedbackService } from "../lib/feedback-delivery.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { prepareNovelRuntimeTemplate } from "./prepare-novel-runtime-template.mjs";
import { createNovelProject } from "../lib/novel/project-create.ts";
import { resolveNovelRuntime } from "../../runtime/.pi/scripts/novel-domain-router.mjs";
import { loadEvidenceSnapshot } from "../../runtime/novel-domains/short-form/learning/scripts/creation-evidence-store.mjs";

const source = fileURLToPath(new URL("../../runtime/", import.meta.url));

test("public template has empty indexes, no local accounts, no books and supports both story modes", async (t) => {
  const temp = await mkdtemp(path.join(tmpdir(), "novel-oss-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const sourceRoot = path.join(temp, "source");
  const outputRoot = path.join(temp, "workspace");
  await cp(source, sourceRoot, { recursive: true });
  for (const name of ["novel-projects/story.txt", "learning-sources/book.txt", "短篇学习/example.txt", ".pi/settings.json", "user-data/account.json"]) {
    const file = path.join(sourceRoot, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, "private-fixture");
  }
  await prepareNovelRuntimeTemplate({ sourceRoot, outputRoot, templateVersion: "public-test" });
  const manifest = JSON.parse(await readFile(path.join(outputRoot, "template-manifest.json"), "utf8"));
  assert.deepEqual(manifest.libraryCollections, { long: 0, short: 0 });
  assert.ok(manifest.privacyExclusions.includes("source-corpora"));
  for (const entry of manifest.files) {
    assert.doesNotMatch(entry.relativePath, /^(?:novel-library|novel-projects|user-data|\.pi\/(?:settings\.json|sessions)|exports|data)\b/);
    const data = await readFile(path.join(outputRoot, entry.relativePath));
    assert.equal(createHash("sha256").update(data).digest("hex"), entry.sha256);
    assert.equal(data.includes("private-fixture"), false);
  }
  const indexes = await loadEvidenceSnapshot(path.join(outputRoot, "novel-domains/short-form/learning"));
  assert.equal(await readFile(indexes.evidencePath, "utf8"), "");
  for (const mode of ["long", "short"]) {
    const result = await createNovelProject({ workspaceRoot: outputRoot, title: "Demo-"+mode, moduleType: mode+"-fiction" });
    const context = resolveNovelRuntime({ workspaceRoot: outputRoot, projectDirectory: result.projectPath });
    assert.equal(context.story_mode, mode);
    assert.equal(context.runtime_ready, true, JSON.stringify(context.runtime_requirements));
  }
});

test("feedback is local, starts empty, and the retired relay rejects submissions", async () => {
  const source = await readFile(new URL("../components/FeedbackDialog.tsx", import.meta.url), "utf8");
  assert.match(source, /\[contactEmail, setContactEmail\] = useState\(""\)/);
  assert.match(source, /\[recipient, setRecipient\] = useState\(""\)/);
  assert.match(source, /navigator\.clipboard\.writeText\(draft\)/);
  assert.doesNotMatch(source, /fetch\(|mailto:|formsubmit|localStorage|sessionStorage|https?:\/\//i);
  const relay = createFeedbackService();
  await assert.rejects(relay({}), (error) => error.status === 410);
});
