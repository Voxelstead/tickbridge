import { requireThat } from './core.mjs'
import measurements from '../vendor/model2mc/blocks.json' with {type:'json'}

// Original representative swatches. No client resources or texture files are needed.
const colors=new Map()
function group(hex,names){
  for(const name of names.split(' '))colors.set(name,'#'+hex)
}
const wood={
  oak:['bc935b','715439'],spruce:['906336','483122'],birch:['dfcc94','e1daca'],
  jungle:['b67e59','624b32'],acacia:['c3683c','635951'],dark_oak:['604028','38261a'],
  mangrove:['863c3a','583928'],cherry:['eab9b1','472a34'],pale_oak:['e3ded2','625954'],
  poplar:['ceb777','888358'],crimson:['813f54','652338'],warped:['327974','3a5251'],
  bamboo:['d5bb5a','92853e']
}
const dye={
  white:'e8e8e1',light_gray:'a4a19a',gray:'44494e',black:'202125',brown:'744729',red:'a52f29',
  orange:'e88729',yellow:'f3c02a',lime:'82bc28',green:'556629',cyan:'20878d',light_blue:'55b7dc',
  blue:'374496',purple:'8237ad',magenta:'bd4bb6',pink:'e98baa'
}
function mix(a,b,t){
  return rgb(a).map((v,i)=>Math.round(v*(1-t)+rgb(b)[i]*t).toString(16).padStart(2,'0')).join('')
}
export function rgb(hex){return hex.replace('#','').match(/../g).map(c=>parseInt(c,16))}
for(const [kind,[planks,bark]] of Object.entries(wood)){
  group(planks,kind+'_planks '+kind+'_stairs '+kind+'_slab')
  for(const suffix of ['_log','_wood','_stem','_hyphae','_block']){
    group(bark,kind+suffix)
    group(planks,'stripped_'+kind+suffix)
  }
}
for(const [kind,color] of Object.entries(dye)){
  group(color,kind+'_wool')
  group(mix(color,'080716',.11),kind+'_concrete')
  group(mix(color,'a05640',.48),kind+'_terracotta')
  group(mix(color,'bbebef',.42),kind+'_stained_glass')
}
for(const [name,hex] of Object.entries({
  stone:'858384',cobblestone:'767575',mossy_cobblestone:'6b7654',andesite:'90908d',polished_andesite:'8f9290',
  granite:'ab7463',polished_granite:'b37c68',diorite:'c6c3bd',polished_diorite:'d0ceca',
  smooth_stone:'a5a4a5',stone_brick:'81817e',mossy_stone_brick:'758269',
  cobbled_deepslate:'45444b',polished_deepslate:'4a4b52',deepslate_brick:'484954',deepslate_tile:'33343c',
  tuff:'6c7169',polished_tuff:'737874',tuff_brick:'626963',brick:'ab5a44',mud_brick:'947057',
  sandstone:'dfcf99',smooth_sandstone:'e8dba9',red_sandstone:'b65e29',smooth_red_sandstone:'c4672e',
  quartz:'ede6dc',smooth_quartz:'f5eee4',prismarine:'64a895',dark_prismarine:'335b53',prismarine_brick:'71bba6',
  blackstone:'322d38',polished_blackstone:'393440',polished_blackstone_brick:'37333d',
  nether_brick:'45232b',red_nether_brick:'652327',end_stone_brick:'dbdcab',resin_brick:'d97525',
  sulfur_brick:'d2b752',cinnabar_brick:'b6412e'
})){
  const solid=name.endsWith('brick')||name.endsWith('tile')?name+'s':name==='quartz'?'quartz_block':name
  group(hex,solid+' '+name+'_stairs '+name+'_slab')
}
for(const [prefix,color] of Object.entries({'':'c47956',exposed_:'a77c63',weathered_:'60a28d',oxidized_:'51b399'})){
  group(color,prefix+'copper_chest waxed_'+prefix+'copper_chest')
}
group('9e5741','terracotta')
group('f1d8c6','white_terracotta')
group('436264','cyan_terracotta')
group('4b3b38','gray_terracotta')
group('2e201b','black_terracotta')
group('c36a42','orange_terracotta')
group('945038','red_terracotta')
group('ede7de','calcite quartz_pillar quartz_bricks')
group('e6dab9','bone_block')
group('afd9dc','glass')
group('614e60','tinted_glass')
group('74a53a','moss_block')
group('8a7b71','dripstone_block packed_mud')
group('e9fff0','sea_lantern')
group('ffca73','glowstone shroomlight')
group('ffcd44','gold_block')
group('78b4b1','diamond_block')
group('9757c0','amethyst_block')
group('4c4a4d','deepslate cracked_deepslate_bricks')
group('766e6c','cracked_stone_bricks chiseled_stone_bricks')
group('675a56','basalt smooth_basalt')
group('40363c','obsidian')
group('895e41','dirt coarse_dirt rooted_dirt')
group('4c6324','green_concrete')
group('577c43','green_wool')
group('5a652e','green_terracotta')
group('fff8ef','snow_block')
// Resolve architectural families against the selected version at lookup time.
// In particular, wool and concrete profiles and poplar are not in both drivers.
for(const [kind,[planks]] of Object.entries(wood)){
  for(const form of ['door','trapdoor','fence','fence_gate','shelf','button','pressure_plate','sign','wall_sign','hanging_sign','wall_hanging_sign'])
    group(planks,kind+'_'+form)
}
for(const [kind,color] of Object.entries(dye)){
  for(const form of ['wool_stairs','wool_slab','carpet','glazed_terracotta','concrete_powder','candle','candle_cake','bed','banner','wall_banner'])
    group(color,kind+'_'+form)
  group(mix(color,'080716',.11),kind+'_concrete_stairs '+kind+'_concrete_slab')
  group(mix(color,'bbebef',.42),kind+'_stained_glass_pane')
}
for(const [prefix,color] of Object.entries({'':'c47956',exposed_:'a77c63',weathered_:'60a28d',oxidized_:'51b399'})){
  for(const suffix of ['cut_copper','cut_copper_slab','cut_copper_stairs','chiseled_copper',prefix?'copper':'copper_block',
    'copper_door','copper_trapdoor','copper_grate','copper_bars','copper_chain','copper_lantern','copper_bulb','lightning_rod','copper_golem_statue'])
    for(const wax of ['','waxed_'])group(color,wax+prefix+suffix)
}
group('cfb056','bamboo_mosaic bamboo_mosaic_slab bamboo_mosaic_stairs hay_block sponge wheat')
group('b2ad51','wet_sponge')
group('cfbf98','sand cut_sandstone cut_sandstone_slab chiseled_sandstone')
group('c06c35','red_sand cut_red_sandstone cut_red_sandstone_slab chiseled_red_sandstone')
group('e6dbce','chiseled_quartz_block mushroom_stem')
group('968d83','gravel dripstone_block pointed_dripstone')
group('7d9d4c','grass_block')
group('755036','podzol mangrove_roots muddy_mangrove_roots')
group('876e49','dirt_path farmland brown_mushroom_block brown_mushroom')
group('685856','mycelium mud')
group('8e99a7','clay')
group('9d9ba4','iron_block iron_bars iron_door iron_trapdoor heavy_weighted_pressure_plate')
group('a4dbe8','glass_pane')
group('e4ac41','light_weighted_pressure_plate raw_gold_block')
group('554d53','iron_ore deepslate_iron_ore iron_chain cauldron smithing_table stonecutter grindstone lodestone')
group('dfb184','raw_iron_block')
group('af6851','raw_copper_block copper_ore deepslate_copper_ore')
group('42404a','polished_basalt dark_prismarine_wall cracked_deepslate_tiles chiseled_deepslate')
group('383340','cracked_polished_blackstone_bricks chiseled_polished_blackstone gilded_blackstone polished_blackstone_pressure_plate polished_blackstone_button netherite_block')
group('897c74','stone_button stone_pressure_plate lever')
group('6a6b63','chiseled_tuff chiseled_tuff_bricks')
group('e2c858','sulfur polished_sulfur chiseled_sulfur sulfur_slab sulfur_stairs polished_sulfur_slab polished_sulfur_stairs sulfur_spike')
group('b14237','cinnabar polished_cinnabar chiseled_cinnabar cinnabar_slab cinnabar_stairs polished_cinnabar_slab polished_cinnabar_stairs')
group('bd7348','resin_block resin_clump chiseled_resin_bricks')
group('292830','coal_block coal_ore deepslate_coal_ore')
group('467ebe','lapis_block lapis_ore deepslate_lapis_ore')
group('41bd83','emerald_block emerald_ore deepslate_emerald_ore')
group('a9987a','gold_ore deepslate_gold_ore nether_gold_ore nether_quartz_ore')
group('7db2bc','diamond_ore deepslate_diamond_ore')
group('d2c899','end_stone bone_block')
group('ac78aa','purpur_block purpur_pillar purpur_stairs purpur_slab chorus_plant chorus_flower')
group('8f6dd3','amethyst_cluster small_amethyst_bud medium_amethyst_bud large_amethyst_bud budding_amethyst')
group('e7f2ff','snow cobweb white_tulip lily_of_the_valley oxeye_daisy')
group('9fcaef','ice packed_ice')
group('6d9ce0','blue_ice')
group('99a077','pale_moss_block pale_moss_carpet pale_hanging_moss pale_oak_leaves')
group('5c8841','oak_leaves birch_leaves azalea_leaves azalea vine short_grass tall_grass fern large_fern grass fern bush moss_carpet lily_pad')
group('365f36','spruce_leaves dark_oak_leaves mangrove_leaves jungle_leaves bamboo cactus sugar_cane')
group('789c3c','acacia_leaves bamboo_sapling big_dripleaf big_dripleaf_stem small_dripleaf melon')
group('d95938','red_poplar_leaves red_shrub')
group('e18d37','orange_poplar_leaves')
group('e6b343','yellow_poplar_leaves')
group('fcadb9','cherry_leaves pink_petals pink_tulip cactus_flower peony spore_blossom flowering_azalea_leaves flowering_azalea')
group('6c9352','firefly_bush glow_lichen hanging_roots cave_vines cave_vines_plant carrots potatoes beetroots')
group('ba9750','short_dry_grass tall_dry_grass dead_bush leaf_litter')
group('fae299','wildflowers dandelion golden_dandelion sunflower torchflower')
group('ac76d4','lilac allium pitcher_plant')
group('f05244','red_mushroom_block red_mushroom poppy rose_bush red_tulip')
group('678cde','blue_orchid cornflower')
group('e58a31','orange_tulip pumpkin carved_pumpkin jack_o_lantern open_eyeblossom')
group('e3dbd4','closed_eyeblossom azure_bluet turtle_egg')
group('a1653b','shelf_mushroom cocoa')
group('99614b','flower_pot decorated_pot')
for(const kind of [...Object.keys(wood).map(v=>v+'_sapling'),'mangrove_propagule']){
  group('669c42',kind)
}
for(const kind of ['torchflower','oak_sapling','spruce_sapling','birch_sapling','jungle_sapling','acacia_sapling',
  'cherry_sapling','dark_oak_sapling','pale_oak_sapling','poplar_sapling','mangrove_propagule','fern','dandelion',
  'golden_dandelion','poppy','blue_orchid','allium','azure_bluet','red_tulip','orange_tulip','white_tulip','pink_tulip',
  'oxeye_daisy','cornflower','lily_of_the_valley','red_mushroom','brown_mushroom','dead_bush','cactus','bamboo',
  'crimson_fungus','warped_fungus','crimson_roots','warped_roots','azalea_bush','flowering_azalea_bush','open_eyeblossom','closed_eyeblossom'])
  colors.set('potted_'+kind,colors.get(kind)??'#94704b')
