import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { resolveNovelRuntime } from './novel-domain-router.mjs';
import { assertNovelProseBatchChapter } from './novel-prose-batch.mjs';
import { inspectNovelProseInputs } from './novel-prose-runtime.mjs';
import { readNovelRevisionDraft, validateNovelProseRevision, validateNovelRevisionScope } from './novel-prose-revision.mjs';
import { readNovelProseProfile } from './novel-prose-profile.mjs';
import { readShortReviewPolicies } from './short-editor-context.mjs';
import { canonicalStageJson, stageJobKey } from './novel-stage-job.mjs';
import { withNovelProcessLock } from './novel-process-lock.mjs';
import { confirmNovelProseReview, prepareNovelProseReview } from './novel-prose-publication.mjs';
import { readCommittedProsePointer } from './novel-prose-artifacts.mjs';
import { recoverShortProseReview } from './short-prose-review-worker.mjs';
import { assertShortReviewJob, validateShortReviewResult } from './short-review-contract.mjs';
import { readShortStageProfile } from './novel-prose-model-options.mjs';
import { findCompletedShortReview, ShortReviewResponseRepairError } from './short-review-recovery.mjs';

export const SHORT_PROSE_ACTION_VERSION = 'short-prose-action-v1';
const hash = value => createHash('sha256').update(canonicalStageJson(value)).digest('hex');

async function safe(root,path) {
  const file=await realpath(path),local=relative(root,file);
  if(!local||local.startsWith('..')||isAbsolute(local))throw new Error('short prose action path escapes project');
  return file;
}

export async function readShortProsePreparationScope(options) {
  const runtime=resolveNovelRuntime(options);
  if(runtime.story_mode!=='short')return null;
  if(!/^[a-f0-9-]{36}$/u.test(options.preparationId??''))throw new Error('invalid short preparation ID');
  const root=await realpath(runtime.project_directory);
  const prepared=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-inputs/${options.preparationId}.json`)),'utf8'));
  if(prepared.projectId!==runtime.project_id||prepared.mode!=='short'||!Number.isSafeInteger(prepared.chapter)||typeof prepared.isFinal!=='boolean')throw new Error('short preparation scope mismatch');
  let batch;
  try{batch=JSON.parse(await readFile(await safe(root,resolve(root,'state/prose-batch-confirmation.json')),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
  return {chapter:prepared.chapter,version:prepared.version,isFinal:prepared.isFinal,targetChars:prepared.targetChars,
    expectedOutlineSha256:prepared.inputs.find(item=>item.role==='current_chapter_outline')?.sha256,batchStatus:batch?.status};
}

async function recoverExistingShortWork(root,options) {
  try {
    const draft=await readNovelRevisionDraft(options);
    return {existingSaved:{status:'saved-draft',chapter:options.chapter,version:draft.draftVersion,
      sha256:draft.sha256,path:draft.path,recoveredExistingDraft:true,requiresReview:true,accepted:false}};
  }catch(error){if(error.code!=='ENOENT'&&error.message!=='saved draft required for revision')throw error;}
  const candidates=new Set(),boundCandidates=new Set();
  let unboundJob=false;
  let names=[];
  try{names=await readdir(await safe(root,resolve(root,'state/stage-jobs')));}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const name of names.filter(name=>/^[a-f0-9]{64}$/u.test(name))){
    let identity;
    try{identity=JSON.parse(await readFile(await safe(root,resolve(root,`state/stage-jobs/${name}/identity.json`)),'utf8'));}
    catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(identity.projectId!==options.projectId||identity.domain!=='short'||identity.stage!=='draft'||identity.chapter!==options.chapter)continue;
    if(stageJobKey(identity)!==name)throw new Error('short recovery job identity changed');
    let preparationId=identity.preparationId;
    if(!/^[a-f0-9-]{36}$/u.test(preparationId??'')){
      try{preparationId=JSON.parse(await readFile(await safe(root,resolve(root,`state/stage-jobs/${name}/request.json`)),'utf8')).request?.preparationId;}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(/^[a-f0-9-]{36}$/u.test(preparationId??'')){candidates.add(preparationId);boundCandidates.add(preparationId);}
    else unboundJob=true;
  }
  let proseFiles=[];
  try{proseFiles=await readdir(await safe(root,resolve(root,'state/prose-inputs')));}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const name of proseFiles){
    const matched=/^([a-f0-9-]{36})(?:\.json|-(?:unit-\d+\.json|working-draft\.md))$/u.exec(name);
    if(!matched)continue;
    candidates.add(matched[1]);
    if(name!==`${matched[1]}.json`)boundCandidates.add(matched[1]);
  }
  const matching=[];
  for(const preparationId of candidates){
    const prepared=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-inputs/${preparationId}.json`)),'utf8'));
    if(prepared.projectId===options.projectId&&prepared.mode==='short'&&prepared.chapter===options.chapter
      &&prepared.version===(options.version??1))matching.push({preparationId,prepared});
  }
  const requested=matching.filter(item=>boundCandidates.has(item.preparationId));
  if(requested.length>1||unboundJob&&matching.length>1)throw new Error('multiple existing short Writer preparations require source recovery; do not buy another draft');
  // Empty preparations are not paid attempts. Recover the unique bound work
  // without asking the author to identify IDs or delete empty duplicates.
  const selected=requested[0]??(matching.length===1?matching[0]:null);
  if(selected){
    const {preparationId,prepared}=selected;
    if(prepared.targetChars!==options.targetChars||prepared.isFinal!==options.isFinal
      ||prepared.inputs.find(item=>item.role==='current_chapter_outline')?.sha256!==options.expectedOutlineSha256
      ||options.chapterWritingPrompt!==undefined&&prepared.capturedInput?.chapterWritingPrompt!==options.chapterWritingPrompt){
      throw new Error('existing short Writer scope changed; recover its original preparation');
    }
    return {preparationId};
  }
  return {};
}

