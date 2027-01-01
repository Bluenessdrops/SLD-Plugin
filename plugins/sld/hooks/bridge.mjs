import {confirmAppend,confirmProduction} from './confirm-append.mjs'
import {hook} from '../skills/sld/scripts/sld.mjs'
export async function dispatch(e,env,generalHost){
 if(!['SessionStart','UserPromptSubmit','Stop','Interrupt','PreToolUse','PostToolUse','PostToolUseFailure'].includes(e.hook_event_name))return {}
 return hook(e,env,{client:'codex',generalHost,confirmProduction,confirmAppend:env.SLD_WRITE_SOCKET||generalHost?undefined:confirmAppend})
}