for(const [kind,swatch] of Object.entries({horn:'e7cd44',fire:'bb3431',brain:'d358a4',tube:'3755af',bubble:'8c45bf'})){
  for(const form of ['_block','','_fan','_wall_fan']){
    group(swatch,kind+'_coral'+form)
    group('887f79','dead_'+kind+'_coral'+form)
  }
}
group('64292a','netherrack chiseled_nether_bricks cracked_nether_bricks nether_brick_fence nether_wart_block nether_wart')
group('8c2c31','crimson_nylium crimson_fungus crimson_roots weeping_vines weeping_vines_plant')
group('2e897e','warped_nylium warped_fungus warped_roots warped_wart_block nether_sprouts twisting_vines twisting_vines_plant')
group('594035','ancient_debris soul_sand soul_soil')
group('373048','crying_obsidian dragon_egg')
group('b47b43','bookshelf chiseled_bookshelf crafting_table fletching_table cartography_table loom ladder scaffolding rail')
group('816643','composter target note_block')
group('f39c31','honey_block honeycomb_block')
group('8eba64','slime_block')
group('ffbc5f','lantern torch wall_torch copper_torch copper_wall_torch candle candle_cake ochre_froglight')
group('a4efea','soul_lantern soul_torch soul_wall_torch verdant_froglight')
group('f4ddf8','pearlescent_froglight end_rod')
group('153b45','sculk sculk_vein dried_kelp_block')
group('f6e8cd','cake skeleton_skull skeleton_wall_skull')
group('365333','creeper_head creeper_wall_head zombie_head zombie_wall_head')
group('3c3444','wither_skeleton_skull wither_skeleton_wall_skull dragon_head dragon_wall_head')
group('b97d6f','piglin_head piglin_wall_head')
group('886b52','straw_bed')
group('996235','barrel chest trapped_chest lectern jukebox beehive bee_nest')
group('7d776d','smoker furnace blast_furnace brewing_stand campfire soul_campfire')
group('4c4645','anvil chipped_anvil damaged_anvil')
group('c8ab55','bell')
group('b48752','redstone_lamp petrified_oak_slab')
group('759555','sweet_berry_bush pumpkin_stem melon_stem sea_pickle')
group('eae3a7','sniffer_egg')
group('453739','heavy_core')
group('8a7057','player_head player_wall_head')
group('764a78','shulker_box')
for(const [kind,color] of Object.entries(dye))group(color,kind+'_shulker_box')
for(const [name,hex] of [...colors])if(name.endsWith('_stairs'))colors.set(name.slice(0,-7)+'_wall',hex)

