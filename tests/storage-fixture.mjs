import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {selectStorage,storageState} from '../plugins/sld/skills/sld/scripts/sync.mjs'

// Exercise the same explicit first choice as a user who selected local storage.
export function chooseLocal(env){
  if(!env.SLD_HOME)throw new Error('Tests need an isolated SLD_HOME')
  selectStorage(env,{scope:'all',type:'local',stamp:storageState(env).stamp})
  return env
}

export function localProfile(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'sld-cli-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return chooseLocal({HOME:root,SLD_HOME:path.join(root,'data'),SLD_NO_UPDATE_CHECK:'1'})
}
