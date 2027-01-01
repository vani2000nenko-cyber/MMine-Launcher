const test = require('node:test');
const assert = require('node:assert/strict');
const {edition, isWin11Edition, isWindows11, windowsBuild, parseWindowsBuild} = require('../electron/edition.cjs');

test('Windows build numbers parse from os.release() values', () => {
  assert.equal(parseWindowsBuild('10.0.22631'), 22631);
  assert.equal(parseWindowsBuild('10.0.19045'), 19045);
  assert.equal(parseWindowsBuild('10.0.26100'), 26100);
  assert.equal(parseWindowsBuild('garbage'), 0);
  assert.equal(parseWindowsBuild(''), 0);
  assert.equal(parseWindowsBuild(null), 0);
  assert.equal(parseWindowsBuild(undefined), 0);
});

test('standard edition is the default outside the Windows 11 entry point', () => {
  assert.equal(edition, 'standard');
  assert.equal(isWin11Edition(), false);
  if (process.platform !== 'win32') {
    assert.equal(windowsBuild(), 0);
    assert.equal(isWindows11(), false);
  }
});
