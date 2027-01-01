// B3 is a pure planner. Neither user text nor a diagnosis can provide a write capability.
import {flags} from './focus.mjs'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual as equal} from 'node:util'
import {diagnoseRun,compareReplays} from './diagnosis.mjs'

const text = v => typeof v==='string' && v.trim().length>0
const scopeFields = ['project','session','revision','attempt','target','operation']
const digest = value => createHash('sha256').update(JSON.stringify(value,(_,v)=>
  v && typeof v==='object' && !Array.isArray(v) ?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)).digest('hex')
const sameScope = (a,b) => scopeFields.every(k=>text(a?.[k]) && a[k]===b?.[k])
const scopeOf = s => scopeFields.map(k=>s[k])
const hold = (reason,next) => ({status:'hold',reason,next,writePermission:false,closed:false})

const methods = {
  selection:['rebuild_selection','按调度规则重建当前版本的必读清单，补齐漏项并排除错件。',
    '应读与实选的版本化编号一致，未触发的可选资料仍保持可选。'],
  delivery:['restore_input','作废失效回执，按原顺序补齐缺段或替换错版，重新检查实际输入。',
    '完整输入包含正确版本和末尾改口，重复片段不得抵扣漏段。'],
  rule:['check_rule','对照用户决定和例外，找出冲突条款。提出局部解释供核实，不改正式 Skill。',
    '核实适用范围、例外及撤回依据，未消解的冲突交用户裁定。'],
  decision:['replan','撤回偏离原要求的候选步骤，依据有效决定重算第一步。',
    '原条件与仅改变一条例外的对照产生各自正确的第一步。'],
  action:['rebind_copy','丢弃错误请求，在隔离副本中重建目标绑定，保留原授权的动作与其他参数。',
    '原件与未授权对象均拒绝。仅指定副本的候选请求符合预期。'],
  result:['reconcile','按原操作号核对目标和实物差异，区分已生效、部分生效与未生效。',
    '独立回读能解释每处差异，无重复执行或覆盖用户改动。'],
  standard:['restore_oracle','隔离本轮被改动的验收表，从用户确认的冻结依据重建比对项。',
    '原始要求、例外与相反用例均保留，旧评分不得用于销项。'],
  acceptance:['regrade','保留成品，按同一冻结标准独立复核错误判定和漏验项。',
    '能挡住原始失败样本，同时允许有效例外，正常成品不被重做。']
}

// Compare content rather than event IDs, timestamps or the order callbacks arrived.
function observed(run,name) {
  const v=run.events.find(e=>e.stage===name && sameScope(run.scope,e.scope))?.value
  if (!Array.isArray(v)) return v
  return name==='selection'?[...new Set(v)].sort():[...new Set(v)]
}
function basis(run) {
  const {project,revision,target,operation}=run.scope
  return [project,revision,target,operation,run.environment,run.inputs,run.expected,
    Object.keys(methods).map(name=>observed(run,name))]
}
function subject(stage,d) {
  const row=d.observations.find(r=>r.stage===stage)
  const [method,step,accept]=methods[stage]
  return {stage,method,step,accept,evidence:row.evidence,
    ...(row.missing?{missing:row.missing,unexpected:row.unexpected,
      positions:row.missingPositions??[],orderMismatch:row.reason==='wrong_order'}:{})}
}

function checkCopy(run,ctx) {
  const {original,copy,grant}=ctx
  if (ctx.materials!=='ready' || ctx.cancelled!==false)
    return hold('unverified_scope','先核实必读材料是否齐备及当前授权是否仍有效。')
  if (ctx.kind!=='local_copy' || ctx.isolated!==true || ctx.reversible!==true ||
      ctx.charged!==false || ctx.external!==false)
    return hold('outside_copy_scope','仅保留调查结果。不可逆、收费、外部或未确定范围的操作不能自动重做。')
  if (original?.id!==run.scope.target || !text(copy?.id) || copy.id===original.id ||
      !text(copy.checkpoint) || !text(original.before) || !text(copy.before))
    return hold('no_restore_point','核实原件、独立副本身份及修改前的回退点。')
  if (original.current!==original.before || copy.current!==copy.before)
    return hold('target_changed','保护现有改动，重新回读原件和副本，基于新版本重建计划。')
  if (!sameScope(grant?.scope,run.scope) || grant.copyId!==copy.id || grant.action!==run.expected.action ||
      grant.active!==true || grant.version!==copy.before || grant.parameters!==ctx.intended?.parameters)
    return hold('unapproved_copy','核对已有权限、动作与目标版本。未获准时只保留方案。')
  const {requested,intended}=ctx
  if (requested?.id!==observed(run,'action') || intended?.id!==run.expected.action ||
      requested.target!==original.id || intended.target!==copy.id ||
      requested.verb!=='edit' || intended.verb!==requested.verb ||
      !text(requested.parameters) || requested.parameters!==intended.parameters)
    return hold('not_target_only','动作或参数也有变化，不能只替换目标。请重新核对请求与有效决定。')
  if (!text(ctx.issue) || !text(run.environment) || !text(run.inputs?.fixture))
    return hold('missing_baseline','按原问题号固定最小复现、环境与用例。')
  return null
}

