// Compile an offline field guide. Images are renders of the captured block
// states. ffmpeg is used only as a WebP encoder for the raw RGB framebuffer.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs'
import {work,dir,read,sha,quant} from '../mcp.mjs'
import {pack} from './atlas-data.mjs'
import {pixels as decode} from './rgb.mjs'
const [label='atlas5',previous='atlas1',game='siege3',fusion='fusion3',lens='lens1',walk='walk3',resident='lens2',pendant='jewel2',review='atlas2']=process.argv.slice(2).filter(v=>v!=='--media')
for(const v of [label,previous,game,fusion,lens,walk,resident,pendant,review])assert(/^[a-z0-9_-]+$/i.test(v))
const root=join(dir,'dist'),folder=join(work,label,'views'),cache=join(work,'webp')
mkdirSync(root,{recursive:true})
mkdirSync(cache,{recursive:true})
const file=n=>readFileSync(join(dir,'visual',n),'utf8')
function data(file,mime){
  return 'data:'+mime+';base64,'+readFileSync(file).toString('base64')
}
function plate(name,q=88){
  const rgb=join(folder,name+'.rgb')
  const src=readFileSync(rgb)
  const png=readFileSync(join(folder,name+'.png'))
  const w=png.readUInt32BE(16),h=png.readUInt32BE(20)
  assert.equal(src.length,w*h*3)
  const ready=join(cache,sha(src)+'-'+q+'.webp')
  if(!existsSync(ready)){
    const encoded=execFileSync('ffmpeg',['-v','error','-nostdin','-f','rawvideo','-pixel_format','rgb24',
      '-video_size',w+'x'+h,'-i',rgb,'-frames:v','1','-c:v','libwebp','-quality',String(q),
      '-compression_level','5','-f','image2pipe','pipe:1'],{windowsHide:true,maxBuffer:16000000})
    assert.equal(encoded.toString('ascii',8,12),'WEBP')
    writeFileSync(ready,encoded)
  }
  return data(ready,'image/webp')
}
const images=[
  ['port','Der Hafen','Vier gedrehte Fassungen desselben Tragwerks sichern gleiche Laufwege. Baumkronen, Farbbänder und Segelzeichen unterscheiden Glut, Mond, Sonne und Blatt.'],
  ['koi','Der Koi','Die geschwungene Rückenlinie, der Wechsel von breitem Rumpf zu schmaler Schwanzwurzel und durchbrochene Flossen geben jedem Fisch eine Richtung. Unter dem Ring liegen Diamanten.'],
  ['sun','Das Sonnenrad','Ein offener Säulenumgang rahmt das Smaragdbecken. Vier gedrehte Treppen führen zum oberen Ring. Im Zentrum schneiden sich goldene und oxidierte Kupferbögen.']
]
const pictures=[
  ['Die Markthalle','Die türkise Markise kennzeichnet den Kaufstand, die orange den Ausbau. Bodenstreifen führen zu den Tresen. Hinter dem Rost sitzt warmes Licht, daneben der goldene Depotblock.',null],
  ['Tor und Bett','Die hohe Öffnung hält die Lauflinie frei. Doppelstützen und Sockel gliedern die Fassade. Der helle Bettsockel ist bereits vom Startplatz aus zu sehen.','foyer'],
  ['Der Seitensteg','Das Ziel der zweiten Route liegt in der Lücke zwischen Baum, Dach und Fels. Am nächsten Hafen wiederholt sich das Tor mit anderem Wappen.','crossing'],
  ['Unter den Inseln','Einzelne Felszähne laufen unterschiedlich tief aus. Schichten aus Tuff und dunklem Gestein, feine Adern und überhängendes Grün brechen die runde Grundform.','roots'],
  ['Unter der Galerie','Die Treppe führt seitlich hinauf. Unter ihr bleibt die direkte Querung frei. Die vier Arme verwenden dieselbe Drehung, damit jede Seite denselben Zugang erhält.','ingress'],
  ['Der Blick von oben','Eine höhere Kamera trennt die Inseln besser. Dabei verschwinden Details an den steilen Flanken. Für die Orientierung ist diese Ansicht hilfreich, für den Fassadenbau braucht es andere Blickpunkte.','constellation']
].map(([title,desc,id])=>[title,desc,id&&plate(id)])
const priorities=[
  ['P0','Zustand und Bewegung verlässlich lesen','Beide Testspieler verloren beim Brückenbau nach je 21 gesetzten Blöcken die Verbindung. Das Bewegungsformat von Java 26.3 wurde falsch gelesen. Ein separater Fehler verwarf das Inventar bei leeren Ausrüstungsslots 41 und 42. Mit gezielten Decoderänderungen gelang die Achterpartie. Die Nachprüfung von Angriffen erfordert weiterhin unabhängige Serverdaten.'],
  ['P0','Bauänderungen als Revision behandeln','Beim ersten Fassadenwechsel brauchte ich sieben Spieler als Speicher für die Rücknahme. Acht neue Aufnahmen verdrängten einen noch benötigten Plan. Mit einem getrennten Prototyp konnte eine Person alle 3.051 Zellen ändern und den Wechsel umkehren. Die Prüfung umfasst den Vorzustand und das Schreibrecht auf jedem Block. Ein Serverneustart löscht diese Zuordnung.'],
  ['P0','Halt vor der Freigabe prüfen','Bei 82.088 exakt gesetzten Blöcken hatten 40 keine geeignete Stütze. Bei zwei normalen Bauaktionen mit Wolle fielen eine Blume und eine Laterne ab. Nach 44 Korrekturen blieb die Karte intakt. Auch die Baufolge zählt. Bei derselben korrigierten Karte fehlten zunächst in 11 von 27 Zwischenständen Stützen. Als ich die nötigen Stützen zuerst einplante, waren alle 27 Zwischenstände stabil. Beide Abläufe brauchten 108 Bau- und Vergleichsaufrufe.'],
  ['P1','Sichtgrenzen und Herkunft zeigen','Eine gespeicherte Szene kann einen vollständigen Kamerablick liefern. Erkennbar bleiben müssen ihr Alter, die abgedeckten Bereiche und die Trennung von Simulation, Client und Server. Eine abgebrochene Sichtlinie und ein geprüfter freier Raum sehen heute oft gleich aus.'],
  ['P1','Begehbarkeit aus der tatsächlichen Form ableiten','Der Release fand keinen Weg über eine gerade Treppe. Halbstufen und Vollblöcke funktionierten in derselben Versuchsanordnung. Der Prototyp prüft die beiden Stufen und den Freiraum des Körpers. Alle vier Treppen der Galerie wurden in beide Richtungen mit bestätigter Zielposition durchlaufen. Gewendelte und nasse Stufen bleiben offen.'],
  ['P1','Die erreichbare Blockseite bestimmen','20 Ladenmenüs öffneten sich. Nur acht angeklickte Seiten entsprachen dem Blick des Spielers. Direkt vor dem Golddepot verdeckt eine Treppenstufe die Blockmitte. Der Versuch mit gezielter Flächenauswahl verweigerte vier verdeckte Klicks. Danach erreichte er die Frontseite. Bei allen 24 Positionen stimmten Seite und Punkt mit dem Serverstrahl überein.'],
  ['P1','Gestaltung mit wiederverwendbaren Bauteilen','Der Torbogen belegt 122 von 128 Modellteilen im Rust-Release. Für eine Leuchte musste ich ihn erneut beschreiben. Die JavaScript-Version kann Kopien drehen, bezieht sich dabei aber auf die engere belegte Fläche. Mit demselben Anker sprang das Tor sechs Blöcke nach Osten und zwei nach Süden. Gute Vorlagen behalten ihren Bezugspunkt und prüfen auch die Form gedrehter Blöcke.'],
  ['P1','Geprüfte Unterschiede kompakt zurückgeben','Ein einzelner Gestaltungswechsel kostete mit vollständiger Differenzliste 77 Aufrufe und 144.445 Vergleichstoken. Dieselbe Änderung mit versioniertem Prüfwert und sieben kleinen vorbereiteten Vorlagen brauchte 35 Aufrufe, 6.805 Token und 6.075 Bytes lokaler Geometrie. Das lohnt sich bei einem bekannten Sollplan. Bei Abweichungen braucht der Agent weiterhin Details.'],
  ['P2','Weniger Protokollaufwand pro Bauaufgabe','Die kompakte Ausgabe für 300 bestätigte Brückenschritte reduzierte die Antwort von 50.772 auf 4.480 Vergleichstoken. Auf der Eingabeseite blieben 17.798 Token. Ein vorab begrenzter Weg mit Ziel, Materialbudget und Stopp bei der ersten Abweichung würde die Wiederholung der einzelnen Schritte vermeiden.'],
  ['P2','Farben im architektonischen Kontext wählen','Für 68 von 140 verwendeten Blockarten bietet die gemessene Palette einen Eintrag. Der direkte Dachverlauf wechselte fünfmal die Materialgruppe. Vorgegebene Familien können solche Sprünge reduzieren, erhöhen aber teilweise den Farbfehler. Eine Vorschau sollte Seitenflächen, Ausrichtung, Muster und bewusst gesetzte Akzente berücksichtigen.']
]
const src=pack(label,previous,game,review)
const expected=sha(readFileSync(join(work,fusion,'joined.rgb')))
const measurements=[lens,resident].map((name,i)=>{
  const {summary,log,pixels,resident:warm}=read(join(work,name,'audit.json'))
  assert.equal(!!warm,!!i)
  assert.equal(pixels,expected)
  for(const key of ['files','scene']){
    const costs=log.filter(row=>row.kind===key).map(row=>row.argT+row.bodyT)
    assert.equal(costs.length,20)
    assert(costs.every(n=>n>0),'use TICKBRIDGE_TOKENIZER for the paired samples')
    summary[key].tokens=[quant(costs,.5),quant(costs,.95)]
  }
  return summary
})
const study=read(join(work,pendant,'audit.json'))
assert(study.ok)
const tests=study.variants.map(({style,frames,targets},i)=>{
  assert.equal(style,['base','single','jewel'][i])
  const title=['Ohne Anhänger','Kleiner Diamant','Großer Kristall'][i]
  const poses=['north','near'].map(id=>{
    const f=frames.find(r=>r.id===id)
    const path=join(work,pendant,style+'-'+id+'.png')
    assert.equal(f.digest,sha(decode(path)))
    return {image:data(path,'image/png'),upper:f.upper,gem:f.gem}
  })
  return {title,count:targets??0,poses}
})
const vars={
  gems:tests.map(({title,count,poses})=>'<figure><img width="512" height="288" src="'+poses[0].image+'" alt="'+title+' am Koi aus der Ferne"><figcaption><h3>'+title+'</h3><span>'+count+' zusätzliche Blöcke</span><p></p></figcaption></figure>').join(''),
  triptych:images.map(([id,title,desc])=>'<figure><img src="'+plate(id,92)+'" alt="'+title+'"><figcaption><h3>'+title+'</h3><p>'+desc+'</p></figcaption></figure>').join('\n'),
  issues:priorities.map(([level,title,desc],i)=>'<details'+(i===0?' open':'')+'><summary><b>'+level+'</b>'+title+'</summary><p>'+desc+'</p></details>').join('\n'),
  hero:plate('hero',93),sail:plate('sail'),shop:plate('shop',91),joined:data(join(work,fusion,'joined.png'),'image/png'),
  crop:data(join(work,walk,'gate.png'),'image/png'),schem:data(join(work,label,'Asterfall-26.3.schem'),'application/octet-stream'),
  mesh:file('mesh.js'),viewer:file('viewer.js'),css:file('atlas.css'),
  interactions:file('interactions.js')+'\nstartReport('+JSON.stringify({source:src,pictures,measurements,closeups:tests.map(t=>t.poses.map(({upper,gem,image},i)=>({upper,gem,src:i?image:null})))}).replaceAll('<','\\u003c')+')'
}
if(process.argv.includes('--media')){
  const media=join(dir,'media')
  mkdirSync(media,{recursive:true})
  const save=(file,data)=>writeFileSync(join(media,file),Buffer.from(data.split(',')[1],'base64'))
  save('arena.webp',plate('hero',90))
  for(const name of ['port','koi','sun'])save(name+'.webp',plate(name,88))
  save('near.png',vars.crop)
  save('all.png',vars.joined)
  for(const [i,name] of ['base','single','jewel'].entries())
    for(const [p,pose] of ['north','near'].entries())save(name+'-'+pose+'.png',tests[i].poses[p].image)
}
const result=file('atlas.html').replace(/@@(\w+)@@/g,(_,name)=>{assert(Object.hasOwn(vars,name),name);return vars[name]})
assert(!/@@\w+@@/.test(result))
writeFileSync(join(root,'Asterfall.html'),result)
console.log('Asterfall.html',Buffer.byteLength(result),'bytes',sha(result))
