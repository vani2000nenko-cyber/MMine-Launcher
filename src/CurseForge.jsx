import React, {useEffect, useState} from 'react';
import {Search, Download, ExternalLink, KeyRound, Package, Info, Check, X} from 'lucide-react';
const KINDS = [['mods', 'Моды'], ['modpacks', 'Сборки модов'], ['resourcepacks', 'Ресурспаки'], ['worlds', 'Миры'], ['shaders', 'Шейдеры']];
const RELEASE_LABELS = {1: 'Релиз', 2: 'Бета', 3: 'Альфа'};
const fmtSize = size => size > 0 ? (size / 1048576).toFixed(1) + ' МБ' : '—';
export default function CurseForge({api, data, onNotice, onOpenBrowser}) {
  const [status, setStatus] = useState(null);
  const [keyInput, setKeyInput] = useState('');
  const [kind, setKind] = useState('mods');
  const [query, setQuery] = useState('');
  const [filterLoader, setFilterLoader] = useState(['forge', 'fabric', 'neoforge', 'quilt'].includes(data.loader) ? data.loader : '');
  const [useVersion, setUseVersion] = useState(true);
  const [versionText, setVersionText] = useState(data.version);
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [filesByMod, setFilesByMod] = useState({});
  const [openModId, setOpenModId] = useState(null);
  const [busy, setBusy] = useState('');
  const [progressText, setProgressText] = useState('');
  useEffect(() => { setVersionText(data.version); }, [data.version]);
  useEffect(() => {
    if (!api?.curseforgeStatus) { setStatus({configured: false, encrypted: false}); return; }
    api.curseforgeStatus().then(setStatus).catch(() => setStatus({configured: false, encrypted: false}));
  }, [api]);
  useEffect(() => {
    if (!api?.onProgress) return;
    return api.onProgress(setProgressText);
  }, [api]);
  const saveKey = async () => {
    if (!api?.curseforgeSaveKey) return onNotice('Сохранение ключа доступно в настольном приложении.');
    try {
      const next = await api.curseforgeSaveKey(keyInput);
      setStatus(next); setKeyInput('');
      onNotice(next.encrypted ? 'API-ключ CurseForge сохранён в зашифрованном виде.' : 'API-ключ CurseForge сохранён только в памяти до перезапуска лаунчера.');
    } catch (e) { onNotice(e.message); }
  };
  const clearKey = async () => {
    if (!api?.curseforgeClearKey) return;
    try { setStatus(await api.curseforgeClearKey()); onNotice('API-ключ CurseForge удалён.'); }
    catch (e) { onNotice(e.message); }
  };
  const doSearch = async (targetPage = 0) => {
    if (!api?.curseforgeSearch) return onNotice('Поиск CurseForge доступен в настольном приложении.');
    if (!status?.configured) return onNotice('Сначала укажите API-ключ CurseForge выше.');
    try {
      setLoading(true);
      const isLoaderKind = kind === 'mods' || kind === 'modpacks';
      const result = await api.curseforgeSearch({kind, query, loader: isLoaderKind ? filterLoader : '', gameVersion: useVersion ? versionText : '', page: targetPage, pageSize: 12});
      setResults(result.items); setTotal(result.total); setPage(targetPage); setSearched(true);
      if (isLoaderKind && filterLoader && !result.loaderApplied) onNotice('Фильтр загрузчика применяется только вместе с точной версией игры.');
    } catch (e) { onNotice(e.message); }
    finally { setLoading(false); }
  };
  const toggleFiles = async mod => {
    if (openModId === mod.id) { setOpenModId(null); return; }
    if (!api?.curseforgeFiles) return onNotice('Список файлов доступен в настольном приложении.');
    try {
      if (!filesByMod[mod.id]) {
        const result = await api.curseforgeFiles(mod.id);
        setFilesByMod(s => ({...s, [mod.id]: result.files}));
      }
      setOpenModId(mod.id);
    } catch (e) { onNotice(e.message); }
  };
  const install = async (mod, file) => {
    if (!api?.curseforgeInstall) return onNotice('Установка доступна в настольном приложении.');
    if (!data.directory) return onNotice('Сначала выберите папку игры в настройках.');
    if ((kind === 'mods' || kind === 'modpacks') && data.loader === 'vanilla') return onNotice('Для этого типа контента выберите загрузчик Fabric, Forge или NeoForge на главной странице.');
    try {
      setBusy(`${mod.id}:${file.id}`);
      const result = await api.curseforgeInstall(
        {directory: data.directory, loader: data.loader, version: data.version},
        {kind, modId: mod.id, fileId: file.id, name: file.displayName || file.fileName || mod.name}
      );
      if (!result || result.cancelled) return onNotice('Установка отменена.');
      if (result.needsBrowser) {
        onNotice(`Автор запретил прямую загрузку «${result.name}». Открываю страницу проекта — скачайте файл там и импортируйте вручную.`);
        if (result.url) onOpenBrowser?.(result.url);
        return;
      }
      if (kind === 'modpacks') onNotice(`Сборка «${result.name}» установлена: модов ${result.modsInstalled}, пропущено ${result.modsSkipped}, файлов overrides ${result.overridesCopied}.${result.skippedDetails?.length ? ' Пропуски: ' + result.skippedDetails.map(s => s.detail).join('; ') : ''}`);
      else if (kind === 'worlds') onNotice(`Мир «${result.world}» установлен в папку saves этой сборки.`);
      else onNotice(`Установлено: ${result.fileName}${result.already ? ' (файл уже был в сборке)' : ''}${result.warning ? ' · ' + result.warning : ''}`);
    } catch (e) { onNotice(e.message); }
    finally { setBusy(''); }
  };
  const loaderKind = kind === 'mods' || kind === 'modpacks';
  return <div>
    <div className="page-title">
      <div className="eyebrow muted">CURSEFORGE CORE API · MINECRAFT 432</div>
      <h1>Контент <em>CurseForge</em></h1>
      <p>Моды, сборки модов, ресурспаки, миры и шейдеры. Для работы нужен бесплатный API-ключ CurseForge for Studios.</p>
    </div>
    {!api && <div className="info-box"><Info size={19}/><div><b>Доступно в настольном приложении</b><p>В веб-предпросмотре поиск и установка CurseForge недоступны.</p></div></div>}
    <div className="settings-card" style={{marginBottom: 16}}>
      <div className="settings-heading"><div className="card-icon orange"><KeyRound size={20}/></div><div><h3>API-ключ CurseForge</h3><p>Получите ключ в консоли CurseForge for Studios (одобрение может занять время) и вставьте его сюда.</p></div></div>
      {status?.configured ? <div className="template-actions">
        <span className="hint" style={{margin: 0}}><Check size={13}/> Ключ настроен{status.encrypted ? ' · хранится в зашифрованном виде' : ' · хранится только в памяти до перезапуска'}.</span>
        <button className="secondary" onClick={clearKey}>Удалить ключ</button>
        <button className="secondary" onClick={() => onOpenBrowser?.('https://console.curseforge.com/')}>Открыть консоль CurseForge <ExternalLink size={13}/></button>
      </div> : <div className="path-row">
        <input type="password" autoComplete="off" placeholder="Вставьте API-ключ CurseForge" value={keyInput} onChange={e => setKeyInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && saveKey()}/>
        <button className="secondary" disabled={!api || !keyInput.trim()} onClick={saveKey}>Сохранить</button>
        <button className="secondary" onClick={() => onOpenBrowser?.('https://console.curseforge.com/')}>Получить ключ <ExternalLink size={13}/></button>
      </div>}
      <p className="hint">Ключ передаётся только в заголовке x-api-key запросам api.curseforge.com и не отправляется провайдеру ИИ-помощника. Если автор запретил загрузку через API, откроется страница проекта во встроенном браузере.</p>
    </div>
    {!data.directory && <div className="info-box"><Info size={19}/><div><b>Выберите папку игры</b><p>Контент устанавливается в текущую сборку (загрузчик и версия на главной странице).</p></div></div>}
    <div className="template-actions" style={{marginBottom: 12}}>
      {KINDS.map(([id, label]) => <button key={id} className={kind === id ? 'primary compact' : 'secondary'} onClick={() => { setKind(id); setSearched(false); setResults([]); setOpenModId(null); }}>{label}</button>)}
    </div>
    <div className="searchbar"><Search size={19}/><input placeholder="Поиск по CurseForge…" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && doSearch(0)}/><button disabled={loading || !status?.configured} onClick={() => doSearch(0)}>{loading ? 'Поиск…' : 'Найти'}</button></div>
    <div className="template-fields" style={{marginTop: 12}}>
      {loaderKind && <label>ЗАГРУЗЧИК<select value={filterLoader} onChange={e => setFilterLoader(e.target.value)}><option value="">Любой</option><option value="forge">Forge</option><option value="fabric">Fabric</option><option value="neoforge">NeoForge</option><option value="quilt">Quilt</option></select></label>}
      <label style={{alignSelf: 'end'}}><input type="checkbox" checked={useVersion} onChange={e => setUseVersion(e.target.checked)}/> Точная версия игры</label>
      <label>ВЕРСИЯ MINECRAFT<input value={versionText} disabled={!useVersion} onChange={e => setVersionText(e.target.value)} placeholder="1.21.1"/></label>
    </div>
    <p className="hint">Текущая сборка для установки: {data.loader} · Minecraft {data.version}. Для модов и сборок фильтр загрузчика работает вместе с точной версией игры.</p>
    {busy && progressText && <div className="progress">{progressText}</div>}
    {loading && <p className="subtle">Загружаем с CurseForge…</p>}
    {!loading && searched && results.length === 0 && <p className="subtle">Ничего не найдено. Попробуйте другой запрос или снимите фильтр версии.</p>}
    <div className="mods-grid" style={{marginTop: 16}}>
      {results.map(mod => <article className="mod-card" key={mod.id}>
        <div className="mod-top">
          {mod.logo ? <img src={mod.logo} alt=""/> : <div className="mod-placeholder"><Package/></div>}
          {mod.websiteUrl && <button onClick={() => onOpenBrowser?.(mod.websiteUrl)} title="Открыть страницу проекта"><ExternalLink size={17}/></button>}
        </div>
        <h3>{mod.name}</h3>
        <span className="author">{mod.authors.length ? 'от ' + mod.authors.join(', ') : ''}</span>
        <p>{mod.summary}</p>
        <div className="mod-bottom">
          <span><Download size={13}/> {Intl.NumberFormat('ru', {notation: 'compact'}).format(mod.downloads)}</span>
          <button className="mod-detail" onClick={() => toggleFiles(mod)}>{openModId === mod.id ? 'Скрыть файлы' : 'Файлы'} <ExternalLink size={13}/></button>
        </div>
        {openModId === mod.id && <div className="cf-files">
          {(filesByMod[mod.id] || []).length === 0 && <p className="hint">Файлы не найдены.</p>}
          {(filesByMod[mod.id] || []).map(file => <div className="cf-file-row" key={file.id}>
            <div className="cf-file-info">
              <b title={file.fileName}>{file.displayName || file.fileName}</b>
              <span>{[...file.gameVersions.slice(0, 6), RELEASE_LABELS[file.releaseType] || ''].filter(Boolean).join(' · ')}{file.dateReleased ? ' · ' + file.dateReleased.slice(0, 10) : ''} · {fmtSize(file.size)}</span>
              {!file.downloadUrl && <span>Прямая загрузка запрещена автором — откроется страница проекта.</span>}
            </div>
            <button className="secondary" disabled={!!busy} onClick={() => install(mod, file)}><Download size={14}/> {busy === `${mod.id}:${file.id}` ? '…' : file.downloadUrl ? 'Установить' : 'Страница'}</button>
          </div>)}
        </div>}
      </article>)}
    </div>
    {searched && total > 0 && <div className="pagination">
      <button className="secondary" disabled={loading || page === 0} onClick={() => doSearch(page - 1)}>← Назад</button>
      <span>Страница {page + 1} из {Math.max(1, Math.ceil(total / 12))} · {total} результатов</span>
      <button className="secondary" disabled={loading || (page + 1) * 12 >= total} onClick={() => doSearch(page + 1)}>Вперёд →</button>
    </div>}
    {status && !status.configured && <div className="info-box"><X size={16}/><div><b>Нужен API-ключ</b><p>Без ключа CurseForge API не отвечает. Зарегистрируйтесь в консоли CurseForge for Studios и вставьте ключ выше.</p></div></div>}
  </div>;
}
