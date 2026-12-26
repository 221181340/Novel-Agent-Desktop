import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { inspectStoryBriefProfiles } from "./character-profile-contract.mjs";
import { assertNovelResourceAllowed } from "./novel-domain-router.mjs";

function fail(message, details = {}) {
	console.error(JSON.stringify({ ok: false, error: message, ...details }));
	process.exit(2);
}

function parseArguments(argv) {
	const values = new Map();
	for (let index = 0; index < argv.length; index += 2) {
		const key = argv[index];
		const value = argv[index + 1];
		if (!key?.startsWith("--") || value === undefined) fail("Invalid arguments");
		values.set(key.slice(2), value);
	}
	return values;
}

function isWithin(parent, child) {
	const pathFromParent = relative(parent, child);
	return pathFromParent === "" || (!pathFromParent.startsWith("..") && !isAbsolute(pathFromParent));
}

function resolveProjectDirectoryById(projectId) {
	const normalizedProjectId = projectId.trim();
	if (!normalizedProjectId) fail("--project-id must not be empty");
	const projectsDirectory = resolve("novel-projects");
	if (!existsSync(projectsDirectory) || !statSync(projectsDirectory).isDirectory()) {
		fail("Novel projects directory does not exist", { projects_directory: projectsDirectory });
	}
	const matches = [];
	for (const entry of readdirSync(projectsDirectory, { withFileTypes: true })) {
		if (!entry.isDirectory()) continue;
		const directory = resolve(projectsDirectory, entry.name);
		if (!isWithin(projectsDirectory, directory)) continue;
		const manifestPath = resolve(directory, "project.json");
		if (!existsSync(manifestPath) || !statSync(manifestPath).isFile()) continue;
		try {
			const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			if (manifest?.project_id === normalizedProjectId) matches.push(directory);
		} catch {
			// Invalid unrelated manifests do not prevent resolving a valid project.
		}
	}
	if (matches.length > 1) {
		fail("Multiple novel project directories declare the same project_id", {
			project_id: normalizedProjectId,
			project_directories: matches,
		});
	}
	if (matches.length === 0) fail("Novel project does not exist", { project_id: normalizedProjectId });
	return matches[0];
}

function inspectCandidate(path, source, version) {
	if (!existsSync(path) || !statSync(path).isFile()) return { path, source, version, valid: false, reason: "missing" };
	const content = readFileSync(path, "utf8");
	if (content.trim().length === 0) return { path, source, version, valid: false, reason: "empty" };
	const profileContract = inspectStoryBriefProfiles(content, { allowLegacy: true });
	if (!profileContract.ok) return { path, source, version, valid: false, reason: profileContract.reason, ...profileContract };
	return {
		path,
		source,
		version,
		valid: true,
		has_character_prose_profiles: true,
		profile_contract: profileContract.profile_contract,
		profiles: profileContract.profiles,
	};
}

const argumentsMap = parseArguments(process.argv.slice(2));
const projectDirectoryArgument = argumentsMap.get("project-dir");
const projectIdArgument = argumentsMap.get("project-id");
if (!projectDirectoryArgument && !projectIdArgument) fail("--project-dir or --project-id is required");
const consumer = argumentsMap.get("consumer") ?? "default";
if (consumer !== "default" && consumer !== "chapter") fail("--consumer must be default or chapter", { consumer });

const projectDirectory = projectDirectoryArgument
	? resolve(projectDirectoryArgument)
	: resolveProjectDirectoryById(projectIdArgument);
if (projectIdArgument && projectDirectoryArgument) {
	const manifestPath = resolve(projectDirectory, "project.json");
	let manifestProjectId = null;
	try {
		manifestProjectId = JSON.parse(readFileSync(manifestPath, "utf8"))?.project_id ?? null;
	} catch {
		fail("Project manifest is not valid", { project_directory: projectDirectory, manifest_path: manifestPath });
	}
	if (manifestProjectId !== projectIdArgument.trim()) {
		fail("--project-id does not match --project-dir", {
			project_id: projectIdArgument.trim(),
			manifest_project_id: manifestProjectId,
			project_directory: projectDirectory,
		});
	}
}
try {
	assertNovelResourceAllowed({
		workspaceRoot: process.cwd(),
		projectId: projectIdArgument,
		projectDirectory,
		resourceId: "artifact-contract:long-v1",
	});
} catch (error) {
	fail("Story Brief resolver is blocked by the novel runtime domain router", {
		project_directory: projectDirectory,
		reason: error instanceof Error ? error.message : String(error),
	});
}
const planningDirectory = resolve(projectDirectory, "planning");
if (!existsSync(planningDirectory) || !statSync(planningDirectory).isDirectory()) {
	fail("Project planning directory does not exist", { project_directory: projectDirectory });
}

const specified = argumentsMap.get("specified");
if (specified) {
	const specifiedPath = resolve(isAbsolute(specified) ? specified : resolve(projectDirectory, specified));
	if (!isWithin(projectDirectory, specifiedPath)) fail("Specified Story Brief escapes the project directory", { specified_path: specifiedPath });
	const result = inspectCandidate(specifiedPath, "user_specified", null);
	if (!result.valid) fail("Specified Story Brief is not valid", { rejected: [result] });
	console.log(JSON.stringify({ ok: true, project_id: projectIdArgument?.trim() ?? null, project_directory: projectDirectory, selected: result, rejected: [], consumer }));
	process.exit(0);
}

const versioned = readdirSync(planningDirectory, { withFileTypes: true })
	.filter((entry) => entry.isFile())
	.map((entry) => ({ entry, match: /^story-brief-v(\d+)\.md$/iu.exec(entry.name) }))
	.filter(({ match }) => match !== null)
	.map(({ entry, match }) => ({ path: resolve(planningDirectory, entry.name), source: "latest_versioned", version: Number(match[1]) }))
	.sort((left, right) => right.version - left.version);

const candidates = [...versioned, { path: resolve(planningDirectory, "story-brief.md"), source: "legacy_unversioned", version: null }];
const inspected = candidates.map(({ path, source, version }) => inspectCandidate(path, source, version));
const selected = inspected.find((candidate) => candidate.valid);
if (!selected) fail("No valid Story Brief with Character Prose Profiles was found", { rejected: inspected });

console.log(JSON.stringify({ ok: true, project_id: projectIdArgument?.trim() ?? null, project_directory: projectDirectory, selected, rejected: inspected.filter((candidate) => !candidate.valid), consumer }));
