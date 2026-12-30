import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {cli,pathsFor} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import {sync,flush,snapshot,discover,lookup} from '../plugins/sld/skills/sld/scripts/sync.mjs'

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-sync-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const cloud=path.join(root,'OneDrive')
  fs.mkdirSync(cloud)
  const id='a'.repeat(40)
  fs.writeFileSync(path.join(root,'entry.md'),'rules')
  fs.writeFileSync(path.join(root,'.plan.json'),JSON.stringify({base:['entry.md'],products:'products',records:[],notes:'notes',extras:{},packs:{board:[],review:[]}}))
  function machine(name){
    const env={HOME:root,SLD_HOME:path.join(root,name)}
    const run=(...args)=>cli(args,env,root,()=>({root,id,prd:true}))
    const start=(...args)=>run('start','prd','Example','F','board','--pin=prd:'+id,...args)
    const state=()=>JSON.parse(fs.readFileSync(pathsFor(root,'manual',env).file))
    return {env,run,start,state}
  }
  return {root,cloud,a:machine('a'),b:machine('b'),c:machine('c')}
}
test('local by default, explicit markdown only, no credentials or raw state',t=>{
  const {root,a,cloud}=fixture(t)
  assert.match(a.run('sync','detect'),/OneDrive/)
  a.start()
  a.run('decision','Q01','open','待定')
  const p=path.join(root,'copy.md')
  a.run('sync','export',p)
  assert.match(fs.readFileSync(p,'utf8'),/Q01 open/)
  assert.throws(()=>a.run('sync','export',p))
  assert.deepEqual(fs.readdirSync(cloud),[])
  assert.match(a.run('checkpoint','password=example'),/导出失败/)
  assert.throws(()=>a.run('sync','export',path.join(root,'unsafe.md')))
  assert.throws(()=>a.run('sync','set','prd','folder',root))
})
test('two devices restore exact decisions and no permissions, preserve divergent branches',t=>{
  const {a,b,c,cloud}=fixture(t)
  for(const m of [a,b,c])m.run('sync','set','prd','onedrive',cloud)
  a.start()
  a.run('decision','Q01','open','权限')
  a.run('checkpoint','下一步：核对状态')
  const id=a.state().portable.id
  assert.match(b.run('resume'),new RegExp(id))
  assert.match(b.run('sync','show','prd',id),/权限/)
  assert.throws(()=>b.run('sync','show','design',id))
  assert.throws(()=>b.start('--from='+id,'--session=bad','extra'))
  b.start('--from='+id)
  assert.equal(b.state().recovering,true)
  assert.equal(b.state().decisions.Q01.status,'open')
  assert.deepEqual(b.state().proofs,{})
  assert.throws(()=>c.start('--from='+id))
  a.run('checkpoint','另一分支')
  assert.match(c.run('resume'),/冲突/)
  assert.throws(()=>c.start('--from='+a.state().portable.id))
})
test('offline folder queues and retries, corrupt head exposes history, switching never forwards old data',t=>{
  const {a,b,cloud,root}=fixture(t)
  for(const m of [a,b])m.run('sync','set','prd','icloud',cloud)
  a.start()
  const old=a.state().portable.id
  fs.renameSync(cloud,cloud+'-offline')
  assert.match(a.run('checkpoint','offline'),/待同步/)
  assert.equal(fs.existsSync(cloud),false)
  fs.renameSync(cloud+'-offline',cloud)
  a.run('sync','retry')
  const id=a.state().portable.id
  assert.match(b.run('resume'),new RegExp(id))
  fs.writeFileSync(path.join(cloud,'SLD','prd','history',id+'.json'),'{')
  assert.match(b.run('resume'),new RegExp(old))
  assert.throws(()=>b.start('--from='+old))
  fs.renameSync(cloud,cloud+'-offline')
  a.run('checkpoint','private')
  const dest=path.join(root,'new')
  fs.mkdirSync(dest)
  a.run('sync','set','prd','folder',dest)
  a.run('sync','retry')
  assert.deepEqual(fs.readdirSync(path.join(dest,'SLD','prd','history')),[])
})
test('GitHub owner, separation, uncertain PUT, conflict and retry',t=>{
  const {a,b}=fixture(t)
  const files=new Map()
  let writes=0,privateRepo=false
  const api=(url,data)=>{
    if(url==='user')return {id:1}
    if(url==='repos/me/repo')return {id:7,full_name:'me/repo',private:privateRepo,visibility:'private',owner:{type:'User',id:1}}
    if(!url.endsWith('.json'))return [...files.keys()].filter(p=>p.startsWith(url+'/')).map(p=>({name:path.basename(p)}))
    if(!data)return files.get(url)
    assert.equal(data.sha,files.get(url)?.sha)
    const buf=Buffer.from(data.content,'base64')
    const sha=createHash('sha1').update('blob '+buf.length+'\0').update(buf).digest('hex')
    files.set(url,{type:'file',sha,encoding:'base64',content:data.content})
    if(++writes===1)throw Error('offline')
    return {content:{sha}}
  }
  const set=(env,m)=>sync(env,['set',m,'github','me/repo'],null,api)
  assert.throws(()=>set(a.env,'prd'))
  privateRepo=true
  set(a.env,'prd');set(b.env,'prd');set(b.env,'design')
  const s={mode:'prd',id:randomUUID(),source:{id:'a'.repeat(40)},active:true,stage:'draft',rev:0,file:'F',product:'Example'}
  snapshot(a.env,s)
  assert.match(flush(a.env,api),/offline/)
  assert.equal(flush(a.env,api),'')
  assert.equal(writes,1)
  assert.match(discover(b.env,api),/Example/)
  assert.throws(()=>lookup(b.env,'design',s.portable.id,false,api))
  const other={...s,id:randomUUID(),lineage:s.id,checkpoint:'new device'}
  snapshot(b.env,other)
  assert.equal(flush(b.env,api),'')
  s.checkpoint='conflict'
  snapshot(a.env,s)
  assert.match(flush(a.env,api),/冲突/)
  assert.equal(writes,2)
  assert.match(discover(a.env,api),/冲突/)
})
test('design and PRD stay separate and a closed task disappears',t=>{
  const {a,b,cloud}=fixture(t)
  for(const m of [a,b])m.run('sync','set','design','folder',cloud)
  a.start()
  assert.doesNotMatch(b.run('resume'),/Example/)
  const task={id:randomUUID(),mode:'extend',source:{id:'b'.repeat(40)},stage:'draft',product:'UI',file:'F',rev:2,active:true,pending:'call'}
  snapshot(a.env,task)
  flush(a.env)
  assert.match(b.run('resume'),/UI/)
  assert.match(b.run('sync','show','design',task.portable.id),/写入结果未知/)
  task.active=false
  snapshot(a.env,task)
  flush(a.env)
  assert.doesNotMatch(b.run('resume'),/UI/)
})
test('explicit conflict resolution requires every other head',t=>{
  const {a,b,c,cloud}=fixture(t)
  for(const m of [a,b,c])m.run('sync','set','prd','folder',cloud)
  a.start()
  b.start('--from='+a.state().portable.id)
  a.run('checkpoint','old machine')
  const chosen='--from='+b.state().portable.id
  assert.throws(()=>c.start(chosen,'--resolve='+'0'.repeat(64)))
  c.start(chosen,'--resolve='+a.state().portable.id)
  assert.doesNotMatch(c.run('resume'),/冲突/)
})
test('relay full crosses clients and retains pending decisions without permissions',t=>{
  const {a,b,cloud}=fixture(t)
  for(const m of [a,b])m.run('sync','set','prd','folder',cloud)
  a.start()
  a.run('decision','Q01','open','permission')
  const data={goal:'g',done:'d',next:'verify',constraints:'c',refs:'r'}
  assert.throws(()=>a.run('relay','standard',JSON.stringify({...data,quotes:'private'})))
  assert.throws(()=>a.run('relay','full',JSON.stringify(data)))
  assert.throws(()=>a.run('relay','standard',JSON.stringify({...data,refs:'password=example'})))
  assert.match(a.run('relay','standard',JSON.stringify(data)),/handoff.md/)
  a.run('relay','full',JSON.stringify({...data,reasons:'because',attempts:'failed'}))
  const id=a.state().portable.id
  assert.match(b.run('resume'),/主动交接 full/)
  assert.match(b.run('sync','show','prd',id),/because/)
  assert.match(b.start('--from='+id),/failed/)
  assert.equal(b.state().decisions.Q01.status,'open')
  assert.equal(b.state().recovering,true)
})
test('general relay inherits common cloud and is readable on a clean second device',t=>{
  const {a,b,cloud}=fixture(t)
  for(const client of [a,b])for(const m of ['design','prd'])client.run('sync','set',m,'icloud',cloud)
  const data={goal:'dev work',done:'tested',next:'verify',refs:'repo',constraints:'private'}
  const msg=a.run('relay','standard',JSON.stringify(data))
  const id=msg.match(/[a-f0-9]{64}/)[0]
  assert.match(fs.readFileSync(path.join(cloud,'SLD','general','history',id+'.md'),'utf8'),/dev work/)
  assert.match(b.run('resume'),/dev work/)
  assert.match(b.run('sync','show','general',id),/verify/)
  assert.match(a.run('status'),/没有|无进行/)
  a.run('sync','set','general','local')
  a.run('relay','standard',JSON.stringify({...data,goal:'local only'}))
  assert.match(a.run('resume'),/local only/)
  assert.doesNotMatch(b.run('resume'),/local only/)
})
test('conflicting targets keep general handoffs local',t=>{
  const {a,cloud}=fixture(t)
  a.run('sync','set','design','folder',cloud)
  a.run('sync','set','prd','local')
  assert.match(a.run('relay','standard',JSON.stringify({goal:'dev',done:'d',next:'n',refs:'r',constraints:'c'})),/目标不一致/)
  assert(!fs.existsSync(path.join(cloud,'SLD','general')))
})
test('first offer detects local candidates once without enabling sync',t=>{
  const {root,a,b,c,cloud}=fixture(t)
  const google=path.join(root,'Library','CloudStorage','GoogleDrive-example','My Drive')
  fs.mkdirSync(google,{recursive:true})
  fs.mkdirSync(path.join(root,'Dropbox'))
  const hint=a.start()
  for(const label of ['Google Drive','Dropbox','OneDrive','暂不配置'])assert(hint.includes(label))
  assert.deepEqual(fs.readdirSync(cloud),[])
  assert.deepEqual(fs.readdirSync(google),[])
  a.run('cancel','test')
  assert(!a.start().includes('暂不配置'))
  b.run('sync','skip')
  assert(!b.start().includes('暂不配置'))
  b.run('sync','set','prd','gdrive')
  assert.match(b.run('sync','status'),/My Drive/)
  c.run('sync','set','design','dropbox')
  assert(!c.start().includes('暂不配置'))
  c.run('sync','skip')
  assert.match(c.run('sync','status'),/design dropbox/)
})
test('multiple folders require explicit choice',t=>{
  const {a,root}=fixture(t)
  const chosen=path.join(root,'Dropbox')
  fs.mkdirSync(chosen)
  fs.mkdirSync(path.join(root,'Dropbox (Work)'))
  assert.throws(()=>a.run('sync','set','prd','dropbox'),/多个候选/)
  assert.deepEqual(fs.readdirSync(chosen),[])
  a.run('sync','set','prd','dropbox',chosen)
  assert(fs.existsSync(path.join(chosen,'SLD','prd','history')))
})

