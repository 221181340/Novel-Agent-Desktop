import { readdir, readFile, realpath } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import { resolveNovelRuntime } from "./novel-domain-router.mjs";
import { readCommittedProsePointer } from "./novel-prose-artifacts.mjs";
import { createHash } from "node:crypto";
import { canonicalStageJson } from "./novel-stage-job.mjs";

function deduplicate(traces) {
	const unique = new Map();
	for (const trace of traces) {
		if (typeof trace?.attemptId !== "string" || trace.usageIsAggregate === true || trace.spanKind === "aggregate") continue;
		if (!unique.has(trace.attemptId) || trace.status !== "started") unique.set(trace.attemptId, trace);
	}
	return [...unique.values()];
}
export function reportedNovelProseUsage(usage, failed) {
	if (!usage || typeof usage !== "object" || Array.isArray(usage)) return null;
	if (![usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usage.totalTokens, usage.reasoning, usage.cost?.total]
		.some(value => typeof value === "number" && Number.isFinite(value) && value > 0)) return null;
	return usage;
}
export function mergeNovelProseStageTrace(traces, trace) {
	const index = traces.findIndex(item => item.attemptId === trace.attemptId);
	if (index < 0) { traces.push(trace); return; }
	const previous = traces[index];
	if (!reportedNovelProseUsage(previous.usage) && reportedNovelProseUsage(trace.usage)) traces[index] = { ...previous, ...trace, usage: trace.usage };
}
export function summarizeNovelProseCosts(traces) {
	const unique = deduplicate(traces).map(trace => ({ ...trace, usage: reportedNovelProseUsage(trace.usage, trace.status === "failed" || trace.status === "incomplete" || ["length", "error", "aborted"].includes(trace.stopReason)) }));
	const numeric = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
	const sum = (field) => unique.reduce((total, trace) => total + (numeric(trace.usage?.[field]) ? trace.usage[field] : 0), 0);
	return {
		uniqueAttemptCount: unique.length,
		usageUnknownAttemptCount: unique.filter((trace) => !trace.usage).length,
		usagePartialAttemptCount: unique.filter(trace => trace.usage && !["input", "output", "totalTokens"].every(field => numeric(trace.usage[field]))).length,
		fieldUnknownAttemptCounts: Object.fromEntries(["input", "output", "cacheRead", "cacheWrite", "totalTokens", "reasoning"].map(field => [field, unique.filter(trace => !numeric(trace.usage?.[field])).length])),
		tokenTotalsScope: "known reported values only; missing fields remain unknown and totals are lower bounds",
		costUnknownAttemptCount: unique.filter((trace) => !numeric(trace.usage?.cost?.total)).length,
		incompleteAttemptCount: unique.filter((trace) => trace.status === "started" || ["length", "error", "aborted"].includes(trace.stopReason)).length,
		inputTokens: sum("input"), outputTokens: sum("output"), cacheReadTokens: sum("cacheRead"), cacheWriteTokens: sum("cacheWrite"),
		totalTokens: sum("totalTokens"), reasoningTokens: sum("reasoning"), reasoningScope: "diagnostic subset where adapter verified; never added to totalTokens or cost",
		knownCost: unique.reduce((total, trace) => total + (numeric(trace.usage?.cost?.total) ? trace.usage.cost.total : 0), 0),
		currency: "provider-reported", attemptIds: unique.map((trace) => trace.attemptId).sort(),
	};
}
export function summarizeNovelProseCostsByStage(traces) {
	const groups = new Map();
	for (const trace of deduplicate(traces)) {
		const stage = typeof trace.stage === "string" && trace.stage.trim() ? trace.stage : "unattributed";
		const list = groups.get(stage) ?? [];
		list.push(trace);
		groups.set(stage, list);
	}
	return Object.fromEntries([...groups.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([stage, list]) => [stage, summarizeNovelProseCosts(list)]));
}

