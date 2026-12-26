import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STORY_MODES = Object.freeze(["long", "short"]);
export const RESOURCE_DOMAINS = Object.freeze(["long", "short", "shared"]);
export const DEFAULT_STORY_MODE = "long";

const LONG_REQUIRED_RESOURCE_IDS = [
	"workflow:long-v1", "tool:novel-prose", "tool:novel-workflow-helpers", "artifact-contract:long-v1", "knowledge:long-fixed-core",
	"prompt:long-writer-v2", "prompt:long-chapter-outline-v2", "prompt:long-planning-v2", "tool:long-fusion-runtime",
	...["story-innovation", "story-director", "outline-planner", "volume-planner", "chapter-planner", "prose-writer", "editor", "reviser", "continuity-manager"].map(name => `skill:novel-${name}`),
];

const SCRIPT_WORKSPACE_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

function isWithin(parent, child) {
	const pathFromParent = relative(parent, child);
	return pathFromParent === "" || (!pathFromParent.startsWith("..") && !isAbsolute(pathFromParent));
}

export function normalizeStoryMode(value) {
	if (value === undefined || value === null || value === "") return DEFAULT_STORY_MODE;
	if (!STORY_MODES.includes(value)) throw new Error(`invalid story_mode: ${String(value)}`);
	return value;
}

export function storyModeFromManifest(manifest) {
	return normalizeStoryMode(manifest?.story_mode);
}

export function allowedDomainsForStoryMode(storyMode) {
	const normalized = normalizeStoryMode(storyMode);
	return Object.freeze(["shared", normalized]);
}

export function resourceDomainAllowed(storyMode, resourceDomain) {
	if (!RESOURCE_DOMAINS.includes(resourceDomain)) throw new Error(`invalid resource domain: ${String(resourceDomain)}`);
	return allowedDomainsForStoryMode(storyMode).includes(resourceDomain);
}

export function registryPath(workspaceRoot = SCRIPT_WORKSPACE_ROOT) {
	return resolve(workspaceRoot, "novel-domains", "resource-registry.json");
}

function resourceWorkspaceRoot(workspaceRoot = SCRIPT_WORKSPACE_ROOT) {
	const requestedRoot = resolve(workspaceRoot);
	if (!existsSync(registryPath(requestedRoot))) {
		throw new Error(`novel resource registry is missing: ${registryPath(requestedRoot)}`);
	}
	return requestedRoot;
}

export function readResourceRegistry(workspaceRoot = SCRIPT_WORKSPACE_ROOT) {
	const path = registryPath(resourceWorkspaceRoot(workspaceRoot));
	const registry = JSON.parse(readFileSync(path, "utf8"));
	if (registry?.schema_version !== "novel-resource-registry-v1" || !Array.isArray(registry.resources)) {
		throw new Error(`invalid novel resource registry: ${path}`);
	}
	for (const resource of registry.resources) {
		if (
			typeof resource?.id !== "string" ||
			typeof resource?.type !== "string" ||
			!RESOURCE_DOMAINS.includes(resource?.domain) ||
			!Array.isArray(resource?.paths) ||
			resource.paths.some((resourcePath) => typeof resourcePath !== "string" || !resourcePath.trim())
		) {
			throw new Error(`invalid novel resource registration in ${path}`);
		}
	}
	return registry;
}

function registeredResourceById(registry, resourceId) {
	const requestedId = String(resourceId ?? "").trim();
	if (!requestedId) throw new Error("novel resource id must not be empty");
	const exact = registry.resources.find((candidate) => candidate.id === requestedId);
	if (exact) return exact;
	if (requestedId.includes(":")) throw new Error(`novel resource is not registered: ${requestedId}`);

	const matches = registry.resources.filter((candidate) => candidate.id.slice(candidate.id.indexOf(":") + 1) === requestedId);
	if (matches.length === 1) return matches[0];
	if (matches.length > 1) {
		throw new Error(
			`novel resource id is ambiguous: ${requestedId}; use one of ${matches.map((candidate) => candidate.id).join(", ")}`,
		);
	}
	throw new Error(`novel resource is not registered: ${requestedId}`);
}

function readDomainRuntimePolicy(workspaceRoot, storyMode) {
	const domainDirectory = storyMode === "short" ? "short-form" : storyMode;
	const path = resolve(workspaceRoot, "novel-domains", domainDirectory, "domain.json");
	if (!existsSync(path) || !statSync(path).isFile()) {
		throw new Error(`novel domain manifest does not exist: ${path}`);
	}
	const manifest = JSON.parse(readFileSync(path, "utf8"));
	const policy = manifest?.runtime_ready;
	if (
		manifest?.schema_version !== "novel-domain-v1" ||
		manifest?.domain !== storyMode ||
		policy?.strategy !== "registered_resources_exist" ||
		!Array.isArray(policy?.required_resource_ids) ||
		policy.required_resource_ids.length === 0 ||
		policy.required_resource_ids.some((resourceId) => typeof resourceId !== "string" || !resourceId.trim())
	) {
		throw new Error(`invalid novel domain runtime policy: ${path}`);
	}
	return { path, policy };
}

