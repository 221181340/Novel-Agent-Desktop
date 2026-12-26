# Premise Contract b4 模板

只在用户选择一个候选或明确允许系统代选后使用。先保存 draft，展示并等待；只有用户随后明确确认，才把同一份 draft 原样改为 confirmed。

characterWrongChoice 记录实际误判或选择局限，没有则填“无”；relationshipParadox 和 coreValueConflict 同样允许“无”，不强迫制造伤害或对立。保留具体因果、原 draft/confirmed 两次保存与用户确认门。

## 故事事实

- `userHardConstraints`：逐项保留 confirmed `planning/creation-brief.json` 的用户原始要求，包括目标篇幅、章节数与分卷偏好；用户留给系统决定的项目也保留授权边界。
- `coreStoryIdea`：包含人物、具体行为、关键选择与结果的一句话故事核心，不写标签组合。
- `coreCharacters`：核心人物及其在故事起点的事实位置。
- `coreRelationship`：核心关系、旧账与当前不平衡。
- `coreCausalChain`：至少四个属于故事本身的因果节点，不使用 P1/Atom/Mutation ID。
- `characterWrongChoice`：人物实际的误判或选择局限与后果；没有则填“无”。
- `relationshipParadox`：双方越想实现什么，越制造对方最不能接受的什么结果。
- `coreValueConflict`：故事中不能同时保住的欲望、价值、自我形象或关系位置。
- `highValueStoryFunctions`：按本书实际需要填写重要剧情，不凑固定三项；每项分别保存必须兑现的戏剧功能、因果结果与可优化的场景原型。
- `downstreamLockedFacts`：只来自用户明确要求与用户选中后确认的故事事实；不得来自 approximate trope mapping。
- `downstreamOpenSpace`：人物细节、配角、场所、物件和次要冲突等仍可深化的位置。
- `professionPolicyMode` / `professionPolicyStatement`：职业是核心题材、仅作工具，或不需要。

每项 `highValueStoryFunctions` 使用：

```json
{
  "dramatic_function": "必须兑现的人物动作或戏剧功能",
  "causal_result": "发生后必须造成的变化",
  "scene_prototype": "下游可以优化或替换的场景原型"
}
```

`professionPolicyMode` 只允许 `core_theme`、`tool_only`、`none`。

## 禁止进入正式 Premise 的研发信息

不得保存 seed、trope sampling、P1/UTS ID、Drama Atom/DAT ID、Mutation/MUT ID、资源版本、source hash、淘汰过程、审计分数或刺激采用情况。方向阶段不要求生成这些研发信息。

保存 draft 时使用 `schema_version=premise-contract-b4`。确认时不重新提交任何创意字段，只确认已经保存的同一份 draft。
