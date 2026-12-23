const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto');
const {createModrinthService}=require('../electron/modrinth.cjs');
const bytes={main:Buffer.from('main jar'),lib:Buffer.from('dependency jar')};
const sha=data=>createHash('sha512').update(data).digest('hex');
const file=(name)=>({filename:`${name}.jar`,url:`https://cdn.modrinth.com/${name}.jar`,primary:true,size:bytes[name].length,hashes:{sha512:sha(bytes[name])}});
const proj=id=>({id,title:id,project_type:'mod'});
function fixture(opts={}){
 const versions={main:{id:'mainVer',project_id:'main',version_number:'1',version_type:'release',loaders:['fabric'],game_versions:['1.20.1'],files:[file('main')],dependencies:[{dependency_type:'required',project_id:'lib',version_id:'libVer'},{dependency_type:'optional',project_id:'skip'}]},lib:{id:'libVer',project_id:'lib',version_number:'1',version_type:'release',loaders:['fabric'],game_versions:['1.20.1'],files:[file('lib')],dependencies:[]}};
 if(opts.conflict)versions.lib.dependencies=[{dependency_type:'incompatible',project_id:'main'}];
 let requests=[];
 const fetchImpl=async(url)=>{requests.push(url);const u=new URL(url);if(u.hostname==='cdn.modrinth.com'){if(opts.badDownload&&u.pathname.includes('lib'))return new Response(Buffer.from('tampered'),{status:200});return new Response(bytes[u.pathname.slice(1).replace('.jar','')],{status:200});}const parts=u.pathname.split('/').filter(Boolean);if(parts[1]==='version'){const v=Object.values(versions).find(x=>x.id===parts[2]);return Response.json(v||{}, {status:v?200:404});}if(parts[1]==='project'){const id=parts[2];if(parts[3]==='version')return Response.json(versions[id]?[versions[id]]:[]);return Response.json(proj(id));}throw Error('unexpected URL '+url);};
 return {service:createModrinthService({fetchImpl}),requests};
}
test('resolves only required dependencies using pinned versions',async()=>{
 const {service,requests}=fixture();const plan=await service.plan({project:'main',loader:'fabric',version:'1.20.1'});
 assert.deepEqual(plan.files.map(f=>f.projectId),['main','lib']);assert.ok(requests.some(x=>x.endsWith('/version/libVer')));assert.ok(!requests.some(x=>x.includes('skip')));
});
test('installs verified files without overwriting, then recognizes identical files',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mods-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const {service}=fixture();const plan=await service.plan({project:'main',loader:'fabric',version:'1.20.1'});
 assert.deepEqual(await service.install(plan,root),{installed:2,already:0});assert.equal(await fs.readFile(path.join(root,'mods','lib.jar'),'utf8'),'dependency jar');assert.deepEqual(await service.install(plan,root),{installed:0,already:2});
 await fs.writeFile(path.join(root,'mods','main.jar'),'different');await assert.rejects(service.install(plan,root),/не будет перезаписан/);
});
test('rejects incompatibilities and removes staged files after failed verification',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mods-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await assert.rejects(fixture({conflict:true}).service.plan({project:'main',loader:'fabric',version:'1.20.1'}),/несовместимые/);
 const {service}=fixture({badDownload:true});const plan=await service.plan({project:'main',loader:'fabric',version:'1.20.1'});await assert.rejects(service.install(plan,root),/проверки|размер/);assert.deepEqual(await fs.readdir(path.join(root,'mods')),[]);
});
