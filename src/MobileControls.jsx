import React,{useEffect,useMemo,useRef,useState} from 'react';
import {createControlState} from './mobile-control-state.mjs';
import './mobile-controls.css';

const controls=[['forward','Вперёд','up'],['left','Влево','left'],['sneak','Присесть','sneak'],['right','Вправо','right'],['back','Назад','down']];
function Icon({name}){
 if(['up','down','left','right'].includes(name))return <span className={`mc-arrow mc-arrow-${name}`}/>;
 if(name==='jump')return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3 4 15h7v10h10V15h7zM6 28h20v2H6z"/></svg>;
 if(name==='sneak')return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 4h12v8h-3v5h9v4H4v-4h9v-5h-3zM8 24h16v3H8z"/></svg>;
 if(name==='inventory')return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M11 3h10l2 5 5 2v12h-5v7H9v-7H4V10l5-2zm2 4-1 5h8l-1-5zm-5 6v6h4v7h8v-7h4v-6h-4v3h-8v-3z"/></svg>;
 if(name==='chat')return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 5h24v17H17l-6 5v-5H4zm4 4v9h16V9zm2 3h3v3h-3zm5 0h3v3h-3zm5 0h3v3h-3z"/></svg>;
 return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 6h22v4H5zm0 8h22v4H5zm0 8h22v4H5z"/></svg>;
}
/** Fullscreen control overlay. onControl(action, pressed) must be connected to the native game input. */
export default function MobileControls({onControl=()=>{}}){
 const callback=useRef(onControl);callback.current=onControl;
 const [pressed,setPressed]=useState({});
 const state=useMemo(()=>createControlState((action,down)=>{setPressed(p=>({...p,[action]:down}));callback.current(action,down)}),[]);
 const root=useRef(null);
 useEffect(()=>{const release=()=>state.releaseAll();const visibility=()=>{if(document.hidden)release()};window.addEventListener('blur',release);document.addEventListener('visibilitychange',visibility);return()=>{window.removeEventListener('blur',release);document.removeEventListener('visibilitychange',visibility);state.releaseAll()}},[state]);
 const down=(event,action)=>{event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);state.move(event.pointerId,action)};
 const move=event=>{if(!event.currentTarget.hasPointerCapture(event.pointerId))return;const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-mc-action]');state.move(event.pointerId,target&&root.current?.contains(target)?target.dataset.mcAction:null)};
 const end=event=>state.release(event.pointerId);
 const button=(action,label,icon,cls='')=><button key={action} type="button" aria-label={label} aria-pressed={!!pressed[action]} data-mc-action={action} className={`mc-control ${cls} ${pressed[action]?'is-pressed':''}`} onPointerDown={e=>down(e,action)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}><Icon name={icon}/></button>;
 return <div className="mobile-controls" ref={root} aria-label="Сенсорное управление">
   <div className="mc-menu">{button('inventory','Инвентарь','inventory')}{button('chat','Чат','chat')}{button('pause','Меню','menu')}</div>
   <div className="mc-dpad">{controls.map(([action,label,icon])=>button(action,label,icon,`mc-${action}`))}</div>
   <div className="mc-jump">{button('jump','Прыжок','jump')}</div>
 </div>;
}
