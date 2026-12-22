import {hook} from '../plugins/sld/skills/sld/scripts/sld.mjs'
import assert from 'node:assert/strict'
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
export function card(root='1:1'){
  const prefix=root.split(':')[0]+':'
  const name=i=>prefix+i
  const rect=(x,width)=>({x,y:10,width,height:40})
  const icon={id:name(4),type:'INSTANCE',children:[{id:name(5),type:'ELLIPSE',fills:[{type:'SOLID'}]},{id:name(6),type:'ELLIPSE',fills:[{type:'SOLID'}]}]}
  const button={id:name(3),type:'FRAME',absoluteBoundingBox:rect(315,26),children:[icon],
    layoutSizingHorizontal:'FIXED',layoutSizingVertical:'FIXED',layoutPositioning:'AUTO'}
  const text={id:name(7),type:'TEXT',characters:'Ordinary copy'}
  const label={id:name(2),type:'FRAME',children:[text],absoluteBoundingBox:rect(228,81),
    layoutSizingHorizontal:'HUG',layoutSizingVertical:'FIXED'}
  const tree={id:root,type:'FRAME',absoluteBoundingBox:rect(0,353),children:[label,button],
    layoutMode:'HORIZONTAL',layoutSizingHorizontal:'FILL',layoutSizingVertical:'HUG'}
  const spec={root,icons:[icon.id],layout:[
    {id:root,x:'FILL',y:'HUG',mode:'HORIZONTAL'},
    {id:label.id,x:'HUG',y:'FIXED'},
    {id:button.id,x:'FIXED',y:'FIXED',width:26,height:40,position:'AUTO'}
  ],gaps:[{left:label.id,right:button.id,px:6}],pads:[{id:button.id,px:12}]}
  return {tree,label,button,icon,spec}
}
let seq=0
export function mockTools({env,payload,run}){
  function send(tool,input){
    const e={...payload,tool_use_id:'id'+(++seq),tool_name:'figma_'+tool,tool_input:{fileKey:'F',...input}}
    const answer=hook({...e,hook_event_name:'PreToolUse'},env)
    assert.notEqual(answer.hookSpecificOutput?.permissionDecision,'deny',answer.hookSpecificOutput?.permissionDecisionReason)
    return (tool_response,changes)=>hook({...e,hook_event_name:'PostToolUse',tool_response,...changes},env).hookSpecificOutput?.additionalContext
  }
  async function structure(c,edit=v=>v){
    const code=run('probe',c.spec.root)
    const done=send('use_figma',{description:'[SLD:read] probe',code})
    const data=await new AsyncFunction('figma',code)({getNodeByIdAsync:async id=>id===c.tree.id?c.tree:null})
    assert(!JSON.stringify(data).includes('Ordinary copy'))
    return done({content:[{type:'text',text:JSON.stringify(edit(data))}]})
  }
  function image(c,status='通过'){
    const id=c.spec.root
    send('get_screenshot',{nodeId:id})({content:[{type:'image',data:'mock-image'}]})
    run('visual',id,status,'模拟目检')
  }
  return {send,structure,image}
}

export function baseline(run,env,ctx,fileKey='F',nodeId='1:1'){
  run('targets',nodeId)
  const key={...ctx,tool_name:'figma_get_metadata',tool_use_id:'before-'+nodeId,tool_input:{fileKey,nodeId}}
  hook({...key,hook_event_name:'PreToolUse'},env)
  hook({...key,hook_event_name:'PostToolUse',tool_response:{success:true}},env)
}
