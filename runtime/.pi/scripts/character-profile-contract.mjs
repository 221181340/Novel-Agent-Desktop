const PROFILE_SECTION_HEADING = /(^|\n)#{1,6}\s+.*Character Prose Profiles?(?=\s|$)/imu;
const PROFILE_HEADING = /^###\s+(.+?)\s*$/gmu;
const PERSONALITY_HEADING = "【人物性格】";
const REMOVED_LANGUAGE_HEADINGS = ["【已选性格语言知识】", "【人物口语画像】", "【声音校准句】"];
const FIELD_LABELS = ["性格来源", "用户性格信息", "用户原始设定", "性格库补充", "人物行为设定"];
const SOURCE_VALUES = new Set(["user", "library", "model", "mixed"]);
const INFORMATION_VALUES = new Set(["充分", "不足", "留白", "交给系统"]);

function failure(reason, details = {}) {
	return { ok: false, reason, ...details };
}

function profileSection(content) {
	const match = PROFILE_SECTION_HEADING.exec(content);
	if (!match) return null;
	const start = content.indexOf("\n", match.index + match[0].length);
	if (start < 0) return "";
	const remainder = content.slice(start + 1);
	const nextSection = remainder.search(/^##\s+/mu);
	return nextSection < 0 ? remainder : remainder.slice(0, nextSection);
}

function splitProfiles(section) {
	const headings = [...section.matchAll(PROFILE_HEADING)];
	return headings.map((heading, index) => ({
		name: heading[1].trim(),
		content: section.slice(heading.index, headings[index + 1]?.index ?? section.length),
	}));
}

function fieldValue(profile, label) {
	const escaped = label.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
	const match = new RegExp(`^\\s*-\\s*${escaped}[：:]\\s*(.*?)\\s*$`, "mu").exec(profile);
	return match?.[1]?.trim() ?? null;
}

function isExplicitNone(value) {
	return /^(?:无|无补充|未补充|不适用|none)(?:[（(].*[）)])?[。.]?$/iu.test(value.trim());
}

export function inspectStoryBriefProfiles(content, options = {}) {
	const allowLegacy = options.allowLegacy ?? true;
	const section = profileSection(content);
	if (section === null) return failure("character_prose_profiles_missing");
	const profiles = splitProfiles(section);
	if (profiles.length === 0) return failure("character_profile_missing");

	const newProfiles = profiles.filter(({ content: profile }) => profile.includes(PERSONALITY_HEADING));
	if (newProfiles.length === 0) {
		if (!allowLegacy) return failure("legacy_profile_not_allowed_for_new_save");
		return {
			ok: true,
			profile_contract: "legacy_profile",
			profiles: profiles.map(({ name }) => ({ name, source: "legacy" })),
		};
	}
	if (newProfiles.length !== profiles.length) return failure("mixed_profile_contracts");

	const inspectedProfiles = [];
	for (const { name, content: profile } of profiles) {
		for (const heading of REMOVED_LANGUAGE_HEADINGS) {
			if (profile.includes(heading)) return failure("removed_language_profile_block_present", { profile: name, heading });
		}
		const fields = Object.fromEntries(FIELD_LABELS.map((label) => [label, fieldValue(profile, label)]));
		for (const label of FIELD_LABELS) {
			if (!fields[label]) return failure("personality_field_missing", { profile: name, field: label });
		}

		const source = fields["性格来源"];
		const information = fields["用户性格信息"];
		const userPersonality = fields["用户原始设定"];
		const librarySupplements = fields["性格库补充"];
		const modelSupplements = fieldValue(profile, "模型补充") ?? "无";
		if (!modelSupplements) return failure("personality_field_missing", { profile: name, field: "模型补充" });
		const behaviorSetting = fields["人物行为设定"];
		if (!SOURCE_VALUES.has(source)) return failure("personality_source_invalid", { profile: name, source });
		if (!INFORMATION_VALUES.has(information)) return failure("user_personality_information_invalid", { profile: name, information });
		if (isExplicitNone(behaviorSetting)) return failure("character_behavior_setting_missing", { profile: name });

		const userIsEmpty = isExplicitNone(userPersonality);
		const supplementsAreEmpty = isExplicitNone(librarySupplements);
		const modelIsEmpty = isExplicitNone(modelSupplements);
		if (source === "user") {
			if (information !== "充分") return failure("user_source_requires_sufficient_information", { profile: name });
			if (userIsEmpty) return failure("user_personality_original_missing", { profile: name });
			if (!supplementsAreEmpty) return failure("sufficient_user_personality_cannot_have_library_supplements", { profile: name });
			if (!modelIsEmpty) return failure("sufficient_user_personality_cannot_have_model_supplements", { profile: name });
		}
		if (source === "mixed") {
			if (information === "充分") return failure("sufficient_user_personality_cannot_have_supplements", { profile: name });
			if (information === "不足" && userIsEmpty) return failure("mixed_source_requires_user_original", { profile: name });
			if (supplementsAreEmpty && modelIsEmpty) return failure("mixed_source_requires_supplements", { profile: name });
			if (information !== "不足" && (supplementsAreEmpty || modelIsEmpty)) return failure("delegated_mixed_source_requires_library_and_model", { profile: name });
		}
		if (source === "library") {
			if (information !== "留白" && information !== "交给系统") {
				return failure("library_source_requires_blank_or_delegated_information", { profile: name });
			}
			if (supplementsAreEmpty) return failure("library_source_requires_library_supplements", { profile: name });
			if (!modelIsEmpty) return failure("library_source_with_model_supplements_requires_mixed", { profile: name });
		}
		if (source === "model") {
			if (information !== "留白" && information !== "交给系统") return failure("model_source_requires_blank_or_delegated_information", { profile: name });
			if (modelIsEmpty) return failure("model_source_requires_model_supplements", { profile: name });
			if (!supplementsAreEmpty) return failure("model_source_with_library_supplements_requires_mixed", { profile: name });
		}

		inspectedProfiles.push({
			name,
			source,
			user_personality_information: information,
			user_personality: userPersonality,
			library_supplements: librarySupplements,
			model_supplements: modelSupplements,
			behavior_setting: behaviorSetting,
		});
	}

	return { ok: true, profile_contract: "personality-source-v1", profiles: inspectedProfiles };
}
