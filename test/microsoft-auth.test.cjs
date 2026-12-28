const test=require('node:test'),assert=require('node:assert/strict');
const {createMicrosoftAuth}=require('../electron/microsoft-auth.cjs');
const id='12345678-1234-1234-1234-123456789abc',uuid='0123456789abcdef0123456789abcdef';
function setup(opts={}){
 let now=0,refresh=0,skins=[];
 const client={async acquireTokenByDeviceCode(req){req.deviceCodeCallback({userCode:'ABCDEF'});return {account:{id:1},accessToken:'ms-secret'};},async acquireTokenSilent(){refresh++;return {accessToken:'ms-refreshed'};}};
 const xbox={async authenticateXboxLive(t){assert.ok(t.startsWith('ms-'));return {Token:'xbl'}},async authorizeXboxLive(token,rp){assert.equal(rp,'rp://api.minecraftservices.com/');return {Token:'xsts',DisplayClaims:{xui:[{uhs:'user'}]}}},async loginMinecraftWithXBox(){return {access_token:'mc-secret',expires_in:120}}};
 const mojang={async checkGameOwnership(){return {items:opts.noLicense?[]:[{name:'game_minecraft'}]}},async getProfile(){return {name:'Player',id:uuid}},async setSkin(...args){skins.push(args)}};
 const service=createMicrosoftAuth({createClient:()=>client,xbox,mojang,now:()=>now});return {service,advance:n=>now+=n,getRefresh:()=>refresh,skins};
}
test('device login checks license and keeps credentials private until launch',async()=>{
 const {service}=setup();let code;assert.deepEqual(await service.login(id,d=>code=d.userCode),{name:'Player',uuid});assert.equal(code,'ABCDEF');assert.deepEqual(service.status(),{name:'Player',uuid});
 const cred=await service.credentials('Player');assert.equal(cred.access_token,'mc-secret');assert.equal(cred.meta.type,'msa');await assert.rejects(service.credentials('Other'),/другой профиль/);service.signOut();assert.equal(service.status(),null);await assert.rejects(service.credentials('Player'),/Войдите/);
});
test('expired sessions refresh silently and skin uses selected account',async()=>{
 const {service,advance,getRefresh,skins}=setup();await service.login(id);advance(61000);await service.uploadSkin('Player',Buffer.from('png'),'slim');assert.equal(getRefresh(),1);assert.equal(skins[0][2],'slim');assert.equal(skins[0][3],'mc-secret');
});
test('invalid client ID and accounts without a Java entitlement are rejected',async()=>{
 const {service}=setup({noLicense:true});await assert.rejects(service.login('invalid'),/Client ID/);await assert.rejects(service.login(id),/лицензия/);assert.equal(service.status(),null);
});
