export const FALLBACK_VERSIONS=['1.21.4','1.21.1','1.20.1','1.19.4','1.18.2','1.16.5','1.12.2','1.8.9','1.7.10'];
export const DEFAULT_LITE={directory:'',version:FALLBACK_VERSIONS[0],loader:'vanilla',username:'Player',memory:2,profiles:['Player'],skin:'',templates:[]};
export function isLiteVersion(v){const m=/^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?$/.exec(typeof v==='string'?v:'');return !!m&&(Number(m[1])>1||(Number(m[1])===1&&Number(m[2])>=7));}
export function readLiteSettings(raw){
 let saved=null;try{const parsed=JSON.parse(raw||'null');if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))saved=parsed}catch{}
 const value={...DEFAULT_LITE,...(saved||{})};
 if(!isLiteVersion(value.version))value.version=DEFAULT_LITE.version;
 if(!saved||!Array.isArray(saved.profiles)||!saved.profiles.length){value.profiles=['Player'];value.username='Player';}
 if(!Array.isArray(value.templates))value.templates=[];
 return {data:value,isNew:!saved};
}
export function safeMemory(bytes){
 if(!Number.isFinite(bytes)||bytes<=0)return 2;
 const gib=bytes/(1024**3);if(gib>=7.5)return 4;if(gib>=3.5)return 2;return 1;
}
export function applyStartup(data,{directory,bytes,latest,isNew,versionTouched,memoryTouched}){
 const update={};if(!data.directory&&typeof directory==='string'&&directory)update.directory=directory;
 if(isNew&&!versionTouched&&isLiteVersion(latest))update.version=latest;
 if(isNew&&!memoryTouched&&Number.isFinite(bytes)&&bytes>0)update.memory=safeMemory(bytes);
 return {...data,...update};
}
export function needsMemoryWarning(version,memory){
 const m=/^(\d{1,3})\.(\d{1,3})(?:\.\d{1,3})?$/.exec(typeof version==='string'?version:'');
 return !!m&&(Number(m[1])>1||(Number(m[1])===1&&Number(m[2])>=18))&&Number(memory)<2;
}
