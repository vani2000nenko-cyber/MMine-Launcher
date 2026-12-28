import React,{useEffect,useState} from 'react';
export default function ServerStatus({api,address}){
 const [info,setInfo]=useState(null);
 useEffect(()=>{if(!api||!address)return;let active=true;const update=()=>api.serverStatus(address).then(x=>{if(active)setInfo(x)}).catch(()=>{if(active)setInfo({online:false})});update();const timer=setInterval(update,60000);return ()=>{active=false;clearInterval(timer)}},[api,address]);
 if(!address)return null;if(!api)return <span>Статус доступен в приложении</span>;return <span>{!info?'Проверка сервера…':info.online?`Онлайн · ${info.players??'?'} / ${info.max??'?'} · ${info.latency} мс`:'Нет ответа / офлайн'}</span>;
}
