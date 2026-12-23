const net = require('node:net');
const TEMPLATES = Object.freeze({modrinth:'https://modrinth.com/mods',curseforge:'https://www.curseforge.com/minecraft',planetminecraft:'https://www.planetminecraft.com/'});
function browserUrl(input) {
 if(typeof input!=='string'||input.length>2048)throw Error('Введите адрес или поисковый запрос.');
 const value=input.trim();if(!value)throw Error('Введите адрес или поисковый запрос.');
 if(/^[a-z][a-z\d+.-]*:/i.test(value)&&!/^https?:\/\//i.test(value))throw Error('Разрешены только HTTPS-страницы.');
 const candidate=/^https?:\/\//i.test(value)?value:/^[\w-]+(?:\.[\w-]+)+(?:[/:?#]|$)/i.test(value)?`https://${value}`:null;
 if(!candidate)return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
 let url;try{url=new URL(candidate)}catch{throw Error('Некорректный адрес.');}
 const host=url.hostname.toLowerCase().replace(/\.$/,'');
 if(url.protocol!=='https:'||url.username||url.password||url.port||!host.includes('.')||host==='localhost'||host.endsWith('.localhost')||host.endsWith('.local')||net.isIP(host.replace(/^\[|\]$/g,'')))throw Error('Разрешены только публичные HTTPS-адреса без учётных данных и порта.');
 return url.href;
}
module.exports={TEMPLATES,browserUrl};
