import {createHash} from 'node:crypto';
import {readFile,readdir,realpath} from 'node:fs/promises';
import {isAbsolute,relative,resolve} from 'node:path';
import {canonicalStageJson,normalizedStageUsage,stageJobKey} from './novel-stage-job.mjs';
import {readShortReviewPolicies,shortReviewResourcesMatch} from './short-editor-context.mjs';
import {assertShortReviewJob,SHORT_EDITOR_CONTRACT,validateShortReviewResult} from './short-review-contract.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');

async function read(root,path){
  const file=await realpath(resolve(root,path)),local=relative(await realpath(root),file);
  if(!local||local.startsWith('..')||isAbsolute(local))throw new Error('short correction source escapes project');
  return readFile(file,'utf8');
}

/** Earlier findings are comparison material, never fresh automatic work. */
export async function readShortCorrectionHistory(root,review,prepared){
  const history=[],seen=new Set([review.reviewId]);
  let cursor={review,prepared};
  while(cursor.review.reviewStatus!=='pass'){
    const proof=await assertShortReviewJob(root,cursor.prepared,cursor.review);
    const record=JSON.parse(await read(root,`state/stage-jobs/${proof.jobKey}/request.json`));
    const earlier=JSON.parse(record.request.messages[0].content[0].text).followup;
    if(!earlier?.previousReview||earlier.upstreamChanged)break;
    const id=earlier.previousReview.reviewId;
    if(!/^[a-f0-9-]{36}$/u.test(id)||seen.has(id))throw new Error('short correction round history changed');
    const text=await read(root,`state/prose-revisions/review-${id}.json`),previous=JSON.parse(text);
    if(hash(text)!==earlier.previousReview.sha256||previous.binding?.projectId!==review.binding.projectId
      ||previous.binding.mode!=='short'||previous.binding.chapter!==review.binding.chapter||previous.binding.version>=cursor.review.binding.version)throw new Error('short correction round history changed');
    if(canonicalStageJson(previous.reviewResources)!==canonicalStageJson(review.reviewResources))break;
    const bound=JSON.parse(await read(root,`state/prose-revisions/review-input-${previous.preparationId}.json`));
    if(bound.fingerprint!==previous.fingerprint||hash(JSON.stringify(previous.binding))!==previous.fingerprint
      ||canonicalStageJson(bound.binding)!==canonicalStageJson(previous.binding)
      ||canonicalStageJson(await assertShortReviewJob(root,bound,previous))!==canonicalStageJson(previous.independentEditor))throw new Error('short correction historical review binding changed');
    history.unshift({reviewId:id,sha256:hash(text),draftVersion:previous.binding.version,reviewStatus:previous.reviewStatus,
      revisionRequests:previous.revisionRequests,blockingRisks:previous.blockingRisks,advisory:previous.advisory});
    seen.add(id);cursor={review:previous,prepared:bound};
  }
  return history;
}

