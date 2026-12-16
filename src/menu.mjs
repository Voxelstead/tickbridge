import { Failure, requireThat, safeText } from './core.mjs'

// Mineflayer can supply either plain text, a chat component or a typed NBT
// component. Read just the visible text, never click events or commands.
export function plain(value,limit=120){
  let budget=80
  function visit(v,depth){
    if(depth>9 || budget--<=0 || v==null)return ''
    if(typeof v==='string'){
      if(depth===0 && v.length<4096 && /^[{["]/.test(v)){
        try{return visit(JSON.parse(v),depth+1)}catch{}
      }
      return v.slice(0,limit)
    }
    if(typeof v!=='object')return String(v)
    if(Array.isArray(v))return v.slice(0,20).map(x=>visit(x,depth+1)).join('')
    if(v.type && 'value' in v)return visit(v.value,depth+1)
    if(v.json)return visit(v.json,depth+1)
    return visit(v.text??v.translate??v.value,depth+1)+visit(v.extra,depth+1)
  }
  return safeText(visit(value,0).replace(/\u00a7[0-9a-fk-or]/gi,''),limit)
}

export function menuItem(stack){
  const name=plain(stack.customName)||safeText(stack.displayName,100)
  const lore=stack.customLore
  const lines=Array.isArray(lore)?lore:lore?.lines??lore?.value?.value
  return {slot:stack.slot,name:stack.name,count:stack.count,display:name,
    ...(Array.isArray(lines)?{lore:lines.slice(0,6).map(v=>plain(v))}:{})}
}

export function screen(w,ref){
  return {id:w.id,ref,title:plain(w.title),type:w.type,playerSlotsStart:w.inventoryStart,
    slots:w.slots.slice(0,w.inventoryStart).filter(Boolean).map(menuItem)}
}

export function matching(view,selector){
  if(!view || (selector.title && !view.title.includes(selector.title)) ||
    (selector.type && view.type!==selector.type))return []
  const hits=view.slots.filter(i=>(!selector.item || i.name===selector.item) &&
    (selector.slot===undefined||i.slot===selector.slot) &&
    (!selector.display || i.display.includes(selector.display)) &&
    (!selector.lore || i.lore?.some(s=>s.includes(selector.lore))) &&
    (!selector.count || i.count===selector.count))
  if(selector.nth===undefined)return hits
  return hits.slice(selector.nth,selector.nth+1)
}

export function unique(hits){
  requireThat(hits.length,'NO_MATCH','No item matched the menu selector.')
  requireThat(hits.length===1,'AMBIGUOUS_ITEM','Narrow the selector or supply a zero-based nth.',
    {slots:hits.map(i=>i.slot)})
  return hits[0]
}

export async function locate(p,{selector,timeoutMs,strict},signal){
  const b=p.live
  let view
  try{
    return await p.changes.wait(()=>{
      requireThat(p.bot===b,'DISCONNECTED')
      view=b.currentWindow?screen(b.currentWindow,p.ref):null
      const matches=matching(view,selector)
      if(!matches.length)return false
      if(strict)unique(matches)
      return {ref:view.ref,type:view.type,title:view.title,matches}
    },timeoutMs,signal)
  }catch(e){
    if(e.code==='CONDITION_TIMEOUT')throw new Failure('CONDITION_TIMEOUT',
      'No matching item appeared in the menu.',{title:view?.title,available:view?.slots.slice(0,12)})
    throw e
  }
}

// Keep the last contents of each opened screen, even for menus that opened
// and closed between MCP calls. Revisions identify updates, not new screens.
export class Screens {
  history=[]
  record(w,ref,closed){
    const row={...screen(w,ref),closed}
    const last=this.history.at(-1)
    if(last && !last.closed && last.id===w.id)this.history[this.history.length-1]=row
    else this.history.push(row)
    if(this.history.length>12)this.history.shift()
  }
}
