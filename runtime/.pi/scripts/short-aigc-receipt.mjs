/**
 * Validates an already-normalized external Zhuque receipt.
 * This module never calls Zhuque and never predicts an AI-writing score.
 * The trusted adapter must establish external origin, metric semantics and
 * full-document coverage before this pure function is called.
 */
import { createHash } from "node:crypto";

export const TARGET_PERCENT = 15;
export const RECEIPT_VERSION = "external-aigc-receipt-v1";

export function sha256(value) {
	return createHash("sha256").update(value).digest("hex");
}

export function evaluateZhuqueReceipt(input) {
	const result = (state, percent, reason) => ({ state, percent, targetPercent: TARGET_PERCENT, comparison: "<", reason });
	const unknown = reason => result("unverified", null, reason);
	if (!input || typeof input !== "object") return unknown("missing-input");
	const { body, submittedBody, evidence, metricId, receipt } = input;
	if (typeof body !== "string" || !body.trim()) return unknown("empty-body");
	if (typeof submittedBody !== "string" || submittedBody !== body) return unknown("submitted-text-mismatch");
	if (typeof metricId !== "string" || !metricId.trim()) return unknown("metric-not-configured");
	if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return unknown("missing-receipt");
	if (receipt.schemaVersion !== RECEIPT_VERSION) return unknown("receipt-schema-mismatch");
	if (receipt.provider !== "zhuque" || receipt.source !== "external") return unknown("not-an-external-zhuque-result");
	if (!["authorized_web", "official_api", "verified_import"].includes(receipt.method)) return unknown("unsupported-evidence-method");
	if (receipt.status !== "succeeded") return unknown("external-call-not-succeeded");
	if (receipt.scope !== "full_document" || receipt.coverageVerified !== true) return unknown("full-document-coverage-unverified");
	if (typeof receipt.observedAt !== "string" || !Number.isFinite(Date.parse(receipt.observedAt))) return unknown("missing-observation-time");
	if (typeof receipt.adapterVersion !== "string" || !receipt.adapterVersion.trim()) return unknown("missing-adapter-version");
	const bodyDigest = sha256(body);
	if (receipt.bodySha256 !== bodyDigest || receipt.submittedSha256 !== bodyDigest) return unknown("body-version-mismatch");
	if (!(typeof evidence === "string" || Buffer.isBuffer(evidence)) || evidence.length === 0) return unknown("missing-external-evidence");
	if (receipt.evidenceSha256 !== sha256(evidence)) return unknown("evidence-hash-mismatch");
	const metric = receipt.metric;
	if (!metric || metric.id !== metricId || typeof metric.label !== "string" || !metric.label.trim()) return unknown("wrong-or-missing-metric");
	if (typeof metric.value !== "number" || !Number.isFinite(metric.value)) return unknown("invalid-metric-value");
	if (!["percent", "fraction"].includes(metric.unit)) return unknown("metric-unit-not-explicit");
	const maximum = metric.unit === "percent" ? 100 : 1;
	if (metric.value < 0 || metric.value > maximum) return unknown("metric-out-of-range");
	const percent = metric.unit === "fraction" ? metric.value * 100 : metric.value;
	return percent < TARGET_PERCENT
		? result("passed", percent, "observed-selected-metric-below-target")
		: result("not_met", percent, "observed-selected-metric-at-or-above-target");
}
