"use client";
import { AppTooltip } from "../ui/AppTooltip";

import { useCallback, useMemo } from "react";

import {
  coreSettingsStatusLabel,
  isShortCoreSettings,
  parseCoreSettingsJson,
  updateCoreSettingsJson,
  type CoreSettingsJsonObject,
  type CoreSettingsPath,
} from "@/lib/novel/core-settings";

import styles from "./NovelCoreSettingsEditor.module.css";

interface Props {
  content: string;
  disabled: boolean;
  onChange: (content: string) => void;
  onBlur: () => void;
  onDirectionSelected: (index: number) => void;
}

interface TextFieldProps {
  label: string;
  value: string;
  hint?: string;
  rows?: number;
  disabled: boolean;
  onChange: (value: string) => void;
}

function asObject(value: unknown): CoreSettingsJsonObject {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as CoreSettingsJsonObject
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function TextField({ label, value, hint, rows = 4, disabled, onChange }: TextFieldProps) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldLabel}>{label}</span>
      {hint && <span className={styles.fieldHint}>{hint}</span>}
      <textarea value={value} rows={rows} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function StringListEditor({
  label,
  hint,
  values,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  values: string[];
  disabled: boolean;
  onChange: (values: string[]) => void;
}) {
  return (
    <div className={styles.listField}>
      <div className={styles.listHeading}>
        <div><strong>{label}</strong>{hint && <span>{hint}</span>}</div>
        <button type="button" disabled={disabled} onClick={() => onChange([...values, ""])}>添加一项</button>
      </div>
      <div className={styles.listItems}>
        {values.map((value, index) => (
          <div className={styles.listItem} key={`${label}-${index}`}>
            <span className={styles.listIndex}>{index + 1}</span>
            <textarea
              rows={2}
              aria-label={`${label}第 ${index + 1} 项`}
              value={value}
              disabled={disabled}
              onChange={(event) => onChange(values.map((item, itemIndex) => itemIndex === index ? event.target.value : item))}
            />
            <AppTooltip content="删除这一项"><button
              type="button"
              className={styles.removeButton}
              aria-label={`删除${label}第 ${index + 1} 项`}
              
              disabled={disabled}
              onClick={() => onChange(values.filter((_, itemIndex) => itemIndex !== index))}
            >
              ×
            </button></AppTooltip>
          </div>
        ))}
        {values.length === 0 && <p className={styles.emptyList}>还没有内容，可以添加一项。</p>}
      </div>
    </div>
  );
}

