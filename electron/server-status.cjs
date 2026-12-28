const net=require('net');
const {launchTarget}=require('./instances.cjs');
function varint(value){const a=[];do{let n=value&127;value>>>=7;if(value)n|=128;a.push(n)}while(value);return Buffer.from(a)}
function readVar(b,offset=0){let value=0;for(let i=0;i<5;i++){if(offset+i>=b.length)return null;const n=b[offset+i];value|=(n&127)<<(7*i);if(!(n&128))return {value,bytes:i+1};}throw Error('Некорректный ответ сервера.');}
function packet(payload){return Buffer.concat([varint(payload.length),payload]);}
async function serverStatus(address,{connect=net.createConnection,timeout=5000}={}){
 launchTarget({server:address,version:'1.20.1'});const [host,portText]=address.split(':'),port=portText?Number(portText):25565;
 return new Promise((resolve)=>{const start=Date.now(),socket=connect({host,port});let buffer=Buffer.alloc(0),done=false;
  const finish=value=>{if(done)return;done=true;socket.destroy();resolve(value)};socket.setTimeout(timeout);socket.on('timeout',()=>finish({online:false,error:'Нет ответа'}));socket.on('error',()=>finish({online:false,error:'Сервер недоступен'}));socket.on('close',()=>finish({online:false,error:'Соединение закрыто'}));
  socket.on('connect',()=>{const h=Buffer.from(host,'utf8'),p=Buffer.alloc(2);p.writeUInt16BE(port);socket.write(packet(Buffer.concat([varint(0),varint(767),varint(h.length),h,p,varint(1)])));socket.write(packet(varint(0)));});
  socket.on('data',data=>{try{buffer=Buffer.concat([buffer,data]);if(buffer.length>1024*1024)throw Error();const len=readVar(buffer);if(!len||buffer.length<len.bytes+len.value)return;if(len.value>1024*1024||len.value<2)throw Error();let pos=len.bytes;const id=readVar(buffer,pos);if(!id||id.value!==0)throw Error();pos+=id.bytes;const size=readVar(buffer,pos);if(!size)throw Error();pos+=size.bytes;if(size.value<0||pos+size.value>len.bytes+len.value)throw Error();const info=JSON.parse(buffer.subarray(pos,pos+size.value).toString('utf8'));finish({online:true,latency:Date.now()-start,players:Number.isInteger(info.players?.online)?info.players.online:null,max:Number.isInteger(info.players?.max)?info.players.max:null});}catch{finish({online:false,error:'Некорректный ответ'})}});
 });
}
module.exports={serverStatus,varint,readVar};
