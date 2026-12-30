// Only observations from the designated read-only probe can satisfy structural rules.
import {validateTrial,trialCode,judge} from './stress.mjs'
import {missingCheck,clearCheck,checkResult,outstanding} from './acceptance.mjs'
export {trialCode}
import {randomUUID} from 'node:crypto'
const check=(ok,why)=>{if(!ok)throw Error(why)}
export const isUI=s=>s.file!=='local'&&['extend','concept'].includes(s.mode)
const id=v=>typeof v==='string' && /^(?:I?\d+:\d+)(?:;\d+:\d+)*$/.test(v)
export const validId=id
const list=(v,max=200)=>Array.isArray(v)&&v.length<=max
const keys=(o,names)=>o&&typeof o==='object'&&Object.keys(o).every(k=>names.includes(k))
const sizes=['HUG','FILL','FIXED']
const modes=['HORIZONTAL','VERTICAL','GRID','NONE']
const geometry=['VECTOR','ELLIPSE','RECTANGLE','POLYGON','STAR','LINE','BOOLEAN_OPERATION']
const empty='未验证，先用 scope 登记目标、图标槽与布局预期。'
const validScope=s=>s.ui&&s.ui.file===s.file&&s.ui.version===s.source.id

export function resetUI(s,replan=false){
  if(!isUI(s))return
  delete s.audit
  for(const t of s.ui?.targets||[]){
    if(t.behavior)missingCheck(s,t.root,'trial',t.root+' 自适应场景待复验')
    if(!replan){
      missingCheck(s,t.root,'structure',t.root+' 结构待复验')
      missingCheck(s,t.root,'visual',t.root+' 截图与目检待复验')
    }
  }
  s.reads={}
  if(!replan)return
  delete s.ui
  s.proofs={};s.observed={};s.sample=null
  s.stage='draft'
  delete s.approval
  delete s.engineering
  delete s.handoff
  if(s.rev)s.dirty=true
}

export function setScope(s,input){
  check(isUI(s)&&!s.pending&&!['new','local'].includes(s.file),'需要已绑定文件的 Figma UI。')
  const targets=JSON.parse(input)
  check(list(targets,50)&&targets.length,'请登记 1–50 个目标。')
  const roots=new Set()
  for(const t of targets){
    check(keys(t,['root','icons','layout','gaps','pads','sample','copy','overlap','behavior'])&&id(t.root)&&!roots.has(t.root),'目标缺失、重复或含未知字段。')
    check(t.sample===undefined||typeof t.sample==='boolean','sample 须为布尔值。')
    roots.add(t.root)
    validateTrial(t,id)
    if(/^Q\d+$/.test(t.behavior?.basis||''))check(s.decisions?.[t.behavior.basis]?.status==='confirmed','先确认自适应要求的决策依据。')
    check(!s.targets?.exclude.includes(t.root),'排除的根不能纳入写入验收。')
    t.copy??=[]
    t.overlap??=[]
    check(list(t.copy)&&t.copy.every(id)&&list(t.overlap)&&t.overlap.every(pair=>list(pair,2)&&pair.length===2&&pair.every(id)),'请核对正文 ID 和允许重叠的节点对。')
    check(list(t.icons)&&t.icons.every(id)&&list(t.layout)&&t.layout.length,'需声明图标槽及布局检查。')
    for(const l of t.layout){
      check(keys(l,['id','mode','x','y','position','width','height'])&&id(l.id)&&sizes.includes(l.x)&&sizes.includes(l.y)
        &&(l.mode===undefined||modes.includes(l.mode))&&(l.position===undefined||['AUTO','ABSOLUTE'].includes(l.position))
        &&['width','height'].every(k=>l[k]===undefined||Number.isFinite(l[k])&&l[k]>0),'检查布局轴、容器方向、定位和尺寸。')
    }
    for(const [kind,fields] of [['gaps',['left','right']],['pads',['id']]]){
      if(t[kind]===undefined)t[kind]=[]
      check(list(t[kind])&&t[kind].every(g=>keys(g,[...fields,'px'])&&fields.every(k=>id(g[k]))&&Number.isFinite(g.px)),'检查几何约束。')
    }
  }
  check(targets.some(t=>t.sample!==false),'至少指定一个代表稿。')
  if(s.targets)check(s.targets.allow.every(n=>roots.has(n)||targets.some(t=>t.layout.some(l=>l.id===n)||t.icons.includes(n))),
    '请将直接写入入口纳入 scope 的根、布局或图标检查。')
  clearCheck(s,'task','scope')
  if(validScope(s)&&JSON.stringify(s.ui.targets)===JSON.stringify(targets))return
  resetUI(s,true)
  for(const t of targets){
    if(t.behavior)missingCheck(s,t.root,'trial',t.root+' 自适应场景待验证')
    if(s.rev){
      missingCheck(s,t.root,'structure',t.root+' 结构待验证')
      missingCheck(s,t.root,'visual',t.root+' 截图与目检待验证')
    }
  }
  s.ui={file:s.file,version:s.source.id,nonce:randomUUID(),targets}
}

