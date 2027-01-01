import React, {useEffect, useState} from 'react';
import {Gauge, Server, Download, Activity, Trash2, Info, Check, X} from 'lucide-react';
const PACK_ICONS = {optimization: Gauge, server: Server};
export default function OptiPacks({api, data, onNotice}) {
  const [packs, setPacks] = useState([]);
  const [busy, setBusy] = useState('');
  const [progressText, setProgressText] = useState('');
  const [results, setResults] = useState(null);
  const [statusByPack, setStatusByPack] = useState({});
  const loader = data.loader;
  useEffect(() => {
    setResults(null); setStatusByPack({});
    if (api?.optipackList) api.optipackList(loader).then(setPacks).catch(() => setPacks([]));
    else setPacks([]);
  }, [api, loader]);
  useEffect(() => {
    if (!api?.onProgress) return;
    return api.onProgress(setProgressText);
  }, [api]);
  const options = {directory: data.directory, loader: data.loader, version: data.version};
  const install = async packId => {
    if (!api?.optipackInstall) return onNotice('Установка пакетов доступна в настольном приложении.');
    if (!data.directory) return onNotice('Сначала выберите папку игры в настройках.');
    try {
      setBusy(packId); setResults(null);
      const summary = await api.optipackInstall(options, packId);
      if (summary.cancelled) return;
      setResults(summary);
      onNotice(`Пакет: установлено модов ${summary.installed}, пропущено ${summary.skipped}.`);
    } catch (e) { onNotice(e.message); }
    finally { setBusy(''); }
  };
  const checkStatus = async packId => {
    if (!api?.optipackStatus) return onNotice('Проверка доступна в настольном приложении.');
    if (!data.directory) return onNotice('Сначала выберите папку игры в настройках.');
    try { const status = await api.optipackStatus(options, packId); setStatusByPack(s => ({...s, [packId]: status})); }
    catch (e) { onNotice(e.message); }
  };
  const remove = async packId => {
    if (!api?.optipackRemove) return onNotice('Удаление доступно в настольном приложении.');
    if (!data.directory) return onNotice('Сначала выберите папку игры в настройках.');
    try {
      setBusy('remove-' + packId);
      const removed = await api.optipackRemove(options, packId);
      if (removed.cancelled) return;
      setStatusByPack(s => ({...s, [packId]: {packId, entries: []}}));
      onNotice(`Удалено файлов пакета: ${removed.removed.length}.`);
    } catch (e) { onNotice(e.message); }
    finally { setBusy(''); }
  };
  return <div>
    <div className="page-title">
      <div className="eyebrow muted">ГОТОВЫЕ СБОРКИ МОДОВ</div>
      <h1>Оптимизация <em>и сервер</em></h1>
      <p>Проверенные пакеты модов для выбранного загрузчика. Файлы скачиваются с Modrinth и проверяются по SHA-512.</p>
    </div>
    {!data.directory && <div className="info-box"><Info size={19}/><div><b>Выберите папку игры</b><p>Пакеты устанавливаются в папку текущей сборки в настройках лаунчера.</p></div></div>}
    {packs.length === 0 && <div className="info-box"><Info size={19}/><div><b>Нужен загрузчик модов</b><p>Для Vanilla пакеты недоступны: выберите Fabric, Forge или NeoForge на главной странице. Для Vanilla используйте пресет оптимизации JVM в настройках.</p></div></div>}
    <div className="settings-grid">
      {packs.map(pack => {
        const Icon = PACK_ICONS[pack.id] || Gauge;
        const status = statusByPack[pack.id];
        return <div className="settings-card pack-card" key={pack.id}>
          <div className="settings-heading">
            <div className="card-icon green"><Icon size={20}/></div>
            <div><h3>{pack.title}</h3><p>{loader} · Minecraft {data.version}</p></div>
          </div>
          <ul className="pack-mods">
            {pack.mods.map(mod => <li key={mod.key}><b>{mod.name}</b><span>{mod.note}</span></li>)}
          </ul>
          {pack.id === 'server' && <p className="hint">Как использовать: установите пак на компьютере хоста, откройте мир и нажмите «Открыть в LAN» — e4mc покажет публичный адрес в чате. Друзья заходят через «Прямое подключение». OfflineLAN разрешает вход офлайн-профилям: делитесь адресом только с теми, кому доверяете.</p>}
          <div className="template-actions">
            <button className="secondary" disabled={!api || !data.directory || !!busy} onClick={() => install(pack.id)}><Download size={15}/> {busy === pack.id ? 'Установка…' : 'Установить'}</button>
            <button className="secondary" disabled={!api || !data.directory} onClick={() => checkStatus(pack.id)}><Activity size={15}/> Состояние</button>
            <button className="secondary" disabled={!api || !data.directory || !!busy} onClick={() => remove(pack.id)}><Trash2 size={15}/> Удалить пак</button>
          </div>
          {status && <div className="pack-status">
            {status.entries.length === 0 ? <p className="hint">Пакет ещё не устанавливался в эту сборку.</p>
              : status.entries.map(entry => <p key={entry.key}>{entry.present ? <Check size={13}/> : <X size={13}/>} <b>{entry.name}</b> — {entry.present ? 'установлен' : 'файлы не найдены'}</p>)}
          </div>}
        </div>;
      })}
    </div>
    {busy && progressText && <div className="progress">{progressText}</div>}
    {results && <div className="info-box pack-results"><div>
      <b>Итоги установки ({results.loader} {results.version})</b>
      {results.results.map(r => <p key={r.key}>{r.status === 'skipped' ? <X size={13}/> : <Check size={13}/>} {r.name} — {r.status === 'skipped' ? `пропущен: ${r.detail}` : r.detail}</p>)}
    </div></div>}
  </div>;
}
