export function presetOptions(id,target,total){
 const memory=Number.isFinite(total)&&total>=3?Math.max(1,Math.min(target,total-2)):2;
 if(id==='weak')return {memory,gc:'g1',jvmArgs:JSON.stringify(['-XX:+ParallelRefProcEnabled','-XX:+DisableExplicitGC'])};
 if(id==='balanced')return {memory,gc:'aikar',jvmArgs:'[]'};
 if(id==='fps')return {memory,gc:'aikar',jvmArgs:JSON.stringify(['-XX:MaxGCPauseMillis=100',...(memory>=6?['-XX:G1HeapRegionSize=32M']:[])])};
 if(id==='ultra')return {memory,gc:'aikar',jvmArgs:JSON.stringify(['-XX:MaxGCPauseMillis=50',...(memory>=6?['-XX:G1HeapRegionSize=32M','-XX:G1MixedGCCountTarget=2']:[])])};
 return {memory,gc:'g1',jvmArgs:'[]'};
}
export function suggestJava(version){
 const p=String(version||'').split('.').map(Number);if(!p.every(Number.isFinite)||p.length<2)return 'Версию Java уточните в метаданных игры.';
 if(p[0]>=26)return 'Ориентир: Java 25 или новее. Точное требование проверьте в метаданных выбранного релиза.';
 if(p[0]===1&&p[1]>=20&&(p[1]>20||(p[2]||0)>=5))return 'Ориентир: Java 21 или новее; требование зависит от релиза.';
 if(p[0]===1&&p[1]>=18)return 'Ориентир: Java 17 или новее; требование зависит от релиза.';
 if(p[0]===1&&p[1]===17)return 'Ориентир: Java 16 или новее; проверьте совместимость модов.';
 return 'Ориентир для старых релизов: Java 8; проверьте требования версии и модов.';
}