// No text, node names, bitmap data or variables are returned.
async function collect(figma,root,stamp){
  const node=await figma.getNodeByIdAsync(root)
  if(!node)throw Error('目标不存在')
  let count=0
  function walk(n){
    if(++count>1500)throw Error('请缩小范围')
    const b=n.absoluteBoundingBox
    const paint=p=>Array.isArray(p)&&p.some(x=>x.visible!==false&&x.opacity!==0&&x.type!=='IMAGE'&&x.type!=='VIDEO')
    const ink=paint(n.fills)||(paint(n.strokes)&&n.strokeWeight!==0)
    const emptyPath=n.type==='VECTOR'&&Array.isArray(n.vectorPaths)&&!n.vectorPaths.some(p=>p.data&&p.data.trim())
    const symbol=n.type==='TEXT'&&/^(?:[\uE000-\uF8FF\u2600-\u27BF]|[\uD83C-\uD83E][\uDC00-\uDFFF])\uFE0F?$/.test(n.characters.trim())
    return {id:n.id,type:n.type,ink:!!ink&&!emptyPath,symbol,
      clip:n.clipsContent===true,align:n.counterAxisAlignItems,rotation:n.rotation||0,
      scroll:n.overflowDirection&&n.overflowDirection!=='NONE',
      visible:n.visible!==false&&n.opacity!==0,
      dots:n.type==='TEXT'&&/^(?:[.…⋯⋮•·∙●⠇⠿⫶︙‥⠆]{2,}|[…⋯⋮︙‥])$/u.test(n.characters.replace(/\s/g,'')),
      x:n.layoutSizingHorizontal,y:n.layoutSizingVertical,position:n.layoutPositioning,mode:n.layoutMode,
      inset:[(n.paddingLeft||0)+(n.paddingRight||0),(n.paddingTop||0)+(n.paddingBottom||0)],
      box:b?[b.x,b.y,b.width,b.height]:null,
      children:'children' in n?n.children.map(walk):[]}
  }
  return {stamp,tree:walk(node)}
}
export function probe(s,root){
  check(validScope(s)&&s.ui.targets.some(t=>t.root===root)&&s.rev&&!s.pending,empty)
  return 'return await ('+collect.toString()+')(figma,'+JSON.stringify(root)+','+JSON.stringify(s.ui.nonce+'/'+s.rev)+')'
}

// A fixed inner frame can look correct at its authoring size. Ask for the missing
// expectation, without treating every fixed-size button or glyph as a defect.
function checkCoverage(t,tree,covered){
  const expected=new Map(t.layout.map(l=>[l.id,l])),gaps=[]
  const frames=new Set(['FRAME','INSTANCE','COMPONENT','COMPONENT_SET','GROUP'])
  function visit(parent,elastic){
    if(!parent.visible||covered.has(parent.id))return
    const children=parent.children.filter(c=>c.visible&&c.position!=='ABSOLUTE')
    const auto=parent.mode==='VERTICAL'||parent.mode==='HORIZONTAL'
    const axes=['x','y'].map((axis,i)=>parent[axis]==='FILL'||expected.get(parent.id)?.[axis]==='FILL'||
      (elastic[i]&&parent[axis]!=='FIXED'))
    for(const child of children){
      if(covered.has(child.id))continue
      if(auto&&!expected.has(child.id)&&(frames.has(child.type)||child.type==='TEXT')){
        for(const [i,axis] of ['x','y'].entries()){
          if(!axes[i]||child[axis]!=='FIXED')continue
          const available=parent.box?.[i+2]-(parent.inset?.[i]||0)
          const spans=available>0&&child.box?.[i+2]>=available-0.5
          const cross=parent.mode===(i?'HORIZONTAL':'VERTICAL')
          const container=child.mode==='HORIZONTAL'||child.mode==='VERTICAL'||child.children.length>0
          if(spans||(children.length===1&&cross&&container)){
            gaps.push(parent.id+' → '+child.id+' '+(i?'垂直':'水平')+' FIXED，未登记预期。实测伸缩，核对固定规格或补充 scope。')
          }
        }
      }
      visit(child,axes)
    }
  }
  visit(tree,[false,false])
  return gaps
}

