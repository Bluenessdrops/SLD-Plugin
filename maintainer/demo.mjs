import {fixture,issue,sample,project,lesson,repaired,turn,march} from './simulation.mjs'
import {authorSession} from './monthly.mjs'
import {cards,adviceBatch,explain} from './review.mjs'

const f=fixture(),feb='2027-02-14T12:00:00.000Z'
f.receive(sample({checks:issue([...repaired,'recurred'],{turn:1}),turns:[turn],
  environments:[{client:'codex',clientVersion:null,sld:'0.0.0',phase:'repair',provider:'openai',model:'gpt-5',effort:'high'}],
  experience:[{choice:'apply',result:'scenario-passed'}],
  tools:[{type:'trial',elapsedMs:2500,failed:1,gaps:0},{type:'structure',elapsedMs:3000,failed:0,gaps:0}],toolUnionMs:4000}))
f.receive(sample({kind:'acceptance',checks:issue(['found','repair','repair-failed'],{rule:'clip'})}),feb)
f.receive(sample({targets:2,checks:[...issue(repaired,{rule:'grow'}),...issue(['found'],{rule:'grow',issue:2,target:2})]}),feb)
f.receive(sample({checks:issue(repaired,{rule:'visual',part:'visual'})}),feb)
f.receive(sample({checks:issue(repaired,{rule:'radius'}),turns:[{phase:'verification',seconds:13,input:null,cached:null,output:null,total:null}]}),feb)
f.receive(lesson,feb)
f.receive(project,march)
const rows=cards(f.refresh()),first=rows.find(g=>g.rule==='width')
const batch=adviceBatch(rows,[first.version])
const {suggestion}=explain(rows,batch,batch.binding,[{ref:first.ref,hypothesis:'layout',check:'resize'}]).items.find(g=>g.ref===first.ref)
const session=authorSession(f.port)
const prompt=session.reminder('task-ended',march)
f.allowMonthly()
const {draft}=session.generate({kind:'accept',id:prompt.id},march)
console.log(draft.body)
console.log('## 模拟建议与人工审核\n\n'+first.ref+' 的预设建议为「'+suggestion.hypothesis+'」。可先'+suggestion.check+'，同时保留固定尺寸图标作为反例。')
console.log('\n该建议未经模型或实稿验证。其余分组没有建议，仍按程序检查结果显示。视觉判断与经验采纳留给作者，未修改任何规则。')
