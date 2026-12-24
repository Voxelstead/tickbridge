// Out-of-process counters. No code injected into either benchmark arm.
import { execFileSync,spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

export function sampler(){
  if(process.platform==='linux'){
    const hz=Number(execFileSync('getconf',['CLK_TCK']))
    return {read:async pid=>{
      const fields=readFileSync('/proc/'+pid+'/stat','utf8').split(') ')[1].split(' ')
      const rss=Number(readFileSync('/proc/'+pid+'/status','utf8').match(/^VmRSS:\s*(\d+)/m)[1])*1024
      return {rss,cpuMs:1000*(Number(fields[11])+Number(fields[12]))/hz}
    },close(){}}
  }
  if(process.platform!=='win32')return {read:async()=>null,close(){}}
  const code='while($null -ne ($line=[Console]::ReadLine())){$p=Get-Process -Id ([int]$line) -ErrorAction Stop; [Console]::WriteLine(("{0} {1}" -f $p.WorkingSet64,$p.TotalProcessorTime.Ticks))}'
  const proc=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  const iter=createInterface({input:proc.stdout})[Symbol.asyncIterator]()
  return {read:async pid=>{
    proc.stdin.write(String(pid)+'\n')
    const {value}=await iter.next()
    const [rss,ticks]=value.split(' ').map(Number)
    if(!Number.isFinite(ticks)||rss<=0)throw Error('Missing process metrics')
    return {rss,cpuMs:ticks/10000}
  },close(){proc.stdin.end()}}
}