// Keep eligibility independent of imported color data. A measured full
// block can provide an approximate family swatch for a related detail.
const hex=bytes=>'#'+bytes.map(v=>v.toString(16).padStart(2,'0')).join('')
const measured=new Map(measurements.blocks.map(({id,side,top,bottom,noise,group})=>
  [id,{side:hex(side),top:hex(top),bottom:hex(bottom),noise,group}]))
function sample(name){
  if(measured.has(name))return {...measured.get(name),source:'measured'}
  // Preserve the oxidation stage. Our measured copper references are
  // waxed, so unwaxed blocks inherit their counterpart as a family estimate.
  const base=name.replace(/_(stairs|slab|wall)$/,'')
  const candidates=base!==name?[base,base+'s',base+'_planks',base+'_block']:[]
  if(base.includes('copper')&&!base.startsWith('waxed_'))candidates.push('waxed_'+base)
  const fence=name.replace(/_(fence|fence_gate)$/,'')
  if(fence!==name&&wood[fence])candidates.push(fence+'_planks')
  if(name.endsWith('_carpet'))candidates.push(name.slice(0,-7)+'_wool')
  for(const id of candidates){
    const family=measured.get(id)
    if(family)return {source:'family',side:family.side,top:family.top,bottom:family.bottom,group:family.group}
  }
  if(/_(log|stem)$/.test(name)){
    const kind=name.replace(/^stripped_/,'').replace(/_(log|stem)$/,'')
    if(wood[kind])return {source:'estimated',side:colors.get(name),top:'#'+wood[kind][0],bottom:'#'+wood[kind][0],group:'wood'}
  }
  return {source:'estimated',side:colors.get(name),group:materialGroup(name)}
}

