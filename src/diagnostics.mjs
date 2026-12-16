import { safeText } from './core.mjs'

// Group stack traces by their first error in the current boot. Skip framework
// frames when a plugin frame is present, and keep the deepest reported cause.
export function diagnose(paper,{contains,limit}){
  const rows=paper.log.rows.filter(r=>r.boot===paper.boots)
  const errors=new Map()
  let group
  for(const row of rows){
    if(!row.text)continue
    const text=row.text.trim()
    const frame=text.match(/^at ([^ ]{1,240})/)
    if(group&&frame){
      group.frame??=frame[1]
      if(!/^(?:java[.\/]|jdk[.\/]|sun\.|io\.papermc\.|org\.bukkit\.|net\.minecraft\.|com\.mojang\.)/.test(frame[1]))
        group.applicationFrame??=frame[1]
      continue
    }
    if(group&&text.startsWith('Caused by:')){
      group.cause=safeText(text,240)
      continue
    }
    if(/^\[\d\d:\d\d:\d\d/.test(text))group=undefined
    if(row.kind!=='error')continue
    if(group){
      group.exception??=safeText(text)
      continue
    }
    const key=text.replace(/^\[\d\d:\d\d:\d\d[^\]]*\]:?\s*/,'')
    group=errors.get(key)??{message:safeText(key),seq:row.seq,count:0}
    group.count++
    errors.set(key,group)
  }
  const incidents=Array.from(errors.values()).filter(e=>!contains||JSON.stringify(e).toLowerCase().includes(contains.toLowerCase()))
  const plugins=[{name:'AgentObserver',hash:paper.artifacts?.Observer}]
  if(paper.cfg.shop)plugins.push({name:'LabShop',hash:paper.artifacts?.LabShop})
  if(paper.cfg.studio)plugins.push({name:'TickbridgeStudio',hash:paper.artifacts?.Studio})
  for(const [i,p] of paper.cfg.plugins.entries()){
    const hash=paper.artifacts?.['project-'+i]
    plugins.push({name:p.name,hash,expected:p.sha256,verified:hash===p.sha256})
  }
  return {phase:paper.phase,boot:paper.boots,readyMs:paper.readyMs,plugins,lines:rows.length,
    warnings:rows.filter(r=>r.kind==='warn').length,incidents:incidents.slice(-limit),
    totalIncidents:incidents.length,marker:paper.log.mark()}
}
