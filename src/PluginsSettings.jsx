import React, {useCallback, useEffect, useState} from 'react';

// Shared plugins settings card for the full and Lite editions. Both preloads
// expose the same method names (pluginsList/pluginsReload/pluginsSetDirectory/
// pluginsOpenDirectory), so the component works with either bridge. No icon
// library imports here on purpose: the full edition passes an icon in, Lite
// stays free of lucide-react to keep its bundle small.
export default function PluginsSettings({api, onNotice, onError, icon}) {
  const notify = onNotice || onError || (() => {});
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (typeof api?.pluginsList !== 'function') return;
    try { setStatus(await api.pluginsList()); }
    catch (e) { notify(e.message); }
  }, [api, notify]);

  useEffect(() => { load(); }, [load]);

  const run = async action => {
    if (typeof api?.pluginsList !== 'function') return notify('Плагины доступны в настольной версии лаунчера.');
    setBusy(true);
    try {
      const result = await action();
      if (result && typeof result === 'object' && 'directory' in result) setStatus(result);
      else await load();
    } catch (e) { notify(e.message); }
    finally { setBusy(false); }
  };

  const plugins = status?.plugins || [];
  return <div className="settings-card panel">
    <div className="settings-heading">
      <div className="card-icon purple">{icon || '✦'}</div>
      <div><h3>Плагины</h3><p>Папки с manifest.json и кодом на JavaScript или TypeScript</p></div>
    </div>
    <label>ПАПКА С ПЛАГИНАМИ</label>
    <div className="path-row">
      <div className="path">{status ? (status.directory || 'Папка не выбрана') : 'Загрузка…'}</div>
      <button className="secondary" disabled={busy} onClick={() => run(() => api.pluginsSetDirectory())}>Обзор</button>
      <button className="secondary" disabled={busy || !status?.directory} onClick={() => run(() => api.pluginsOpenDirectory())}>Открыть</button>
      <button className="secondary" disabled={busy} onClick={() => run(() => api.pluginsReload())}>Перезагрузить</button>
    </div>
    <p className="hint">Рекомендуется вставлять папку в папку с лаунчером — рядом с файлом лаунчера. При желании можно выбрать любую другую папку; каждый плагин должен лежать в своей подпапке с manifest.json и файлом точки входа (.js или .ts). Плагины — доверенный код: устанавливайте только проверенные.</p>
    {plugins.length > 0 ? <div className="checks">
      {plugins.map(p => <div key={p.id + (p.directory || '')}>
        <b>{p.name}</b> <span>v{p.version || '—'}</span>
        {p.description && <span> — {p.description}</span>}
        {p.error && <div className="hint" role="alert">Ошибка: {p.error}</div>}
      </div>)}
    </div> : <p className="hint">{status ? 'Плагины не найдены в этой папке.' : ''}</p>}
  </div>;
}
