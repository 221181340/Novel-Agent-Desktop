import type { ImitationStoryContract } from "./short-imitation-workflow.ts";
import { ShortTaskValidationError } from "./short-task-validators.ts";

export interface ImitationWriterProjection {
  facts: Array<{ text: string; sourcePath: string }>;
  pointOfView: {
    person: "first" | "third";
    focalCharacter: string;
    knowledge: "limited" | "omniscient";
    tense: "past" | "present";
    distance: "close" | "distant";
  };
}

type ContractFacts = Pick<ImitationStoryContract, "characters" | "setting" | "coreConflict" | "causalChain" | "endingPromise" | "innovationDecisions">;
const invalid = () => new ShortTaskValidationError("PLAN_CHANGE_REQUIRED", "正文事实投影无效，请整理计划中的事实与设计说明后重新确认");
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));

/** Only exact excerpts from known contract fields can become writer facts. */
export function validateImitationWriterProjection(raw: unknown, contract: ContractFacts): ImitationWriterProjection {
  if (!record(raw) || !Array.isArray(raw.facts) || raw.facts.length > 100 || !record(raw.pointOfView)) throw invalid();
  const facts = raw.facts.map(item => {
    if (!record(item) || typeof item.text !== "string" || !item.text.trim() || typeof item.sourcePath !== "string") throw invalid();
    let source: string | undefined;
    const causal = /^causalChain\[(\d+)\]$/u.exec(item.sourcePath);
    const carrier = /^innovationDecisions\[(\d+)\]\.newCarrier$/u.exec(item.sourcePath);
    if (["setting", "coreConflict", "endingPromise"].includes(item.sourcePath)) source = contract[item.sourcePath as "setting" | "coreConflict" | "endingPromise"];
    else if (causal) source = contract.causalChain[Number(causal[1])];
    else if (carrier) {
      const decision = contract.innovationDecisions[Number(carrier[1])];
      if (decision?.mode === "adapt") source = decision.newCarrier;
    }
    if (!source?.includes(item.text)) throw invalid();
    return { text: item.text, sourcePath: item.sourcePath };
  });
  const pov = raw.pointOfView;
  if (!contract.characters.some(character => character.name === pov.focalCharacter)
    || !["first", "third"].includes(String(pov.person)) || !["limited", "omniscient"].includes(String(pov.knowledge))
    || !["past", "present"].includes(String(pov.tense)) || !["close", "distant"].includes(String(pov.distance))) throw invalid();
  return { facts, pointOfView: { person: pov.person, focalCharacter: pov.focalCharacter, knowledge: pov.knowledge, tense: pov.tense, distance: pov.distance } as ImitationWriterProjection["pointOfView"] };
}

export function projectImitationWriter(contract: ImitationStoryContract, sourceStyle: { pointOfView: string; tense: string }) {
  const projection = contract.writerProjection && validateImitationWriterProjection(contract.writerProjection, contract);
  const carriers = contract.innovationDecisions.flatMap(item => item.mode === "adapt" ? [item.newCarrier] : []);
  // Legacy mixed fields need an explicit plan projection; never guess which clause is a world rule.
  if (!projection && carriers.some(text => /象征|设计说明|创作意图|用于表达|来源映射|主题意义/u.test(text))) throw invalid();
  const pov = projection?.pointOfView ?? {
    person: /第一人称|first/iu.test(sourceStyle.pointOfView) ? "first" : "third",
    focalCharacter: contract.characters.find(item => /视角|主角|女主|男主/u.test(item.role))?.name ?? contract.characters[0]!.name,
    knowledge: /全知|omniscient/iu.test(sourceStyle.pointOfView) ? "omniscient" : "limited",
    tense: /现在|present/iu.test(sourceStyle.tense) ? "present" : "past",
    distance: /疏远|远距离|distant/iu.test(sourceStyle.pointOfView) ? "distant" : "close",
  };
  return {
    stableFacts: { characters: contract.characters, setting: contract.setting,
      confirmedRules: projection ? projection.facts.filter(item => item.sourcePath !== "endingPromise").map(item => item.text) : carriers },
    pointOfView: `${pov.person}; ${pov.knowledge}; ${pov.distance}; 视角人物：${pov.focalCharacter}`,
    tense: pov.tense,
  };
}
