/**
 * Backend-only boundary for an authorized Zhuque submission.
 *
 * This module deliberately has no network client and no credentials. A caller
 * must inject an authorized transport and an explicit session authorization.
 * Until then the result is a non-success status, never a numeric zero.
 */
import { evaluateZhuqueReceipt, sha256 } from "./short-aigc-receipt.mjs";

export const ADAPTER_VERSION = "short-aigc-adapter-v1";
const METHODS = new Set(["authorized_web", "official_api", "verified_import"]);
const FAILURE_STATUSES = new Set([
	"auth_required",
	"captcha_required",
	"quota_exhausted",
	"timeout",
	"schema_changed",
	"partial",
]);

function failure(status, reason, extra = {}) {
	return { status, metric: null, reason, adapterVersion: ADAPTER_VERSION, ...extra };
}

function normalizeFailure(error) {
	const code = String(error?.code ?? error?.status ?? "").toLowerCase();
	if (FAILURE_STATUSES.has(code)) return code;
	if (code === "401" || code === "403" || code.includes("auth")) return "auth_required";
	if (code === "429" || code.includes("quota")) return "quota_exhausted";
	if (code.includes("captcha")) return "captcha_required";
	if (code.includes("timeout")) return "timeout";
	return "partial";
}

export function buildZhuqueSubmission({ projectId, chapter, bodyVersion, body, authorization }) {
	if (typeof projectId !== "string" || !projectId.trim()) return failure("partial", "project-id-required");
	if (typeof chapter !== "string" || !chapter.trim()) return failure("partial", "chapter-required");
	if (typeof bodyVersion !== "string" || !bodyVersion.trim()) return failure("partial", "body-version-required");
	if (typeof body !== "string" || !body.trim()) return failure("partial", "body-required");
	if (!authorization?.approved) return failure("auth_required", "explicit-session-authorization-required");
	if (!METHODS.has(authorization.method)) return failure("auth_required", "authorized-method-required");
	if (typeof authorization.sessionRef !== "string" || !authorization.sessionRef.trim()) {
		return failure("auth_required", "non-secret-session-reference-required");
	}
	return {
		status: "ready",
		adapterVersion: ADAPTER_VERSION,
		request: {
			projectId,
			chapter,
			bodyVersion,
			bodySha256: sha256(body),
			method: authorization.method,
			sessionRef: authorization.sessionRef,
		},
		body,
	};
}

export async function submitZhuque({ projectId, chapter, bodyVersion, body, authorization, transport }) {
	const prepared = buildZhuqueSubmission({ projectId, chapter, bodyVersion, body, authorization });
	if (prepared.status !== "ready") return prepared;
	if (typeof transport !== "function") return failure("auth_required", "authorized-transport-not-configured", { request: prepared.request });

	let response;
	try {
		// The injected transport owns the authorized web/API session. Do not put
		// cookies, headers, tokens or localStorage into this request object.
		response = await transport({ ...prepared.request, body: prepared.body });
	} catch (error) {
		return failure(normalizeFailure(error), "external-transport-failed", { request: prepared.request });
	}
	if (!response || typeof response !== "object") return failure("partial", "empty-external-response", { request: prepared.request });
	const evidence = response.evidence;
	const evaluated = evaluateZhuqueReceipt({
		body,
		submittedBody: response.submittedBody,
		evidence,
		metricId: response.metricId,
		receipt: response.receipt,
	});
	if (evaluated.state === "unverified") {
		return failure("schema_changed", evaluated.reason, { request: prepared.request });
	}
	return {
		status: "succeeded",
		adapterVersion: ADAPTER_VERSION,
		request: prepared.request,
		metric: evaluated,
		receipt: response.receipt,
	};
}