function resolveRequiredResources(registry, workspaceRoot, storyMode, requiredResourceIds) {
	const missingResourceIds = [];
	const missingResourcePaths = [];
	for (const resourceId of requiredResourceIds) {
		const resource = registry.resources.find((candidate) => candidate.id === resourceId);
		const expectedType = resourceId.slice(0, resourceId.indexOf(":")).replaceAll("-", "_");
		if (!resource || !(storyMode === "long" ? ["long", "shared"].includes(resource.domain) : resource.domain === storyMode) || resource.type !== expectedType || !resource.paths.length) {
			missingResourceIds.push(resourceId);
			continue;
		}
		for (const resourcePath of resource.paths) {
			const entrypoint = storyMode === "long" && resource.type === "skill" && resourcePath.endsWith("/**")
				? `${resourcePath.slice(0, -3)}/SKILL.md` : resourcePath;
			const candidate = resolve(workspaceRoot, entrypoint);
			if (!isWithin(workspaceRoot, candidate) || !existsSync(candidate) || !statSync(candidate).isFile() || (storyMode === "long" && statSync(candidate).size === 0)) {
				missingResourcePaths.push(entrypoint);
			}
		}
	}
	return { missingResourceIds, missingResourcePaths };
}

function readProjectManifest(projectDirectory) {
	const manifestPath = resolve(projectDirectory, "project.json");
	if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) {
		throw new Error(`novel project manifest does not exist: ${manifestPath}`);
	}
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	if (manifest?.schema_version !== "1.0" || typeof manifest?.project_id !== "string") {
		throw new Error(`invalid novel project manifest: ${manifestPath}`);
	}
	return { manifest, manifestPath };
}

function projectDirectoryById(workspaceRoot, projectId) {
	const normalizedProjectId = String(projectId ?? "").trim();
	if (!normalizedProjectId) throw new Error("project_id must not be empty");
	const projectsRoot = resolve(workspaceRoot, "novel-projects");
	if (!existsSync(projectsRoot) || !statSync(projectsRoot).isDirectory()) {
		throw new Error(`novel projects directory does not exist: ${projectsRoot}`);
	}
	const matches = [];
	for (const entry of readdirSync(projectsRoot, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const directory = resolve(projectsRoot, entry.name);
		if (!isWithin(projectsRoot, directory)) continue;
		try {
			if (readProjectManifest(directory).manifest.project_id === normalizedProjectId) matches.push(directory);
		} catch {
			// Invalid unrelated manifests do not prevent resolving a valid project.
		}
	}
	if (matches.length > 1) throw new Error(`multiple novel project directories declare project_id ${normalizedProjectId}`);
	if (matches.length === 0) throw new Error(`novel project does not exist: ${normalizedProjectId}`);
	return matches[0];
}

function currentProjectId(workspaceRoot) {
	const currentPath = resolve(workspaceRoot, "novel-projects", "current-project.json");
	if (!existsSync(currentPath)) throw new Error("no current novel project");
	const current = JSON.parse(readFileSync(currentPath, "utf8"));
	if (typeof current?.project_id !== "string" || !current.project_id.trim()) {
		throw new Error(`invalid current project pointer: ${currentPath}`);
	}
	return current.project_id.trim();
}

function directArtifactCandidates(projectDirectory, relativeDirectory, pattern, chapterGroup, versionGroup) {
	const directory = resolve(projectDirectory, relativeDirectory);
	if (!isWithin(projectDirectory, directory) || !existsSync(directory) || !statSync(directory).isDirectory()) return [];
	const candidates = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (!entry.isFile() || entry.isSymbolicLink()) continue;
		const match = pattern.exec(entry.name);
		pattern.lastIndex = 0;
		if (!match) continue;
		const absolutePath = resolve(directory, entry.name);
		if (!isWithin(projectDirectory, absolutePath)) continue;
		const state = statSync(absolutePath);
		candidates.push({
			absolutePath,
			relativePath: relative(projectDirectory, absolutePath).replaceAll("\\", "/"),
			chapter: chapterGroup === undefined ? null : Number.parseInt(match[chapterGroup], 10),
			version: versionGroup === undefined || match[versionGroup] === undefined
				? 0
				: Number.parseInt(match[versionGroup], 10),
			modifiedMs: state.mtimeMs,
		});
	}
	return candidates.filter((candidate) => candidate.chapter === null || Number.isSafeInteger(candidate.chapter));
}

