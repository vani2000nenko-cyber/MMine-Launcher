const fs = require('fs/promises');
const path = require('path');
const Zip = require('adm-zip');

const PROMOTIONS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
// Selected Forge versions are remembered per instance for a day, so repeat
// launches do not re-download the promotions list. The installer JAR itself
// is always re-validated locally before being reused.
const STATE_TTL_MS = 24 * 60 * 60 * 1000;
const FORGE_VERSION = /^[0-9]+(?:\.[0-9]+)+$/;

function validInstaller(bytes) {
  try { const zip = new Zip(bytes); return !!zip.getEntry('version.json') && !!zip.getEntry('install_profile.json'); } catch { return false; }
}
async function readSelected(dir, minecraftVersion) {
  try {
    const state = JSON.parse(await fs.readFile(path.join(dir, `selected-${minecraftVersion}.json`), 'utf8'));
    if (state && FORGE_VERSION.test(state.forgeVersion || '') && Number.isFinite(state.checkedAt) && Date.now() - state.checkedAt < STATE_TTL_MS) return state.forgeVersion;
  } catch {}
  return null;
}
async function rememberSelected(dir, minecraftVersion, forgeVersion) {
  try {
    await fs.mkdir(dir, {recursive: true});
    await fs.writeFile(path.join(dir, `selected-${minecraftVersion}.json`), JSON.stringify({forgeVersion, checkedAt: Date.now()}));
  } catch {}
}

function compareVersions(a, b) {
  const aa = a.split('.').map(Number), bb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) { const d = (aa[i] || 0) - (bb[i] || 0); if (d) return d; }
  return 0;
}
// Any previously downloaded valid installer for this Minecraft version can be
// reused without asking the network which Forge is recommended.
async function findCached(dir, minecraftVersion) {
  let names;
  try { names = await fs.readdir(dir); } catch { return null; }
  const prefix = `forge-${minecraftVersion}-`, suffix = '-installer.jar';
  const candidates = names.filter(name => name.startsWith(prefix) && name.endsWith(suffix) && FORGE_VERSION.test(name.slice(prefix.length, -suffix.length)))
    .map(name => name.slice(prefix.length, -suffix.length))
    .sort((a, b) => compareVersions(b, a));
  for (const version of candidates) {
    try { if (validInstaller(await fs.readFile(path.join(dir, `${prefix}${version}${suffix}`)))) return version; } catch {}
  }
  return null;
}

async function prepareForge({ directory, minecraftVersion, fetchImpl = fetch, progress = () => {}, offline = false }) {
  // MCLC's ForgeWrapper path is intended for the modern installer format.
  if (!/^1\.(?:1[3-9]|[2-9]\d)(?:\.\d+)?$/.test(minecraftVersion)) {
    throw new Error('Автоматическая установка Forge поддерживается только для Minecraft 1.13 и новее.');
  }
  const dir = path.join(directory, 'mmine', 'forge');
  let forgeVersion = await readSelected(dir, minecraftVersion);
  if (!forgeVersion) forgeVersion = await findCached(dir, minecraftVersion);
  if (!forgeVersion && offline) throw new Error('Установщик Forge не найден локально. Lite работает офлайн: установите Forge один раз в полной версии, затем запускайте офлайн.');
  if (!forgeVersion) {
    progress('Поиск подходящей версии Forge…');
    const metadata = await fetchImpl(PROMOTIONS, {signal: AbortSignal.timeout(30000)});
    if (!metadata.ok) throw new Error('Не удалось получить список версий Forge. Проверьте подключение к интернету.');
    const promotions = (await metadata.json()).promos || {};
    forgeVersion = promotions[`${minecraftVersion}-recommended`] || promotions[`${minecraftVersion}-latest`];
    if (!forgeVersion) throw new Error(`Для Minecraft ${minecraftVersion} подходящая версия Forge не найдена.`);
    if (!FORGE_VERSION.test(forgeVersion)) throw new Error('Сервер Forge вернул некорректную версию.');
    await rememberSelected(dir, minecraftVersion, forgeVersion);
  }
  const artifactVersion = `${minecraftVersion}-${forgeVersion}`;
  const name = `forge-${artifactVersion}-installer.jar`;
  const destination = path.join(dir, name);
  try { if (validInstaller(await fs.readFile(destination))) return destination; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  progress(`Загрузка Forge ${forgeVersion}…`);
  const response = await fetchImpl(`${MAVEN}/${artifactVersion}/${name}`, {signal: AbortSignal.timeout(120000)});
  if (!response.ok) throw new Error(`Не удалось скачать установщик Forge (HTTP ${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!validInstaller(bytes)) throw new Error('Скачанный установщик Forge повреждён или не поддерживается лаунчером.');
  await fs.mkdir(dir, {recursive: true});
  await fs.writeFile(destination, bytes);
  return destination;
}
module.exports = { prepareForge };
