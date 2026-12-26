/** First-draft candidate generation is not an Editor or local revision task. */
export function omitShortDraftOnlyInstructions(policy){
  return policy.replace(/\*\*四、章节收尾生成流程\*\*[\s\S]*?(?=\*\*五、优先级与例外\*\*)/u,'');
}

export function shortRevisionExpressionPolicy(policy,{draft,scope,scene,instruction}){
  const touchesEnding=(scene?[scene]:scope).some(span=>{
    const positions=[...draft.matchAll(new RegExp(span.expectedText.replace(/[.*+?^${}()|[\]\\]/gu,'\\$&'),'gu'))].map(match=>match.index);
    const start=positions[(span.occurrence??1)-1];
    return start!==undefined&&!draft.slice(start+span.expectedText.length).trim();
  });
  const preserveEnding=/(?:不(?:改|动|重写|调整)|(?:不要|别|无需|禁止)(?:修改|改动|重写|调整))(?:章末|收尾|钩子|结尾|末段)/u.test(instruction);
  const reviseEnding=touchesEnding&&!preserveEnding&&/章末|收尾|钩子|结尾|末段/u.test(instruction);
  const sections=policy.match(/【(?:说话|叙述与心理|先写人，再写细节|速度与力度|分段与语流|参照与连续性)】[\s\S]*?(?=\r?\n【|$)/gu)??[];
  if(!sections.length)throw new Error('short revision expression policy unavailable');
  return sections.map(section=>{
    const current=omitShortDraftOnlyInstructions(section);
    if(!reviseEnding&&section.startsWith('【速度与力度】')){
      const hook=current.indexOf('**章节钩子与情绪冲击规则');
      return hook<0?current:current.slice(0,hook).trim();
    }
    return current;
  }).join('\n\n');
}

export const SHORT_READER_REVIEW_POLICY='审稿以实际阅读损失为依据：读者是否看不懂关键事件、难以相信人物的选择与回应，或因场景停滞、情绪落空、结尾失效而失去兴趣。结合上下文判断，先定位问题再引用规则；表达可以更漂亮不等于必须修。完整反AI检查、已确认事实、来源和用户硬要求照常核对。';

export const SHORT_INITIAL_REVIEW_SCOPE='本次是完整首审：通读当前全文、前章实际正文与确认章纲，先判断整场戏的理解、人物和情绪是否成立，再集中报告有依据的必要问题。同根因合并；个别用词、轻微重复只在造成具体误解或明显打断阅读时要求修，否则留作建议，不展开替换方案。章纲用于核对事件、选择和因果，幕后安排不必逐句展示，未来计划不是既成事实。真实事实矛盾、用户硬要求和完整反AI检查仍按原标准处理。';

export const SHORT_FOLLOWUP_REVIEW_SCOPE='本次是定向复核：首审记录在followup.previousReview及roundHistory中。核对原必要问题是否解决、整组补丁及前后依赖是否引入实质问题，结合完整语境判断。不重新搜集文学建议，也不因未采纳措辞建议重启首审。新发现的事实矛盾、用户硬要求或核心因果错误仍据实报告，说明确认来源和补丁影响。无实质待修问题就通过，普通建议随整本交付。';
