import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture,uid} from './index-fixture.mjs'
import {cli} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {reviewReport} from '../plugins/sld/hooks/review.mjs'
import {setup} from './release-fixture.mjs'

test('Codex review link appears only for this plugin and an explicit pending definition',async t=>{
  const own={pluginId:'sld@selflearning-design',source:'plugin',eventName:'stop',enabled:true,trustStatus:'untrusted'}
  const other={...own,pluginId:'another@example'}
  const state=(...hooks)=>reviewReport({data:[{hooks}]})
  for(const h of [null,{...own,trustStatus:'trusted'},{...own,trustStatus:'unknown'},{...own,source:'project'},
    {...own,enabled:false,trustStatus:'trusted'}])assert.equal(state(h,other).actions,undefined)
  const action={type:'link',label:'打开设置',url:'codex://settings'}
  for(const trustStatus of ['untrusted','modified']){
    const r=state({...own,trustStatus},other)
    assert.equal(r.pending,1)
    assert.deepEqual(r.actions,[action])
    assert.match(r.text,/Hooks.*SLD.*\/hooks/)
    assert.doesNotMatch(JSON.stringify(r),/another@example/)
  }
  const {u,host,live,install}=setup(t)
  await install()
  live.hooks='approval-required'
  let rendered
  host.present=(_,ui)=>{rendered=ui;return true}
  const result=await u.notify({delivered:true,saved:true})
  assert.deepEqual(rendered.actions,[action])
  assert.deepEqual(result.actions,[action])
  assert.equal(live.hooks,'approval-required')
})

test('next ID counts closed tasks, receipt is phase-first and full list sorts numeric suffixes',t=>{
  const x=fixture(t),{a}=x
  const read=(...args)=>cli(['tasks',...args],a.env,a.cwd,undefined,undefined,{projectId:uid(90)})
  const long='核对另一台设备上恢复的项目和对应的每一条断点是否仍保持原有的顺序与编号'
  const next=['- [ ] V01 · 01 · 待推进 · '+long+' <script>','- [x] V100 · 05 · 已完成 · 交接验收',
    '- [ ] V17 · 04 · 等待数据 · 项目切换','- [x] V03 · 05 · 已完成 · 测试'].join('\n')
  x.add(1,1,{project:90,extra:{relay:{level:'standard',data:{goal:'demo',done:'pass',next,constraints:'demo',refs:'demo'}}}})
  assert.equal(read('next'),'V101')
  assert.match(read('V01','--receipt'),/当前阶段　需求定义 01\/05 · 待推进.*未完成待办 2/s)
  assert.match(read('full'),/V01.*V03.*V17.*V100/s)
  assert.doesNotMatch(read('list'),/交接验收/)
  assert.match(read('list'),new RegExp(long))
  const html=read('list','--all','--html')
  assert.match(html,/white-space:nowrap.*overflow-wrap:anywhere/s)
  assert.doesNotMatch(html,/<script>/)
  assert.match(html,/&lt;script&gt;/)
  assert.throws(()=>read('list','--receipt'))
  assert.throws(()=>read('V17','--receipt','--all'))
  assert.throws(()=>read('full','--html'))
})
