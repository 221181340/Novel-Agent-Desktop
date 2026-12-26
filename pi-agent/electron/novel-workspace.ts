import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

interface RuntimeTemplateFile {
  relativePath: string;
  sha256: string;
  size: number;
}

interface RuntimeTemplateManifest {
  schemaVersion: 1;
  templateVersion: string;
  files: RuntimeTemplateFile[];
  verification?: Record<string, { templateHash: string; source: string; target: string; targetHash: string }>;
  fullVerifiedAt?: number;
}

const INSTALL_MANIFEST = ".novel-runtime-install.json";
const USER_DIRECTORIES = [
  "novel-projects",
  "data/projects/book-analysis/short",
  "exports",
];

function sha256(filePath: string): string {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = openSync(filePath, "r");
  try {
    let bytes: number;
    while ((bytes = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytes));
    return hash.digest("hex");
  } finally { closeSync(fd); }
}

function fingerprint(filePath: string): string {
  const state = lstatSync(filePath);
  if (state.isSymbolicLink() || !state.isFile()) throw new Error(`Novel runtime file is not a regular file: ${filePath}`);
  return [state.dev, state.ino, state.size, state.mtimeMs, state.ctimeMs].join(":");
}

function safeRelativePath(value: string): string {
  if (!value || value.includes("\\") || path.posix.isAbsolute(value)) {
    throw new Error(`Invalid novel runtime template path: ${value}`);
  }
  const normalized = path.posix.normalize(value);
  if (normalized === ".." || normalized.startsWith("../") || normalized !== value) {
    throw new Error(`Invalid novel runtime template path: ${value}`);
  }
  return normalized;
}

function readManifest(filePath: string): RuntimeTemplateManifest {
  const value = JSON.parse(readFileSync(filePath, "utf8")) as Partial<RuntimeTemplateManifest>;
  if (value.schemaVersion !== 1 || typeof value.templateVersion !== "string" || !Array.isArray(value.files)) {
    throw new Error(`Invalid novel runtime template manifest: ${filePath}`);
  }
  for (const file of value.files) {
    if (!file || typeof file.relativePath !== "string" || !/^[a-f0-9]{64}$/u.test(file.sha256)
      || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new Error(`Invalid novel runtime template manifest entry: ${filePath}`);
    }
    safeRelativePath(file.relativePath);
  }
  return value as RuntimeTemplateManifest;
}

function readPreviousManifest(workspaceRoot: string): RuntimeTemplateManifest | null {
  try {
    return readManifest(path.join(workspaceRoot, INSTALL_MANIFEST));
  } catch {
    return null;
  }
}

function copyAtomic(source: string, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    copyFileSync(source, temporary);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function preparePackagedNovelWorkspace(options: {
  templateRoot: string;
  workspaceRoot: string;
  forceVerify?: boolean;
}): { workspaceRoot: string; copiedFiles: number; updatedFiles: number; preservedFiles: number; hashedFiles: number } {
  if (!path.isAbsolute(options.templateRoot) || !path.isAbsolute(options.workspaceRoot)) {
    throw new Error("Novel runtime template and workspace roots must be absolute");
  }
  const templateRoot = path.resolve(options.templateRoot);
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const manifest = readManifest(path.join(templateRoot, "template-manifest.json"));
  const previous = readPreviousManifest(workspaceRoot);
  const now = Date.now();
  const fullVerify = options.forceVerify || previous?.templateVersion !== manifest.templateVersion
    || typeof previous?.fullVerifiedAt !== "number" || !Number.isFinite(previous.fullVerifiedAt)
    || now < previous.fullVerifiedAt || now - previous.fullVerifiedAt > 24 * 60 * 60 * 1000;
  const previousHashes = new Map(previous?.files.map((file) => [file.relativePath, file.sha256]) ?? []);
  const verification: NonNullable<RuntimeTemplateManifest["verification"]> = {};
  mkdirSync(workspaceRoot, { recursive: true });
  for (const directory of USER_DIRECTORIES) mkdirSync(path.join(workspaceRoot, directory), { recursive: true });

  let copiedFiles = 0;
  let updatedFiles = 0;
  let preservedFiles = 0;
  let hashedFiles = 0;
  for (const file of manifest.files) {
    const relativePath = safeRelativePath(file.relativePath);
    const source = path.join(templateRoot, ...relativePath.split("/"));
    const target = path.join(workspaceRoot, ...relativePath.split("/"));
    const sourceFingerprint = fingerprint(source);
    const cached = fullVerify ? undefined : previous?.verification?.[relativePath];
    const sourceVerified = cached?.templateHash === file.sha256 && cached?.source === sourceFingerprint;
    if (!sourceVerified) hashedFiles++;
    if (lstatSync(source).size !== file.size || (!sourceVerified && sha256(source) !== file.sha256)) {
      throw new Error(`Novel runtime template file failed integrity validation: ${relativePath}`);
    }
    if (!existsSync(target)) {
      copyAtomic(source, target);
      copiedFiles += 1;
      verification[relativePath] = { templateHash: file.sha256, source: sourceFingerprint, target: fingerprint(target), targetHash: file.sha256 };
      continue;
    }
    const targetState = lstatSync(target);
    if (targetState.isSymbolicLink() || !targetState.isFile()) {
      throw new Error(`Novel runtime target is not a regular file: ${relativePath}`);
    }
    const previousHash = previousHashes.get(relativePath);
    const targetFingerprint = fingerprint(target);
    const targetVerified = cached?.target === targetFingerprint && /^[a-f0-9]{64}$/.test(cached.targetHash);
    if (!targetVerified) hashedFiles++;
    const targetHash = targetVerified
      ? cached.targetHash : sha256(target);
    let installedHash = targetHash;
    if (previousHash && targetHash === previousHash) {
      if (previousHash !== file.sha256) {
        copyAtomic(source, target);
        updatedFiles += 1;
        installedHash = file.sha256;
      }
    } else if (targetHash !== file.sha256) {
      preservedFiles += 1;
    }
    verification[relativePath] = { templateHash: file.sha256, source: sourceFingerprint, target: fingerprint(target), targetHash: installedHash };
  }

  const installManifest = path.join(workspaceRoot, INSTALL_MANIFEST);
  const temporaryManifest = `${installManifest}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporaryManifest, `${JSON.stringify({ ...manifest, verification, fullVerifiedAt: fullVerify ? now : previous.fullVerifiedAt }, null, 2)}\n`, { flag: "wx" });
    renameSync(temporaryManifest, installManifest);
  } finally {
    rmSync(temporaryManifest, { force: true });
  }
  return { workspaceRoot, copiedFiles, updatedFiles, preservedFiles, hashedFiles };
}