test('waiting, old plan and draft review survive cross-device recovery',t=>{
  const {a,b,cloud}=fixture(t)
  for(const device of [a,b])device.run('sync','set','prd','folder',cloud)
  a.run('read',a.start().match(/read ([a-f0-9]{10})/)[1])
  a.run('plan','source','keep card B','inspect')
  a.run('wait','approval')
  b.run('read',b.start('--from='+a.state().portable.id).match(/read ([a-f0-9]{10})/)[1])
  assert.match(b.run('status'),/keep card B/)
  b.run('recovered','checked file')
  b.run('plan','source','keep card B','inspect')
  assert.throws(()=>b.run('change','edit'),/等待/)
  b.run('continue','approval granted')
  assert.match(b.run('change','edit'),/v1/)
})

const brief=(next,goal='project')=>JSON.stringify({goal,done:'baseline',next,constraints:'approved scope',refs:'v1'})
const ver=msg=>msg.match(/版本 ([0-9a-f]{64})/)[1]

test('checklists survive repeat listing, summary edits and device switches without mixing projects',t=>{
  const {a,b,cloud}=fixture(t)
  for(const m of [a,b])m.run('sync','set','general','folder',cloud)
  const tasks=['验收','命名','效果','旧版','适配']
  const output=a.run('hf','standard',brief(tasks.map(x=>'- [ ] 🔴 '+x).join('\n')))
  const id=ver(output)
  const other=ver(a.run('relay','standard',brief('- [ ] another')))
  for(const msg of [output,b.run('resume'),b.run('res'),b.run('resume',id),b.run('res','general',id)]){
    assert.match(msg,/🔴 待办与未验证 · 5 项/)
    for(const name of tasks)assert.ok(msg.includes('• '+name))
  }
  assert.doesNotMatch(b.run('resume',other),/命名/)
  const v2=ver(b.run('relay','standard',brief('new summary'), '--from='+id))
  assert.doesNotMatch(a.run('resume'),new RegExp(id))
  assert.match(a.run('resume',v2),/5 项/)
  assert.throws(()=>a.run('relay','standard',brief('old'),'--from='+id),/版本已变化/)
  const v3=ver(a.run('relay','standard',brief('- [x] 命名\n- [ ] 验收\n- [ ] 新问题'),'--from='+v2))
  assert.match(b.run('resume',v3),/5 项/)
  assert.doesNotMatch(b.run('resume'),/• 命名/)
  assert.match(b.run('resume'),/• 新问题/)
  assert.match(b.run('sync','show','general',id),/• 命名/)
})

