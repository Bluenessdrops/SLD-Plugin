// Independent measurements from temporary top-level frame copies. Never return copy, fonts or layer names.
const groups=['stretch','icons','grow','wrap','ellipsis','pills']
const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
const equal=(a,b)=>Math.abs(a-b)<=0.5
export function validateTrial(t,id){
  const b=t.behavior
  if(b===undefined)return
  assert(b&&Object.keys(b).every(k=>['basis','widths',...groups].includes(k))&&
    typeof b.basis==='string'&&b.basis.trim()&&b.basis.length<=240,'behavior 需要可核对的需求或规范依据。')
  b.widths??=[320,390,430]
  assert(Array.isArray(b.widths)&&b.widths.length>=2&&b.widths.length<=5&&
    b.widths.every((n,i)=>Number.isInteger(n)&&n>=32&&n<=4096&&(!i||n>b.widths[i-1])),'给出 2–5 个递增的测试宽度。')
  for(const k of groups){
    b[k]??=[]
    assert(Array.isArray(b[k])&&b[k].length<=24&&b[k].every(id)&&new Set(b[k]).size===b[k].length,'无效场景目标 '+k)
  }
  assert(groups.some(k=>b[k].length)&&!b.stretch.includes(t.root)&&!b.wrap.some(n=>b.ellipsis.includes(n))&&
    !b.stretch.some(n=>b.icons.includes(n))&&(!b.grow.length||b.wrap.length||b.ellipsis.length),'请核实测试对象、文字策略和增高对象。')
}
function cases(b){
  const out=['base',...b.widths.map(w=>'w'+w)]
  if(b.wrap.length+b.ellipsis.length)out.push('long','font')
  return out
}
// Kept self-contained for execution inside the Figma plugin sandbox.
async function measure(figma,root,stamp,b,scenarios,excluded){
  const source=await figma.getNodeByIdAsync(root)
  if(!source||source.type!=='FRAME'||source.parent.type!=='PAGE'||!source.visible||source.locked||source.rotation)
    throw Error('需要获准、可见、未锁定且无旋转的顶层 Frame')
  const paths=new Map()
  function walk(n,path,visible=true){
    if(paths.size>=1500)throw Error('超出本次测试范围')
    if(excluded.includes(n.id))throw Error('测试对象含排除节点')
    visible=visible&&n.visible
    if(!visible&&!excluded.length)return
    paths.set(n.id,visible?path:null)
    if('children' in n)n.children.forEach((child,i)=>walk(child,path.concat(i),visible))
  }
  walk(source,[])
  const ids=[...new Set([root,...b.stretch,...b.icons,...b.grow,...b.wrap,...b.ellipsis,...b.pills])]
  if(ids.some(id=>!paths.get(id)))throw Error('目标缺失或隐藏')
  function at(copy,id){
    const n=paths.get(id).reduce((p,i)=>p.children[i],copy)
    if(!n||!n.visible||n.rotation)throw Error('副本节点无法对应')
    return n
  }
  async function radius(n){
    const radii=[]
    for(const key of ['topLeftRadius','topRightRadius','bottomRightRadius','bottomLeftRadius']){
      const vars=n.boundVariables||{}
      const alias=vars[key]||vars.cornerRadius
      let value=null
      if(alias&&alias.id){
        const v=await figma.variables.getVariableByIdAsync(alias.id)
        if(!v)throw Error('无法读取绑定变量')
        value=v.resolveForConsumer(n).value
        if(typeof value!=='number')throw Error('无法确定圆角变量的值')
      }
      radii.push([n[key]===undefined?n.cornerRadius:n[key],value])
    }
    return radii
  }
  const results=[]
  for(const scenario of scenarios){
    const copy=source.clone()
    try{
      copy.x=source.x+source.width+10000
      if(scenario[0]==='w'||scenario==='long')copy.resize(scenario==='long'?b.widths[0]:Number(scenario.slice(1)),copy.height)
      if(scenario==='long'||scenario==='font'){
        for(const id of b.wrap.concat(b.ellipsis)){
          const n=at(copy,id)
          if(n.type!=='TEXT'||typeof n.fontSize!=='number'||!n.fontName||typeof n.fontName!=='object'||!n.characters)
            throw Error('混合字体、空文本或目标不可编辑')
          await figma.loadFontAsync(n.fontName)
          if(scenario==='long')n.characters='Long label for responsive layout verification. '.repeat(Math.min(100,Math.ceil(n.characters.length/46)+4))
          else n.fontSize=Math.ceil(n.fontSize*1.5)
        }
      }
      const nodes={}
      for(const id of ids){
        const n=at(copy,id),box=n.absoluteBoundingBox
        if(!box)throw Error('缺少几何数据')
        const parent=n.parent
        const rect=parent.absoluteBoundingBox
        const row=nodes[id]={w:box.width,h:box.height}
        if(id!==root&&rect){
          row.outside=box.x<rect.x-0.5||box.y<rect.y-0.5||box.x+box.width>rect.x+rect.width+0.5||box.y+box.height>rect.y+rect.height+0.5
          row.overlap=[]
          if(['VERTICAL','HORIZONTAL'].includes(parent.layoutMode)&&n.layoutPositioning!=='ABSOLUTE'){
            for(let i=0;i<parent.children.length;i++){
              const other=parent.children[i],a=other.absoluteBoundingBox
              if(!a||other.id===n.id||!other.visible||other.layoutPositioning==='ABSOLUTE')continue
              if(Math.min(a.x+a.width,box.x+box.width)-Math.max(a.x,box.x)>0.5&&Math.min(a.y+a.height,box.y+box.height)-Math.max(a.y,box.y)>0.5)
                row.overlap.push(at(source,id).parent.children[i].id)
            }
          }
        }
        if(b.pills.includes(id))row.radius=await radius(n)
        if(n.type==='TEXT'){
          row.font=n.fontSize
          row.length=n.characters.length
          row.trunc=n.textTruncation==='ENDING'||n.textAutoResize==='TRUNCATE'
          row.autoHeight=n.textAutoResize==='HEIGHT'||n.textAutoResize==='WIDTH_AND_HEIGHT'
        }
      }
      results.push({scenario,nodes})
    }finally{copy.remove()}
  }
  return {stamp,cleaned:true,results}
}
export function trialCode(s,root){
  const t=s.ui?.targets.find(t=>t.root===root)
  assert(t?.behavior&&s.ui.file===s.file&&s.source?.id===s.ui.version&&s.rev&&!s.pending,'先登记当前版 behavior。')
  const {basis,...input}=t.behavior
  return 'return await ('+measure.toString()+')(figma,'+
    [root,s.ui.nonce+'/'+s.rev,input,cases(input),s.targets?.exclude||[]].map(x=>JSON.stringify(x)).join(',')+')'
}
export function judge(t,data){
  const b=t.behavior,scenarios=cases(b)
  const marks=new Set([t.root,...groups.flatMap(k=>b[k])])
  const errors=[],gaps=[],samples=[]
  assert(data?.cleaned===true&&Array.isArray(data.results)&&data.results.length===scenarios.length,'场景或清理回执不完整')
  for(const [i,tag] of scenarios.entries()){
    const sample=data.results[i]
    assert(sample?.scenario===tag&&sample.nodes,'缺少场景 '+tag)
    const nodes=sample.nodes
    const found=[]
    const fail=(node,rule,label)=>found.push({node,rule,message:tag+' '+node+' '+label})
    for(const id of marks){
      const n=nodes[id]
      assert([n?.w,n?.h].every(x=>Number.isFinite(x)&&x>0),'缺少实测尺寸 '+id)
      if(id!==t.root){
        assert(typeof n.outside==='boolean'&&Array.isArray(n.overlap),'缺少边界证据 '+id)
        if(n.outside)fail(id,'overflow','超出父容器')
        if(n.overlap.some(other=>!t.overlap.some(pair=>pair.includes(id)&&pair.includes(other))))fail(id,'overlap','同排重叠')
      }
    }
    const base=data.results[0].nodes
    const target=tag==='long'?b.widths[0]:tag[0]==='w'?+tag.slice(1):base[t.root].w
    if(!equal(nodes[t.root].w,target)){
      gaps.push(tag+' 未能施加指定宽度')
      continue
    }
    for(const id of b.stretch){
      const expected=base[id].w+target-base[t.root].w
      if(!equal(nodes[id].w,expected))fail(id,'width','应随画布等量伸缩，期望 '+expected+'，实测 '+nodes[id].w)
    }
    for(const id of b.icons)if(!equal(nodes[id].w,base[id].w)||!equal(nodes[id].h,base[id].h))fail(id,'icon','固定图标尺寸变化')
    for(const id of b.pills){
      const n=nodes[id],min=Math.min(n.w,n.h)/2
      assert(Array.isArray(n.radius)&&n.radius.length===4&&n.radius.every(x=>Array.isArray(x)&&Number.isFinite(x[0])),'缺少圆角实测值')
      if(n.radius.some(([r,v])=>v!==999||r<min-0.5))fail(id,'radius','四角须绑定值为 999 的变量并保持全圆角')
    }
    if(tag==='font'&&[...b.wrap,...b.ellipsis].every(k=>nodes[k].font>base[k].font))for(const id of b.grow)if(nodes[id].h<=base[id].h)fail(id,'grow','字号增大后高度未增加')
    for(const id of [...b.wrap,...b.ellipsis]){
      const n=nodes[id]
      assert(Number.isFinite(n.font)&&typeof n.trunc==='boolean'&&typeof n.autoHeight==='boolean','缺少字体及溢出策略')
      if(tag==='long'&&!(n.length>data.results[1].nodes[id].length))gaps.push(id+' 未实际加长文本')
      if(tag==='font'&&n.font<=base[id].font)gaps.push(id+' 字号未实际增大')
      if(b.wrap.includes(id)&&(n.trunc||!n.autoHeight))fail(id,'clip','长文不允许截断，需自动增高')
      if(b.ellipsis.includes(id)&&!n.trunc)fail(id,'clip','未按约定启用省略')
      if(tag==='long'&&b.wrap.includes(id)&&n.h<=data.results[1].nodes[id].h)gaps.push(id+' 长文未触发增高，需另测换行')
    }
    errors.push(...found)
    samples.push({scenario:tag,width:nodes[t.root].w,height:nodes[t.root].h})
  }
  return {errors,gaps,samples,marks}
}
