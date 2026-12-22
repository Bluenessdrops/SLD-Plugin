// Build a bounded Figma MCP payload from the visible experience rows only.
// A fresh read of the original section and the existing card precedes this step.
import {hash,check} from './notes.mjs'

// This function is used as source for the sandbox and has no outer dependencies.
export async function renderLearn(figma,doc){
  const fail=message=>{throw Error(message)}
  if(figma.fileKey&&doc.file!==figma.fileKey)fail('Wrong Figma file')
  const anchor=await figma.getNodeByIdAsync(doc.section)
  if(!anchor||anchor.type!=='SECTION'||anchor.parent?.type!=='PAGE')fail('Check the original section')
  const page=anchor.parent
  if(figma.currentPage.id!==page.id)await figma.setCurrentPageAsync(page)
  const candidates=page.children.filter(n=>n.name===doc.marker)
  let card=candidates[0]
  if(candidates.length>1||(doc.node??null)!==(card?.id??null))fail('Locate the original Learn frame first')
  if(card&&(card.type!=='FRAME'||card.locked||card.layoutMode!=='VERTICAL'))fail('Check frame ownership and layout')
  const x=card?.x??doc.x,y=card?.y??doc.y
  if(!Number.isFinite(x)||!Number.isFinite(y)||(!card&&x<anchor.x+anchor.width+16))fail('Verify a free position to the right')
  const width=card?.width||560
  // Reserve a clear column below the card so it can grow without hiding other work.
  if(page.children.some(n=>n!==card&&n.x<x+width+12&&n.x+n.width>x-12&&n.y+n.height>y-12))
    fail('Occupied column. Check placement before writing.')
  const regular={family:doc.font.family,style:doc.font.style}
  await figma.loadFontAsync(regular)
  const work=[]
  for(const r of doc.rows){
    const old=card?.children.filter(n=>n.name===r.id)||[]
    if(old.length>1||(r.node&&old[0]?.id!==r.node))fail('Check the original lesson row')
    const row=old[0]
    if(row){
      if(row.type!=='FRAME'||row.locked||row.layoutMode!=='VERTICAL')fail('Unexpected lesson row')
      for(const [name,text] of Object.entries(r.fields)){
        const matches=row.children.filter(n=>n.name===name)
        const current=matches[0]
        if(matches.length!==1||current.type!=='TEXT'||current.locked)fail('Check lesson text')
        if(current.characters===text)continue
        if(current.getPluginData('sld-original')!==current.characters)fail('Preserve manual edits')
        for(const font of current.getRangeAllFontNames(0,current.characters.length))await figma.loadFontAsync(font)
        work.push({current,text,row})
      }
    }else work.push({r})
  }
  const createdNodeIds=[],mutatedNodeIds=new Set()
  const paint=(r,g,b)=>[{type:'SOLID',color:{r:r/255,g:g/255,b:b/255}}]
  const frame=(title,pad,bg)=>{
    const n=figma.createAutoLayout('VERTICAL',{name:title})
    createdNodeIds.push(n.id)
    n.paddingLeft=n.paddingRight=n.paddingTop=n.paddingBottom=pad
    n.itemSpacing=pad===24?14:8
    n.fills=bg
    n.cornerRadius=pad===24?18:12
    n.clipsContent=false
    return n
  }
  const text=(parent,name,body,size,color)=>{
    const n=figma.createText()
    createdNodeIds.push(n.id)
    n.name=name
    parent.appendChild(n)
    n.fontName=regular
    n.fontSize=size
    n.lineHeight={unit:'PIXELS',value:Math.round(size*1.55)}
    n.textAutoResize='HEIGHT'
    n.layoutSizingHorizontal='FILL'
    n.characters=body
    n.fills=color
    n.setPluginData('sld-original',body)
  }
  if(!card){
    card=frame(doc.marker,24,paint(240,244,246))
    card.resize(width,120)
    card.counterAxisSizingMode='FIXED'
    card.primaryAxisSizingMode='AUTO'
    card.x=x;card.y=y
    text(card,'Learn',doc.heading,24,paint(22,42,52))
  }
  for(const task of work){
    if(task.current){
      task.current.characters=task.text
      task.current.setPluginData('sld-original',task.text)
      mutatedNodeIds.add(task.current.id)
      mutatedNodeIds.add(task.row.id)
    }else{
      const r=task.r
      const row=frame(r.id,18,paint(255,255,255))
      card.appendChild(row)
      row.layoutSizingHorizontal='FILL'
      row.primaryAxisSizingMode='AUTO'
      text(row,'meta',r.fields.meta,14,paint(0,101,98))
      text(row,'title',r.fields.title,20,paint(25,42,54))
      text(row,'rule',r.fields.rule,17,paint(31,60,81))
      text(row,'details',r.fields.details,15,paint(66,81,93))
    }
  }
  if(work.length&&doc.node)mutatedNodeIds.add(card.id)
  const rows={}
  for(const r of doc.rows){
    const row=card.children.find(n=>n.name===r.id)
    for(const [name,expected] of Object.entries(r.fields)){
      if(row?.children.find(n=>n.name===name)?.characters!==expected)fail('Incomplete write. Locate and verify.')
    }
    rows[r.id]=row.id
  }
  return {createdNodeIds,mutatedNodeIds:[...mutatedNodeIds],receipt:{base:doc.base,destination:'figma',node:card.id,rows}}
}

export function canvas(scope,view,input){
  const ref=view.platform
  check(/^\d+:\d+$/.test(scope.section)&&!['local','new'].includes(scope.file)&&
    (!ref||ref.kind==='figma')&&input.observed===(ref?.node??null),'先定位获准的经验区和原始 Section。')
  check(ref||Number.isFinite(input.x)&&Number.isFinite(input.y),'先查明可用坐标。')
  const font=input.font
  check(typeof font?.family==='string'&&typeof font.style==='string'&&font.family&&font.style,'请先核实可用字体。')
  const marker='SLD Learn · '+hash(scope).slice(0,16)
  const rows=view.rows.map(r=>({id:r.id,node:ref?.rows[r.id]||null,fields:{
    meta:[r.id,r.status,r.categoryName,r.issues.length?'问题 '+r.issues.join('、'):''].filter(Boolean).join('   ·   '),
    title:r.title,rule:r.rule,
    details:['适用　'+r.scenario,'问题　'+r.problem,'原因　'+r.cause,'做法　'+r.solution,
      '例外　'+r.exception,'依据　'+r.evidence,r.reason?'状态依据　'+r.reason:''].filter(Boolean).join('\n')
  }}))
  const data={file:scope.file,section:scope.section,marker,heading:'经验记录   /   '+scope.workflow.toUpperCase(),
    x:input.x,y:input.y,node:ref?.node||null,base:view.version,font:{family:font.family,style:font.style},rows}
  const code='return await ('+renderLearn.toString()+')(figma,'+JSON.stringify(data)+')'
  check(Buffer.byteLength(JSON.stringify({code}))<=94000,'内容过长，请按行分批核对写入。')
  return {marker,fileKey:scope.file,code}
}