export function summarizeNovelProseActionLedger(actions, stageLedger) {
	const jobsByRunId = new Map();
	for (const job of stageLedger) {
		const runId = job.identity?.runId;
		if (typeof runId !== "string" || !runId) continue;
		const jobs = jobsByRunId.get(runId) ?? [];
		jobs.push(job);
		jobsByRunId.set(runId, jobs);
	}
	const number = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
	const normalized = actions.map(action => {
		const jobs = jobsByRunId.get(action.runId) ?? [];
		const attempts = [...new Set(jobs.map(job => job.attemptId).filter(Boolean))].sort();
		return {
			...action,
			stageJobKeys: jobs.map(job => job.jobKey).sort(),
			attemptIds: attempts,
			stageJobCount: jobs.length,
			unknownUsageCount: jobs.filter(job => job.usage?.status === "unknown").length,
			partialUsageCount: jobs.filter(job => job.usage?.status === "partial").length,
			knownCost: jobs.reduce((total, job) => total + (number(job.usage?.cost?.total) ? job.usage.cost.total : 0), 0),
		};
	});
	return {
		schemaVersion: "novel-action-ledger-v1",
		actions: normalized,
		uniqueRunCount: new Set(normalized.map(action => action.runId)).size,
		unboundStageJobCount: stageLedger.filter(job => typeof job.identity?.runId === "string" && !normalized.some(action => action.runId === job.identity.runId)).length,
		phaseCoverage: Object.fromEntries([...new Set(normalized.flatMap(action => action.phases ?? []))].sort().map(phase => [phase, normalized.filter(action => action.phases?.includes(phase)).length])),
		knownCost: normalized.reduce((total, action) => total + action.knownCost, 0),
		unknownUsageCount: normalized.reduce((total, action) => total + action.unknownUsageCount, 0),
		note: "outer action bindings and persisted worker stage jobs are joined by stable runId; client-only click and final-display events are included only when persisted by the client",
	};
}