/** A saved request already binds scope, even if no response/status exists yet. */
async function hasBoundRevisionWork(root, options) {
  let jobs=[];
  try{jobs=await readdir(await safe(root,resolve(root,'state/stage-jobs')));}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const name of jobs.filter(name=>/^[a-f0-9]{64}$/u.test(name))){
    const directory=resolve(root,`state/stage-jobs/${name}`);
    let identity;
    try{identity=JSON.parse(await readFile(await safe(root,resolve(directory,'identity.json')),'utf8'));}
    catch(error){if(error.code==='ENOENT')continue;throw error;}
    if(identity.projectId!==options.projectId||identity.domain!=='short'||identity.stage!=='revision'||identity.chapter!==options.chapter)continue;
    let request;
    try{request=JSON.parse(await readFile(await safe(root,resolve(directory,'request.json')),'utf8'));}
    catch(error){if(error.code==='ENOENT')return true;throw error;}
    const parent=JSON.parse(request.request.messages[0].content[0].text).currentDraft;
    if(!/^[a-f0-9]{64}$/u.test(parent?.sha256??'')||parent.sha256===options.draftSha256)return true;
  }
  let tickets=[];
  try{tickets=await readdir(await safe(root,resolve(root,'state/prose-revisions')));}catch(error){if(error.code!=='ENOENT')throw error;}
  for(const name of tickets.filter(name=>/^[a-f0-9-]{36}\.json$/u.test(name))){
    const ticket=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-revisions/${name}`)),'utf8'));
    if(ticket.projectId===options.projectId&&ticket.mode==='short'&&ticket.chapter===options.chapter
      &&ticket.parentDraftSha256===options.draftSha256)return true;
  }
  for(const name of tickets.filter(name=>/^[a-f0-9-]{36}-started-trace\.json$/u.test(name))){
    const trace=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-revisions/${name}`)),'utf8'));
    if(trace.stage==='revision'&&trace.chapter===options.chapter&&trace.parentDraftVersion===options.draftVersion)return true;
  }
  return false;
}

