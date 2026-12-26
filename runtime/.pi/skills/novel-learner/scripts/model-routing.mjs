export const MODEL_ROUTING_VERSION = "1.6.0";

const THINKING_LEVELS = Object.freeze(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const CONTEXT_ESTIMATE_CHARACTERS_PER_TOKEN = 1.5;
const CONTEXT_SAFETY_TOKENS = 4_096;

export const MODEL_PROFILES = Object.freeze({
	luna_max: Object.freeze({
		profile_id: "luna_max",
		provider: "openai-codex",
		model: "gpt-5.6-luna",
		thinking: "max",
		ordinary_thinking: "max",
		critical_thinking: "max",
		speed_mode: "fast",
		service_tier: "priority",
		context_window_tokens: 272_000,
		maximum_output_tokens: 128_000,
	}),
	luna: Object.freeze({
		profile_id: "luna",
		provider: "openai-codex",
		model: "gpt-5.6-luna",
		thinking: "xhigh",
		ordinary_thinking: "xhigh",
		critical_thinking: "xhigh",
		speed_mode: "fast",
		service_tier: "priority",
		context_window_tokens: 272_000,
		maximum_output_tokens: 128_000,
	}),
	sol: Object.freeze({
		profile_id: "sol",
		provider: "openai-codex",
		model: "gpt-5.6-sol",
		thinking: "high",
		ordinary_thinking: "high",
		critical_thinking: "high",
		speed_mode: "fast",
		service_tier: "priority",
		context_window_tokens: 272_000,
		maximum_output_tokens: 128_000,
	}),
	sol_xhigh: Object.freeze({
		profile_id: "sol_xhigh",
		provider: "openai-codex",
		model: "gpt-5.6-sol",
		thinking: "xhigh",
		ordinary_thinking: "xhigh",
		critical_thinking: "xhigh",
		speed_mode: "fast",
		service_tier: "priority",
		context_window_tokens: 272_000,
		maximum_output_tokens: 128_000,
	}),
});

export const TASK_MODEL_ROUTES = Object.freeze({
	semantic_unit: Object.freeze({ profile_id: "luna", reasoning_class: "ordinary" }),
	knowledge_selection: Object.freeze({ profile_id: "luna", reasoning_class: "ordinary" }),
	chapter_cards: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	story_arcs: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	story_focus_arbitration: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	classification: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	mechanism_evidence: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	emotion_supplement: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	focus_chapter: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	focus_learning: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_chapter: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_scenes: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_prose: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_editor: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_bundle: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	opening_evidence: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	single_book_observation_group: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	synthesis_structure_experience: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	synthesis_knowledge_compilation: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
	cross_book_rules: Object.freeze({ profile_id: "sol_xhigh", reasoning_class: "critical" }),
	final_audit: Object.freeze({ profile_id: "sol", reasoning_class: "critical" }),
});

function validateProfile(profileId, profile) {
	if (!profile || typeof profile !== "object") throw new Error(`model profile ${profileId} is missing`);
	if (profile.profile_id !== profileId) throw new Error(`model profile identity mismatch: ${profileId}`);
	for (const field of ["provider", "model", "thinking", "ordinary_thinking", "critical_thinking", "speed_mode", "service_tier"]) {
		if (typeof profile[field] !== "string" || !profile[field].trim()) throw new Error(`model profile ${profileId}.${field} is required`);
	}
	if (profile.speed_mode !== "fast") throw new Error(`model profile ${profileId}.speed_mode must be fast`);
	if (profile.service_tier !== "priority") throw new Error(`model profile ${profileId}.service_tier must be priority`);
	for (const field of ["thinking", "ordinary_thinking", "critical_thinking"]) {
		if (!THINKING_LEVELS.includes(profile[field])) throw new Error(`model profile ${profileId}.${field} is invalid`);
	}
	if (!Number.isInteger(profile.context_window_tokens) || profile.context_window_tokens <= 0) {
		throw new Error(`model profile ${profileId}.context_window_tokens must be a positive integer`);
	}
	if (!Number.isInteger(profile.maximum_output_tokens) || profile.maximum_output_tokens <= 0) {
		throw new Error(`model profile ${profileId}.maximum_output_tokens must be a positive integer`);
	}
	if (profile.maximum_output_tokens + CONTEXT_SAFETY_TOKENS >= profile.context_window_tokens) {
		throw new Error(`model profile ${profileId} leaves no input context budget`);
	}
	return profile;
}

function validateRoute(task, route, profiles) {
	if (!route || typeof route !== "object") throw new Error(`model route ${task} is missing`);
	if (!profiles[route.profile_id]) throw new Error(`model route ${task} references unknown profile ${route.profile_id}`);
	if (!["ordinary", "critical"].includes(route.reasoning_class)) throw new Error(`model route ${task}.reasoning_class is invalid`);
	return route;
}

export function createModelRouter({ profiles = MODEL_PROFILES, routes = TASK_MODEL_ROUTES } = {}) {
	const validatedProfiles = Object.fromEntries(
		Object.entries(profiles).map(([profileId, profile]) => [profileId, Object.freeze({ ...validateProfile(profileId, profile) })]),
	);
	const validatedRoutes = Object.fromEntries(
		Object.entries(routes).map(([task, route]) => [task, Object.freeze({ ...validateRoute(task, route, validatedProfiles) })]),
	);
	return Object.freeze({
		version: MODEL_ROUTING_VERSION,
		resolve(task) {
			const route = validatedRoutes[task];
			if (!route) throw new Error(`no explicit model route for task: ${task}`);
			const profile = validatedProfiles[route.profile_id];
			const selectedThinking = route.reasoning_class === "ordinary"
				? profile.ordinary_thinking
				: profile.critical_thinking;
			if (selectedThinking !== profile.thinking) {
				throw new Error(`model profile ${profile.profile_id} thinking must match routed ${route.reasoning_class}_thinking`);
			}
			return Object.freeze({
				model_routing_version: MODEL_ROUTING_VERSION,
				model_profile_id: profile.profile_id,
				reasoning_class: route.reasoning_class,
				provider: profile.provider,
				model: profile.model,
			thinking: profile.thinking,
			ordinary_thinking: profile.ordinary_thinking,
			critical_thinking: profile.critical_thinking,
			speed_mode: profile.speed_mode,
				service_tier: profile.service_tier,
				// PiAdapter invokes the CLI, whose public arguments expose thinking
				// but no provider output-token cap. This value is deliberately
				// explicit so reserved output is not mistaken for enforcement.
				output_limit_capability: "preflight-only",
				context_window_tokens: profile.context_window_tokens,
				maximum_output_tokens: profile.maximum_output_tokens,
			});
		},
		snapshot() {
			return structuredClone({
				model_routing_version: MODEL_ROUTING_VERSION,
				profiles: validatedProfiles,
				task_routes: validatedRoutes,
			});
		},
	});
}

export function estimatePromptTokens(prompt) {
	return Math.ceil(String(prompt).length / CONTEXT_ESTIMATE_CHARACTERS_PER_TOKEN);
}

export function validatePromptContext(prompt, modelCall) {
	const promptCharacters = String(prompt).length;
	const estimatedInputTokens = estimatePromptTokens(prompt);
	const maximumInputTokens = modelCall.context_window_tokens
		- modelCall.maximum_output_tokens
		- CONTEXT_SAFETY_TOKENS;
	const result = {
		status: estimatedInputTokens <= maximumInputTokens ? "passed" : "rejected",
		prompt_characters: promptCharacters,
		estimated_input_tokens: estimatedInputTokens,
		estimate_basis: `complete_prompt_characters/${CONTEXT_ESTIMATE_CHARACTERS_PER_TOKEN}`,
		context_window_tokens: modelCall.context_window_tokens,
		reserved_output_tokens: modelCall.maximum_output_tokens,
		safety_tokens: CONTEXT_SAFETY_TOKENS,
		maximum_input_tokens: maximumInputTokens,
	};
	if (result.status === "rejected") {
		throw Object.assign(
			new Error(
				`prompt context exceeds ${modelCall.model} input budget: estimated=${estimatedInputTokens}, maximum=${maximumInputTokens}; rebuild only from an existing deterministic compact view`,
			),
			{ context_check: result },
		);
	}
	return result;
}