function inspect(t,tree){
  const map=new Map(),errors=[]
  function walk(n,parentVisible=true){
    check(id(n?.id)&&!map.has(n.id)&&typeof n.type==='string'&&typeof n.visible==='boolean'&&list(n.children,1500),'结构缺失或重复。')
    n.visible=parentVisible&&n.visible
    if(n.type==='TEXT')check(typeof n.dots==='boolean','文字检查数据缺失。')
    map.set(n.id,n)
    n.children.forEach(c=>walk(c,n.visible))
  }
  check(tree?.id===t.root,'目标不符。')
  walk(tree)
  const get=k=>{
    const n=map.get(k)
    check(n,'缺少目标 '+k)
    check(n.visible,'目标已隐藏 '+k)
    return n
  }
  const box=k=>{
    const b=get(k).box
    check(Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&b[2]>0&&b[3]>0,'缺少边界 '+k)
    return b
  }
  function compare(k,field,actual,want){
    check(actual!=null,k+' 缺少 '+field)
    if(typeof want==='number'?Math.abs(actual-want)>0.01:actual!==want)
      errors.push(k+' '+field+' 期望 '+want+'，实测 '+actual)
  }
  const covered=new Set()
  for(const k of t.icons){
    let vector=false,onlyBox=true
    function icon(n){
      if(!n.visible)return
      covered.add(n.id)
      if(n.type==='TEXT')errors.push(k+' 图标中有 TEXT '+n.id)
      if(geometry.includes(n.type)&&n.ink===true){
        vector=true
        if(n.type!=='RECTANGLE')onlyBox=false
      }
      n.children.forEach(icon)
    }
    icon(get(k))
    if(!vector)errors.push(k+' 缺少可见图形')
    else if(onlyBox)errors.push(k+' 仅有矩形，请核实图标轮廓并将独立图标转为矢量路径')
  }
  for(const n of map.values()){
    if(n.visible&&(n.dots||n.symbol)&&!covered.has(n.id)&&!t.copy.includes(n.id))
      errors.push(n.id+(n.dots?' 独立点号文本未分类':' 独立符号文本未分类')+'，核对图标或正文用途')
  }
  const tracked=new Set([...t.icons,...t.layout.map(l=>l.id)])
  // Infer neighbors from actual layout. Only compare flow children with a shared axis.
  const usable=n=>n.visible&&n.position!=='ABSOLUTE'&&n.box?.length===4&&n.box.every(Number.isFinite)&&
    n.box[2]>0&&n.box[3]>0&&!n.rotation
  for(const row of map.values()){
    if(!usable(row))continue
    const [x,y,w,h]=row.box
    const children=row.children.filter(usable)
    if(row.clip&&!row.scroll)for(const n of children){
      const [a,b,c,d]=n.box
      if((tracked.has(n.id)||tracked.has(row.id))&&(a+c<=x||a>=x+w||b+d<=y||b>=y+h))
        errors.push(n.id+' 完全在裁切容器 '+row.id+' 外')
    }
    if(!['HORIZONTAL','VERTICAL'].includes(row.mode)||!children.some(n=>tracked.has(n.id))&&!tracked.has(row.id))continue
    const axis=row.mode==='HORIZONTAL'?0:1,cross=1-axis
    children.sort((a,b)=>a.box[axis]-b.box[axis])
    for(let i=0;i<children.length;i++){
      const n=children[i],p=children[i-1]
      if(row.align==='CENTER'&&p&&Math.abs(n.box[cross]+n.box[cross+2]/2-p.box[cross]-p.box[cross+2]/2)>1)
        errors.push(p.id+' 与 '+n.id+' 未按容器交叉轴居中，请复核换行与对齐')
      if(!p||t.overlap.some(pair=>pair.includes(n.id)&&pair.includes(p.id)))continue
      const intersects=[0,1].every(k=>Math.min(p.box[k]+p.box[k+2],n.box[k]+n.box[k+2])-Math.max(p.box[k],n.box[k])>0.5)
      if(intersects)errors.push(p.id+' 与 '+n.id+' 发生重叠，请复核布局意图')
    }
  }
  for(const l of t.layout){
    const n=get(l.id)
    for(const k of ['x','y','position','mode'])if(l[k]!=null)compare(l.id,k,n[k],l[k])
    if(l.width!=null)compare(l.id,'宽',box(l.id)[2],l.width)
    if(l.height!=null)compare(l.id,'高',box(l.id)[3],l.height)
  }
  for(const g of t.gaps){
    const [x,,w]=box(g.left)
    compare(g.left+'→'+g.right,'横向间距',box(g.right)[0]-x-w,g.px)
  }
  for(const p of t.pads){
    const [x,,w]=box(t.root),[a,,b]=box(p.id)
    compare(p.id,'距根右侧',x+w-a-b,p.px)
  }
  const gaps=checkCoverage(t,tree,covered)
  const marks=new Set([...tracked,...covered,...t.copy,...t.gaps.flatMap(x=>[x.left,x.right]),...t.pads.map(x=>x.id),t.root])
  for(const n of map.values())if(n.visible&&(n.type==='TEXT'||geometry.includes(n.type)||usable(n)))marks.add(n.id)
  return {errors,gaps,marks}
}