// Broad material roles for profile filtering. Never upgrade an estimate to a
// measured swatch just because it has the same material family.
function materialGroup(name){
  const form=formOf(name)
  if(/glass/.test(name))return 'glass'
  if(/terracotta/.test(name))return 'terracotta'
  if(/concrete/.test(name))return 'concrete'
  if(/wool/.test(name)||['banner','bed'].includes(form)||form==='carpet'&&!/moss/.test(name))return 'wool'
  if(/copper|iron|chain|^gold_|anvil|lightning_rod|(^|_)lantern$/.test(name)&&!name.includes('sea_lantern'))return 'metal'
  if(form==='plant'||form==='leaves'||/^(grass|dirt|mud|fern|moss|sand|red_sand|gravel|clay|podzol|rooted|coarse|snow|ice|pale_moss)(_|$)/.test(name)&&!/brick/.test(name))return 'natural'
  if(Object.keys(wood).some(kind=>name.startsWith(kind+'_')||name.startsWith('stripped_'+kind+'_'))||['log','sign','fence','gate','door','trapdoor'].includes(form)&&!name.includes('nether_brick'))return 'wood'
  if(/stone|brick|tuff|slate|prismarine|quartz|andesite|diorite|granite|calcite|basalt|obsidian|sulfur|cinnabar|_ore$/.test(name))return 'stone'
  return 'other'
}

