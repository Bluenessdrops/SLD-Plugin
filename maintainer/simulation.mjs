// Synthetic, process-local ports only. No transport or persistent credentials.
import {randomUUID} from 'node:crypto'
import {intake} from '../tests/intake-fixture.mjs'
import {consentScope} from '../plugins/sld/skills/sld/scripts/sharing.mjs'
import {hash,check} from '../plugins/sld/skills/sld/scripts/notes.mjs'
import {empty,refresh} from './aggregate.mjs'
import {requireOwner,decisionProof} from './review.mjs'

export const sample=(values={})=>({schema:4,kind:'review',workflow:'design',mode:'extend',targets:1,environments:[],
  checks:[],tools:[],toolUnionMs:null,turns:[],experience:[],lessons:[],project:null,...values})
export const issue=(actions=['found'],{issue=1,target=1,rule='width',part='trial',turn=null}={})=>
  actions.map(action=>({issue,target,rule,part,action,turn:action==='repair'?turn:null}))
export const repaired=['found','repair','verified']
export const turn={phase:'repair',seconds:9,input:1000,cached:300,output:600,total:1600}
export const project=sample({kind:'archive',targets:null,project:{coverage:'since-consent',
  added:{versions:1,incidents:1,recurrences:0,fixes:0},snapshot:{versions:7,incidents:6,recurrences:3,fixes:4}}})
export const lesson=sample({kind:'learn',targets:null,lessons:[{category:'method',verified:false}]})
export const january='2027-01-31T12:00:00.000Z',march='2027-03-02T12:00:00.000Z'
export function event(seq,report=sample(),overrides={}){
  return {seq,report,at:january,id:randomUUID(),revision:1,state:'archived',proof:hash(report),
    authorized:true,scope:consentScope,...overrides}
}

export function fixture(){
  const service=intake(),journal=[],staged=new Map(),reports=new Map(),decisions=[],permissions=new Set()
  let index=empty(),latest=null
  function receive(report,at=january){
    const id=randomUUID()
    service.enqueue({id,report})
    const receipt=service.store(id)
    journal.push(event(journal.length+1,service.archive.get(id),{at,...receipt}))
    return id
  }
  const reader={after:cursor=>({changes:journal.slice(cursor),through:journal.length})}
  const store={
    current:()=>structuredClone(index),
    stage:(key,next)=>staged.set(key,next),read:key=>structuredClone(staged.get(key)),
    commit:(head,key)=>{
      if(hash(index)!==head||hash(staged.get(key))!==key)return false
      index=structuredClone(staged.get(key))
      return true
    }
  }
  const capability=service.capability()
  const identity={simulation:true,verified:true,actor:capability.owner,owner:capability.owner,id:capability.id,
    repository:capability.repository,private:true,role:'author',interactive:true}
  const port={
    identity:()=>({...identity}),
    authorized:(kind,proof)=>permissions.has(kind+proof),
    metadata(){
      const rows=Object.values(index.rows)
      return {verified:true,indexHash:hash(index),cursor:index.cursor,changed:rows.reduce((n,r)=>Math.max(n,r.changed),0),
        first:rows[0]?.at??null,latest:structuredClone(latest)}
    },
    statistics:store.current,
    readReport:proof=>structuredClone(reports.get(proof)),
    compareAndWrite(head,draft){
      requireOwner(port)
      check(port.authorized('monthly',head)&&head===hash(port.metadata()),'changed')
      const {at,after,through,body,proof}=draft
      check(after===(latest?.through??0)&&through===index.cursor&&proof===hash([at,after,through,body]),'invalid')
      reports.set(proof,structuredClone(draft))
      check(hash(port.readReport(proof))===hash(draft),'staged copy unreadable')
      requireOwner(port)
      check(head===hash(port.metadata()),'changed during staging')
      latest={verified:true,at,through,proof}
      permissions.delete('monthly'+head)
    },
    reviewState:()=>structuredClone({index,decisions}),
    appendDecision(head,row){
      requireOwner(port)
      if(hash(port.reviewState())!==head||!permissions.delete('decision'+decisionProof(row)))return false
      decisions.push(structuredClone(row))
      return true
    }
  }
  return {service,journal,receive,port,identity,reports,decisions,reader,store,
    refresh:()=>refresh(reader,store),
    allowMonthly:()=>permissions.add('monthly'+hash(port.metadata())),
    allowDecision:row=>permissions.add('decision'+decisionProof(row))}
}
