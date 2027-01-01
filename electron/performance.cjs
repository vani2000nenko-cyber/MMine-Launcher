const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {existsSync}=require('node:fs');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const {mapLimit}=require('./concurrency.cjs');
// Tuned G1GC flag set (based on the widely used Aikar Minecraft flags).
// Deliberately excludes -XX:G1HeapRegionSize: the right region size depends on
// the heap, so presets add it only for larger memory allocations.
const AIKAR_FLAGS=['-XX:+UseG1GC','-XX:+ParallelRefProcEnabled','-XX:MaxGCPauseMillis=200','-XX:+UnlockExperimentalVMOptions','-XX:+DisableExplicitGC','-XX:+UseStringDeduplication','-XX:InitiatingHeapOccupancyPercent=15','-XX:G1ReservePercent=20','-XX:G1MixedGCCountTarget=4','-XX:SurvivorRatio=32','-XX:+PerfDisableSharedMem','-XX:MaxTenuringThreshold=1'];
const GCS={g1:['-XX:+UseG1GC'],aikar:AIKAR_FLAGS,zgc:['-XX:+UseZGC'],shenandoah:['-XX:+UseShenandoahGC'],parallel:['-XX:+UseParallelGC']};
function parseArguments(value,label){
 if(value==null||value==='')return [];
 let args;try{args=JSON.parse(value)}catch{throw Error(`${label}: укажите JSON-массив строк, например ["-Dexample=true"].`)}
 if(!Array.isArray(args)||args.length>40||args.some(x=>typeof x!=='string'||!x||x.length>1000||/[\x00\r\n]/.test(x)))throw Error(`${label}: требуется до 40 непустых строк.`);
 return args;
}
function launchSettings(value={}){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Некорректные настройки Java.');
 let javaPath=value.javaPath||'java';
 if(typeof javaPath!=='string'||javaPath.length>1024||/[\x00\r\n"`$%]/.test(javaPath))throw Error('Некорректный путь Java.');
 if(process.platform==='win32'&&/javaw\.exe$/i.test(javaPath)){const consoleJava=javaPath.replace(/javaw\.exe$/i,'java.exe');if(!existsSync(consoleJava))throw Error('Рядом с javaw.exe не найден java.exe для проверки версии.');javaPath=consoleJava;}
 const gc=value.gc||'default';if(gc!=='default'&&!Object.hasOwn(GCS,gc))throw Error('Неизвестный сборщик мусора.');
 const jvmArgs=parseArguments(value.jvmArgs,'JVM-аргументы');
 if(jvmArgs.some(a=>/^-X(?:mx|ms)/i.test(a)||/^-XX:[+-]Use(?:G1|Z|Shenandoah|Parallel|Serial)GC$/i.test(a)))throw Error('Задайте память и сборщик мусора отдельными настройками, без дублирования флагов JVM.');
 const gameArgs=parseArguments(value.gameArgs,'Аргументы игры');
 if(gameArgs.some(a=>/^--(?:accessToken|uuid|username|clientId|xuid|userType|gameDir|assetsDir)$/i.test(a)))throw Error('Аргументы авторизации и путей задаются лаунчером.');
 const width=Number(value.width||854),height=Number(value.height||480);
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<320||width>7680||height<240||height>4320)throw Error('Размер окна должен быть от 320×240 до 7680×4320.');
 const afterLaunch=value.afterLaunch||'open';if(!['open','minimize','close'].includes(afterLaunch))throw Error('Некорректное действие после запуска.');
 return {afterLaunch,javaPath,gc,jvmArgs:[...(GCS[gc]||[]),...jvmArgs],gameArgs,width,height,fullscreen:value.fullscreen===true};
}
async function discoverJava(){
 const candidates=new Set(['java']);if(process.env.JAVA_HOME)candidates.add(path.join(process.env.JAVA_HOME,'bin',process.platform==='win32'?'java.exe':'java'));
 for(const p of (process.env.PATH||'').split(path.delimiter))if(p)candidates.add(path.join(p,process.platform==='win32'?'java.exe':'java'));
 if(process.platform==='win32')for(const base of [process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean))for(const vendor of ['Java','Eclipse Adoptium','Microsoft','Zulu']){try{for(const name of await fs.readdir(path.join(base,vendor)))candidates.add(path.join(base,vendor,name,'bin','java.exe'))}catch{}}
 const probed=await mapLimit([...candidates].slice(0,100),8,async candidate=>{
  try{
   const real=candidate==='java'?'java':await fs.realpath(candidate);
   const r=await exec(candidate,['-version'],{timeout:3500,windowsHide:true});
   const text=(r.stderr||'')+' '+(r.stdout||'');
   const match=/version\s+"(?:1\.)?(\d+)/i.exec(text);
   return match?{path:candidate,real,major:Number(match[1]),label:text.trim().split('\n')[0].slice(0,150)}:null;
  }catch{return null;}
 });
 const found=[],seen=new Set();
 for(const item of probed){if(!item||seen.has(item.real))continue;seen.add(item.real);const {real,...entry}=item;found.push(entry);}
 return {totalMemory:Math.floor(os.totalmem()/1024**3),java:found};
}
const javaProbeCache=new Map();
async function probeJava(javaPath){
 const key=typeof javaPath==='string'&&javaPath?javaPath:'java';
 const hit=javaProbeCache.get(key);
 if(hit&&Date.now()-hit.at<300000)return hit.major;
 let major=null;
 try{const r=await exec(key,['-version'],{timeout:10000,windowsHide:true});const m=/version\s+"(?:1\.)?(\d+)/i.exec((r.stderr||'')+' '+(r.stdout||''));if(m)major=Number(m[1]);}catch{}
 if(major!==null)javaProbeCache.set(key,{at:Date.now(),major});
 return major;
}
module.exports={launchSettings,discoverJava,parseArguments,probeJava,AIKAR_FLAGS};
