const os = require('os');

// MMINE_EDITION=win11 is set by electron/win11-main.cjs before the regular
// main process loads. The standard build never sets it.
const edition = process.env.MMINE_EDITION === 'win11' ? 'win11' : 'standard';
function parseWindowsBuild(release) {
  const match = /^\d+\.(\d+)\.(\d+)$/.exec(String(release || ''));
  return match ? Number(match[2]) : 0;
}
function windowsBuild() {
  return process.platform === 'win32' ? parseWindowsBuild(os.release()) : 0;
}
function isWindows11() {
  return process.platform === 'win32' && windowsBuild() >= 22000;
}
module.exports = {
  edition,
  isWin11Edition: () => edition === 'win11',
  isWindows11,
  windowsBuild,
  parseWindowsBuild
};