/** Admission spans preparation, paid workers, native saves and adoption. */
export async function runShortProseAction(options,kind,operation) {
  options.signal?.throwIfAborted();
  const runtime=resolveNovelRuntime(options);
  if(runtime.story_mode!=='short')return operation({checkpoint:async()=>{}});
  if(!runtime.runtime_ready||!['draft','prepared','revision'].includes(kind))throw new Error('ready short runtime and known action kind required');
  const root=await realpath(runtime.project_directory);
  if(kind==='revision'){
    const draft=await readNovelRevisionDraft(options);
    const pending=await findCompletedShortReview(root,{projectId:runtime.project_id,chapter:options.chapter,version:draft.draftVersion,sha256:draft.sha256},{unrecordedOnly:true});
    if(pending)throw new ShortReviewResponseRepairError('先恢复当前正文的完整审稿，再依据原问题修订，不能通过改标题或新建版本绕过',pending.provenance.jobKey,pending.prepared.preparationId,
      pending.responseRecord.response.content.filter(part=>part.type==='text').map(part=>part.text).join('\n'),true);
  }
  let batch;
  try{batch=JSON.parse(await readFile(await safe(root,resolve(root,'state/prose-batch-confirmation.json')),'utf8'));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  if(!batch)return operation({checkpoint:async()=>{}});
  const authorization=await assertNovelProseBatchChapter({...options,generationOnly:kind!=='revision',allowDelivered:true});
  if(!authorization&&batch.status!=='delivered')throw new Error('current approved short batch required');
  const argumentsBinding=Object.fromEntries(['projectId','chapter','version','isFinal','targetChars','expectedOutlineSha256','expressionNeeds','chapterWritingPrompt',
    'generationVariantId','draftVersion','draftSha256','userInstruction','revisionMode','selectedSpans','scene','shortLearningSelection',
    'previousReviewId','reviewAndAdopt','preparationId','model','thinkingLevel'].filter(key=>options[key]!==undefined).map(key=>[key,options[key]]));
  const key=hash({kind,batchId:batch.batchId,chapter:options.chapter,version:options.draftVersion??options.version??1,
    ...(options.generationVariantId!==undefined&&options.generationVariantId!=='default-v1'?{generationVariantId:options.generationVariantId}:{}),
    ...(kind==='revision'?{draftSha256:options.draftSha256,instruction:options.userInstruction}:{}),
    ...(kind==='prepared'?{preparationId:options.preparationId}:{})});
  const directory=resolve(root,'state/short-prose-actions',key);
  for(const folder of [resolve(root,'state'),resolve(root,'state/short-prose-actions'),directory]){await mkdir(folder,{recursive:true});await safe(root,folder);}
  return withNovelProcessLock(directory,async()=>{
    options.signal?.throwIfAborted();
    const inputs=await inspectNovelProseInputs(options);
    const policies=(await readShortReviewPolicies(options)).map(({content,...binding})=>binding);
    const profiles=Object.fromEntries(await Promise.all(['draft','revision','review','learning'].map(async stage=>[stage,await readShortStageProfile(options.workspaceRoot,stage)])));
    const sources={inputs:inputs.inputs.map(({content,...binding})=>binding),profile:await readNovelProseProfile(options),policies,profiles};
    const path=resolve(directory,'action.json');
    let state;
    try{state=JSON.parse(await readFile(await safe(root,path),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    const binding={schemaVersion:SHORT_PROSE_ACTION_VERSION,projectId:runtime.project_id,kind,chapter:options.chapter,
      batchId:batch.batchId,batchBindingSha256:batch.bindingSha256,argumentsSha256:hash(argumentsBinding),sourcesSha256:hash(sources)};
    if(state){
      if(state.sha256!==hash({binding:state.binding,progress:state.progress}))throw new Error('short prose action checkpoint changed');
      if(canonicalStageJson(state.binding)!==canonicalStageJson(binding)){
        // Only empty admissions without any bound request may correct arguments.
        const previous=state.binding;
        const unpaid=['draft','revision'].includes(kind)&&previous.schemaVersion===binding.schemaVersion&&previous.projectId===binding.projectId
          &&previous.kind===kind&&previous.chapter===binding.chapter&&previous.batchId===binding.batchId
          &&previous.batchBindingSha256===binding.batchBindingSha256&&previous.sourcesSha256===binding.sourcesSha256
          &&state.progress&&Object.keys(state.progress).length===0;
        if(!unpaid||(kind==='revision'?await hasBoundRevisionWork(root,options):Object.keys(await recoverExistingShortWork(root,options)).length))throw new Error('short prose action arguments or sources changed; recover the original action, do not regenerate');
        let jobs=[];
        try{jobs=await readdir(await safe(root,resolve(root,'state/stage-jobs')));}catch(error){if(error.code!=='ENOENT')throw error;}
        for(const name of jobs.filter(name=>/^[a-f0-9]{64}$/u.test(name))){
          let identity;
          try{identity=JSON.parse(await readFile(await safe(root,resolve(root,`state/stage-jobs/${name}/identity.json`)),'utf8'));}
          catch(error){if(error.code==='ENOENT')continue;throw error;}
          if(kind==='draft'&&identity.projectId===runtime.project_id&&identity.domain==='short'&&identity.chapter===options.chapter
            &&['learning','draft'].includes(identity.stage))throw new Error('short preparation has an existing model request; recover the original action, do not regenerate');
        }
        state={binding,progress:{}};
      }
    }else state={binding,progress:{}};
    if(kind==='draft'&&Object.keys(state.progress).length===0)state.progress=await recoverExistingShortWork(root,options);
    // An old controller may switch from the composite receipt to its exact
    // preparation ID. Recover that same paid work across the two entry points.
    if(kind==='prepared'&&!state.progress.working){
      for(const name of await readdir(resolve(root,'state/short-prose-actions'))){
        if(name===key||!/^[a-f0-9]{64}$/u.test(name))continue;
        let previous;
        try{previous=JSON.parse(await readFile(await safe(root,resolve(root,`state/short-prose-actions/${name}/action.json`)),'utf8'));}
        catch(error){if(error.code==='ENOENT')continue;throw error;}
        if(previous.progress?.preparationId!==options.preparationId||previous.binding?.batchId!==batch.batchId)continue;
        if(previous.sha256!==hash({binding:previous.binding,progress:previous.progress})||previous.binding.sourcesSha256!==binding.sourcesSha256)throw new Error('original short prepared action changed');
        if(options.generationVariantId!==undefined&&options.generationVariantId!=='default-v1')break;
        state.progress={...previous.progress};break;
      }
    }
    const persist=async()=>{
      state.sha256=hash({binding:state.binding,progress:state.progress});
      const temp=`${path}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(state,null,2),{flag:'wx',mode:0o600});await rename(temp,path);
    };
    if(state.progress.result){
      let result=state.progress.result;
      const draft=await readNovelRevisionDraft(options);
      if(draft.sha256!==result.sha256||draft.draftVersion!==result.version){
        const pointer=kind!=='revision'&&draft.draftVersion>result.version?await readCommittedProsePointer(root,'short',options.chapter):null;
        if(!pointer||pointer.sha256!==draft.sha256||pointer.version!==draft.draftVersion
          ||pointer.reviewStatus!=='reviewed'||pointer.exportStatus!=='accepted')throw new Error('short prose action result is no longer the current draft');
        const currentReview=JSON.parse(await readFile(await safe(root,resolve(root,pointer.reviewPath)),'utf8'));
        if(createHash('sha256').update(JSON.stringify(currentReview)).digest('hex')!==pointer.reviewSha256)throw new Error('current adopted short review artifact changed');
        // Continuing an old Writer action must observe a later genuinely
        // reviewed/adopted local correction, without restoring the old draft.
        const reviewed=await recoverShortProseReview({...options,recoverPreparationId:currentReview.preparationId});
        const confirmation=await confirmNovelProseReview({...options,reviewId:currentReview.reviewId},async()=>{throw new Error('current short revision is not already adopted');});
        result={...reviewed,status:'reviewed-and-adopted',chapter:options.chapter,version:pointer.version,sha256:pointer.sha256,
          workingDraftPath:pointer.path,preparationId:state.progress.preparationId,accepted:true,requiresReview:false,
          confirmation:{...confirmation,batchComplete:options.chapter===batch.binding.chapterEnd},batchId:batch.batchId,
          nextChapter:batch.status==='approved'&&options.chapter<batch.binding.chapterEnd?options.chapter+1:null,
          recoveredNewerAcceptedVersion:true};
      }
      if(result.reviewId){
        const review=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-revisions/review-${result.reviewId}.json`)),'utf8'));
        if(createHash('sha256').update(JSON.stringify(review)).digest('hex')!==result.artifactSha256)throw new Error('short action review artifact changed');
        const prepared=await prepareNovelProseReview({...options,preparationId:review.preparationId});
        validateShortReviewResult(review,draft.text);
        const bound=JSON.parse(await readFile(await safe(root,resolve(root,`state/prose-revisions/review-input-${prepared.preparationId}.json`)),'utf8'));
        if(canonicalStageJson(await assertShortReviewJob(root,bound,review))!==canonicalStageJson(review.independentEditor))throw new Error('short action independent review changed');
      }
      return {...result,reused:true};
    }
    // Delivery ends generation/adoption authority, not later user-requested
    // edits to an existing draft. Revision keeps its parent/scope guards and
    // returns a saved revision; a delivered batch cannot auto-adopt or advance.
    if(batch.status==='delivered'&&kind!=='revision')throw new Error('delivered batch cannot start another prose action');
    if(state.progress.working?.revisionId)await validateNovelProseRevision({...options,revisionId:state.progress.working.revisionId});
    if(kind==='revision'&&Object.keys(state.progress).length===0&&!await hasBoundRevisionWork(root,options)){
      validateNovelRevisionScope(options,await readNovelRevisionDraft(options));
    }
    // Bind before any potentially paid preparation or Writer request. An empty
    // legacy admission may be corrected only after proving no such work exists.
    await persist();
    const result=await operation({...state.progress,checkpoint:async progress=>{
      state.progress={...state.progress,...progress};await persist();
    }});
    if(['reviewed-and-adopted','reviewed-needs-correction','saved-draft','saved-revision'].includes(result.status)){
      state.progress.result=result;await persist();
    }
    return result;
  });
}
