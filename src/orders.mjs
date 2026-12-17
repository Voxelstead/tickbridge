import { sha,requireThat,itemCount } from './core.mjs'
import { perform,waitCondition } from './actions.mjs'
import { evidence,fence } from './evidence.mjs'

// A Paper-side order survives client disconnects and normal server restarts.
// Each order always means the same offer. An ambiguous timeout never issues a
// second click. A retry must query the persisted order before opening a menu.
export function purchase(p,id,signal){
  requireThat(p.cfg.managed&&p.cfg.shop&&p.cfg.observer,'NOT_ALLOWED')
  requireThat(/^[a-zA-Z0-9_-]{1,72}$/.test(id),'BAD_ORDER')
  return p.exclusive('purchase',async abort=>{
    const b=p.live, check=fence(p), key=sha(id)
    const query=async()=>{
      check()
      const mark=p.journal.mark()
      b.chat('/laborder '+key)
      const row=await p.changes.wait(()=>{
        check()
        return p.journal.page({...mark,limit:256}).events.find(e=>e.kind==='message'&&e.source!=='chat'&&
          e.text.startsWith('LAB ORDER '+key+' '))
      },3500,abort)
      const found=/ (ABSENT|PAID price=20 units=4) balance=(\d+) debits=(\d+)$/.exec(row.text)
      requireThat(found,'INVALID_ORDER')
      return {paid:found[1]!=='ABSENT',balance:+found[2],debits:+found[3]}
    }
    const before=await query()
    const item=p.cfg.item
    const inventory=s=>s.inventory['minecraft:'+item]??0
    const previous=await p.inspect(undefined,abort)
    check()
    if(!before.paid){
      requireThat(!b.currentWindow,'MENU_ALREADY_OPEN')
      const mark=p.journal.mark()
      b.chat('/labshop '+key)
      await waitCondition(p,{op:'menu',slot:4,item},4000,abort)
      check()
      requireThat(p.journal.session===mark.session,'STALE_VIEW')
      p.shopWindow=b.currentWindow
      const {receipt}=await perform(p,{op:'buy',ref:p.ref,offer:'regular'},abort)
      requireThat(receipt.action==='BOUGHT','PURCHASE_REJECTED',receipt.action)
    }
    const after=await query()
    const result=await p.inspect(undefined,abort)
    check()
    const units=inventory(result)
    requireThat(after.paid && after.debits===before.debits+Number(!before.paid)&&
      after.balance===before.balance-(before.paid?0:20)&&units===inventory(previous)+(before.paid?0:4)&&
      units===itemCount(b.inventory.items(),item),'UNRESOLVED_ORDER','Read the order again before any new purchase.')
    return {order:id,reconciled:before.paid,item,units,...after,evidence:evidence('server','order, balance and inventory',Date.now(),{tick:result.tick})}
  },signal,18000)
}