function newestCandidate(candidates) {
	return [...candidates].sort((left, right) => (
		right.version - left.version
		|| right.modifiedMs - left.modifiedMs
		|| left.absolutePath.localeCompare(right.absolutePath)
	))[0] ?? null;
}

function newestByChapter(candidates) {
	const selected = new Map();
	for (const candidate of candidates) {
		const current = selected.get(candidate.chapter);
		if (!current || newestCandidate([current, candidate]) === candidate) selected.set(candidate.chapter, candidate);
	}
	return [...selected.entries()].sort(([left], [right]) => left - right);
}

function buildShortPersistedCheckpoint(projectDirectory) {
	const fixedDefinitions = [
		["creation_brief", "planning", /^creation-brief\.json$/u],
		["premise", "planning", /^premise-contract(?:-v(\d+))?\.json$/u],
		["story_lead", "planning", /^story-lead(?:-v(\d+))?\.md$/u],
		["full_outline", "planning", /^full-outline(?:-v(\d+))?\.md$/u],
		["continuity", "state", /^continuity(?:-v(\d+))?\.md$/u],
	];
	const selectedArtifacts = [];
	const artifactPaths = {};
	for (const [key, relativeDirectory, pattern] of fixedDefinitions) {
		const candidate = newestCandidate(directArtifactCandidates(projectDirectory, relativeDirectory, pattern, undefined, 1));
		artifactPaths[key] = candidate?.absolutePath ?? null;
		if (candidate) selectedArtifacts.push(candidate);
	}

	const chapterOutlines = newestByChapter(directArtifactCandidates(
		projectDirectory,
		"planning/chapter-outline",
		/^chapter-(\d+)-outline(?:-v(\d+))?\.md$/u,
		1,
		2,
	));
	const chapterDrafts = newestByChapter(directArtifactCandidates(
		projectDirectory,
		"chapters",
		/^chapter-(\d+)(?:-v(\d+))?\.md$/u,
		1,
		2,
	));
	const chapterFinals = new Map(newestByChapter(directArtifactCandidates(
		projectDirectory,
		"chapters/final",
		/^chapter-(\d+)(?:-v(\d+))?\.md$/u,
		1,
		2,
	)));
	const chapterProse = chapterDrafts.map(([chapter, draft]) => [chapter, chapterFinals.get(chapter) ?? draft]);
	for (const [chapter, final] of chapterFinals) {
		if (!chapterProse.some(([candidateChapter]) => candidateChapter === chapter)) chapterProse.push([chapter, final]);
	}
	chapterProse.sort(([left], [right]) => left - right);
	artifactPaths.chapter_outlines = Object.fromEntries(chapterOutlines.map(([chapter, candidate]) => [String(chapter), candidate.absolutePath]));
	artifactPaths.chapter_prose = Object.fromEntries(chapterProse.map(([chapter, candidate]) => [String(chapter), candidate.absolutePath]));
	selectedArtifacts.push(...chapterOutlines.map(([, candidate]) => candidate), ...chapterProse.map(([, candidate]) => candidate));

	return {
		schema_version: "novel-persisted-checkpoint-v1",
		project_directory: projectDirectory,
		artifact_paths: artifactPaths,
		fingerprint_algorithm: "sha256-16",
		fingerprints: Object.fromEntries(selectedArtifacts.map((artifact) => [
			artifact.relativePath,
			createHash("sha256").update(readFileSync(artifact.absolutePath)).digest("hex").slice(0, 16),
		])),
	};
}