export async function readNovelProseCostReport(options) {
	const runtime = resolveNovelRuntime(options);
	const root = await realpath(runtime.project_directory);
	const traces = [];
	for (const directory of ["state/prose-inputs", "state/prose-revisions"]) {
		let entries;
		try { entries = await readdir(resolve(root, directory)); }
		catch (error) { if (error.code === "ENOENT") continue; throw error; }
		for (const name of entries.filter((name) => name.endsWith("-trace.json"))) {
			const file = await realpath(resolve(root, directory, name));
			const rel = relative(root, file);
			if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("prose cost trace escapes project");
			traces.push(JSON.parse(await readFile(file, "utf8")));
		}
	}
	const stageLedger = [];
	try {
		const jobNames = await readdir(resolve(root, "state/stage-jobs"));
		for (const jobKey of jobNames) {
			if (!/^[a-f0-9]{64}$/u.test(jobKey)) continue;
			const jobRoot = await realpath(resolve(root, "state/stage-jobs", jobKey));
			if (relative(root, jobRoot).startsWith("..") || isAbsolute(relative(root, jobRoot))) throw new Error("stage ledger escapes project");
			try {
				const identity = JSON.parse(await readFile(resolve(jobRoot, "identity.json"), "utf8"));
				let response = null;
				try { response = JSON.parse(await readFile(resolve(jobRoot, "response.json"), "utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
				if (response && response.responseSha256 !== createHash("sha256").update(canonicalStageJson(response.response)).digest("hex")) throw new Error("ledger response hash mismatch");
				if (response) mergeNovelProseStageTrace(traces, { attemptId: response.attemptId, chapter: identity.chapter, stage: identity.stage, status: "model-completed", stopReason: response.response.stopReason, usage: response.response.usage });
				let events = [];
				try { events = (await readFile(resolve(jobRoot, "events.jsonl"), "utf8")).split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line)); } catch (error) { if (error.code !== "ENOENT") throw error; }
				if (!response && runtime.story_mode === "long" && runtime.long_configuration?.profile === "short-craft-v1") {
					let started = events.find(event => event.status === "started");
					if (!started) {
						try { started = JSON.parse(await readFile(resolve(jobRoot, "status.json"), "utf8")); }
						catch (error) { if (error.code !== "ENOENT") throw error; }
					}
					// Count admitted but unanswered attempts even without a legacy trace.
					// A prepared-only job has not started and is not a provider attempt.
					if (started?.status === "started" && typeof started.attemptId === "string" && started.attemptId) {
						mergeNovelProseStageTrace(traces, { attemptId: started.attemptId, chapter: identity.chapter, stage: identity.stage, status: "started", usage: null });
					}
				}
				stageLedger.push({ jobKey, identity, attemptId: response?.attemptId ?? events.find((event) => event.attemptId)?.attemptId ?? null,
					statuses: [...new Set(events.map((event) => event.status))], usage: response?.usage ?? { status: "unknown", reason: "no response saved" } });
			} catch (error) { stageLedger.push({ jobKey, status: "ledger-read-failed", error: String(error?.message ?? error) }); }
		}
	} catch (error) { if (error.code !== "ENOENT") throw error; }
	const actions = [];
	try {
		const actionNames = await readdir(resolve(root, "state/stage-jobs/actions"));
		for (const runId of actionNames) {
			if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(runId)) continue;
			const actionRoot = await realpath(resolve(root, "state/stage-jobs/actions", runId));
			const actionRel = relative(root, actionRoot);
			if (actionRel.startsWith("..") || isAbsolute(actionRel)) throw new Error("prose action ledger escapes project");
			try {
				const binding = JSON.parse(await readFile(resolve(actionRoot, "binding.json"), "utf8"));
				const eventText = await readFile(resolve(actionRoot, "events.jsonl"), "utf8");
				const events = eventText.split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line));
				let clientEvents = [];
				try { clientEvents = (await readFile(resolve(actionRoot, "client-events.jsonl"), "utf8")).split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line)); }
				catch (error) { if (error.code !== "ENOENT") throw error; }
				const allEvents = [...events, ...clientEvents].sort((left, right) => String(left.at).localeCompare(String(right.at)));
				const violations = [];
				if (binding.runId !== runId || binding.binding?.projectId !== runtime.project_id) violations.push("binding-run-or-project-mismatch");
				if (allEvents.some(event => event.runId !== runId || event.projectId !== runtime.project_id)) violations.push("event-run-or-project-mismatch");
				const reviewResult = await (async () => { try { return JSON.parse(await readFile(resolve(actionRoot, "review-result.json"), "utf8")); } catch (error) { if (error.code === "ENOENT") return null; throw error; } })();
				actions.push({ runId, chapter: binding.binding?.chapter ?? null, targetScope: binding.binding?.targetScope ?? null,
					model: binding.binding?.model ?? null, bindingSha256: binding.bindingSha256 ?? null, eventCount: allEvents.length, clientEventCount: clientEvents.length,
					phases: [...new Set(allEvents.map(event => event.phase).filter(Boolean))], firstEventAt: allEvents[0]?.at ?? null,
					lastEventAt: allEvents.at(-1)?.at ?? null, reviewStatus: reviewResult?.reviewStatus ?? null, violations });
			} catch (error) { actions.push({ runId, eventCount: 0, phases: [], reviewStatus: null, violations: ["ledger-read-failed"], error: String(error?.message ?? error) }); }
		}
	} catch (error) { if (error.code !== "ENOENT") throw error; }
	const unique = deduplicate(traces);
	const current = options.chapter ? await readCommittedProsePointer(root, runtime.story_mode, options.chapter) : null;
	const chapterTraces = options.chapter ? unique.filter((trace) => trace.chapter === options.chapter) : [];
	const unattributedAttemptIds = unique.filter((trace) => !Number.isSafeInteger(trace.chapter) || !Number.isSafeInteger(trace.version)).map((trace) => trace.attemptId);
	return {
		schemaVersion: "novel-prose-cost-report-v1", projectId: runtime.project_id,
		chapter: options.chapter ?? null, currentVersion: current?.version ?? null,
		acceptanceStatus: current?.exportStatus ?? "not-recorded",
		attributionComplete: unattributedAttemptIds.length === 0, unattributedAttemptIds,
		currentVersionCost: current ? summarizeNovelProseCosts(chapterTraces.filter((trace) => trace.version <= current.version || trace.parentDraftVersion === current.version)) : null,
		versionCostScope: "chapter history through current version, including no-op and failed attempts against that version; not an acceptance proof",
		experimentTotal: summarizeNovelProseCosts(unique),
		stageCosts: summarizeNovelProseCostsByStage(unique),
		coverage: "controlled learning, draft, review and revision; outer planner/continuity session usage remains separate and is not silently counted as zero",
		stageLedger: { schemaVersion: "novel-stage-ledger-v1", jobs: stageLedger, uniqueAttemptCount: new Set(stageLedger.map((job) => job.attemptId).filter(Boolean)).size, unknownUsageCount: stageLedger.filter((job) => job.usage?.status === "unknown").length, note: "stage jobs and legacy traces share attemptId; totals are deduplicated by attemptId" },
		actionLedger: summarizeNovelProseActionLedger(actions, stageLedger),
	};
}
