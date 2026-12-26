import { createHash, randomUUID } from "node:crypto";
import { access, copyFile, mkdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { RULE_RELATIONS, RULE_SCHEMA_VERSION } from "./constants.mjs";
import { jsonText, jsonlText, readJson, readJsonl, recoverFileTransactions, writeFilesTransactionAtomic, writeJsonAtomic } from "./io.mjs";
import { knowledgePaths } from "./paths.mjs";
import { prepareSkillIndexSnapshot } from "./retrieval.mjs";
import { validateRuleStore } from "./rule-evolution.mjs";
import { ValidationError } from "./schemas.mjs";

async function pathExists(path) {
	try {
		await access(path);
		return true;
	} catch (error) {
		if (error && typeof error === "object" && error.code === "ENOENT") return false;
		throw error;
	}
}

function digest(value) {
	return createHash("sha256").update(value).digest("hex").toUpperCase();
}

function deterministicConceptId(rule) {
	if (typeof rule.concept_id === "string" && rule.concept_id.trim()) return rule.concept_id;
	const legacyIdentity = rule.rule_id ?? JSON.stringify(rule);
	return `CONCEPT-LEGACY-${digest(legacyIdentity).slice(0, 16)}`;
}

function normalizeLegacyRule(rule, timestamp) {
	const conceptId = deterministicConceptId(rule);
	const ruleVersionId = `${conceptId}:V1`;
	return {
		...rule,
		concept_id: conceptId,
		rule_version_id: ruleVersionId,
		version: 1,
		status: "active",
		active: true,
		supersedes: [],
		split_from: [],
		merged_from: [],
		target_skills: rule.target_skills ?? [rule.primary_skill, ...(rule.secondary_skills ?? [])],
		created_at: rule.created_at ?? timestamp,
		updated_at: rule.updated_at ?? timestamp,
	};
}

export async function planLegacyRuleMigration(root, { timestamp = new Date().toISOString() } = {}) {
	const paths = knowledgePaths(root);
	const [masterRules, existingVersions, legacyEvidence, legacyHistory] = await Promise.all([
		readJsonl(paths.masterRules),
		readJsonl(paths.ruleVersions),
		readJsonl(paths.ruleEvidence),
		readJsonl(paths.ruleHistory),
	]);
	const masterIsCurrent = masterRules.every((rule) => rule.rule_version_id && rule.status);
	if (masterRules.length === 0 || (masterIsCurrent && existingVersions.length >= masterRules.length)) {
		return {
			required: false,
			counts: {
				master_rules: masterRules.length,
				rule_versions: existingVersions.length,
				rule_evidence: legacyEvidence.length,
				rule_history: legacyHistory.length,
			},
		};
	}
	if (existingVersions.length > 0) throw new ValidationError("legacy migration refuses a partially populated rule_versions.jsonl");
	const normalizedRules = masterRules.map((rule) => normalizeLegacyRule(rule, timestamp));
	const byLegacyRuleId = new Map();
	for (let index = 0; index < masterRules.length; index += 1) {
		const legacyId = masterRules[index].rule_id;
		if (!legacyId) throw new ValidationError("legacy master rule lacks rule_id");
		if (byLegacyRuleId.has(legacyId)) throw new ValidationError(`duplicate legacy rule_id: ${legacyId}`);
		byLegacyRuleId.set(legacyId, normalizedRules[index]);
	}
	const ruleEvidence = legacyEvidence.map((row) => {
		const target = row.rule_version_id
			? normalizedRules.find((rule) => rule.rule_version_id === row.rule_version_id)
			: byLegacyRuleId.get(row.rule_id);
		if (!target) throw new ValidationError(`legacy evidence references missing rule: ${row.rule_id ?? row.rule_version_id}`);
		return {
			...row,
			concept_id: target.concept_id,
			rule_version_id: target.rule_version_id,
			applicable_boundary: row.applicable_boundary ?? row.support_or_challenge_reason,
		};
	});
	const evidenceIds = new Set(ruleEvidence.map((row) => row.evidence_id));
	const ruleHistory = legacyHistory.map((row, index) => {
		if (row.history_id && row.transaction_id && row.action) return row;
		const target = byLegacyRuleId.get(row.rule_id);
		if (!target) throw new ValidationError(`legacy history references missing rule: ${row.rule_id}`);
		const affectedEvidence = row.affected_evidence ?? [];
		for (const evidenceId of affectedEvidence) {
			if (!evidenceIds.has(evidenceId)) throw new ValidationError(`legacy history references missing evidence: ${evidenceId}`);
		}
		const action = RULE_RELATIONS.includes(row.change_type) ? row.change_type : "support";
		return {
			...row,
			history_id: `MIGRATION:${digest(JSON.stringify(row)).slice(0, 20)}:${index + 1}`,
			transaction_id: "LEGACY-MIGRATION",
			action,
			concept_id: target.concept_id,
			source_rule_version_ids: [target.rule_version_id],
			result_rule_version_ids: [target.rule_version_id],
			status_changes: [],
			evidence_ids: affectedEvidence,
			reason: row.change_reason ?? "Legacy history migrated without changing its source record",
			created_at: row.updated_at ?? timestamp,
		};
	});
	const state = {
		ruleVersions: normalizedRules,
		masterRules: normalizedRules,
		ruleEvidence,
		ruleHistory,
		unresolvedConflicts: await readJsonl(paths.unresolvedConflicts),
	};
	validateRuleStore(state);
	if (state.masterRules.length !== masterRules.length || state.ruleEvidence.length !== legacyEvidence.length || state.ruleHistory.length !== legacyHistory.length) {
		throw new ValidationError("legacy migration changed rule, evidence, or history counts");
	}
	return {
		required: true,
		state,
		counts: {
			master_rules: masterRules.length,
			rule_versions: normalizedRules.length,
			rule_evidence: legacyEvidence.length,
			rule_history: legacyHistory.length,
		},
	};
}

export async function createRuleMigrationBackup(root, { timestamp = new Date().toISOString() } = {}) {
	const paths = knowledgePaths(root);
	const backupId = `${timestamp.replaceAll(/[:.]/gu, "-")}-${randomUUID().slice(0, 8)}`;
	const directory = join(paths.ruleMigrationBackups, backupId);
	await mkdir(directory, { recursive: true });
	const sourcePaths = [paths.masterRules, paths.ruleVersions, paths.ruleEvidence, paths.ruleHistory];
	const files = [];
	for (const sourcePath of sourcePaths) {
		if (!await pathExists(sourcePath)) {
			files.push({ path: sourcePath, exists: false, sha256: null, size: 0, row_count: 0 });
			continue;
		}
		const content = await readFile(sourcePath);
		const destination = join(directory, basename(sourcePath));
		await copyFile(sourcePath, destination);
		const details = await stat(sourcePath);
		files.push({
			path: sourcePath,
			backup_path: destination,
			exists: true,
			sha256: digest(content),
			size: details.size,
			row_count: content.toString("utf8").split(/\r?\n/u).filter((line) => line.trim()).length,
		});
	}
	const manifest = {
		schema_version: RULE_SCHEMA_VERSION,
		backup_id: backupId,
		created_at: timestamp,
		files,
	};
	await writeJsonAtomic(join(directory, "sha256-manifest.json"), manifest);
	return { directory, manifest };
}

export async function migrateLegacyRuleData({
	root,
	confirmed = false,
	timestamp = new Date().toISOString(),
	injectFailureAfterReplacements = undefined,
}) {
	if (!confirmed) throw new Error("legacy rule migration requires explicit confirmation");
	const paths = knowledgePaths(root);
	await recoverFileTransactions({ transactionRoot: paths.ruleTransactions, allowedRoot: paths.root });
	const plan = await planLegacyRuleMigration(root, { timestamp });
	if (!plan.required) return { migrated: false, reason: "migration_not_required", counts: plan.counts };
	const backup = await createRuleMigrationBackup(root, { timestamp });
	const currentIndexState = await readJson(paths.skillIndexState, { generation: 0 });
	const currentCacheState = await readJson(paths.packCacheState, { current_generation: 0 });
	const generation = Math.max(currentIndexState.generation ?? 0, currentCacheState.current_generation ?? 0) + 1;
	const transactionId = `RULE-MIGRATION-${randomUUID()}`;
	const indexSnapshot = await prepareSkillIndexSnapshot(root, {
		masterRules: plan.state.masterRules,
		ruleEvidence: plan.state.ruleEvidence,
		generation,
		transactionId,
		timestamp,
	});
	const files = [
		{ path: paths.ruleVersions, content: jsonlText(plan.state.ruleVersions) },
		{ path: paths.masterRules, content: jsonlText(plan.state.masterRules) },
		{ path: paths.ruleEvidence, content: jsonlText(plan.state.ruleEvidence) },
		{ path: paths.ruleHistory, content: jsonlText(plan.state.ruleHistory) },
		...indexSnapshot.files,
		{
			path: join(backup.directory, "migration-result.json"),
			content: jsonText({ transaction_id: transactionId, counts: plan.counts, completed_at: timestamp }),
		},
	];
	await writeFilesTransactionAtomic({
		transactionRoot: paths.ruleTransactions,
		allowedRoot: paths.root,
		transactionId,
		files,
		injectFailureAfterReplacements,
	});
	return {
		migrated: true,
		transaction_id: transactionId,
		backup_directory: backup.directory,
		counts: plan.counts,
		index_generation: generation,
	};
}
