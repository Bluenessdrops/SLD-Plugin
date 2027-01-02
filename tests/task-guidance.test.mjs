import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fixture,uid} from './index-fixture.mjs'
import {cli,hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {taskIntent,taskLabel} from '../plugins/sld/skills/sld/scripts/tasks.mjs'
import {guide} from '../plugins/sld/skills/sld/scripts/guide.mjs'
import {inheritTasks,relay,appendTasks} from '../plugins/sld/skills/sld/scripts/sync.mjs'

const data=next=>({goal:'样例',done:'以回读为准',next,constraints:'测试',refs:'说明'})
const pack=next=>relay('standard',data(next))
const ask=(x,session_id='one',options={})=>(prompt,extra={})=>hook({cwd:x.cwd,session_id,prompt,
  hook_event_name:'UserPromptSubmit',ui_locale:'zh-CN',...extra},x.env,options).hookSpecificOutput?.additionalContext||''
const run=(x,host,...args)=>cli(args,x.env,x.cwd,undefined,undefined,host)
const first='T06 · 01 · 待推进 · 按项目名称搜索'
const next='T06 · 03 · 待推进 · 按项目名称搜索 · 方案已定，开始开发'
const testing='T07 · 04 · 等待数据 · 验证同步 · 等第二台设备'
const closed='T04 · 05 · 已完成 · 查重 · 已核对输出'
const planned='V23 · 02 · 长期跟进 · 设计验收标准 · 逐步积累实例'
const mock='- [ ] '+first+'\n- [ ] '+testing+'\n- [x] '+closed+'\n- [ ] '+planned
const project=uid(80)

test('Chinese and English requests, continuations and optional moments are distinct',()=>{
  for(const s of ['列出待办','列出代办','查看未完成','列出未完成的待办','列出没做完的待办','待办事项清单','列出待办吧'])
    assert.deepEqual(taskIntent(s),{query:'list',all:false,zh:true},s)
  for(const s of ['查看已完成','查看已完成的待办','列出已做的代办','show completed'])assert.equal(taskIntent(s).query,'done')
  for(const s of ['只看已完成','列出已解决的代办','把所有已经完成的事情列出来','把所有已解决了的代办都列出来'])
    assert.deepEqual(taskIntent(s),{query:'done',all:false,zh:true},s)
  for(const s of ['所有待办','列出全部待办','列出所有代办，包括已完成的','把已完成的也列出来','把已完成的、未完成的都列出来','列出待办（含已完成）','list all tasks'])
    assert.equal(taskIntent(s)?.query,'full',s)
  assert.deepEqual(taskIntent('把已完成的也列出来',{all:true}),{query:'full',all:true,zh:true})
  assert.deepEqual(taskIntent('列出所有断点的待办'),{query:'list',all:true,zh:true})
  assert.deepEqual(taskIntent('列出所有项目的全部待办'),{query:'full',all:true,zh:true})
  assert.equal(taskIntent('把目前所有断点的待办统计给我看一下').all,true)
  assert.equal(taskIntent('list tasks across all projects').all,true)
  assert.equal(taskIntent('把04展开给我看一下',{all:true}).query,'04')
  assert.equal(taskIntent('V23详细展开一下',{}).query,'V23')
  assert.equal(taskIntent('show stage 04').query,'04')
  assert.equal(taskIntent('记录一个待办，给断点列表增加搜索').change,'record')
  assert.equal(taskIntent('把这件事加入代办').change,'record')
  assert.equal(taskIntent('T06的方案已经确定了，接下来直接开发').change,'update')
  for(const s of ['这项以后再做','这个下次再测','这个先放一放','留到下次','这个先不做'])
    assert.deepEqual(taskIntent(s),{tip:'add'},s)
  for(const s of ['上次做到哪儿了？','还有什么事情没做完吗？','还有什么没做完','Where did we leave off?'])
    assert.deepEqual(taskIntent(s),{tip:'view'},s)
  for(const s of ['列出断点','记录待办的方法','不要记录代办','比如说“这个以后再做”','你说的查看已完成是什么意思','查看04','04',
    'T06','T06已经完成了吗？','T06 是什么','请举例，记录待办','不要把这个加入待办','引用\n列出代办','\x60列出待办\x60','T06，怎么做？'])
    assert.equal(taskIntent(s),undefined,s)
})

test('one real pause can teach one feature, never charges a failed delivery or leaks to unrelated sessions',t=>{
  const {a}=fixture(t),project='sample'
  const pause=(overrides={},present,session='s')=>guide(a.env,session,{point:'pause',work:true,delivered:true,
    project,resultId:'one',sldActive:true,todoTip:'add',locale:'zh-CN',...overrides},present)
  for(const flags of [{busy:true},{readOnly:true},{important:true},{invitation:true},{todoMuted:true},{hooksAvailable:false},
    {delivered:false},{explicit:true},{sldActive:false},{work:false},{point:'start'},{resultId:null}]){
    assert.equal(pause(flags),null)
  }
  assert.equal(pause({},()=>false),null)
  assert.deepEqual(pause(),{action:'hint',key:'todoAdd',text:'这项可以先记进待办，下次接着做。'})
  assert.equal(pause({stage:true,todoTip:null}),null)
  assert.equal(pause({project:'other',resultId:'two',todoTip:'view'}),null)
  assert.equal(pause({resultId:'three',todoTip:'view'},undefined,'another'),null)
  assert.match(pause({project:'other',todoTip:'view'},undefined,'another').text,/列出待办.*查看已完成/)
})

test('an introduction never records a task, respects the switch, mute and direct use, and leaves project lists alone',t=>{
  const {a}=fixture(t),q=ask(a)
  assert.doesNotMatch(q('列出代办'),/待办总览|tasks list|未定位当前项目/)
  q('@SLD')
  assert.match(q('这项以后再做'),/不更改待办.*guide pause -.*todoTip="add"/)
  assert.match(q('上次做到哪儿了'),/todoTip="view"/)
  assert.doesNotMatch(q('列出待办',{native_mention:true}),/只读展示/)
  assert.doesNotMatch(ask(a,'one',{readOnly:true})('上次做到哪儿了'),/todoTip/)
  assert.match(q('保存断点'),/待办与轻提示/)
  assert.match(q('别再提醒我待办'),/不再主动/)
  assert.doesNotMatch(q('保存断点'),/待办与轻提示/)
  assert.doesNotMatch(q('这个下次再测'),/todoTip/)
  assert.match(q('恢复待办提示'),/已恢复/)
  assert.match(q('记录代办，给列表加搜索'),/tasks next.*回读/)
  assert.doesNotMatch(q('这个先放一放'),/todoTip/)
  assert.match(q('列出待办'),/未定位当前项目/)
  assert.match(a.run('tasks','list','--all'),/未完成待办 0/)
  assert.doesNotMatch(q('@list res'),/待办总览/)
  assert.doesNotMatch(ask(a,'other')('列出代办'),/未定位当前项目/)
  q('@off')
  assert.equal(q('列出代办'),'')
  assert.equal(q('这个以后再做'),'')
  const folder=path.join(a.env.SLD_HOME,'routing')
  for(const file of fs.readdirSync(folder))assert.doesNotMatch(fs.readFileSync(path.join(folder,file),'utf8'),/给列表加搜索|这个下次再测/)
})

test('a real delivered handoff with tasks can introduce the view once and honors off, mute and prior use',t=>{
  const {a}=fixture(t),q=ask(a),messages=[]
  const host={delivered:true,projectId:project,locale:'zh-CN',presentGuide:m=>{messages.push(m);return true}}
  const save=(session,projectId)=>run(a,{...host,projectId},'relay','standard',JSON.stringify(data(mock)),'--session='+session)
  save('one',project)
  assert.equal(messages.length,0)
  q('@SLD')
  save('one',project)
  assert.deepEqual(messages.map(m=>m.key),['todoView'])
  save('one',project)
  const other=ask(a,'two')
  other('@SLD')
  other('别再提醒我待办')
  save('two',uid(81))
  other('恢复待办提示')
  other('列出待办')
  save('two',uid(81))
  assert.equal(messages.length,1)
})

test('two isolated clients see the same board for a saved checkpoint and expanded details never grant access',t=>{
  const {a,b}=fixture(t)
  const receipt=a.run('relay','standard',JSON.stringify(data(mock)))
  const id=receipt.match(/版本 ([a-f0-9]{64})/)[1]
  const list=a.run('tasks','list')
  assert.match(list,/未完成待办 3/)
  assert.doesNotMatch(list,/项目数|查重|第二台设备/)
  assert.deepEqual([...list.matchAll(/^\| (0\d) \|/gm)].map(m=>m[1]),['01','02','03','04','05'])
  assert.match(list,/\| 05 \| 验收 \| 0 \| — \|/)
  assert.match(list,/长期跟进 1/)
  assert.equal(a.run('tasks','next'),'V24')
  assert.match(a.run('mem'),/未定位/)
  assert.match(b.run('tasks','list'),/未定位当前项目/)
  b.run('resume',id)
  assert.equal(b.run('tasks'),list)
  const stage=b.run('tasks','04')
  assert.match(stage,/T07 .*验证同步.*等待数据/)
  assert.doesNotMatch(stage,/查重|第二台设备/)
  assert.match(b.run('tasks','V23'),/方案规划 02\/05 · 长期跟进.*逐步积累实例/s)
  assert.match(b.run('tasks','done'),/T04 .*查重/)
  assert.doesNotMatch(b.run('tasks','done'),/T07/)
  assert.match(b.run('tasks','T04'),/已核对输出/)
  assert.throws(()=>b.run('tasks','next','--all'))
  assert.throws(()=>b.run('tasks','list','extra'))
  assert.equal(b.run('tasks','list'),list)
})

test('single-project and all-project scope, stable deduplication, history and scoped follow-ups',t=>{
  const x=fixture(t),{a,b}=x
  const add=(i,p,next,parent)=>x.add(i,parent?3:1,{project:p,name:p===80?'甲':'乙',parent,extra:{relay:pack(next)}})
  const old=add(1,80,'- [ ] T99 · 04 · 暂缓 · 历史')
  add(1,80,mock,old)
  add(2,80,'- [ ] '+testing+'\n- [ ] T08 · 04 · 待推进 · 检查输出')
  add(3,81,'- [ ] '+testing+'\n- [ ] T08 · 03 · 暂缓 · 处理转义 | [文本](url)')
  const all=a.run('tasks','list','--all')
  assert.equal(all,b.run('tasks','list','--all'))
  assert.match(all,/项目总数 2 · 断点总数 3 · 未完成待办 6/)
  assert.match(all,/\| 04 \| 测试 \| 2 \| 3 \|/)
  assert.doesNotMatch(all,/历史|\[文本\]\(url\)/)
  assert.match(a.run('tasks','T07','--all'),/多个项目/)
  const q=ask(b,'now',{generalHost:{projectId:project}})
  q('@SLD')
  assert.match(q('列出代办'),/甲 · 待办总览.*未完成待办 4/s)
  assert.doesNotMatch(q('列出待办'),/项目数|处理转义/)
  assert.match(q('把04展开给我看一下'),/测试 04\/05 · 2/)
  assert.match(q('V23详细展开一下'),/逐步积累实例/)
  assert.match(q('查看已完成'),/T04.*查重/)
  assert.match(q('列出全部待办'),/全部待办 · 5 · 未完成 4 · 已完成 1.*T04.*V23/s)
  assert.match(q('列出所有项目的全部待办'),/全部待办 · 7 · 未完成 6 · 已完成 1/)
  assert.doesNotMatch(q('列出所有项目的待办'),/查重/)
  assert.match(q('把目前所有断点的待办统计给我看一下'),/项目总数 2/)
  assert.match(q('把已完成的也列出来'),/全部待办 · 7 · 未完成 6 · 已完成 1/)
  assert.match(q('展开04'),/测试 04\/05 · 3/)
  assert.match(q('查看T07'),/多个项目/)
  assert.match(q('列出待办'),/未完成待办 4/)
  assert.match(q('展开04'),/测试 04\/05 · 2/)
  q('列出断点')
  assert.doesNotMatch(q('查看04'),/测试 04\/05 · 2/)
  assert.equal(a.run('tasks','list','--all'),all)
})

test('carry-forward replaces a phase, preserves pins and completed rows, and rejects duplicate IDs',()=>{
  const before=pack('- [ ] 🔴 '+first+'\n- [x] '+closed+'\n- [ ] plain')
  const changed=inheritTasks(before,pack('- [ ] '+next))
  assert.equal(changed.data.next,'- [ ] 🔴 '+next+'\n- [x] '+closed+'\n- [ ] plain')
  assert.equal(inheritTasks(changed,pack('- [x] '+next)).data.next,'- [x] '+next+'\n- [x] '+closed+'\n- [ ] plain')
  assert.equal(taskLabel(next).id,'T06')
  assert.equal(taskLabel('T06 · 06 · 等待数据 · foo'),undefined)
  assert.throws(()=>pack('- [ ] '+first+'\n- [x] '+next),/编号重复/)
  assert.throws(()=>pack('- [ ] '+first+'\n- [ ] '+first),/编号重复/)
  assert.throws(()=>appendTasks(before,[next]),/编号重复/)
  assert.equal(appendTasks(before,[first]),null)
})

test('explicit task updates keep the ID and require evidence and a writable task',t=>{
  const {a}=fixture(t),id='a'.repeat(40),root=a.cwd
  fs.writeFileSync(path.join(root,'entry.md'),'rules')
  fs.writeFileSync(path.join(root,'.plan.json'),JSON.stringify({base:['entry.md'],products:'products',records:[],notes:'notes',extras:{},packs:{board:[],review:[]}}))
  cli(['start','prd','Sample','F','board','--pin=prd:'+id],a.env,root,()=>({root,id,prd:true}))
  a.run('todo','add',first)
  a.run('todo','add',first)
  assert.equal(JSON.parse(a.run('todo')).length,1)
  assert.throws(()=>a.run('todo','add',next),/编号已使用/)
  assert.throws(()=>a.run('todo','set','T06',planned),/保留原编号/)
  assert.throws(()=>run(a,{readOnly:true},'todo','set','T06',next),/只读/)
  a.run('todo','set','T06',next)
  assert.match(a.run('tasks','list'),/03 \| 执行 \| 1/)
  assert.doesNotMatch(a.run('tasks','list'),/方案已定/)
  assert.throws(()=>a.run('todo','resolve','T06'))
  a.run('todo','resolve','T06','已核实确认')
  assert.match(a.run('tasks','done'),/T06/)
  assert.match(a.run('tasks','T06'),/已核实确认/)
  assert.match(a.run('tasks','list'),/未完成待办 0/)
  assert.equal(a.run('tasks','next'),'V01')
})

test('free text is never reported as a verified empty list and old ambiguous identifiers stay readable',t=>{
  const x=fixture(t),{a}=x
  x.add(1,1,{project:80,extra:{relay:pack('下次还有事项要核实')}})
  const text=run(a,{projectId:project},'tasks','list')
  assert.match(text,/数量未核实.*核对原文/s)
  assert.doesNotMatch(text,/未完成待办 0/)
  const prior={level:'standard',data:data('- [x] '+first+'\n- [ ] '+next)}
  x.add(2,1,{project:81,extra:{relay:prior}})
  const list=run(a,{projectId:uid(81)},'tasks','list')
  assert.match(list,/未完成待办 1/)
  assert.match(list,/同项目同号/)
  assert.match(a.run('tasks','list','--all'),/需核对原文/)
})

test('legacy checklists are visible, conflicting close cannot hide an open item, no fallback when offline',t=>{
  const x=fixture(t),{a}=x
  x.add(1,1,{project:80,extra:{relay:pack('- [ ] '+first+'\n- [ ] legacy')}})
  x.add(2,2,{project:80,extra:{relay:pack('- [x] '+first)}})
  const list=run(a,{projectId:project},'tasks','list')
  assert.match(list,/未完成待办 2/)
  assert.match(list,/旧待办暂列 01/)
  assert.match(list,/同项目同号/)
  assert.throws(()=>run(a,{projectId:project},'tasks','next'),/核对/)
  fs.renameSync(x.drive,x.drive+'-offline')
  assert.doesNotMatch(a.run('tasks','list','--all'),/未完成待办 0/)
})
