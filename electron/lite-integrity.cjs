const path=require('path'),fs=require('fs/promises'),{createReadStream}=require('fs'),{createHash}=require('crypto');
// Hashing the client JAR on every launch is wasteful; the result is memoised
// per jar path + size + mtime + expected hash, so repeat launches are instant
// while any file replacement invalidates the entry.
const hashCache=new Map();
async function checkCore(root,version){
 let dir=path.join(root,'versions');try{const parent=await fs.lstat(dir);if(!parent.isDirectory()||parent.isSymbolicLink())throw Error('Некорректная папка versions.');dir=path.join(dir,version);const st=await fs.lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())throw Error('Некорректная папка версии.');}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e;}
 const metadata=path.join(dir,version+'.json'),jar=path.join(dir,version+'.jar');let meta;try{const st=await fs.lstat(metadata);if(!st.isFile()||st.isSymbolicLink()||st.size>4*1024*1024)throw Error('Некорректный файл метаданных.');meta=JSON.parse(await fs.readFile(metadata,'utf8'))}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e}
 const expected=meta?.downloads?.client?.sha1;if(!/^[a-f0-9]{40}$/i.test(expected||''))return {status:'unavailable'};
 try{const st=await fs.lstat(jar);if(!st.isFile()||st.isSymbolicLink())throw Error('Некорректный JAR игры.');const key=`${jar}|${st.size}|${st.mtimeMs}|${expected.toLowerCase()}`;const cached=hashCache.get(key);if(cached)return {status:cached};const hash=createHash('sha1');for await(const b of createReadStream(jar))hash.update(b);const status=hash.digest('hex')===expected.toLowerCase()?'ok':'mismatch';if(hashCache.size>50)hashCache.clear();hashCache.set(key,status);return {status};}catch(e){if(e.code==='ENOENT')return {status:'missing'};throw e;}
}
module.exports={checkCore};