test('handoff tail and rules must be read before recovered, no summary-only unlock',t=>{
  const {a,b,cloud}=fixture(t)
  for(const m of [a,b])m.run('sync','set','prd','folder',cloud)
  a.start()
  a.run('decision','Q09','deferred','keep exceptions')
  a.run('relay','standard',JSON.stringify({goal:'g',done:'abc'.repeat(3100)+'末段纠正',next:'- [ ] 首项',constraints:'c',refs:'r'}))
  let text=b.start('--from='+a.state().portable.id)
  assert.match(text,/• 首项/)
  assert.match(text,/Q09 keep exceptions/)
  assert.throws(()=>b.run('recovered','已核对'),/尚未读完/)
  assert.throws(()=>b.run('checkpoint','overwrite before reading'),/恢复核对/)
  let received='',pages=0
  while(text.includes('【尾码】')){
    assert.throws(()=>b.run('recovered','ok'),/尚未读完/)
    const token=text.match(/read ([a-f0-9]{10})/)[1]
    assert.throws(()=>b.run('read','incorrect'),/确认码/)
    received+=text
    text=b.run('read',token)
    pages++
    assert.throws(()=>b.run('read',token),/确认码/)
  }
  assert(pages>=4)
  assert.match(received,/末段纠正/)
  assert.match(received,/keep exceptions/)
  assert.match(received,/rules/)
  b.run('recovered','核对原型和 Q09')
  assert.equal(b.state().recovering,false)
})