export const forms=['stairs','slab','wall','fence','gate','door','trapdoor','pane','glass','bars','chain','log',
  'leaves','plant','carpet','sign','banner','light','bed','trim','block']
export function formOf(name){
  for(const part of ['stairs','slab','wall','fence','gate','door','trapdoor','pane','glass','bars','chain','leaves','carpet','sign','banner','bed'])
    if(name===part||name.endsWith('_'+part))return part
  if(/_(log|stem|wood|hyphae)$/.test(name)&&!/(mushroom|pumpkin|melon)_stem/.test(name))return 'log'
  if(/^(pale_hanging_moss|lily_of_the_valley|azure_bluet|torchflower|blue_orchid|cornflower|pink_petals|nether_sprouts|wheat|bamboo|dead_bush|lily_pad|sea_pickle|sugar_cane|cactus|cocoa|big_dripleaf|small_dripleaf|bush|dry_grass|leaf_litter|wildflowers)$/.test(name))return 'plant'
  if(/torch|lantern|candle|glowstone|end_rod|shroomlight|froglight|light$|bulb/.test(name))return 'light'
  if(/flower|sapling|potted|grass$|vine|azalea|fern|shrub|tulip|orchid|poppy|rose|bush|petals|dandelion|daisy|lilac|mushroom$|allium|coral|roots|peony|propagule/.test(name))return 'plant'
  if(/button|pressure_plate|grate|rod|pot|statue|head|skull|shelf|frame|ladder|scaffolding/.test(name))return 'trim'
  return 'block'
}

const natural={grass_block:'#84af56',water:'#4386bf',lava:'#f47b2c',sand:'#e7d9a8',gravel:'#8c8885',
  bedrock:'#423e45',chest:'#c7863a',crafting_table:'#a76c3e',mud:'#64504d',clay:'#9aa3b0',
  ice:'#93bff7',snow:'#edf4ff',short_grass:'#6a9c49',dirt_path:'#997342'}
const direction=['north','east','south','west']
export const studioBlocks=()=>[...colors.keys()]
export function buildingDefault(data,b){
  const normal=stateOf(data,b.defaultState)
  const key=normal.key.replace('persistent=false','persistent=true').replace('waterlogged=true','waterlogged=false')
  return key===normal.key?normal:parseState(data,key)
}
const validValues=s=>s.values??(s.type==='bool'?['true','false']:Array.from({length:s.num_values},(_,i)=>String(i)))
export function properties(block){
  return Object.fromEntries(block.states.map(s=>[s.name,validValues(s).map(String)]))
}

