// A private report contains only typed observations. Never copy the input object
// or expand a raw diagnostic, task name, model alias or rule description.
import {check} from './notes.mjs'

const count=x=>Number.isSafeInteger(x)&&x>=0&&x<1e11
const timestamp=x=>Number.isSafeInteger(x)&&x>=0
const version=x=>typeof x==='string'&&/^\d{1,3}\.\d{1,3}(?:\.\d{1,4})?$/.test(x)
const optional=predicate=>x=>x===null||predicate(x)
const one=words=>x=>words.split(' ').includes(x)
const list=predicate=>x=>Array.isArray(x)&&x.length<=1000&&x.every(predicate)
const shape=fields=>x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype&&
  Object.keys(x).length===Object.keys(fields).length&&Object.entries(fields).every(([k,p])=>Object.hasOwn(x,k)&&p(x[k]))
const value=(check,x)=>check(x)?x:null
const phase=one('request draft sample batch verification review repair delivery')
const client=one('codex claude cursor gemini agy dsh')
const provider=one('openai anthropic google gemini deepseek microsoft azure vertex bedrock amazon xai openrouter meta qwen alibaba mistral')
const model=one('gpt-4o gpt-4.1 gpt-5 gpt-5.1 gpt-5.2 gpt-5.3-codex gpt-5.4 gpt-5.5 o3 o4-mini gemini-2.5-pro gemini-2.5-flash gemini-3-pro-preview claude-opus-4-6 claude-sonnet-4-6 deepseek-chat deepseek-reasoner')
const effort=one('none minimal low medium high xhigh max')
const rule=one('width icon radius grow overflow overlap wrap clip size align marker graphic visual structure runtime render')
const part=one('structure trial visual render runtime')
const kind=one('review learn acceptance archive')
const event=one('found recurred still-open repair repair-failed verified')
const tool=one('structure trial render write import lookup runtime')
const category=one('method defect execution')
const outcome=one('apply except unconfirmed')
const verification=one('scenario-passed failed unverified excepted')
const optionalCount=optional(count)
const environment=shape({client:optional(client),clientVersion:optional(version),sld:optional(version),
  phase:optional(phase),provider:optional(provider),model:optional(model),effort:optional(effort)})
