import { BRANCH_CATEGORY_TAGS } from "./constants.mjs";

export const CATEGORY_TAXONOMY_VERSION = "2.0.0";

const LEGACY_PRIMARY_TO_HIERARCHY = Object.freeze({
	豪门总裁: Object.freeze({ primary_category: "现代言情", branch_category: "豪门总裁" }),
	校园言情: Object.freeze({ primary_category: "现代言情", branch_category: "校园言情" }),
	职场言情: Object.freeze({ primary_category: "现代言情", branch_category: "职场言情" }),
	悬疑言情: Object.freeze({ primary_category: "现代言情", branch_category: "悬疑言情" }),
});

const AUXILIARY_BRANCH_ALIASES = Object.freeze({
	豪门世家: "豪门总裁",
	校园青春: "校园言情",
	职场情缘: "职场言情",
});

function uniqueTexts(values) {
	return [...new Set((values ?? []).filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim()))];
}

export function normalizeBookClassification(classification = {}) {
	const legacy = LEGACY_PRIMARY_TO_HIERARCHY[classification.primary_category];
	const primaryCategory = legacy?.primary_category ?? classification.primary_category ?? null;
	const originalAuxiliary = uniqueTexts(
		classification.auxiliary_categories ?? classification.compatible_categories ?? [],
	);
	const canonicalBranches = originalAuxiliary
		.map((category) => AUXILIARY_BRANCH_ALIASES[category])
		.filter(Boolean);
	const auxiliaryCategories = uniqueTexts([
		...(legacy?.branch_category ? [legacy.branch_category] : []),
		...canonicalBranches,
		...originalAuxiliary,
	]).filter((category) => category !== primaryCategory);
	const branchCategories = auxiliaryCategories.filter((category) => BRANCH_CATEGORY_TAGS.includes(category));
	return {
		primary_category: primaryCategory,
		auxiliary_categories: auxiliaryCategories,
		branch_categories: branchCategories,
		tags: uniqueTexts(classification.tags),
		taxonomy_version: CATEGORY_TAXONOMY_VERSION,
		legacy_primary_category: legacy ? classification.primary_category : null,
	};
}

export function classificationTags(classification = {}) {
	const normalized = normalizeBookClassification(classification);
	return uniqueTexts([
		normalized.primary_category,
		...normalized.auxiliary_categories,
		...normalized.tags,
	]);
}

export function sharedBranchCategories(classifications) {
	if (classifications.length === 0) return [];
	const [first, ...rest] = classifications.map((classification) =>
		new Set(normalizeBookClassification(classification).branch_categories));
	return [...first].filter((category) => rest.every((branches) => branches.has(category)));
}