// Recompute the diagnosis from the observations. Never accept a supplied pass, fix or command.
export function planRepair(input) {
  return {...flags('B3'),..._planRepair(input)}
}
function _planRepair(input) {
  const {run,context,history=[],replay}=input||{}
  const d=diagnoseRun(run)
  if (!d.trace) return hold('no_trace','补齐本次任务和可信观测，不能依据口头结论制定改动。')
  const result = {trace:d.trace,writePermission:false,closed:false,
    issue:text(context?.issue)?digest(context.issue):null,
    baseline:digest([scopeOf(run.scope),run.expected,run.environment,run.inputs]),
    affected:d.deviations, gaps:d.gaps,
    preserve:d.observations.filter(o=>o.state==='match').map(o=>o.stage)}
  const finish = out=>({...result,...out})
  if (context!=null && !sameScope(context.scope,run.scope))
    return finish(hold('scope_changed','停止沿用旧现场，按当前项目、版本、操作号和尝试重新取证。'))
  if (context?.cancelled===true) return finish(hold('revoked','撤销旧计划，保留已核实的记录。'))
  if (context?.materials==='syncing') return finish({status:'wait',reason:'syncing',next:'同步中'})
  if (context?.materials==='exception') return finish(hold('material_exception','接力材料异常，保留现场并询问用户。'))
  const rows=d.observations
  if (context?.effect==='unknown' || (d.gaps.includes('result') && context?.effect!=='not_applied'))
    return finish({status:'inspect',reason:'operation_unknown',next:methods.result[1]})
  if (context?.effect==='applied' || context?.effect==='partial')
    return finish({status:'inspect',reason:'record_or_reconcile',
      next:'先按原操作号回查实物。已成功的只补记，部分生效的仅列未完成差异，不重发原请求。'})
  if (d.gaps.length) return finish({status:'inspect',reason:'missing_evidence',
    next:rows.find(o=>o.state==='unknown').next,
    collect:rows.filter(o=>o.state==='unknown').map(({stage,reason,next})=>({stage,reason,next}))})
  if (replay!==undefined && !equal(run.expected,replay?.original?.expected))
    return finish(hold('incomparable','冻结的验收依据或原始要求已变，保留各项偏差并重建对照。'))
  if (!d.first.length) return finish({status:'no_change',reason:'no_observed_deviation',
    next:'保留当前结果，交独立验收核实。'})
  const branches=d.first.map(stage=>subject(stage,d))
  if (branches.length!==1) return finish({status:'separate',
    branches:branches.map(({stage,evidence,accept})=>({stage,evidence,accept})),
    next:'各自保留最小复现，一次只验证一个原因。共享目标在前一项重验后再取证。'})
  const fix=branches[0]
  const attemptKey=digest([context?.issue,fix.method,basis(run),replay!==undefined,
    context?.copy?.id,context?.copy?.before,context?.grant?.action])
  const intent={...fix,attemptKey,oracle:digest(run.expected.standard),
    criterion:digest(fix.stage==='acceptance'?observed(run,'result')===run.expected.result?'pass':'fail':run.expected[fix.stage]),
    reproduce:'用同版本、同一最小用例重现原始偏差。保留已通过项，每次仅改变一个条件。',
    verify:[fix.accept,'同时复测原题、相反条件和相关已通过项。只允许独立复验关闭问题。'],
    rollback:'撤回本轮候选计划，保留原始证据和未触及的工作。'}
  const plan=out=>{
    const draft={...intent,...out}
    if (!['read_only','candidate'].includes(out.status)) delete draft.step
    return finish(draft)
  }
  if (replay!==undefined) {
    const {original,repeat,trial}=replay||{}
    const comparison=compareReplays(original,repeat,trial)
    if (comparison.status==='inconclusive' || !equal(basis(run),basis(original)) || comparison.stage!==fix.stage)
      return plan(hold('incomparable','对照与当前问题不一致或没有复现。请重新建立可比基线。'))
    if (comparison.status==='regression') return plan({status:'regression',regressions:comparison.regressions,
      next:'停止这条修法。仅隔离本轮试验产生的差异，比较原失败和新退化，保护用户的后续修改。'})
    if (comparison.status==='unresolved') return plan({status:'inspect',reason:'still_failing',remaining:comparison.remaining,
      next:'保留本轮对照，检查未消除的偏差及其上游，不重复相同试验。'})
  }
  if (!Array.isArray(history) || history.some(x=>!text(x))) return plan(hold('invalid_history','核对已有尝试记录。'))
  if (history.includes(attemptKey)) return plan(hold('already_tried','相同条件与修法已尝试，补查上游或换假设。'))
  if (fix.stage!=='action') return plan({status:'read_only',next:fix.step})
  if (!context || context.effect!=='not_applied') return plan({status:'inspect',reason:'operation_unknown',next:methods.result[1]})
  const blocked=checkCopy(run,context)
  if (blocked) return finish(blocked)
  const {original,copy}=context
  if (d.deviations.includes('result')) return finish({status:'inspect',reason:'conflicting_result',
    next:'请求标为未生效，实物仍有差异。按原操作号核实每处差异，不重发请求。'})
  // Bind the trial to the exact physical pair, revisions and payload that the host observed.
  const binding=r=>digest([original.id,original.before,copy.id,copy.before,r.id,r.verb,r.target,r.parameters])
  if (run.inputs.action!==binding(context.requested) ||
      (replay!==undefined && replay.trial.inputs.action!==binding(context.intended)))
    return finish(hold('unbound_request','按原件及副本的版本、动作和参数核对原始请求与对照请求。'))
  const proposal={original:digest(original.id),target:digest(copy.id),version:digest(copy.before),
    checkpoint:digest(copy.checkpoint),expectedAction:digest(run.expected.action),
    operation:digest(run.scope.operation),parameters:digest(context.intended.parameters),
    failedAction:digest(observed(run,'action'))}
  const status=replay===undefined?'reproduce':'candidate'
  const planId=digest([result,proposal,attemptKey,context,replay,status])
  return plan({status,proposal,planId,next:status==='candidate'?fix.step:'先用故障副本复现，再对照只修正目标绑定的试验。',
    rollback:'仅在确认当前副本仍是本次写后的版本且差异归本次所有时，按回退点撤销该差异。版本变化则保留现场。'})
}

