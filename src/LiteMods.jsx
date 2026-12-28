import React,{useEffect,useState} from 'react';
export default function LiteMods({api,options,close,onError}){
 const [items,setItems]=useState([]),[busy,setBusy]=useState(false);
 const refresh=async()=>{try{setItems(await api.listMods(options))}catch(e){onError(e.message)}};
 useEffect(()=>{refresh();return api.onFileImported?.(()=>refresh())},[]);
 const action=async(fn,name)=>{setBusy(true);try{await fn(options,name);await refresh()}catch(e){onError(e.message)}finally{setBusy(false)}};
 return <div className="lite-overlay"><div className="lite-dialog"><div className="heading"><h2>Локальные моды</h2><button onClick={close}>Закрыть</button></div><p className="hint">Только файлы этой сборки. Отключение меняет расширение на .jar.disabled.</p><div className="mod-list">{items.length===0?<p className="hint">Модов пока нет.</p>:items.map(m=><div className="mod-item" key={m.name}><span>{m.name}</span><button disabled={busy} onClick={()=>action(api.toggleMod,m.name)}>{m.enabled?'Отключить':'Включить'}</button><button disabled={busy} onClick={()=>action(api.deleteMod,m.name)}>Удалить</button></div>)}</div></div></div>;
}