test('local active handoff reminders cover open and deferred but not confirmed decisions',t=>{
  const {a}=fixture(t)
  a.start()
  a.run('decision','Q01','confirmed','old choice')
  a.run('decision','Q02','open','layout')
  a.run('decision','Q03','deferred','type')
  a.run('relay','standard',brief('- [ ] inspect'))
  a.run('relay','standard',brief('second version'))
  for(const response of [a.run('checkpoint','status'),a.run('resume'),a.run('res',a.state().id)]){
    assert.match(response,/• Q02 layout/)
    assert.match(response,/• Q03 type/)
    assert.match(response,/• inspect/)
    assert.doesNotMatch(response,/• Q01/)
  }
})

test('an offline preview and its alias never deliver a queued snapshot',t=>{
  const {a,root,cloud}=fixture(t)
  a.run('sync','set','general','folder',cloud)
  const offline=path.join(root,'offline')
  fs.renameSync(cloud,offline)
  const result=a.run('relay','standard',brief('- [ ] inspect locally'))
  const id=ver(result)
  fs.renameSync(offline,cloud)
  const remote=path.join(cloud,'SLD','general','history',id+'.md')
  for(const argv of [['resume'],['res'],['resume',id],['res','general',id]]){
    assert.match(a.run(...argv),/inspect locally/)
    assert(!fs.existsSync(remote))
  }
  a.run('sync','retry')
  assert(fs.existsSync(remote))
})

