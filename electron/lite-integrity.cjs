const path=require('path'),fs=require('fs/promises'),{createReadStream}=require('fs'),{createHash}=require('crypto');
async function checkCore(root,version){
 let dir=path.join(root,'versions');try{const parent=await fs.lstat(dir);if(!parent.isDirectory()||parent.isSymbolicLink())throw Error('Некорректная папка versions.');dir=path.join(dir,version);const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Некорректная папка версии.');}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e;}
 const metadata=path.join(dir,version+'.json'),jar=path.join(dir,version+'.jar');let meta;try{const st=await fs.lstat(metadata);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024)throw Error('Некорректный файл метаданных.');meta=JSON.parse(await fs.readFile(metadata,'utf8'))}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e}
 const expected=meta?.downloads?.client?.sha1;if(!/^[a-f0-9]{40}$/i.test(expected||''))return {status:'unavailable'};
 try{const st=await fs.lstat(jar);if(!st.isFile()||st.isSymbolicLink())throw Error('Некорректный JAR игры.');const hash=createHash('sha1');for await(const b of createReadStream(jar))hash.update(b);return {status:hash.digest('hex')===expected.toLowerCase()?'ok':'mismatch'};}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e;}
}
module.exports={checkCore};
