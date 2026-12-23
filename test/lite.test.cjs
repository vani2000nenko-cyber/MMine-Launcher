const test=require('node:test');
const assert=require('node:assert/strict');
const {isLiteVersion,filterLiteReleases}=require('../electron/lite-versions.cjs');
const config=require('../electron-builder.lite.cjs');
test('Lite includes only numeric release versions from 1.7 onward',()=>{
  for(const v of ['1.7','1.7.2','1.7.10','1.8','1.16.5','1.21.1','26.1','26.1.2'])assert.equal(isLiteVersion(v),true,v);
  for(const v of ['1.6.4','1.6.99','1.0','0.30','1.7-pre1','24w01a','../1.20.1','1.7.10/../../etc',''])assert.equal(isLiteVersion(v),false,v);
  assert.deepEqual(filterLiteReleases([{id:'1.6.4',type:'release'},{id:'1.7.10',type:'release'},{id:'1.8',type:'snapshot'},{id:'26.1',type:'release'}]),['1.7.10','26.1']);
});
test('Lite packages only its own entry points, not the full application',()=>{
  assert.equal(config.extraMetadata.main,'electron/lite-main.cjs');
  for(const omitted of ['electron/main.cjs','electron/preload.cjs','electron/assistant.cjs','electron/catalogs.cjs','electron/file-manager.cjs'])assert.equal(config.files.includes(omitted),false);
  assert.ok(config.files.includes('electron/lite-main.cjs'));
});
