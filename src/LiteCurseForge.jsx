import React, {useEffect, useState} from 'react';
const KINDS = [['mods', 'Моды'], ['modpacks', 'Сборки модов'], ['resourcepacks', 'Ресурспаки'], ['worlds', 'Миры'], ['shaders', 'Шейдеры']];
const RELEASE_LABELS = {1: 'Релиз', 2: 'Бета', 3: 'Альфа'};
export default function LiteCurseForge({api, data, onError}) {
  const [status, setStatus] = useState(null);
  const [keyInput, setKeyInput] = useState('');
  const [kind, setKind] = useState('mods');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [filesByMod, setFilesByMod] = useState({});
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState('');
  const [text, setText] = useState('');
  useEffect(() => {
    if (!api?.curseforgeStatus) { setStatus({configured: false, encrypted: false}); return; }
    api.curseforgeStatus().then(setStatus).catch(() => setStatus({configured: false, encrypted: false}));
  }, [api]);
  const loaderKind = kind === 'mods' || kind === 'modpacks';
  const search = async () => {
    if (!api?.curseforgeSearch) return onError('CurseForge доступен в настольной Lite-версии.');
    if (!status?.configured) return onError('Сначала укажите API-ключ CurseForge.');
    try {
      const result = await api.curseforgeSearch({kind, query, loader: loaderKind ? data.loader : '', gameVersion: data.version, page: 0, pageSize: 20});
      setResults(result.items); setOpenId(null);
      setText(result.items.length ? '' : 'Ничего не найдено. Попробуйте другой запрос.');
    } catch (e) { onError(e.message); }
  };
  const saveKey = async () => {
    if (!api?.curseforgeSaveKey) return onError('Сохранение ключа доступно в настольной Lite-версии.');
    try { setStatus(await api.curseforgeSaveKey(keyInput)); setKeyInput(''); setText('API-ключ CurseForge сохранён.'); }
    catch (e) { onError(e.message); }
  };
  const clearKey = async () => {
    if (!api?.curseforgeClearKey) return;
    try { setStatus(await api.curseforgeClearKey()); setText('API-ключ CurseForge удалён.'); }
    catch (e) { onError(e.message); }
  };
  const toggleFiles = async mod => {
    if (openId === mod.id) { setOpenId(null); return; }
    if (!api?.curseforgeFiles) return onError('Список файлов доступен в настольной Lite-версии.');
    try {
      if (!filesByMod[mod.id]) { const result = await api.curseforgeFiles(mod.id); setFilesByMod(s => ({...s, [mod.id]: result.files})); }
      setOpenId(mod.id);
    } catch (e) { onError(e.message); }
  };
  const install = async (mod, file) => {
    if (!api?.curseforgeInstall) return onError('Установка доступна в настольной Lite-версии.');
    if (!data.directory) return onError('Сначала выберите папку игры в настройках выше.');
    if (loaderKind && data.loader === 'vanilla') return onError('Для этого типа контента выберите загрузчик Fabric, Forge или NeoForge на вкладке «Играть».');
    try {
      setBusy(`${mod.id}:${file.id}`);
      const result = await api.curseforgeInstall({directory: data.directory, loader: data.loader, version: data.version, username: data.username, memory: data.memory}, {kind, modId: mod.id, fileId: file.id, name: file.displayName || file.fileName || mod.name});
      if (!result || result.cancelled) return setText('Установка отменена.');
      if (result.needsBrowser) return onError(`Автор запретил прямую загрузку «${result.name}». Откройте страницу вручную: ${result.url}`);
      if (kind === 'modpacks') setText(`Сборка «${result.name}»: модов ${result.modsInstalled}, пропущено ${result.modsSkipped}, файлов overrides ${result.overridesCopied}.`);
      else if (kind === 'worlds') setText(`Мир «${result.world}» установлен в папку saves этой сборки.`);
      else setText(`Установлено: ${result.fileName}${result.already ? ' (файл уже был в сборке)' : ''}${result.warning ? ' · ' + result.warning : ''}`);
    } catch (e) { onError(e.message); }
    finally { setBusy(''); }
  };
  return <div className="panel"><h2>CurseForge</h2>
    <p className="hint">Моды, сборки модов, ресурспаки, миры и шейдеры с CurseForge. Нужен бесплатный API-ключ из консоли CurseForge for Studios; ключ хранится в зашифрованном виде и передаётся только api.curseforge.com.</p>
    {status?.configured ? <div className="actions"><span className="hint">Ключ настроен{status.encrypted ? ' · зашифровано' : ' · только в памяти'}.</span><button onClick={clearKey}>Удалить ключ</button></div>
      : <div className="path-row"><input type="password" autoComplete="off" placeholder="API-ключ CurseForge" value={keyInput} onChange={e => setKeyInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && saveKey()}/><button onClick={saveKey}>Сохранить</button></div>}
    <div className="fields">
      <label>ТИП КОНТЕНТА<select value={kind} onChange={e => { setKind(e.target.value); setResults([]); setOpenId(null); }}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label>ПОИСК<input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && search()} placeholder="Название на CurseForge"/></label>
    </div>
    <div className="actions"><button onClick={search}>Найти</button></div>
    <p className="hint">Установка в сборку {data.loader} · Minecraft {data.version}: фильтр загрузчика и версия берутся из настроек запуска. Если автор запретил загрузку через API, дадим ссылку на страницу проекта.</p>
    {text && <p className="hint">{text}</p>}
    <div className="template-list">{results.map(mod => <div key={mod.id}>
      <div className="template-row"><div><b>{mod.name}</b><small>{mod.authors.join(', ')}{mod.summary ? ' · ' + mod.summary.slice(0, 90) : ''}</small></div><button onClick={() => toggleFiles(mod)}>{openId === mod.id ? 'Скрыть' : 'Файлы'}</button></div>
      {openId === mod.id && <div>{(filesByMod[mod.id] || []).length === 0 && <p className="hint">Файлы не найдены.</p>}{(filesByMod[mod.id] || []).map(file => <div className="template-row" key={file.id}><div><b>{file.displayName || file.fileName}</b><small>{[...file.gameVersions.slice(0, 5), RELEASE_LABELS[file.releaseType] || ''].filter(Boolean).join(' · ')}{file.size ? ' · ' + (file.size / 1048576).toFixed(1) + ' МБ' : ''}</small></div><button disabled={!!busy} onClick={() => install(mod, file)}>{busy === `${mod.id}:${file.id}` ? '…' : 'Установить'}</button></div>)}</div>}
    </div>)}</div>
  </div>;
}
