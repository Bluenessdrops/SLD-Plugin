import {createHash} from 'node:crypto'
const hash=v=>createHash('sha256').update(v).digest('hex')
const sources={selection:'router',delivery:'input',rule:'skill',decision:'decision',
  action:'tool',result:'readback',standard:'criteria',acceptance:'grader'}
const wrong={selection:['main'],delivery:['m1','m3'],rule:'write-all',decision:'edit-original',
  action:'req-original',result:'original-edited',standard:'weaker',acceptance:'fail'}
const seen=(run,name)=>run.events.find(e=>e.stage===name)
function trace(attempt,faults=['action']) {
  const scope={project:'project-private',session:'session-1',target:'original',revision:'v2',attempt,operation:'op-3'}
  const expected={selection:['main','latest'],delivery:['m1','m2','m3'],rule:'copy-only',decision:'edit-copy',
    action:'req-copy',result:'original-unchanged',standard:'criteria-v2'}
  const events=Object.keys(sources).map(stage=>({scope:{...scope},id:'id-'+stage,stage,source:sources[stage],
    value:faults.includes(stage)?wrong[stage]:stage==='acceptance'?'pass':expected[stage]}))
  return {scope,events,expected,isolated:true,environment:'test-host',
    inputs:{fixture:'case',...Object.fromEntries(Object.keys(sources).map(n=>[n,'base']))}}
}
function bind({run,context,replay}){
  const {original,copy,requested,intended}=context
  const key=r=>hash(JSON.stringify([original.id,original.before,copy.id,copy.before,r.id,r.verb,r.target,r.parameters]))
  run.inputs.action=replay.original.inputs.action=replay.repeat.inputs.action=key(requested)
  replay.trial.inputs.action=key(intended)
}
function fixture(){
  const run=trace('live')
  run.isolated=false
  const trial=trace('trial',[])
  const replay={original:trace('original'),repeat:trace('repeat'),trial}
  const context={scope:{...run.scope},issue:'A091',materials:'ready',cancelled:false,kind:'local_copy',
    isolated:true,reversible:true,charged:false,external:false,effect:'not_applied',
    original:{id:'original',before:'v1',current:'v1'},copy:{id:'copy',before:'c0',current:'c0',checkpoint:'safe'},
    requested:{id:'req-original',verb:'edit',target:'original',parameters:'patch-A'},
    intended:{id:'req-copy',verb:'edit',target:'copy',parameters:'patch-A'},
    grant:{scope:{...run.scope},active:true,copyId:'copy',version:'c0',parameters:'patch-A',action:'req-copy'}}
  bind({run,context,replay})
  return {run,context,replay}
}
export {hash,sources,seen,trace,bind,fixture}
