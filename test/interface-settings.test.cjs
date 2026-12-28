const test = require('node:test');
const assert = require('node:assert/strict');
const settings = import('../src/interface-settings.mjs');
test('defaults and invalid preferences are normalized safely', async () => {
  const {DEFAULT_INTERFACE, normalizeInterface} = await settings;
  assert.deepEqual(normalizeInterface(null),DEFAULT_INTERFACE);
  assert.deepEqual(normalizeInterface({theme:'unknown',accent:'blue',density:'compact',reducedMotion:'yes'}),{theme:'dark',accent:'blue',density:'compact',reducedMotion:false});
  assert.deepEqual(normalizeInterface({theme:'system',accent:'violet',density:'comfortable',reducedMotion:true}),{theme:'system',accent:'violet',density:'comfortable',reducedMotion:true});
});
test('system theme resolves while explicit themes ignore system preference', async () => {
  const {resolveTheme} = await settings;
  assert.equal(resolveTheme('system',true),'dark');
  assert.equal(resolveTheme('system',false),'light');
  assert.equal(resolveTheme('dark',false),'dark');
  assert.equal(resolveTheme('light',true),'light');
});
