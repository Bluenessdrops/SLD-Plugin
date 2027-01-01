// Isolated fake receiver. No transport, file I/O or publishing capability.
import {destination,consentScope,feedbackPolicy} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {validateReport} from '../plugins/sld/skills/sld/scripts/feedback-report.mjs'
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
export function intake(){
  const config={repository:destination,scope:consentScope,id:1507096274,owner:38276497,
    ready:true,account:'synthetic-guest',audience:'community',private:true,...feedbackPolicy}
  const queue=new Map(),archive=new Map()
  const receipts=new Map()
  const active=()=>check(config.ready&&config.private&&config.repository===destination&&config.scope===consentScope,'unavailable')
  const status=id=>{
    active()
    const r=receipts.get(id)
    return r?{...r}:{id,state:'absent',authoritative:true}
  }
  function enqueue(input){
    active()
    check(input&&Object.keys(input).sort().join(',')==='id,report'&&
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.id),'invalid envelope')
    const {id,report}=input
    const proof=hash(validateReport(report))
    if(receipts.has(id)){
      check(proof===receipts.get(id).proof,'id reused for different reports')
      return status(id)
    }
    queue.set(id,structuredClone(report))
    receipts.set(id,{id,proof,state:'queued'})
    return status(id)
  }
  function store(id){
    active()
    const r=receipts.get(id)
    if(r?.state==='archived')return status(id)
    const report=validateReport(queue.get(id))
    check(r?.proof===hash(report),'changed after queue')
    archive.set(id,structuredClone(report))
    check(hash(archive.get(id))===r.proof,'unverified')
    queue.delete(id)
    r.state='archived'
    return status(id)
  }
  return {capability:()=>({...config}),config,status,enqueue,store,queue,archive}
}
