// Simulated host for the synchronous consumers of already completed reviews.
// The independent dispatcher and negative cases are exercised separately.
export function verifiedHost(state=()=>({})){
  return {production:{
    decision:({key})=>({actor:'user',current:true,key}),
    inspect:({key})=>({key,author:'maker',inspector:'reviewer',version:'test-asset',source:'requirements',
      requirements:state().ui?.targets,visual:'passed',complete:true,current:true,
      checks:[{rule:'A04',basis:'test-requirement',evidence:'simulated readback',status:'passed'}]}),
    receipt:({key})=>{
      const groups=[['purpose','alternatives'],['comprehension'],['requirements','coverage','ambiguity'],['alignment'],['readiness','reality','acceptance']]
      const records=groups.flatMap((roles,i)=>Array.from({length:i===2||i===4?2:1},(_,j)=>
        roles.map(role=>({role,stage:i+5,round:j+1,callId:role+j,verdict:'pass',findings:[]}))).flat())
      return {key,status:'passed',reason:'all_required_reviews_passed',snapshotId:'mock-snapshot',records}
    }
  }}
}
