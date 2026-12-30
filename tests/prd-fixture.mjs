export const initial={entry:'附近的工具',action:'提交借用申请',result:'等待借出人答复',intent:'先画借工具的主路径'}
export const revision={goal:'补齐拒绝分支',keep:'成功路径和原编号',changes:[{key:'reject',page:'07',text:'拒绝后回列表'}]}
export function propose(run,data=revision){return JSON.parse(run('round','update',JSON.stringify(data)))}
export function approve(run,data=revision){
  const {signature}=propose(run,data)
  return JSON.parse(run('round','confirm',signature,'已确认该轮全部差异'))
}
export const seen=(slots=[])=>JSON.stringify({nodes:'已核实各页面实际结果',links:'核对入口到结果及返回箭头',notes:'编号对应实际动作',slots})