/** @param {{ workspaceRoot?: string, projectId?: string, projectDirectory?: string }} options */
export function resolveNovelRuntime({ workspaceRoot = SCRIPT_WORKSPACE_ROOT, projectId, projectDirectory } = {}) {
	const root = resolve(workspaceRoot);
	const directory = projectDirectory
		? resolve(projectDirectory)
		: projectDirectoryById(root, projectId ?? currentProjectId(root));
	const projectsRoot = resolve(root, "novel-projects");
	if (!isWithin(projectsRoot, directory)) {
		throw new Error(
			`novel project escapes projects root: ${directory}; use --project-id <project_id> instead of constructing --project-dir`,
		);
	}
	const { manifest, manifestPath } = readProjectManifest(directory);
	if (projectId && manifest.project_id !== String(projectId).trim()) {
		throw new Error(`project_id does not match project manifest: ${manifestPath}`);
	}
	const storyMode = storyModeFromManifest(manifest);
	const longConfiguration = storyMode === "long"
		? {
			profile: manifest.long_creation_profile ?? "legacy",
			learningRelease: manifest.long_learning_release ?? null,
			learningManifestSha256: manifest.long_learning_manifest_sha256 ?? null,
			chapterPlanningMode: manifest.long_chapter_planning_mode ?? "legacy",
			contextProjection: manifest.long_context_projection ?? "legacy",
		}
		: null;
	const resourceRoot = resourceWorkspaceRoot(root);
	const registry = readResourceRegistry(resourceRoot);
	const allowedDomains = allowedDomainsForStoryMode(storyMode);
	const resources = registry.resources.filter((resource) => allowedDomains.includes(resource.domain));
	const workflowReady = resources.some((resource) => resource.type === "workflow" && resource.domain === storyMode);
	const skillCount = resources.filter((resource) => resource.type === "skill" && resource.domain === storyMode && resource.id !== "skill:novel-learner").length;
	let runtimeReady = workflowReady && skillCount > 0;
	let runtimeRequirements;
	if (storyMode === "long") {
		const { missingResourceIds, missingResourcePaths } = resolveRequiredResources(registry, resourceRoot, storyMode, LONG_REQUIRED_RESOURCE_IDS);
		runtimeReady = missingResourceIds.length === 0 && missingResourcePaths.length === 0;
		runtimeRequirements = { strategy: "registered_entrypoints_exist", required_resource_ids: LONG_REQUIRED_RESOURCE_IDS,
			missing_resource_ids: missingResourceIds, missing_resource_paths: missingResourcePaths };
	}
	if (storyMode === "short") {
		const { path: policyPath, policy } = readDomainRuntimePolicy(resourceRoot, storyMode);
		const { missingResourceIds, missingResourcePaths } = resolveRequiredResources(
			registry,
			resourceRoot,
			storyMode,
			policy.required_resource_ids,
		);
		runtimeReady = missingResourceIds.length === 0 && missingResourcePaths.length === 0;
		runtimeRequirements = {
			strategy: policy.strategy,
			policy_path: policyPath,
			required_resource_ids: policy.required_resource_ids,
			missing_resource_ids: missingResourceIds,
			missing_resource_paths: missingResourcePaths,
		};
	}
	return {
		schema_version: "novel-runtime-context-v1",
		project_id: manifest.project_id,
		project_directory: directory,
		manifest_path: manifestPath,
		story_mode: storyMode,
		story_mode_source: manifest.story_mode === undefined ? "legacy_default" : "manifest",
		allowed_domains: allowedDomains,
		forbidden_domains: RESOURCE_DOMAINS.filter((domain) => !allowedDomains.includes(domain)),
		resource_ids: resources.map((resource) => resource.id),
		runtime_ready: runtimeReady,
		blocked_reason: runtimeReady
			? null
			: storyMode === "short"
				? "short_creation_resources_incomplete"
				: "long_creation_resources_incomplete",
		...(storyMode === "short" ? { persisted_checkpoint: buildShortPersistedCheckpoint(directory) } : {}),
		...(storyMode === "long" ? { long_configuration: longConfiguration } : {}),
		...(runtimeRequirements ? { runtime_requirements: runtimeRequirements } : {}),
	};
}

/** @param {{ workspaceRoot?: string, projectId?: string, projectDirectory?: string, resourceId: string }} options */
export function assertNovelResourceAllowed({ workspaceRoot = SCRIPT_WORKSPACE_ROOT, projectId, projectDirectory, resourceId }) {
	const runtime = resolveNovelRuntime({ workspaceRoot, projectId, projectDirectory });
	const registry = readResourceRegistry(workspaceRoot);
	const resource = registeredResourceById(registry, resourceId);
	if (!resourceDomainAllowed(runtime.story_mode, resource.domain)) {
		throw new Error(
			`novel resource domain blocked: project=${runtime.project_id} story_mode=${runtime.story_mode} resource=${resourceId} resource_domain=${resource.domain}`,
		);
	}
	return { ...runtime, requested_resource: resource };
}

function parseArguments(argv) {
	const [command, ...values] = argv;
	const named = {};
	for (let index = 0; index < values.length; index += 1) {
		const key = values[index];
		const value = values[index + 1];
		if (!key?.startsWith("--") || value === undefined) throw new Error("invalid arguments");
		named[key.slice(2).replaceAll("-", "_")] = value;
		index += 1;
	}
	return { command, named };
}

function runCli() {
	const { command, named } = parseArguments(process.argv.slice(2));
	const options = {
		workspaceRoot: named.root ? resolve(named.root) : process.cwd(),
		projectId: named.project_id,
		projectDirectory: named.project_dir,
	};
	if (command === "resolve") return resolveNovelRuntime(options);
	if (command === "assert") {
		if (!named.resource_id) throw new Error("--resource-id is required");
		return assertNovelResourceAllowed({ ...options, resourceId: named.resource_id });
	}
	throw new Error("commands: resolve, assert");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	try {
		console.log(JSON.stringify(runCli(), null, 2));
	} catch (error) {
		console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
		process.exitCode = 2;
	}
}