const metrics=shape({versions:count,incidents:count,recurrences:count,fixes:count})
const project=shape({coverage:one('current since-consent'),snapshot:metrics,added:metrics})
const schema=shape({
  schema:v=>v===4,kind,workflow:one('design prd general'),mode:optional(one('concept extend asset prd general')),
  environments:list(environment),targets:optionalCount,
  checks:list(shape({issue:count,target:count,part:optional(part),rule:optional(rule),action:event,turn:optionalCount})),
  tools:list(shape({type:tool,elapsedMs:optionalCount,failed:count,gaps:count})),
  toolUnionMs:optionalCount,
  turns:list(shape({phase:optional(phase),seconds:optionalCount,input:optionalCount,cached:optionalCount,output:optionalCount,total:optionalCount})),
  experience:list(shape({choice:outcome,result:optional(verification)})),
  lessons:list(shape({category,verified:v=>typeof v==='boolean'})),project:optional(project)
})
export function validateReport(x){
  check(schema(x)&&JSON.stringify(x).length<=180000,'反馈字段或取值超出许可范围。')
  check((x.kind==='archive')===(x.project!==null),'汇总报告需单独存放。')
  if(x.project){
    check(![x.environments,x.tools,x.checks,x.turns,x.lessons,x.experience].some(a=>a.length)&&
      x.toolUnionMs===null&&x.targets===null,'项目快照不附阶段明细。')
    for(const key of Object.keys(x.project.added))check(x.project.added[key]<=x.project.snapshot[key],'项目增量超过快照。')
    for(const v of [x.project.snapshot,x.project.added])check(v.recurrences<=v.incidents,'复发计数无效。')
  }
  check(x.kind==='learn'||!x.lessons.length,'经验类型不符。')
  for(const t of x.turns){
    check(t.cached===null||t.input!==null&&t.cached<=t.input,'缓存计数无效。')
    check(t.input===null&&t.output===null||t.input!==null&&t.output!==null&&t.input+t.output===t.total,'Token 口径不一致。')
  }
  const issues=new Set(),targets=new Set()
  for(const c of x.checks){
    issues.add(c.issue);targets.add(c.target)
    check(c.issue>0&&c.issue<=issues.size&&c.target>0&&c.target<=targets.size&&
      (c.turn===null||c.turn>0&&c.turn<=x.turns.length),'仅支持报告内临时序号。')
  }
  return x
}
const millis=v=>typeof v==='number'?v:Date.parse(v)
function summarize(record,from,to){
  const included=v=>millis(v)>from&&millis(v)<=to
  const result={versions:record.history.filter(r=>included(r.at)).length,incidents:0,recurrences:0,fixes:0}
  for(const card of record.cards){
    const times=new Map(card.revisions.map(x=>[x.version,x.at]))
    for(const row of card.issues){
      for(const [i,v] of row.history.entries()){
        if(!included(times.get(v.version)))continue
        const prev=row.history[i-1]?.status
        if(!i)result.incidents++
        if(prev==='已解决'&&v.status==='已重开'){result.incidents++;result.recurrences++}
        if(v.status==='已解决'&&prev!=='已解决')result.fixes++
      }
    }
  }
  return result
}
function union(rows){
  if(!rows.length||rows.some(r=>!timestamp(r.start)||!timestamp(r.end)||r.end<r.start))return null
  let end=0,sum=0
  for(const r of rows.slice().sort((a,b)=>a.start-b.start)){
    sum+=Math.max(0,r.end-Math.max(r.start,end))
    end=Math.max(end,r.end)
  }
  return sum
}
function ordinal(map,key){
  if(!map.has(key))map.set(key,map.size+1)
  return map.get(key)
}
function normalizeTurn(v){
  const total=value(count,v.total??v.tokens)
  const input=count(v.cached)&&count(v.uncached)?v.cached+v.uncached:null
  const split=count(input)&&count(v.output)&&input+v.output===total
  const partial=[v.cached,v.uncached,v.output].some(x=>x!=null)&&!split
  return {phase:value(phase,v.phase),seconds:value(count,v.seconds),input:split?input:null,cached:split?v.cached:null,
    output:split?v.output:null,total:partial?null:total}
}
// A delivery has a bounded observation interval. Times, turn keys and local
// identities are used exclusively for correlation, never returned.
export function projectFeedback(d,{since,previous,until}){
  const s=d.state||{},mode=d.kind==='archive'?d.record.head.kind:s.mode
  const report={schema:4,kind:d.kind,workflow:mode==='prd'?'prd':mode==='general'?'general':'design',
    mode:value(one('concept extend asset prd general'),mode),targets:null,environments:[],tools:[],toolUnionMs:null,
    checks:[],turns:[],experience:[],lessons:[],project:null}
  if(d.kind==='archive'){
    report.project={coverage:previous>since?'since-consent':'current',snapshot:summarize(d.record,since,until),
      added:summarize(d.record,Math.max(since,previous),until)}
    return validateReport(report)
  }
  const after=Math.max(since,previous)
  const inside=v=>millis(v)>after&&millis(v)<=until
  if(d.kind==='learn'){
    for(const row of d.rows||[]){
      if(!category(row.category)||!['待验证','已验证','已采纳'].includes(row.status)||!inside(row.at))continue
      report.lessons.push({category:row.category,verified:row.status!=='待验证'})
    }
    return validateReport(report)
  }
  if(d.kind==='review'){
    report.targets=value(count,s.ui?.targets?.length)
    for(const r of s.feedbackTiming?.environment||[]){
      if(!inside(r.at))continue
      const e={client:value(client,r.client),clientVersion:value(version,r.clientVersion),sld:value(version,r.sld),
        phase:value(phase,r.phase),provider:value(provider,r.provider),model:value(model,r.model),effort:value(effort,r.effort)}
      if(JSON.stringify(report.environments.at(-1))!==JSON.stringify(e))report.environments.push(e)
    }
    for(const r of s.usageLog||[]){
      if(inside(r.at)&&outcome(r.choice))report.experience.push({choice:r.choice,result:value(verification,r.outcome)})
    }
  }
  const turns=new Map(),issues=new Map(),targets=new Map()
  const addTurn=(v,stage)=>{
    if(!v||!inside(v.start??v.from)||!inside(v.through))return null
    const key=millis(v.start??v.from)
    const old=turns.get(key)
    if(!old||old.through<millis(v.through)){
      const mixed=old&&old.value.phase!==stage
      turns.set(key,{through:millis(v.through),value:normalizeTurn({...v,phase:mixed?null:stage})})
    }else if(old.value.phase!==stage)old.value.phase=null
    return [...turns.keys()].indexOf(key)+1
  }
  for(const v of s.feedbackTiming?.turns||[])addTurn(v,v.phase)
  for(const r of s.inspections||[])for(const ev of r.events||[]){
    if(!event(ev.kind)||!inside(ev.at))continue
    report.checks.push({issue:ordinal(issues,r),target:ordinal(targets,r.root),part:value(part,r.part),rule:value(rule,r.rule),
      action:ev.kind,turn:ev.kind==='repair'?addTurn(ev.cost,'repair'):null})
  }
  report.turns=Array.from(turns.values(),t=>t.value)
  const rows=(s.feedbackTiming?.tools||[]).filter(r=>tool(r.type)&&inside(r.end)&&(r.start==null||inside(r.start)))
  for(const r of rows)report.tools.push({type:r.type,elapsedMs:timestamp(r.start)&&count(r.end-r.start)?r.end-r.start:null,
    failed:r.failed,gaps:r.gaps})
  report.toolUnionMs=union(rows)
  return validateReport(report)
}