function record(s,root){
  if(!s.audit)s.audit={rev:s.rev,nonce:s.ui.nonce,results:{}}
  return s.audit.results[root]??={}
}
function result(r){
  let payload=r.structuredContent??r.content?.find(c=>c.type==='text')?.text??r
  if(typeof payload==='string')payload=JSON.parse(payload)
  if(payload?.result&&!payload.stamp)payload=typeof payload.result==='string'?JSON.parse(payload.result):payload.result
  return payload
}

// Bind both sides of a hook to the same request, file, revision, root and contract.
export function request(s,kind,input){
  if(!isUI(s)||!validScope(s)||input.fileKey!==s.file||!s.rev||s.pending)return
  if(kind==='trial'){
    const root=s.ui.targets.find(t=>t.behavior&&trialCode(s,t.root)===input.code)?.root
    if(root)return {nonce:s.ui.nonce,rev:s.rev,root,kind}
    return
  }
  const root=kind==='inspect'?s.ui.targets.find(t=>probe(s,t.root)===input.code)?.root:input.nodeId
  if(!s.ui.targets.some(t=>t.root===root))return
  if(kind==='inspect'&&input.code===probe(s,root)||kind==='render')
    return {nonce:s.ui.nonce,rev:s.rev,root,kind}
}
export function begin(s,kind,root,call){
  const r=record(s,root)
  // A pending, failed or out-of-order refresh must not recycle old observations.
  for(const k of kind==='trial'?['trial']:kind==='inspect'?['structure','image','visual','renderCall','trial','trialCall']:['image','visual'])delete r[k]
  const part=kind==='inspect'?'structure':kind
  if(kind==='inspect')clearCheck(s,'task','scope')
  missingCheck(s,root,part,root+' '+part+' 待取得有效回执')
  if(kind==='inspect'&&s.ui.targets.find(t=>t.root===root).behavior)missingCheck(s,root,'trial',root+' 自适应场景待验证')
  if(kind!=='trial')missingCheck(s,root,'visual',root+' 截图与目检待验证')
  r[kind+'Start']=Date.now()
  r[kind+'Call']=call
  if(s.stage==='sample'){
    s.stage='draft';s.sample=null;s.dirty=true;s.waiting||='approval'
  }
}
export function observeUI(s,kind,root,call,response,ok){
  const r=record(s,root)
  if(r[kind+'Call']!==call)return '过期回执，未采用。'
  delete r[kind+'Call']
  const elapsedMs=Math.max(0,Date.now()-r[kind+'Start'])
  const incomplete=why=>{
    const part=kind==='inspect'?'structure':kind
    const reason=root+' '+part+' '+why+(kind==='trial'?'，先核查副本清理及场景回执':'')
    missingCheck(s,root,part,reason)
    return '未验证 · '+reason
  }
  if(!ok)return incomplete('工具失败')
  if(kind==='render'){
    if(!response.content?.some(c=>c.type==='image'&&typeof c.data==='string'&&c.data.length))return incomplete('缺少截图')
    clearCheck(s,root,'render')
    r.image=call
    return '已取图 '+root+'，请目检后登记 visual。'
  }
  try{
    const data=result(response)
    check(data?.stamp===s.ui.nonce+'/'+s.rev,'版本不符。')
    const t=s.ui.targets.find(t=>t.root===root)
    const part=kind==='trial'?'trial':'structure'
    const {errors,gaps,samples,marks}=kind==='trial'?judge(t,data):inspect(t,data.tree)
    const covered=row=>{
      if(!row.node.split('→').every(k=>marks.has(k)))return false
      if(part==='structure')return row.rule!=='size'||t.layout.some(l=>l.id===row.node)
      const group={width:'stretch',icon:'icons',grow:'grow',radius:'pills'}[row.rule]
      if(group)return t.behavior[group].includes(row.node)
      return row.rule!=='clip'||[...t.behavior.wrap,...t.behavior.ellipsis].includes(row.node)
    }
    checkResult(s,root,part,errors,gaps,elapsedMs,covered)
    r[part]={call,errors,gaps,elapsedMs,samples}
    if(kind==='trial')return [...errors.map(e=>'不通过 '+e.message),...gaps.map(g=>'未验证 '+g)].join(' / ')||root+' 已登记自适应场景通过。'
    const failures=[...errors.map(e=>'不通过 '+e),...gaps.map(g=>'未验证 '+g)]
    return failures.length?failures.join(' / '):'目标 '+root+' 已登记的结构项通过，仍需截图与目检。'
  }catch(e){
    // Persist only fixed descriptions, never exception text or raw design data.
    const reason=e.message==='版本不符。'?'版本不符':e instanceof SyntaxError?'回执无法解析':'回执不完整'
    return incomplete(reason)
  }
}
export function visual(s,root,status,detail){
  const r=s.audit?.results[root]
  check(validScope(s)&&r?.image&&['通过','不通过','未验证'].includes(status)&&detail,'请先取当前目标截图，再 visual 节点 通过|不通过|未验证 "目检说明"。')
  check(!r.visual,'目检已登记，更改结论需重新取图。')
  r.visual={status,detail}
  checkResult(s,root,'visual',status==='不通过'?[{node:root,rule:'visual',message:'目检未通过'}]:[],status==='未验证'?[root+' 目检待验证']:[],null,new Set([root]))
}
export function reportUI(s,sampleOnly=false){
  if(!validScope(s))return [empty]
  const out=[]
  for(const {root,sample,behavior} of s.ui.targets){
    if(sampleOnly&&sample===false)continue
    const r=s.audit?.nonce===s.ui.nonce&&s.audit.rev===s.rev?s.audit.results[root]:null
    if(!r?.structure)out.push(root+' 结构未验证')
    else {
      for(const e of r.structure.errors)out.push(root+' 不通过 '+e)
      if(!r.structure.gaps)out.push(root+' 旧版结构证据缺少内层检查，请重新 probe')
      else for(const g of r.structure.gaps)out.push(root+' 未验证 '+g)
    }
    if(behavior){
      if(!r?.trial)out.push(root+' 自适应场景未验证')
      else out.push(...r.trial.errors.map(e=>'不通过 '+e.message),...r.trial.gaps.map(g=>'未验证 '+g))
    }
    if(!r?.image||!r.visual)out.push(root+' 截图或目检未验证')
    else if(r.visual.status!=='通过')out.push(root+' 目检'+r.visual.status)
  }
  return out
}
export function requireUI(s,finishing){
  const issues=reportUI(s,!finishing)
  if(finishing)issues.push(...outstanding(s))
  check(!issues.length,issues.join(' / '))
}