export function NovelCoreSettingsEditor({ content, disabled, onChange, onBlur, onDirectionSelected }: Props) {
  const parseResult = useMemo(() => {
    try {
      return { settings: parseCoreSettingsJson(content), error: null };
    } catch (cause) {
      return {
        settings: null,
        error: cause instanceof Error ? cause.message : "核心设定内容暂时无法识别",
      };
    }
  }, [content]);

  const update = useCallback((path: CoreSettingsPath, value: unknown) => {
    onChange(updateCoreSettingsJson(content, path, value));
  }, [content, onChange]);

  if (!parseResult.settings) {
    return (
      <div className={styles.editor} aria-label="核心设定编辑表单" onBlur={onBlur}>
        <div className={styles.invalidState} role="alert">
          <h2>核心设定暂时无法整理成表单</h2>
          <p>{parseResult.error}。客户端不会自动覆盖你的内容。可以让 AI 重新整理，或展开高级修复区手动处理。</p>
        </div>
        <details className={styles.recoveryDetails}>
          <summary>高级修复（显示内部数据）</summary>
          <textarea
            className={styles.rawFallback}
            aria-label="核心设定内部数据修复区"
            value={content}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
          />
        </details>
      </div>
    );
  }

  const settings = parseResult.settings;
  const shortMode = isShortCoreSettings(settings);
  const status = coreSettingsStatusLabel(settings);
  const userInput = asObject(settings.user_input);
  const candidates = Array.isArray(settings.candidate_directions)
    ? settings.candidate_directions.map(asObject)
    : [];
  const selectedCandidateId = asString(settings.selected_candidate_id);
  const selectedCandidate = candidates.find((candidate) => asString(candidate.candidate_id) === selectedCandidateId);
  const storyFunctions = Array.isArray(settings.high_value_story_functions)
    ? settings.high_value_story_functions.map(asObject)
    : [];
  const professionPolicy = asObject(settings.profession_policy);

  return (
    <div className={styles.editor} aria-label="核心设定编辑表单" onBlur={onBlur}>
      <section className={styles.intro}>
        <div>
          <span className={styles.eyebrow}>小说核心设定</span>
          <h2>把故事真正重要的东西说清楚</h2>
          <p>技术字段和内部编号已隐藏。你在这里修改的内容仍会按原合同保存，AI 可以继续读取。</p>
        </div>
        <span className={styles.statusBadge}>{status}</span>
      </section>

      {shortMode ? (
        <>
          <section className={styles.section}>
            <div className={styles.sectionTitle}><span>01</span><div><h3>故事核心</h3><p>最初想写什么，以及最终采用哪个方向。</p></div></div>
            <TextField
              label="最初想法"
              value={asString(userInput.summary)}
              rows={3}
              disabled={disabled}
              onChange={(value) => update(["user_input", "summary"], value)}
            />
            {selectedCandidate && (
              <div className={styles.selectedDirection}>
                <span>当前采用方向</span>
                <strong>{asString(selectedCandidate.title) || "未命名方向"}</strong>
                <p>{asString(selectedCandidate.story_direction)}</p>
              </div>
            )}
            <TextField
              label="选择说明"
              hint="记录为什么采用这个方向，以及用户后来补充的限制。"
              value={asString(settings.selection_result)}
              rows={3}
              disabled={disabled}
              onChange={(value) => update(["selection_result"], value)}
            />
          </section>

          <section className={styles.section}>
            <div className={styles.sectionTitle}><span>02</span><div><h3>方向方案</h3><p>可以比较和修改方案，单选按钮决定后续创作采用哪一个。</p></div></div>
            <div className={styles.candidateGrid}>
              {candidates.map((candidate, index) => {
                const candidateId = asString(candidate.candidate_id);
                const selected = candidateId === selectedCandidateId;
                return (
                  <article className={`${styles.candidateCard} ${selected ? styles.candidateSelected : ""}`} key={candidateId || index}>
                    <label className={styles.candidateChoice}>
                      <input
                        type="radio"
                        name="selected-core-direction"
                        checked={selected}
                        disabled={disabled}
                        onChange={() => {
                          update(["selected_candidate_id"], candidateId);
                          onDirectionSelected(index);
                        }}
                      />
                      <span>{selected ? "正在采用" : "采用这个方向"}</span>
                    </label>
                    <label className={styles.compactField}>
                      <span>方向名称</span>
                      <input
                        value={asString(candidate.title)}
                        disabled={disabled}
                        onChange={(event) => update(["candidate_directions", index, "title"], event.target.value)}
                      />
                    </label>
                    <TextField
                      label="故事方向"
                      value={asString(candidate.story_direction)}
                      rows={5}
                      disabled={disabled}
                      onChange={(value) => update(["candidate_directions", index, "story_direction"], value)}
                    />
                  </article>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        <>
          <section className={styles.section}>
            <div className={styles.sectionTitle}><span>01</span><div><h3>故事核心</h3><p>一句话说明这部小说真正讲什么。</p></div></div>
            <TextField label="核心故事" value={asString(settings.core_story_idea)} rows={6} disabled={disabled} onChange={(value) => update(["core_story_idea"], value)} />
          </section>

          <section className={styles.section}>
            <div className={styles.sectionTitle}><span>02</span><div><h3>人物与关系</h3><p>人物为什么行动，以及彼此为什么既需要又冲突。</p></div></div>
            {"core_characters" in settings && <TextField label="核心人物" value={asString(settings.core_characters)} rows={6} disabled={disabled} onChange={(value) => update(["core_characters"], value)} />}
            {"core_relationship" in settings && <TextField label="核心关系" value={asString(settings.core_relationship)} rows={6} disabled={disabled} onChange={(value) => update(["core_relationship"], value)} />}
            {"relationship_paradox" in settings && <TextField label="关系悖论" value={asString(settings.relationship_paradox)} rows={5} disabled={disabled} onChange={(value) => update(["relationship_paradox"], value)} />}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionTitle}><span>03</span><div><h3>人物选择与冲突</h3><p>人物为何这样选择，以及选择怎样影响故事发展。</p></div></div>
            <TextField label="主角的错误选择" value={asString(settings.character_wrong_choice)} rows={5} disabled={disabled} onChange={(value) => update(["character_wrong_choice"], value)} />
            {"core_secret" in settings && <TextField label="已保存的秘密设定" value={asString(settings.core_secret)} rows={6} disabled={disabled} onChange={(value) => update(["core_secret"], value)} />}
            {"irreversible_cost" in settings && <TextField label="已保存的代价设定" value={asString(settings.irreversible_cost)} rows={5} disabled={disabled} onChange={(value) => update(["irreversible_cost"], value)} />}
            {"core_value_conflict" in settings && <TextField label="核心价值冲突" value={asString(settings.core_value_conflict)} rows={5} disabled={disabled} onChange={(value) => update(["core_value_conflict"], value)} />}
          </section>

          {Array.isArray(settings.core_causal_chain) && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>04</span><div><h3>核心因果链</h3><p>每一步都应该由前一步造成，避免大纲只是事件堆砌。</p></div></div>
              <StringListEditor label="核心因果链" values={asStringArray(settings.core_causal_chain)} disabled={disabled} onChange={(values) => update(["core_causal_chain"], values)} />
            </section>
          )}

          {Array.isArray(settings.core_trope_chain) && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>04</span><div><h3>核心类型与关系链</h3><p>类型元素必须服务人物选择和关系结果。</p></div></div>
              <StringListEditor label="核心类型与关系链" values={asStringArray(settings.core_trope_chain)} disabled={disabled} onChange={(values) => update(["core_trope_chain"], values)} />
            </section>
          )}

          {Array.isArray(settings.user_hard_constraints) && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>05</span><div><h3>必须遵守的要求</h3><p>题材、篇幅、禁用内容和用户明确指定的边界。</p></div></div>
              <StringListEditor label="创作硬性要求" values={asStringArray(settings.user_hard_constraints)} disabled={disabled} onChange={(values) => update(["user_hard_constraints"], values)} />
            </section>
          )}

          {(Array.isArray(settings.downstream_locked_facts) || Array.isArray(settings.downstream_open_space)) && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>06</span><div><h3>锁定设定与发挥空间</h3><p>锁定项不能被后续大纲改写；开放项可以继续创作。</p></div></div>
              {Array.isArray(settings.downstream_locked_facts) && <StringListEditor label="已经锁定" values={asStringArray(settings.downstream_locked_facts)} disabled={disabled} onChange={(values) => update(["downstream_locked_facts"], values)} />}
              {Array.isArray(settings.downstream_open_space) && <StringListEditor label="可以继续发挥" values={asStringArray(settings.downstream_open_space)} disabled={disabled} onChange={(values) => update(["downstream_open_space"], values)} />}
            </section>
          )}

          {storyFunctions.length > 0 && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>07</span><div><h3>关键戏剧功能</h3><p>这些不是固定场景，而是全书必须兑现的高价值作用。</p></div></div>
              <div className={styles.functionGrid}>
                {storyFunctions.map((storyFunction, index) => (
                  <article className={styles.functionCard} key={index}>
                    <span className={styles.functionNumber}>关键功能 {index + 1}</span>
                    <TextField label="要完成什么" value={asString(storyFunction.dramatic_function)} rows={4} disabled={disabled} onChange={(value) => update(["high_value_story_functions", index, "dramatic_function"], value)} />
                    <TextField label="必须造成的结果" value={asString(storyFunction.causal_result)} rows={4} disabled={disabled} onChange={(value) => update(["high_value_story_functions", index, "causal_result"], value)} />
                    <TextField label="场景原型" value={asString(storyFunction.scene_prototype)} rows={4} disabled={disabled} onChange={(value) => update(["high_value_story_functions", index, "scene_prototype"], value)} />
                  </article>
                ))}
              </div>
            </section>
          )}

          {typeof professionPolicy.statement === "string" && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>08</span><div><h3>职业与现实入口</h3><p>职业应该帮助人物进入事件，不能抢走故事主线。</p></div></div>
              <TextField label="职业设定" value={professionPolicy.statement} rows={5} disabled={disabled} onChange={(value) => update(["profession_policy", "statement"], value)} />
            </section>
          )}

          {(Array.isArray(settings.used_user_tropes) || Array.isArray(settings.trope_mutations)) && (
            <section className={styles.section}>
              <div className={styles.sectionTitle}><span>09</span><div><h3>创作元素处理</h3><p>保留采用的元素，同时说明如何避免照搬。</p></div></div>
              {Array.isArray(settings.used_user_tropes) && <StringListEditor label="采用的创作元素" values={asStringArray(settings.used_user_tropes)} disabled={disabled} onChange={(values) => update(["used_user_tropes"], values)} />}
              {Array.isArray(settings.trope_mutations) && <StringListEditor label="变化处理" values={asStringArray(settings.trope_mutations)} disabled={disabled} onChange={(values) => update(["trope_mutations"], values)} />}
            </section>
          )}
        </>
      )}
    </div>
  );
}
