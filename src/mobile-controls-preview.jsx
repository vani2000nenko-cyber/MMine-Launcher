import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import MobileControls from './MobileControls.jsx';
import './mobile-controls-preview.css';
function Preview(){const [active,setActive]=useState({});return <main className="preview"><div className="preview-sky"/><div className="preview-ground"/><div className="preview-note"><b>MMine Mobile · управление</b><br/>Предпросмотр · игра и нативное управление ещё не подключены</div><div className="preview-state">{Object.keys(active).filter(k=>active[k]).join(' + ')||'Нажмите кнопку'}</div><MobileControls onControl={(action,down)=>setActive(p=>({...p,[action]:down}))}/></main>}
createRoot(document.getElementById('root')).render(<Preview/>);