// Decode the driver's mixed-radix state table once per distinct ID. Omitted
// properties must come from defaultState, which is not generally minStateId.
const decoded=new WeakMap()
export function stateOf(data,id){
  let map=decoded.get(data)
  if(!map)decoded.set(data,map=new Map())
  if(map.has(id))return map.get(id)
  const b=data.blocksByStateId[id]
  if(!b)return null
  let value=id-b.minStateId
  const props={}
  for(let i=b.states.length-1;i>=0;i--){
    const s=b.states[i]
    props[s.name]=String(validValues(s)[value%s.num_values])
    value=Math.floor(value/s.num_values)
  }
  const suffix=b.states.map(s=>s.name+'='+props[s.name]).join(',')
  const key=b.name+(suffix?'['+suffix+']':'')
  const swatch=sample(b.name)
  const color=swatch.side??natural[b.name]??(b.name.endsWith('leaves')?'#497941':
    b.name.endsWith('glass_pane')?'#abd4d9':'#99918a')
  const air=['air','cave_air','void_air'].includes(b.name)
  const state={id,key,name:b.name,props,color,swatch,air,allowed:colors.has(b.name)&&
    props.waterlogged!=='true'&&props.type!=='double'}
  map.set(id,state)
  return state
}
function encode(data,b,props){
  let n=0
  for(const s of b.states){
    const value=validValues(s).findIndex(v=>String(v)===props[s.name])
    requireThat(value>=0,'INVALID_BLOCK_STATE',b.name+'.'+s.name+'='+props[s.name],properties(b))
    n=n*s.num_values+value
  }
  return stateOf(data,b.minStateId+n)
}
export function parseState(data,str){
  const found=/^(?:minecraft:)?([a-z0-9_]+)(?:\[([a-z0-9_=,]+)\])?$/.exec(str)
  requireThat(found&&Object.hasOwn(data.blocksByName,found[1]),'UNKNOWN_BLOCK',str)
  const b=data.blocksByName[found[1]]
  const props={...stateOf(data,b.defaultState).props},seen=new Set()
  for(const pair of found[2]?.split(',')??[]){
    const [key,value,...extra]=pair.split('=')
    requireThat(Object.hasOwn(props,key)&&!seen.has(key)&&value&&!extra.length,'INVALID_BLOCK_STATE',str,properties(b))
    seen.add(key)
    props[key]=value
  }
  return encode(data,b,props)
}
export function orient(data,state,turns,mirror){
  if(!turns&&!mirror)return state
  const dir=value=>{
    const i=direction.indexOf(value)
    return i<0?value:direction[((mirror?-i:i)+turns+4)%4]
  }
  const props={}
  for(let [key,value] of Object.entries(state.props)){
    if(key==='axis'&&turns%2&&value!=='y')value=value==='x'?'z':'x'
    if(key==='facing'){
      value=dir(value)
      // A segment starts at the counterclockwise corner of its facing.
      // Reflection reverses the order, making the last quarter the first.
      const segments=state.props.flower_amount??state.props.segment_amount
      if(mirror&&segments)value=direction[(direction.indexOf(value)+Number(segments))%4]
    }
    if(key==='rotation')value=String(((mirror?-Number(value):Number(value))+4*turns+16)%16)
    if(mirror&&['hinge','shape','type','side_chain'].includes(key)&&/(left|right)$/.test(value))
      value=value.replace(/left|right/,v=>v==='left'?'right':'left')
    if(key==='shape'&&/north|south|east|west/.test(value)){
      const [a,b]=value.split('_').map(dir)
      const shapes=data.blocksByName[state.name].states.find(s=>s.name==='shape').values
      value=[a+'_'+b,b+'_'+a].find(shape=>shapes.includes(shape))
      if(!value)throwState(state)
    }
    if(key==='orientation')throwState(state)
    props[dir(key)]=value
  }
  return encode(data,data.blocksByName[state.name],props)
}
function throwState(state){requireThat(false,'UNSUPPORTED_ROTATION',state.key)}

