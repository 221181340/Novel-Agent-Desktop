import { join, resolve } from "node:path";

export const LEARNING_DOMAINS = Object.freeze(["long", "short"]);

export function normalizeLearningDomain(value) {
	const domain = value ?? "long";
	if (!LEARNING_DOMAINS.includes(domain)) throw new Error(`invalid learning_domain: ${String(domain)}`);
	return domain;
}

export function knowledgeRootForDomain(root, learningDomain = "long") {
	const domain = normalizeLearningDomain(learningDomain);
	return domain === "long"
		? resolve(root, "novel-knowledge")
		: resolve(root, "novel-domains", "short-form", "knowledge");
}

export function knowledgePaths(root, bookId = undefined, learningDomain = "long") {
	const knowledgeRoot = knowledgeRootForDomain(root, learningDomain);
	const bookDirectory = bookId ? join(knowledgeRoot, "books", bookId) : undefined;
	return {
		root: knowledgeRoot,
		books: join(knowledgeRoot, "books"),
		bookDirectory,
		metadata: bookDirectory ? join(bookDirectory, "metadata.json") : undefined,
		state: bookDirectory ? join(bookDirectory, "learning_state.json") : undefined,
		emotionSupplementState: bookDirectory ? join(bookDirectory, "emotion_supplement_state.json") : undefined,
		emotionSupplementTransactions: bookDirectory ? join(bookDirectory, ".emotion-supplement-transactions") : undefined,
		chapters: bookDirectory ? join(bookDirectory, "cleaned_chapters.jsonl") : undefined,
		semanticBatchPlan: bookDirectory ? join(bookDirectory, "semantic_batch_plan.json") : undefined,
		chapterBatchPlan: bookDirectory ? join(bookDirectory, "chapter_batch_plan.json") : undefined,
		focusBatchPlan: bookDirectory ? join(bookDirectory, "focus_batch_plan.json") : undefined,
		semanticUnits: bookDirectory ? join(bookDirectory, "semantic_units.jsonl") : undefined,
		chapterIndexes: bookDirectory ? join(bookDirectory, "lightweight_chapter_index.jsonl") : undefined,
		chapterCards: bookDirectory ? join(bookDirectory, "deep_chapter_cards.jsonl") : undefined,
		storyAnalysis: bookDirectory ? join(bookDirectory, "story_focus_analysis.json") : undefined,
		arcCards: bookDirectory ? join(bookDirectory, "story_arc_cards.jsonl") : undefined,
		arcSegments: bookDirectory ? join(bookDirectory, "story_arc_segments.jsonl") : undefined,
		mechanismEvidence: bookDirectory ? join(bookDirectory, "mechanism_evidence.jsonl") : undefined,
		focusSelectionManifest: bookDirectory ? join(bookDirectory, "focus_selection_manifest.json") : undefined,
		deferredFocusCandidates: bookDirectory ? join(bookDirectory, "deferred_focus_candidates.jsonl") : undefined,
		focusChapterCards: bookDirectory ? join(bookDirectory, "focus_chapter_cards.jsonl") : undefined,
		focusSceneCards: bookDirectory ? join(bookDirectory, "focus_scene_cards.jsonl") : undefined,
		focusMechanismEvidence: bookDirectory ? join(bookDirectory, "focus_mechanism_evidence.jsonl") : undefined,
		openingChapterCards: bookDirectory ? join(bookDirectory, "opening_chapter_cards.jsonl") : undefined,
		openingSceneCards: bookDirectory ? join(bookDirectory, "opening_scene_cards.jsonl") : undefined,
		openingProseCases: bookDirectory ? join(bookDirectory, "opening_prose_cases.jsonl") : undefined,
		openingBundle: bookDirectory ? join(bookDirectory, "opening_bundle.json") : undefined,
		openingEditorReview: bookDirectory ? join(bookDirectory, "opening_editor_review.json") : undefined,
		openingMechanismEvidence: bookDirectory ? join(bookDirectory, "opening_mechanism_evidence.jsonl") : undefined,
		openingFailures: bookDirectory ? join(bookDirectory, "opening_failures.jsonl") : undefined,
		openingRevisions: bookDirectory ? join(bookDirectory, "opening_revisions.jsonl") : undefined,
		openingObservations: bookDirectory ? join(bookDirectory, "opening_observations.jsonl") : undefined,
		openingNonPublicationDecisions: bookDirectory ? join(bookDirectory, "opening_non_publication_decisions.jsonl") : undefined,
		architectureDraft: bookDirectory ? join(bookDirectory, "synthesis_architecture_draft.json") : undefined,
		bookSynthesis: bookDirectory ? join(bookDirectory, "book_synthesis.json") : undefined,
		bookProfile: bookDirectory ? join(bookDirectory, "book_profile.json") : undefined,
		characters: bookDirectory ? join(bookDirectory, "characters.jsonl") : undefined,
		relationships: bookDirectory ? join(bookDirectory, "relationships.jsonl") : undefined,
		voiceProfiles: bookDirectory ? join(bookDirectory, "voice_profiles.jsonl") : undefined,
		humanTexture: bookDirectory ? join(bookDirectory, "human_texture.jsonl") : undefined,
		informationChains: bookDirectory ? join(bookDirectory, "information_chains.jsonl") : undefined,
		reversals: bookDirectory ? join(bookDirectory, "reversals.jsonl") : undefined,
		foreshadowing: bookDirectory ? join(bookDirectory, "foreshadowing.jsonl") : undefined,
		proseProfile: bookDirectory ? join(bookDirectory, "prose_profile.json") : undefined,
		pacingProfile: bookDirectory ? join(bookDirectory, "pacing_profile.json") : undefined,
		failureCases: bookDirectory ? join(bookDirectory, "failure_cases.jsonl") : undefined,
		revisionCases: bookDirectory ? join(bookDirectory, "revision_cases.jsonl") : undefined,
		continuitySnapshot: bookDirectory ? join(bookDirectory, "continuity_snapshot.json") : undefined,
		observations: bookDirectory ? join(bookDirectory, "single_book_observations.jsonl") : undefined,
		bookGaps: bookDirectory ? join(bookDirectory, "knowledge_gaps.jsonl") : undefined,
		masterRules: join(knowledgeRoot, "master_rules.jsonl"),
		ruleVersions: join(knowledgeRoot, "rule_versions.jsonl"),
		ruleEvidence: join(knowledgeRoot, "rule_evidence.jsonl"),
		ruleHistory: join(knowledgeRoot, "rule_history.jsonl"),
		unresolvedConflicts: join(knowledgeRoot, "unresolved_conflicts.jsonl"),
		globalGaps: join(knowledgeRoot, "knowledge_gaps.jsonl"),
		applicationLog: join(knowledgeRoot, "rule_application_log.jsonl"),
		usageFeedback: join(knowledgeRoot, "usage_feedback.jsonl"),
		aggregationState: join(knowledgeRoot, "aggregation_state.json"),
		indexes: join(knowledgeRoot, "skill-indexes"),
		skillIndexState: join(knowledgeRoot, "skill-indexes", "index_state.json"),
		packs: join(knowledgeRoot, "knowledge-packs"),
		packCacheState: join(knowledgeRoot, "knowledge-packs", "cache_state.json"),
		ruleEvolutionFailures: join(knowledgeRoot, "rule-evolution-failures"),
		ruleMigrationBackups: join(knowledgeRoot, "rule-migration-backups"),
		ruleTransactions: join(knowledgeRoot, ".rule-transactions"),
		knowledgeMarkdown: join(knowledgeRoot, "novel_agent_knowledge.md"),
	};
}
