// Generator only. Resolve the matching vanilla bundle's nested block tags
// into compact block offsets. No tags from a different release or external
// resource pack may silently fill a missing set.
import assert from 'node:assert/strict'
import {existsSync,readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {artifact,java} from '../src/fixtures.mjs'
import {root} from '../src/config.mjs'

const keep=['supports_vegetation','supports_azalea','supports_bamboo','supports_cactus','supports_cocoa',
  'supports_crops','supports_dry_vegetation','supports_hanging_mangrove_propagule','supports_wither_rose',
  'supports_mangrove_propagule','supports_nether_wart','supports_crimson_fungus','supports_warped_fungus',
  'supports_nether_sprouts','supports_crimson_roots','supports_warped_roots','supports_melon_stem','supports_pumpkin_stem',
  'supports_small_dripleaf','supports_big_dripleaf','support_override_cactus_flower','maintains_farmland',
  'supports_lily_pad','supports_chorus_plant','supports_chorus_flower','supports_sugar_cane','supports_sugar_cane_adjacently',
  'overrides_mushroom_light_requirement','mushroom_grow_block',
  'cannot_support_snow_layer','support_override_snow_layer','unstable_bottom_center','sand','jungle_logs','leaves',
  'climbable','rails','flowers','small_flowers','saplings','crops','buttons','wooden_pressure_plates']
export function supportTags(version,protocol,base,blocks){
  const inner=join('versions',version,'server-'+version+'.jar')
  let jar=join(root,'runtime','bundles',artifact('vanilla',version).sha256,inner)
  if(!existsSync(jar))jar=join(base,inner)
  assert.ok(existsSync(jar),'regenerate reports for '+version)
  const tmp=mkdtempSync(join(base,'tags-'))
  const prefix='data/minecraft/tags/'+(protocol<767?'blocks':'block')
  const ids=new Map(blocks.map(b=>[b[0],b[1]]))
  try{
    const tool=join(dirname(java(25).path),'jar'+(process.platform==='win32'?'.exe':''))
    assert.equal(spawnSync(tool,['xf',jar,prefix+'/'],{cwd:tmp,windowsHide:true,timeout:30000}).status,0)
    const cache=new Map()
    function resolve(tag,active=new Set()){
      if(cache.has(tag))return cache.get(tag)
      assert(/^[a-z0-9_/]+$/.test(tag)&&!active.has(tag),tag)
      const path=join(tmp,prefix,tag+'.json')
      if(!existsSync(path)){assert(!active.size,'missing '+tag);return}
      active.add(tag)
      const out=new Set()
      for(const row of JSON.parse(readFileSync(path)).values){
        const id=(typeof row==='string'?row:row.id).replace('minecraft:','')
        if(id.startsWith('#'))for(const v of resolve(id.slice(1),active))out.add(v)
        else if(ids.has(id))out.add(ids.get(id))
        else assert.equal(row.required,false,version+' '+tag+' '+id)
      }
      active.delete(tag)
      cache.set(tag,[...out].sort((a,b)=>a-b))
      return cache.get(tag)
    }
    const result=Object.fromEntries(keep.map(t=>[t,resolve(t)]).filter(([,v])=>v))
    if(protocol<775)result.supports_vegetation=[...new Set([...resolve('dirt'),ids.get('farmland')])].sort((a,b)=>a-b)
    assert(result.supports_vegetation.includes(ids.get('grass_block')))
    assert(result.supports_vegetation.includes(ids.get('moss_block')))
    assert(!result.supports_vegetation.includes(ids.get('stone')))
    return result
  }finally{rmSync(tmp,{force:true,recursive:true})}
}
