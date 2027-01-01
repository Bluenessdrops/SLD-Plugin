import {createHash} from 'node:crypto'
import {lookup} from '../plugins/sld/skills/sld/scripts/sync.mjs'
export const digest=t=>createHash('sha256').update(t).digest('hex')
// Trusted adapter simulation. No actual model or tool permission is inferred.
export function testHost(env){
  const chunks=[],proof=['project','next','read only']
  return {chunks,continuation:{
    snapshot({version,session,action,payload}){
      const r=lookup(env,'general',version,true)
      return {version,session,state:'available',source:'host',complete:true,context:'fixture',
        files:(r.relay.files||[]).map(f=>({...f,local:f.path})),retained:chunks.map(j=>j.token),
        checks:['purpose','next','limits'].map((topic,i)=>({topic,question:topic,expected:proof[i]})),
        readOnly:false,approved:{action,payload}}
    },
    deliver(job){
      chunks.push(job)
      return {source:'host',call:job.call,context:job.context,complete:true,sha256:digest(job.text),bytes:Buffer.byteLength(job.text)}
    },
    review({context}){return {context,source:'host',answers:proof.slice()}}
  }}
}