test('same-machine interrupted session cannot skip the handoff or reuse a stale receipt',t=>{
  const {a,root}=fixture(t)
  a.start()
  a.run('relay','standard',brief('- [ ] check latest requirements'))
  const next=(...args)=>a.run('--session=other',...args)
  const id=a.state().id
  assert.match(next('res',id,'takeover','prior session stopped'),/check latest requirements/)
  assert.throws(()=>next('recovered','checked'),/尚未读完/)
  const token=next('read').match(/read ([a-f0-9]{10})/)[1]
  fs.writeFileSync(path.join(root,'entry.md'),'required change')
  assert.throws(()=>next('read',token),/版本/)
  assert.throws(()=>next('recovered','checked'),/尚未读完/)
  const current=next('read')
  assert.match(current,/required change/)
  next('read',current.match(/read ([a-f0-9]{10})/)[1])
  next('recovered','validated current requirements and original target')
})

test('pinned items stay visible before the preview limit even after a long new summary',t=>{
  const {a}=fixture(t)
  const id=ver(a.run('relay','standard',brief('🔴 每次 resume 提醒\n- [ ] first\n- [ ] second\n- [ ] third\n- [ ] fourth\n- [ ] fifth')))
  const backlog=Array.from({length:20},(_,i)=>'- [ ] normal '+i).join('\n')
  const next=ver(a.run('relay','standard',brief(backlog+'\n- [ ] fourth'),'--from='+id))
  const listing=a.run('resume')
  assert.match(listing,/25 项/)
  assert.match(listing,/• fifth/)
  assert.match(listing,/• fourth/)
  assert.doesNotMatch(listing,/normal 19/)
  assert.match(a.run('res',next),/normal 19/)
  a.run('relay','standard',brief('- [x] fifth'),'--from='+next)
  assert.doesNotMatch(a.run('res'),/• fifth/)
  assert.match(a.run('res'),/• fourth/)
})

test('new device gets all unresolved tasks before complete decision history and current requirements',t=>{
  const {a,b,cloud}=fixture(t)
  for(const m of [a,b])m.run('sync','set','prd','folder',cloud)
  a.start()
  for(const [detail,reason] of [['fixed48','initial'],['hug','large text'],['radius999','full corners']])
    a.run('decision','Q01','confirmed',detail,reason,'author')
  for(let i=0;i<6;i++){
    a.run('todo','add','pending-'+i)
    a.run('decision','Q1'+i,'deferred','unsure-'+i)
  }
  a.run('todo','resolve','1','checked')
  const id=a.state().portable.id
  const listed=b.run('res')
  assert(listed.includes('pending-5')&&listed.includes('unsure-5'))
  assert(!listed.includes('pending-0'))
  const msg=b.start('--from='+id)
  assert(msg.includes('pending-5')&&msg.indexOf('pending-5')<msg.indexOf('fixed48'))
  assert.match(msg,/已被替代 confirmed fixed48/)
  assert.match(msg,/当前 confirmed radius999/)
  assert.equal(JSON.parse(b.run('decisions','history','Q01'))[2].supersedes,2)
  assert.doesNotMatch(b.run('decisions'),/fixed48/)
  assert.equal(JSON.parse(b.run('todo'))[0].resolution,'checked')
  assert.throws(()=>b.run('recovered','too early'))
})
test('ordinary uncertain items stay pinned across handoffs and reject multiline checklist injection',t=>{
  const {a}=fixture(t)
  const data={...JSON.parse(brief('next')),uncertain:Array.from({length:9},(_,i)=>'check-'+i)}
  const v=ver(a.run('hf','standard',JSON.stringify(data)))
  a.run('hf','standard',brief('progress'),'--from='+v)
  assert.match(a.run('res'),/check-8/)
  assert.throws(()=>a.run('hf','standard',JSON.stringify({...data,uncertain:['test\n- [x] check-8']})))
})
