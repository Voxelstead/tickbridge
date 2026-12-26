function startReport({source,pictures,measurements:seriesByInput,closeups}){
  const $=id=>document.getElementById(id)
  const de=(n,f=0)=>n.toLocaleString('de-DE',{minimumFractionDigits:f,maximumFractionDigits:f})
  const original=$('photo').src
  const compare=()=>{
    const p=$('split').value
    $('reveal').style.setProperty('--pct',p+'%')
    $('split').setAttribute('aria-valuetext',p+' Prozent Nahbereich')
    for(const b of document.querySelectorAll('[data-percent]'))b.setAttribute('aria-pressed',String(b.dataset.percent===p))
  }
  $('split').addEventListener('input',compare)
  for(const b of document.querySelectorAll('[data-percent]'))b.onclick=()=>{$('split').value=b.dataset.percent;compare()}
  compare()
  function update(){
    const warm=$('supply').value==='1'
    const measurements=seriesByInput[+warm]
    const labels=[
      ['calls','',1,0,warm?
        'Median für die 14 relevanten, bereits geladenen Dateien. Zum Vergleich liest die Kamera bei jedem Aufruf die gesamte Karte neu.':
        'Median für das Laden aller 37 belegten Kacheln und das Zeichnen von je einem Bild. Die Einzelansicht lädt die geprüfte Gesamtdatei.'],
      ['elapsed',' ms',1000,1,'Median inklusive lokaler Dekodierung und Bildmontage. 95. Perzentil für Kacheln und Gesamtdatei '+
        de(measurements.files.elapsed[1]/1000,1)+' bzw. '+de(measurements.scene.elapsed[1]/1000,1)+' ms.'],
      ['tokens','',1,0,'Median der summierten Token pro Bild mit o200k_base. Eine strukturierte Ergebniskopie, ohne Textduplikat, Bilddaten und JSON-RPC-Rahmen.'],
      ['media',' KB',1000,1,'Median der komprimierten PNG-Bytes vor der Base64-Kodierung. Ein Kilobyte entspricht 1.000 Bytes.']
    ]
    const [key,unit,divisor,f,note]=labels.find(([k])=>k===$('metric').value)
    const series=[measurements.files,measurements.scene].map(row=>row[key==='media'?'mediaB':key][0])
    $('measureNote').textContent=note
    const bars=$('bars');bars.replaceChildren()
    const max=Math.max(...series)
    for(const [i,n] of series.entries()){
      const line=document.createElement('div')
      line.className='labels'
      const name=document.createElement('span'),value=document.createElement('b')
      name.textContent=[warm?'14 geladene Kacheln':'37 Kacheln','Eine Gesamtdatei'][i]
      value.textContent=de(n/divisor,f)+unit
      line.append(name,value)
      const track=document.createElement('div'),mark=document.createElement('div')
      track.className='track';mark.style.width=n/max*100+'%'
      track.append(mark)
      bars.append(line,track)
    }
  }
  $('metric').onchange=update
  $('supply').onchange=update
  update()
  const variants=[...document.querySelectorAll('#variants figure')]
  const lateral=variants.map(figure=>figure.querySelector('img').src)
  const controls=document.querySelectorAll('[data-pose]')
  function pose(i){
    for(const [j,figure] of variants.entries()){
      const {src,gem,upper}=closeups[j][i]
      const img=figure.querySelector('img')
      img.src=src||lateral[j]
      img.alt=figure.querySelector('h3').textContent+' am Koi '+(i?'aus der Nähe':'vom Seitensteg')
      figure.querySelector('p').textContent='Anhänger '+de(gem)+' px · Oberer Bereich '+de(upper)+' px'
    }
    for(const b of controls)b.setAttribute('aria-pressed',String(+b.dataset.pose===i))
  }
  for(const b of controls)b.onclick=()=>pose(+b.dataset.pose)
  pose(0)
  const list=$('galleryList')
  let current=0
  function picture(i){
    current=(i+pictures.length)%pictures.length
    const [title,desc,src]=pictures[current]
    $('frameNr').textContent='Detail '+String(current+1).padStart(2,'0')+' / '+String(pictures.length).padStart(2,'0')
    $('frameTitle').textContent=title
    $('frameDesc').textContent=desc
    $('photo').src=src||original
    $('photo').alt=title+'. '+desc
    for(const [j,b] of [...list.children].entries())b.setAttribute('aria-pressed',String(current===j))
  }
  for(const [i,[title]] of pictures.entries()){
    const b=document.createElement('button')
    b.textContent=String(i+1).padStart(2,'0')
    b.setAttribute('aria-label',title)
    b.onclick=()=>picture(i)
    list.append(b)
  }
  $('prev').onclick=()=>picture(current-1)
  $('next').onclick=()=>picture(current+1)
  function show(image){
    $('largeImage').src=image.src
    $('largeImage').alt=image.alt
    $('largeText').textContent=image.alt
    $('large').showModal()
  }
  $('expand').onclick=()=>show($('photo'))
  for(const img of document.querySelectorAll('.triptych img,.cover img,#photo')){
    img.addEventListener('click',()=>show(img))
    img.style.cursor='zoom-in'
  }
  $('close').onclick=()=>$('large').close()
  $('large').addEventListener('click',e=>{if(e.target===$('large'))$('large').close()})
  picture(0)
  $('routes').onclick=()=>{
    $('reset').click()
    $('two').click()
    $('style').value=2
    $('style').dispatchEvent(new Event('change'))
    document.querySelector('[data-layer="96"]').click()
    $('karte').scrollIntoView()
  }
  mountAtlas(source)
}
