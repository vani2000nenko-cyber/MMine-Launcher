const {PublicClientApplication}=require('@azure/msal-node');
const {MicrosoftAuthenticator,MojangClient}=require('@xmcl/user');
const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES=['XboxLive.signin'];
function createMicrosoftAuth({createClient=config=>new PublicClientApplication(config),xbox=new MicrosoftAuthenticator({}),mojang=new MojangClient(),now=()=>Date.now()}={}){
 let session=null,client=null,account=null,signingIn=false;
 async function exchange(msToken){
   const signal=AbortSignal.timeout(30000);
   const xbl=await xbox.authenticateXboxLive(msToken,signal);
   const xsts=await xbox.authorizeXboxLive(xbl.Token,'rp://api.minecraftservices.com/',signal);
   const uhs=xsts?.DisplayClaims?.xui?.[0]?.uhs;if(!uhs||!xsts?.Token)throw Error('Не удалось получить Xbox-профиль.');
   const minecraft=await xbox.loginMinecraftWithXBox(uhs,xsts.Token,signal);
   if(typeof minecraft.access_token!=='string'||!minecraft.access_token||!Number.isFinite(minecraft.expires_in)||minecraft.expires_in<=0)throw Error('Не удалось получить сессию Minecraft.');
   const [ownership,profile]=await Promise.all([mojang.checkGameOwnership(minecraft.access_token,signal),mojang.getProfile(minecraft.access_token,signal)]);
   if(!ownership?.items?.some(item=>['game_minecraft','product_minecraft'].includes(item.name)))throw Error('На этой учётной записи не найдена лицензия Minecraft: Java Edition.');
   if(!/^[a-zA-Z0-9_]{3,16}$/.test(profile?.name||'')||!/^[a-fA-F0-9]{32}$/.test(profile?.id||''))throw Error('Не удалось получить профиль Minecraft: Java Edition.');
   return {name:profile.name,uuid:profile.id,xuid:/^\d+$/.test(xsts.DisplayClaims.xui[0].xid||'')?xsts.DisplayClaims.xui[0].xid:'0',access_token:minecraft.access_token,expiresAt:now()+minecraft.expires_in*1000};
 }
 async function login(clientId,onCode=()=>{}){
   if(!GUID.test(clientId||''))throw Error('Укажите корректный публичный Client ID приложения Microsoft.');
   if(signingIn)throw Error('Вход уже выполняется.');signingIn=true;
   try{
     const nextClient=createClient({auth:{clientId,authority:'https://login.microsoftonline.com/consumers'}});
     const request={scopes:SCOPES,deviceCodeCallback:data=>onCode(data,()=>{request.cancel=true;})};
     let result;try{result=await nextClient.acquireTokenByDeviceCode(request)}catch{throw Error('Не удалось выполнить вход Microsoft. Проверьте Client ID, разрешения приложения и подключение.');}
     if(!result?.accessToken||!result?.account)throw Error('Вход Microsoft отменён или истёк.');
     let next;try{next=await exchange(result.accessToken)}catch(e){if(/лицензи|профиль Minecraft/.test(e.message))throw e;throw Error('Не удалось проверить Xbox и Minecraft. Проверьте лицензию Java Edition и разрешения приложения.');}
     session=next;client=nextClient;account=result.account;
     return {name:session.name,uuid:session.uuid};
   }finally{signingIn=false;}
 }
 async function credentials(expectedName){
   if(!session||!client||!account)throw Error('Войдите в Microsoft заново: сессия хранится только до закрытия лаунчера.');
   if(session.name!==expectedName)throw Error('Выбран другой профиль. Войдите в нужную учётную запись Microsoft.');
   if(now()>=session.expiresAt-60000){
     try{const refreshed=await client.acquireTokenSilent({account,scopes:SCOPES});if(!refreshed?.accessToken)throw Error();session=await exchange(refreshed.accessToken);}catch{session=null;client=null;account=null;throw Error('Сессия Microsoft истекла. Войдите снова.');}
     if(session.name!==expectedName)throw Error('Ник Minecraft изменился. Войдите в профиль снова.');
   }
   return {name:session.name,uuid:session.uuid,access_token:session.access_token,client_token:session.uuid,user_properties:'{}',meta:{type:'msa',xuid:session.xuid}};
 }
 async function uploadSkin(expectedName,bytes,variant){
   if(!['classic','slim'].includes(variant))throw Error('Выберите модель скина.');
   const auth=await credentials(expectedName);
   try{await mojang.setSkin('skin.png',bytes,variant,auth.access_token,AbortSignal.timeout(30000));}catch{throw Error('Не удалось загрузить скин в Minecraft. Проверьте сессию и подключение.');}
   return true;
 }
 function signOut(){session=null;client=null;account=null;}
 function status(){return session&&now()<session.expiresAt?{name:session.name,uuid:session.uuid}:null;}
 return {login,credentials,uploadSkin,signOut,status};
}
module.exports={createMicrosoftAuth,GUID};