// Euclidean distance in OKLab, calculated from sRGB swatches.
function lab(hex){
  const [r,g,b]=rgb(hex).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b)
  const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b)
  const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b)
  return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,
    .0259040371*l+.7827717662*m-.808675766*s]
}
const palettes={
  alpine:{wall:['calcite','white_terracotta','smooth_quartz'],frame:['spruce_log'],base:['stone_bricks','andesite','mossy_stone_bricks'],
    roof:['waxed_oxidized_cut_copper_stairs','waxed_weathered_cut_copper_stairs'],trim:['dark_oak_planks'],window:['light_blue_stained_glass']},
  desert:{wall:['sandstone','smooth_sandstone','bone_block'],frame:['stripped_jungle_log'],base:['red_sandstone','orange_terracotta'],
    roof:['smooth_red_sandstone_stairs','red_sandstone_stairs'],trim:['acacia_planks'],window:['orange_stained_glass']},
  harbor:{wall:['prismarine_bricks','prismarine','cyan_terracotta'],frame:['stripped_dark_oak_log'],base:['deepslate_bricks','tuff_bricks'],
    roof:['dark_prismarine_stairs','deepslate_tile_stairs'],trim:['spruce_planks'],window:['cyan_stained_glass']},
  grove:{wall:['birch_planks','oak_planks'],frame:['dark_oak_log'],base:['cobblestone','mossy_cobblestone'],
    roof:['spruce_stairs','dark_oak_stairs'],trim:['stripped_oak_wood'],window:['glass']}
}
export const styles=Object.keys(palettes)
export function roles(data,style){
  const kit={...palettes[style],floor:[data.blocksByName.poplar_planks?'poplar_planks':'oak_planks'],
    light:['shroomlight'],leaf:['moss_block','green_wool','green_concrete']}
  return Object.fromEntries(Object.entries(kit).map(([role,blocks])=>[role,{blocks,mode:'mix'}]))
}
export function palette(data,{style,query='',color,toColor,steps=6,shape,limit,offset=0,studioOnly=false,
  face='side',minNoise=0,maxNoise=100,measuredOnly=false}){
  const target=color&&lab(color)
  requireThat(!toColor||target,'START_COLOR_REQUIRED')
  const candidates=data.blocksArray.filter(b=>b.name.includes(query)).map(b=>{
    const s=buildingDefault(data,b)
    const form=formOf(b.name)
    const swatch=s.swatch[face]??s.swatch.side
    const distance=target&&swatch?+Math.hypot(...lab(swatch).map((v,i)=>v-target[i])).toFixed(4):undefined
    return {name:b.name,shape:form,swatch,source:s.swatch.source,noise:s.swatch.noise,studio:s.allowed,example:s.key,distance}
  }).filter(c=>(!shape||shape===c.shape)&&(!color||c.distance!==undefined)&&(!studioOnly||c.studio)&&
      (!(measuredOnly||minNoise>0||maxNoise<100)||c.noise>=minNoise&&c.noise<=maxNoise))
  if(color)candidates.sort((a,b)=>a.distance-b.distance)
  let gradient
  if(toColor){
    const end=lab(toColor)
    const choices=candidates.filter(c=>c.studio).map(c=>({...c,lab:lab(c.swatch)}))
    requireThat(choices.length,'NO_GRADIENT_MATCH')
    const blocks=Array.from({length:steps},(_,i)=>{
      const sample=target.map((v,k)=>v+(end[k]-v)*i/(steps-1))
      const distance=c=>c.lab.reduce((sum,v,k)=>sum+(v-sample[k])**2,0)
      return choices.reduce((best,c)=>distance(c)<distance(best)?c:best).name
    })
    gradient={blocks,mode:'y'}
  }
  const results=candidates.slice(offset,offset+limit).map(c=>({...c,states:properties(data.blocksByName[c.name])}))
  return {style,roles:roles(data,style),gradient,total:candidates.length,studioCount:candidates.filter(c=>c.studio).length,results,
    next:offset+results.length<candidates.length?offset+results.length:undefined}
}
