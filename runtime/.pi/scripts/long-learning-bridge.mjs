import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const SCHEMA = "long-learning-release-v1";
const hash = (value) => createHash("sha256").update(value).digest("hex");

function within(root, candidate) {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function json(value) {
	return `${JSON.stringify(value, null, 2)}\n`;
}

function assertString(value, field) {
	if (typeof value !== "string" || !value.trim()) throw new Error(`${field} must be a non-empty string`);
	return value;
}

function validateCandidate(candidate, index) {
	if (!candidate || typeof candidate !== "object") throw new Error(`invalid transfer candidate at ${index}`);
	for (const field of ["sourceSpanId", "sourceWorkId", "sourcePath", "sourceRange", "sourceContentSha256", "longTransferEligibility"]) {
		assertString(candidate[field], `candidates[${index}].${field}`);
	}
	const reviewKind = candidate.sourceReviewKind ?? "short-reuse";
	if (!["short-reuse", "long-independent"].includes(reviewKind)) throw new Error(`candidate ${candidate.sourceWorkId} has an unsupported source review kind`);
	if (reviewKind === "short-reuse" && candidate.sourceEligibility !== "eligible") throw new Error(`candidate ${candidate.sourceWorkId} is not source eligible`);
	if (reviewKind === "long-independent" && candidate.sourceEligibility !== "independent-pending") throw new Error(`candidate ${candidate.sourceWorkId} is not pending independent long review`);
	if (!Array.isArray(candidate.sourceEvidenceIds) || !candidate.sourceEvidenceIds.length || candidate.sourceEvidenceIds.some((id) => typeof id !== "string" || !id)) {
		throw new Error(`candidate ${candidate.sourceWorkId} has invalid evidence ids`);
	}
	return candidate;
}

export async function readTransferCandidates(path) {
	const parsed = JSON.parse(await readFile(path, "utf8"));
	if (!(["long-transfer-audit-candidates-v1", "long-transfer-audit-candidates-v2"].includes(parsed?.schemaVersion)) || parsed.status !== "not-production-approved" || !Array.isArray(parsed.candidates)) {
		throw new Error("transfer candidate audit is not an immutable pending-review input");
	}
	return parsed.candidates.map(validateCandidate);
}

function validateCard(card, releaseId) {
	if (!card || typeof card !== "object") throw new Error("invalid long evidence card");
	for (const field of ["assetId", "sourceWorkId", "sourceSpanId", "observation", "applicableWhen", "releaseId"]) assertString(card[field], `evidence card ${field}`);
	if (card.releaseId !== releaseId || !["short", "long"].includes(card.originDomain) || card.runtimeDomain !== "long") throw new Error("invalid long evidence domain binding");
	if (!["supported", "independently_supported"].includes(card.sourceEligibility) || card.functionEligibility !== "supported" || card.transferEligibility !== "approved") {
		throw new Error(`evidence card ${card.assetId} is not approved for long runtime`);
	}
	if (!card.sourceBinding || !card.analysisBinding) throw new Error(`evidence card ${card.assetId} is missing provenance bindings`);
	if (card.originDomain === "long" && (card.sourceReviewKind !== "long-independent" || card.sourceBinding.kind !== "long-original" || card.analysisBinding.kind !== "long-analysis")) {
		throw new Error(`independent long evidence card ${card.assetId} is missing independent provenance`);
	}
	if (card.schemaVersion === "long-craft-evidence-card-v2") {
		if (!Array.isArray(card.sourceEvidenceIds) || !card.sourceEvidenceIds.length || card.sourceEvidenceIds.some(id => typeof id !== "string" || !id.trim()) || new Set(card.sourceEvidenceIds).size !== card.sourceEvidenceIds.length) throw new Error("v2 evidence needs source evidence ids");
		if (!["exchange", "scene", "chapter", "arc", "volume", "story"].includes(card.scale)) throw new Error("v2 evidence has an unsupported scale");
		for (const field of ["genreBoundary", "povBoundary", "characterRelationBoundary", "concreteCase"]) assertString(card[field], `v2 evidence ${field}`);
		if (!Array.isArray(card.stage) || !card.stage.length || !Array.isArray(card.doNotTransfer) || !card.doNotTransfer.length) throw new Error("v2 evidence needs stages and transfer boundaries");
	}
	if (card.expressionSpanRef !== null && card.expressionSpanRef !== undefined) {
		if (typeof card.expressionSpanRef.text !== "string" || typeof card.expressionSpanRef.textSha256 !== "string" || hash(card.expressionSpanRef.text) !== card.expressionSpanRef.textSha256) {
			throw new Error(`evidence card ${card.assetId} has an invalid expression span`);
		}
	}
	return card;
}

async function writeAtomic(path, content) {
	const temp = `${path}.${randomUUID()}.tmp`;
	await writeFile(temp, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
	await rename(temp, path);
}

/**
 * Publish a self-contained long-only release. The source path is retained as
 * provenance only; runtime readers consume evidence-cards.jsonl, never it.
 */
export async function publishLongLearningRelease({ workspaceRoot, releaseId = `long-craft-${Date.now()}`, cards = [], transferReviews = [], coverage = {}, activate = true }) {
	const root = resolve(workspaceRoot);
	if (!/^[-a-zA-Z0-9.]+$/u.test(releaseId)) throw new Error("invalid long learning release id");
	const releaseRoot = resolve(root, "novel-domains/long-form/learning/releases", releaseId);
	if (!within(root, releaseRoot)) throw new Error("long learning release escapes workspace");
	const validatedCards = cards.map((card) => validateCard(card, releaseId));
	if (new Set(validatedCards.map(card => card.assetId)).size !== validatedCards.length || new Set(validatedCards.map(card => card.sourceSpanId)).size !== validatedCards.length) throw new Error("release contains duplicate canonical source spans");
	await mkdir(resolve(releaseRoot, ".."), { recursive: true });
	await mkdir(releaseRoot);
	const reviews = transferReviews.map((review) => ({ ...review, runtimeDomain: "long", releaseId }));
	const files = {
		"craft-index.jsonl": validatedCards.map((card) => JSON.stringify({ id: card.assetId, assetId: card.assetId, stage: card.stage, scale: card.scale, tags: card.tags, sourceWorkId: card.sourceWorkId })).join("\n") + (validatedCards.length ? "\n" : ""),
		"evidence-cards.jsonl": validatedCards.map((card) => JSON.stringify(card)).join("\n") + (validatedCards.length ? "\n" : ""),
		"transfer-reviews.jsonl": reviews.map((review) => JSON.stringify(review)).join("\n") + (reviews.length ? "\n" : ""),
		"coverage-report.json": json({ schemaVersion: "long-learning-coverage-v1", ...coverage, approvedCards: validatedCards.length, transferReviews: reviews.length, generatedAt: new Date().toISOString() }),
	};
	const manifest = {
		schemaVersion: SCHEMA,
		releaseId,
		originDomain: validatedCards.length && validatedCards.every(card => card.originDomain === "long") ? "long" : validatedCards.some(card => card.originDomain === "long") ? "mixed" : "short",
		runtimeDomain: "long",
		status: "active",
		files: Object.fromEntries(Object.entries(files).map(([path, content]) => [path, { sha256: hash(content), bytes: Buffer.byteLength(content) }])),
		createdAt: new Date().toISOString(),
	};
	files["manifest.json"] = json(manifest);
	for (const [path, content] of Object.entries(files)) await writeAtomic(resolve(releaseRoot, path), content);
	const pointerPath = resolve(root, "novel-domains/long-form/learning/active-learning-index.json");
	await mkdir(resolve(pointerPath, ".."), { recursive: true });
	if (activate) await writeAtomic(pointerPath, json({ schemaVersion: "long-learning-active-pointer-v1", runtimeDomain: "long", releaseId, manifestSha256: hash(files["manifest.json"]), updatedAt: new Date().toISOString() }));
	return { releaseId, releaseRoot, pointerPath, manifestSha256: hash(files["manifest.json"]), approvedCards: validatedCards.length, activated: activate };
}