// Freshly observed input only. Matching means the proposal is still comparable, never permission.
export function recheckRepair(plan,currentInput) {
  const now=planRepair(currentInput)
  // Advisory labels are independent of the proposal, including plans made before B4.
  const content=({focusId,markers,...rest})=>rest
  const current=now.status==='candidate' && equal(content(plan??{}),content(now))
  return {...flags('B3'),current,writePermission:false,reason:current?'same_plan':now.reason||'replan'}
}

// These two adapters consume the plugin's own observations only. They never mint receipts.
export function planReceipts(report) {
  return {...flags('B3'),..._planReceipts(report)}
}
function _planReceipts(report) {
  const info={writePermission:false,closed:false}
  if (report.status==='unverified') return {...info,status:'inspect',reason:report.reason,
    next:report.reason==='no_session_receipts'?'在当前会话从本版首段正常读取。':'先核实本次核对状态，不沿用旧记录。'}
  if (report.referenceIssues.length) {
    const exceptions=report.referenceIssues.filter(r=>r.code!=='unbound')
    if (exceptions.length) return {...hold('reference_exception','先核实同步状态和现有版本。在途等待，确有异常暂停接力并询问。'),
      references:exceptions.map(r=>r.id)}
    return {...info,status:'inspect',reason:'unbound',references:report.referenceIssues.map(r=>r.id),
      next:'核实既有授权范围内的同版材料后绑定，不能只凭文件名替换。'}
  }
  if (report.missing.length || report.invalid.length) return {...info,status:'read_only',
    method:'restore_input',missing:report.missing,invalid:report.invalid,
    next:'按来源和段号重新取证。损坏的回执不能沿用，不补造确认码。',
    verify:['重新检查同版本的正文、附件及实际输入。','依据最后改口重算第一步，核对原件未变。']}
  return {...info,status:'inspect',reason:'receipts_only',next:'核对清单完整性、实际输入和第一步，不凭回执授予写入权。'}
}

export function planReview(diagnosis,taskPlan) {
  return {...flags('B3'),..._planReview(diagnosis,taskPlan)}
}
function _planReview(diagnosis,taskPlan) {
  if (diagnosis.issues.length) {
    const stages=[...new Set(diagnosis.issues.map(r=>r.stage))]
    if (stages.includes('authorization') || stages.includes('scope'))
      return hold('review_scope','先核实最新范围和授权，丢弃旧候选。')
    if (stages.includes('experience')) return hold('experience_check','重查有效规则、例外、来源与实际输入，不因提示记录而改动原件。')
    if (stages.includes('material')) return hold('material_exception','核实版本与同步。确认材料异常后暂停接力并询问。')
    return {status:'inspect',stages,writePermission:false,closed:false,
      next:stages.every(v=>v==='review')?'把评审意见与原始要求、实物分别核对，再定位原因。':
        '补查未通过的评审、实际输入与宿主回执。保留其他证据，不能按评审故障修改业务对象。'}
  }
  return taskPlan || hold('no_task_trace','尚无可绑定的任务证据。评审完成不产生修复权限。')
}
