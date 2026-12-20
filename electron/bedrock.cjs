const childProcess = require('child_process');
const {promisify} = require('util');
const FAMILY = 'Microsoft.MinecraftUWP_8wekyb3d8bbwe';
const APP_ID = `${FAMILY}!App`;
const CHECK_COMMAND = "(Get-AppxPackage -Name 'Microsoft.MinecraftUWP' -ErrorAction Stop | Select-Object -First 1 -ExpandProperty PackageFamilyName)";
function createBedrockService({platform = process.platform, execute = promisify(childProcess.execFile), spawn = childProcess.spawn} = {}) {
  async function status() {
    if (platform !== 'win32') return {supported:false, installed:false};
    try {
      const {stdout} = await execute('powershell.exe', ['-NoLogo','-NoProfile','-NonInteractive','-Command',CHECK_COMMAND], {windowsHide:true, timeout:15000, maxBuffer:64*1024});
      return {supported:true, installed:stdout.trim().toLowerCase() === FAMILY.toLowerCase()};
    } catch (error) {
      throw new Error('Не удалось проверить установленный Minecraft for Windows через Windows PowerShell.');
    }
  }
  async function launch() {
    const result = await status();
    if (!result.supported) throw new Error('Minecraft for Windows доступен только в Windows.');
    if (!result.installed) throw new Error('Minecraft for Windows не найден. Установите официальную версию для текущего пользователя Windows.');
    await new Promise((resolve,reject)=>{
      let child;
      try { child = spawn('explorer.exe', [`shell:AppsFolder\\${APP_ID}`], {detached:true, stdio:'ignore', windowsHide:true}); }
      catch { reject(new Error('Не удалось отправить запрос на запуск Minecraft for Windows.')); return; }
      child.once('error', ()=>reject(new Error('Не удалось отправить запрос на запуск Minecraft for Windows.')));
      child.once('spawn', ()=>{child.unref();resolve();});
    });
    return true;
  }
  return {status, launch};
}
module.exports = {createBedrockService, FAMILY, APP_ID};
