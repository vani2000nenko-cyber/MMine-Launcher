const fs = require('fs/promises');
const path = require('path');
const Zip = require('adm-zip');

const PROMOTIONS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const MAVEN = 'https://maven.minecraftforge.net/net/minecraftforge/forge';

async function prepareForge({ directory, minecraftVersion, fetchImpl = fetch, progress = () => {} }) {
  // MCLC's ForgeWrapper path is intended for the modern installer format.
  if (!/^1\.(?:1[3-9]|[2-9]\d)(?:\.\d+)?$/.test(minecraftVersion)) {
    throw new Error('Автоматическая установка Forge поддерживается только для Minecraft 1.13 и новее.');
  }
  progress('Поиск подходящей версии Forge…');
  const metadata = await fetchImpl(PROMOTIONS, {signal: AbortSignal.timeout(30000)});
  if (!metadata.ok) throw new Error('Не удалось получить список версий Forge. Проверьте подключение к интернету.');
  const promotions = (await metadata.json()).promos || {};
  const forgeVersion = promotions[`${minecraftVersion}-recommended`] || promotions[`${minecraftVersion}-latest`];
  if (!forgeVersion) throw new Error(`Для Minecraft ${minecraftVersion} подходящая версия Forge не найдена.`);
  if (!/^[0-9]+(?:\.[0-9]+)+$/.test(forgeVersion)) throw new Error('Сервер Forge вернул некорректную версию.');
  const artifactVersion = `${minecraftVersion}-${forgeVersion}`;
  const name = `forge-${artifactVersion}-installer.jar`;
  const dir = path.join(directory, 'mmine', 'forge');
  const destination = path.join(dir, name);
  const validInstaller = bytes => {
    try { const zip = new Zip(bytes); return !!zip.getEntry('version.json') && !!zip.getEntry('install_profile.json'); } catch { return false; }
  };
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
