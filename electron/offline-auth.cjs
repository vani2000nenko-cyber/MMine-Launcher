const {createHash,randomBytes}=require('node:crypto');
// Minecraft's offline UUID is UUIDv3 over the UTF-8 bytes, without an RFC namespace.
function offlineAuthorization(name){
 if(typeof name!=='string'||!/^[a-zA-Z0-9_]{3,16}$/.test(name))throw Error('Некорректный ник.');
 const bytes=createHash('md5').update(`OfflinePlayer:${name}`,'utf8').digest();
 bytes[6]=(bytes[6]&0x0f)|0x30;bytes[8]=(bytes[8]&0x3f)|0x80;
 const uuid=bytes.toString('hex');
 return {name,uuid,access_token:'0',client_token:randomBytes(16).toString('hex'),user_properties:'{}',meta:{type:'legacy',xuid:'0',clientId:'0'}};
}
module.exports={offlineAuthorization};