/** Read the actual independent findings, not the controller's lossy paraphrase. */
export async function readShortRevisionTask(options,initial,applyPatches){
  if(initial.draft.runtime.story_mode!=='short')return null;
  const root=initial.draft.runtime.project_directory;
  let names=[];
  try{names=await readdir(resolve(root,'state/prose-revisions'));}catch(error){if(error.code!=='ENOENT')throw error;}
  if(options.previousReviewId!==undefined&&!/^[a-f0-9-]{36}$/u.test(options.previousReviewId))throw new Error('invalid short revision review ID');
  const revisions=[];
  for(const name of names.filter(name=>/^[a-f0-9-]{36}\.json$/u.test(name))){const text=await read(root,`state/prose-revisions/${name}`);revisions.push(JSON.parse(text));}
  const currentParts=revisions.filter(item=>item.projectId===initial.draft.runtime.project_id&&item.mode==='short'&&item.chapter===options.chapter
    &&item.version===initial.draft.draftVersion&&item.sha256===initial.draft.sha256);
  const inheritedReview=currentParts.length===1?currentParts[0].sourceReview:undefined;
  const reviewId=options.previousReviewId;
  if(reviewId!==undefined&&!/^[a-f0-9-]{36}$/u.test(reviewId))throw new Error('invalid short revision source review ID');
  if(inheritedReview&&!/^[a-f0-9-]{36}$/u.test(inheritedReview.reviewId))throw new Error('invalid inherited short revision review ID');
  const reviews=[];
  for(const name of names.filter(name=>/^review-[a-f0-9-]{36}\.json$/u.test(name))){
    if(reviewId&&name!==`review-${reviewId}.json`)continue;
    const text=await read(root,`state/prose-revisions/${name}`),review=JSON.parse(text);
    if(review.shortEditorContract!==SHORT_EDITOR_CONTRACT||review.binding?.projectId!==initial.draft.runtime.project_id
      ||review.binding.mode!=='short'||review.binding.chapter!==options.chapter||review.binding.isFinal!==options.isFinal)continue;
    const current=review.binding.version===initial.draft.draftVersion&&review.binding.sha256===initial.draft.sha256;
    if(reviewId||current||review.reviewId===inheritedReview?.reviewId)reviews.push({text,review,current});
  }
  const selected=reviews.sort((a,b)=>Number(b.current)-Number(a.current)||b.review.createdAt.localeCompare(a.review.createdAt))[0];
  if(!selected){if(reviewId||inheritedReview)throw new Error('short revision source review is missing or belongs to another chapter');return null;}
  if(selected.review.reviewId===inheritedReview?.reviewId&&hash(selected.text)!==inheritedReview.sha256)throw new Error('inherited short revision source review changed');
  const {review}=selected;
  let parent=initial.draft.text,version=initial.draft.draftVersion;
  const completedParts=[];
  while(version>review.binding.version){
    const matching=revisions.filter(item=>item.projectId===review.binding.projectId&&item.mode==='short'&&item.chapter===options.chapter
      &&item.version===version&&item.sha256===hash(parent));
    if(matching.length!==1)throw new Error('short revision review is not a verified ancestor of the current draft');
    const revision=matching[0];
    const requestText=await read(root,revision.requestPath),request=JSON.parse(JSON.parse(requestText).request.messages[0].content[0].text);
    if(revision.schemaVersion!=='novel-prose-revision-v1'||revision.revisionMode!=='local'||revision.version!==revision.parentDraftVersion+1
      ||hash(requestText)!==revision.requestSha256||canonicalStageJson(request.scope)!==canonicalStageJson(revision.scope)
      ||request.instruction!==revision.userInstruction)throw new Error('short revision ancestor scope changed');
    const previous=await read(root,revision.parentPath);
    if(hash(previous)!==revision.parentDraftSha256||applyPatches(previous,revision.scope,revision.patches)!==parent)throw new Error('short revision ancestor patches changed');
    completedParts.unshift({revisionId:revision.revisionId,scope:revision.scope,patches:revision.patches});
    parent=previous;version=revision.parentDraftVersion;
  }
  if(version!==review.binding.version||hash(parent)!==review.binding.sha256)throw new Error('short revision source review does not bind the current draft');
  validateShortReviewResult(review,parent);
  const prepared=JSON.parse(await read(root,`state/prose-revisions/review-input-${review.preparationId}.json`));
  if(prepared.fingerprint!==review.fingerprint||hash(JSON.stringify(review.binding))!==review.fingerprint
    ||canonicalStageJson(prepared.binding)!==canonicalStageJson(review.binding)
    ||canonicalStageJson(await assertShortReviewJob(root,prepared,review))!==canonicalStageJson(review.independentEditor))throw new Error('short revision independent review changed');
  const inputs=initial.upstream.inputs.map(({content,...binding})=>binding);
  const policies=await readShortReviewPolicies(options);
  if(canonicalStageJson(review.binding.inputs)!==canonicalStageJson(inputs)||!shortReviewResourcesMatch(review.reviewResources,policies)){
    throw new Error('short revision review sources changed; inspect the current sources before correcting');
  }
  return {reviewId:review.reviewId,recordSha256:hash(selected.text),draftVersion:review.binding.version,draftSha256:review.binding.sha256,
    reviewStatus:review.reviewStatus,reviewText:review.reviewText,antiAi:review.antiAi,revisionRequests:review.revisionRequests,
    blockingRisks:review.blockingRisks,advisory:review.advisory,completedParts,roundHistory:await readShortCorrectionHistory(root,review,prepared),
    usage:'这是原独立Editor完整诊断。instruction限定本次授权，scope限定可改位置；不得只按外层摘要改稿。把本次选区覆盖的必要问题一起修完，已完成补丁不重做，其他问题留待同轮剩余选区；advisory不是自动修改任务。保留章纲核心事件、已有效行动及因果，只改变有问题的表达。删错误内心或视角时，不连带删去有效行动，也不为保行动让视角人物凭空看到、知道或报告幕后信息。对照整篇和相邻问答，在本次输出前检查整组补丁合并后的前后文，不另开检查或润色轮次。'};
}

/** Policy assembly changes must still recover an existing paid request verbatim. */
export async function recoverShortRevisionRequest(root,identity,scope,scene,instruction){
  let names=[];
  try{names=await readdir(resolve(root,'state/stage-jobs'));}catch(error){if(error.code!=='ENOENT')throw error;}
  const candidates=[];
  for(const name of names.filter(name=>/^[a-f0-9]{64}$/u.test(name))){
    const directory=`state/stage-jobs/${name}`;
    let previous;
    try{previous=JSON.parse(await read(root,`${directory}/identity.json`));}catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(previous.projectId!==identity.projectId||previous.domain!=='short'||previous.stage!=='revision'||previous.chapter!==identity.chapter
      ||!(previous.logicalJobId===identity.logicalJobId||previous.logicalJobId.startsWith(`${identity.logicalJobId}:retry-429:`))||previous.inputFingerprint!==identity.inputFingerprint||previous.instructionHash!==identity.instructionHash
      ||previous.generationVariantId!==identity.generationVariantId)continue;
    if(stageJobKey(previous)!==name)throw new Error('short revision saved stage identity changed');
    let started=false;
    for(const file of ['status.json','response.json','result.json'])try{await read(root,`${directory}/${file}`);started=true;break;}catch(error){if(error.code!=='ENOENT')throw error;}
    if(!started)continue;
    let response;
    try{response=JSON.parse(await read(root,`${directory}/response.json`));}catch(error){if(error.code!=='ENOENT')throw error;}
    if(response?.response?.stopReason==='error'&&/\b429\b/u.test(response.response.errorMessage??'')
      &&!(response.response.content??[]).some(block=>block.type!=='text'||block.text?.trim())&&normalizedStageUsage(response.response).status==='unknown')continue;
    const record=JSON.parse(await read(root,`${directory}/request.json`)),input=JSON.parse(record.request.messages[0].content[0].text);
    if(record.requestSha256!==hash(canonicalStageJson(record.request))||input.instruction!==instruction
      ||canonicalStageJson(input.scope)!==canonicalStageJson(scope)||canonicalStageJson(input.scene)!==canonicalStageJson(scene))throw new Error('short revision saved request scope changed');
    candidates.push({identity:previous,request:record.request});
  }
  if(candidates.length>1)throw new Error('multiple paid short revision requests require original request recovery');
  return candidates[0]??null;
}
