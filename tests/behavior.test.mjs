import test from 'node:test'
import assert from 'node:assert/strict'
import {validateTrial,trialCode,judge} from '../plugins/sld/skills/sld/scripts/stress.mjs'
import {checkResult,repair,priorities,portableEvidence,validEvidence,outstanding} from '../plugins/sld/skills/sld/scripts/acceptance.mjs'
import {publicReport,reviewData} from '../plugins/sld/skills/sld/scripts/review.mjs'

const id=n=>/^\d+:\d+$/.test(n)
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
function scene(opt={}){
  const t={root:'1:1',overlap:[],behavior:{basis:'Q01',widths:[320,390,430],stretch:['1:2'],grow:['1:2'],
    icons:['1:4'],wrap:['1:3'],pills:['1:2']}}
  validateTrial(t,id)
  const s={rev:2,file:'F',source:{id:'pin'},ui:{nonce:'n',version:'pin',file:'F',targets:[t]}}
  let copies=0,removed=0
  function frame(){
    const make=(n,parent,type)=>({visible:true,id:'1:'+n,parent,type})
    const root={...make(1,{type:'PAGE'},'FRAME'),x:0,width:390,height:800,
      resize(w){if(!opt.blockWidth)this.width=w},remove(){removed++},clone(){copies++;return frame()},
      get absoluteBoundingBox(){return box(0,this.width,800)}}
    const bar=Object.assign(make(2,root,'FRAME'),{layoutMode:'HORIZONTAL',cornerRadius:999,
      boundVariables:{cornerRadius:{id:'r'}}})
    const label=Object.assign(make(3,bar,'TEXT'),{fontName:{family:'Test'},fontSize:16,characters:'Original',textAutoResize:'HEIGHT'})
    const icon=make(4,bar,'FRAME')
    root.children=[bar];bar.children=[label,icon]
    const box=(x,width,height)=>({x,y:0,width,height})
    const w=()=>opt.fixed?370:root.width-20
    const h=()=>label.characters.length>50?100:label.fontSize>16?40:20
    Object.defineProperty(bar,'absoluteBoundingBox',{get:()=>box(10,w(),opt.fixedHeight?48:h()+28)})
    Object.defineProperty(label,'absoluteBoundingBox',{get:()=>box(10,w()-40,h())})
    Object.defineProperty(icon,'absoluteBoundingBox',{get:()=>box(w()-20,opt.icon?root.width/20:24,24)})
    return root
  }
  const original=frame()
  const figma={getNodeByIdAsync:async()=>original,loadFontAsync:async()=>{if(opt.font)throw Error('font missing')},
    variables:{getVariableByIdAsync:async()=>({resolveForConsumer:()=>({value:opt.radius?24:999})})}}
  const run=()=>new AsyncFunction('figma',trialCode(s,t.root))(figma)
  return {run,t,original,counts:()=>[copies,removed]}
}
test('generated trial measures six scenarios, never returns text and cleans every copy',async()=>{
  const f=scene(),data=await f.run(),v=judge(f.t,data)
  assert.deepEqual(v.errors,[]);assert.deepEqual(v.gaps,[])
  assert.equal(data.stamp,'n/2')
  assert.deepEqual(v.samples.map(x=>x.width),[390,320,390,430,320,390])
  assert.deepEqual(f.counts(),[6,6])
  assert.equal(f.original.width,390)
  assert.equal(f.original.children[0].children[0].characters,'Original')
  assert(!JSON.stringify(data).includes('Original'))
  assert.throws(()=>judge(f.t,{...data,cleaned:false}))
  data.results.pop();assert.throws(()=>judge(f.t,data))
})
for(const [flag,rule] of [['fixed','width'],['icon','icon'],['fixedHeight','grow'],['radius','radius']]){
  test('observed behavior detects '+rule,async()=>{
    const f=scene({[flag]:true})
    assert(judge(f.t,await f.run()).errors.some(e=>e.rule===rule))
  })
}
test('font errors still remove temporary frames and locked sources are never cloned',async()=>{
  const f=scene({font:true})
  await assert.rejects(f.run(),/font missing/)
  assert.deepEqual(f.counts(),[5,5])
  f.original.locked=true
  await assert.rejects(f.run(),/Frame/)
  assert.deepEqual(f.counts(),[5,5])
})
test('missing applied width remains unverified, conflicting contracts rejected',async()=>{
  const f=scene({blockWidth:true}),report=judge(f.t,await f.run())
  assert(report.gaps.length);assert(!report.errors.length)
  for(const change of [{basis:''},{widths:[430,320]},{icons:['1:2']},{ellipsis:['1:3']},{grow:['invalid']}]){
    assert.throws(()=>validateTrial({...f.t,behavior:{...f.t.behavior,...change}},id))
  }
})
test('open, failed repair, verified and recurrence are distinct, gaps or removed targets cannot resolve',()=>{
  const s={rev:1},issue={node:'1:2',message:'layout',rule:'width'}
  const verify=(errors=[],gaps=[],covered=['1:2'])=>checkResult(s,'1:1','trial',errors,gaps,5,new Set(covered))
  verify([issue,issue]);verify([issue])
  const row=s.inspections[0]
  assert.equal(row.events.length,1)
  assert.throws(()=>repair(s,'A001','fix','prevent'))
  s.rev++;repair(s,'A001','fix','prevent',{start:'a',through:'b',total:50,seconds:3})
  verify([issue])
  assert.equal(row.failedRepairs,1);assert.equal(row.occurrences,1)
  assert.equal(row.events[1].cost.tokens,50)
  s.rev++;repair(s,'A001','fix2','prevent2')
  verify([],['font']);verify([],[],['1:1'])
  assert.equal(row.status,'repairing')
  verify();assert.equal(row.status,'verified');assert.deepEqual(outstanding(s),[])
  s.rev++;verify([issue])
  assert.match(priorities(s)[0],/严重警示/)
  assert.equal(row.occurrences,2)
  assert.equal(s.waiting,undefined)
  const compact=portableEvidence(s)
  assert(validEvidence(compact));assert(!JSON.stringify(compact).includes('prevent'))
  compact.inspections[0].events=[]
  checkResult({...compact,rev:6},'1:1','trial',[],[],2,new Set(['1:2']))
  assert.equal(compact.inspections[0].events[0].intervalMs,null)
})
test('independent matching defects warn without copying local notes into feedback',()=>{
  const s={id:'x',active:true,mode:'extend',rev:1,file:'F',source:{id:'pin'},ui:{nonce:'n',version:'pin',file:'F',targets:[{root:'1:1'}]},
    audit:{rev:1,nonce:'n',results:{'1:1':{structure:{call:'proof',errors:['bad']}}}}}
  const before=publicReport(s)
  assert(before)
  checkResult(s,'1:1','trial',['1:2 重叠','1:3 重叠'])
  s.rev++;s.audit.rev++
  repair(s,'A001','private','prevent')
  assert.equal(reviewData(s).acceptance.warnings.filter(x=>x.includes('重点警示')).length,2)
  assert.deepEqual(publicReport(s),before)
})

test('an excluded descendant prevents cloning even if hidden',async()=>{
  const f=scene()
  const code=trialCode({targets:{exclude:['1:4']},rev:2,file:'F',source:{id:'pin'},
    ui:{nonce:'n',version:'pin',file:'F',targets:[f.t]}},f.t.root)
  f.original.children[0].children[1].visible=false
  await assert.rejects(new AsyncFunction('figma',code)({getNodeByIdAsync:async()=>f.original}),/排除节点/)
  assert.deepEqual(f.counts(),[0,0])
})
test('Markdown recap identifies failed repairs, recovery and measured turn cost',async()=>{
  const {acceptanceText}=await import('../plugins/sld/skills/sld/scripts/acceptance.mjs')
  const s={rev:1}
  checkResult(s,'1:1','structure',['1:4 居中'])
  s.rev++
  repair(s,'A001','核实轴向','检查邻项',{start:'a',through:'b',seconds:12,total:345})
  checkResult(s,'1:1','structure',['1:4 居中'])
  assert.match(acceptanceText(s),/严重警示[\s\S]+检查邻项[\s\S]+整轮截至采样点 345 tokens/)
})
