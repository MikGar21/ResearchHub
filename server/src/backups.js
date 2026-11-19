import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';

const root=path.resolve(process.env.BACKUP_DIR||path.join(os.homedir(),'ResearchHubBackups'));
const logFile=path.join(root,'backup-activity.jsonl');
const retention=Math.max(1,Number(process.env.BACKUP_RETENTION||7));
const pgDump=process.env.PG_DUMP_PATH||'pg_dump';
const pgRestore=process.env.PG_RESTORE_PATH||'pg_restore';
let operationRunning=false;
async function exclusive(task){if(operationRunning)throw new Error('A backup or restore operation is already running.');operationRunning=true;try{return await task();}finally{operationRunning=false;}}
const backupKey=()=>{
  const value=process.env.BACKUP_ENCRYPTION_KEY||'';
  if(!/^[0-9a-fA-F]{64}$/.test(value))throw new Error('BACKUP_ENCRYPTION_KEY must be a locally generated 64-character (32-byte) hex key.');
  return Buffer.from(value,'hex');
};
function pgEnv(connectionString){const u=new URL(connectionString);if(!['postgres:','postgresql:'].includes(u.protocol))throw new Error('DATABASE_URL must be a PostgreSQL connection URI.');return {PGHOST:u.hostname,PGPORT:u.port||'5432',PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGDATABASE:decodeURIComponent(u.pathname.replace(/^\//,'')),PGSSLMODE:u.searchParams.get('sslmode')||'require',PGCONNECT_TIMEOUT:process.env.PGCONNECT_TIMEOUT||'15'};}
const stamp=()=>new Date().toISOString().replace(/[:.]/g,'-');
async function record(event,status,details={}){
  await fs.promises.mkdir(root,{recursive:true});
  const row={at:new Date().toISOString(),event,status,...details};
  await fs.promises.appendFile(logFile,JSON.stringify(row)+'\n',{mode:0o600});
  return row;
}
function encryptBuffer(buf){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',backupKey(),iv);return Buffer.concat([Buffer.from('RH01'),iv,c.update(buf),c.final(),c.getAuthTag()]);}
function decryptBuffer(buf){if(buf.subarray(0,4).toString()!=='RH01'||buf.length<32)throw new Error('Invalid encrypted backup file.');const iv=buf.subarray(4,16),tag=buf.subarray(-16),c=createDecipheriv('aes-256-gcm',backupKey(),iv);c.setAuthTag(tag);return Buffer.concat([c.update(buf.subarray(16,-16)),c.final()]);}
async function run(command,args,opts={}){await new Promise((resolve,reject)=>{const child=spawn(command,args,{stdio:opts.stdio||'ignore',env:{...process.env,PGCONNECT_TIMEOUT:process.env.PGCONNECT_TIMEOUT||'15',...opts.env}});let stderr='';if(child.stderr)child.stderr.on('data',d=>stderr+=d.toString());child.on('error',reject);child.on('close',code=>code===0?resolve():reject(new Error(`${path.basename(command)} failed (${code}): ${stderr.slice(-1200)}`)));});}
function safeId(id){if(!/^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z(?:-\d+)?$/.test(id))throw new Error('Invalid backup id.');return id;}
async function listFiles(client,bucket,folder=''){
  const {data,error}=await client.storage.from(bucket).list(folder,{limit:1000,sortBy:{column:'name',order:'asc'}});if(error)throw error;
  const all=[];for(const entry of data||[]){const full=folder?`${folder}/${entry.name}`:entry.name;if(entry.id===null||entry.metadata===null)all.push(...await listFiles(client,bucket,full));else all.push({path:full,metadata:entry.metadata||{}});}return all;
}
async function writeEncryptedFile(dest,bytes){await fs.promises.writeFile(dest,encryptBuffer(Buffer.from(bytes)),{mode:0o600,flag:'wx'});}
async function makeBackup({client,databaseUrl=process.env.DATABASE_URL,actor='scheduler',kind='scheduled',skipPrune=false}){
  let id=`${stamp()}-${process.pid}`;const dir=path.join(root,id);await fs.promises.mkdir(root,{recursive:true});
  try{
    if(!databaseUrl)throw new Error('DATABASE_URL is required for PostgreSQL backups.');
    backupKey();await fs.promises.mkdir(dir,{mode:0o700});
    let stderr='',spawnError=null;const dump=spawn(pgDump,['--format=custom','--no-owner','--no-privileges'],{stdio:['ignore','pipe','pipe'],env:{...process.env,...pgEnv(databaseUrl)}});dump.stderr.on('data',d=>{stderr=(stderr+d.toString()).slice(-1200);});
    dump.on('error',error=>{spawnError=error;dump.stdout.destroy(error);});
    const cipherStream=new Transform({transform(chunk,enc,cb){try{if(!this.cipher){this.iv=randomBytes(12);this.cipher=createCipheriv('aes-256-gcm',backupKey(),this.iv);this.push(Buffer.concat([Buffer.from('RH01'),this.iv]));}cb(null,this.cipher.update(chunk));}catch(e){cb(e);}},flush(cb){try{if(!this.cipher)return cb(new Error(`pg_dump produced no data: ${stderr}`));this.push(Buffer.concat([this.cipher.final(),this.cipher.getAuthTag()]));cb();}catch(e){cb(e);}}});
    const dumpExit=new Promise(resolve=>dump.on('close',code=>resolve(code)));
    await pipeline(dump.stdout,cipherStream,fs.createWriteStream(path.join(dir,'database.dump.enc'),{mode:0o600}));
    const dumpCode=await dumpExit;if(spawnError)throw spawnError;if(dumpCode!==0)throw new Error(`pg_dump failed (${dumpCode}): ${stderr}`);
    const storageDir=path.join(dir,'objects');await fs.promises.mkdir(storageDir,{mode:0o700});const files=await listFiles(client,'research-abstracts');const objects=[];
    for(let i=0;i<files.length;i++){const item=files[i],{data,error}=await client.storage.from('research-abstracts').download(item.path);if(error)throw error;const blob=Buffer.from(await data.arrayBuffer()),file=`${String(i).padStart(6,'0')}.enc`;await writeEncryptedFile(path.join(storageDir,file),blob);objects.push({file,path:item.path,metadata:item.metadata});}
    const manifest={version:1,id,createdAt:new Date().toISOString(),kind,objectCount:objects.length,objects};await writeEncryptedFile(path.join(dir,'manifest.enc'),Buffer.from(JSON.stringify(manifest)));
    const meta={id,createdAt:manifest.createdAt,kind,status:'completed',sizeBytes:0,objectCount:objects.length};const recordPath=path.join(dir,'record.json');for(let i=0;i<3;i++){await fs.promises.writeFile(recordPath,JSON.stringify(meta),{mode:0o600});meta.sizeBytes=await directorySize(dir);}await fs.promises.writeFile(recordPath,JSON.stringify(meta),{mode:0o600});await record('backup', 'completed',{id,actor,kind,sizeBytes:meta.sizeBytes,objectCount:objects.length});if(!skipPrune)await prune();return meta;
  }catch(error){await fs.promises.rm(dir,{recursive:true,force:true});await record('backup','failed',{id,actor,kind,error:error.message});throw error;}
}
async function directorySize(dir){let size=0;for(const e of await fs.promises.readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())size+=await directorySize(p);else size+=(await fs.promises.stat(p)).size;}return size;}
async function entries(){await fs.promises.mkdir(root,{recursive:true});const out=[];for(const name of await fs.promises.readdir(root)){const p=path.join(root,name);try{const m=JSON.parse(await fs.promises.readFile(path.join(p,'record.json'),'utf8'));if(m?.id===name)out.push(m);}catch{}}return out.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));}
async function prune(){const scheduled=(await entries()).filter(x=>x.kind==='scheduled').sort((a,b)=>b.createdAt.localeCompare(a.createdAt));for(const old of scheduled.slice(retention))await fs.promises.rm(path.join(root,old.id),{recursive:true,force:true});}
async function readActivity(limit=100){try{return (await fs.promises.readFile(logFile,'utf8')).trim().split('\n').filter(Boolean).slice(-limit).reverse().map(x=>JSON.parse(x));}catch{return [];}}
async function runBackup(client,actor,kind='manual'){const b=await makeBackup({client,actor,kind});return b;}
async function restoreToRecovery(client,id,actor){
  safeId(id);const target=process.env.RESTORE_TARGET_DATABASE_URL;
  if(!target||!process.env.RESTORE_TARGET_SUPABASE_URL||!process.env.RESTORE_TARGET_SERVICE_ROLE_KEY)throw new Error('Configure a separate recovery Supabase project using RESTORE_TARGET_DATABASE_URL, RESTORE_TARGET_SUPABASE_URL, and RESTORE_TARGET_SERVICE_ROLE_KEY.');
  if(process.env.RESTORE_TARGET_SUPABASE_URL===process.env.SUPABASE_URL||process.env.RESTORE_TARGET_DATABASE_URL===process.env.DATABASE_URL)throw new Error('The recovery target must be a separate Supabase project and database.');
  const source=path.join(root,id);const recordMeta=JSON.parse(await fs.promises.readFile(path.join(source,'record.json'),'utf8'));if(recordMeta.status!=='completed')throw new Error('Only completed backup records can be restored.');
  const targetClient=(await import('@supabase/supabase-js')).createClient(process.env.RESTORE_TARGET_SUPABASE_URL,process.env.RESTORE_TARGET_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:buckets,error:bucketError}=await targetClient.storage.listBuckets();if(bucketError)throw bucketError;if(!buckets.some(x=>x.name==='research-abstracts')){const {error}=await targetClient.storage.createBucket('research-abstracts',{public:false});if(error)throw error;}
  const safety=await makeBackup({client:targetClient,databaseUrl:target,actor,kind:'pre-restore-safety',skipPrune:true});
  await record('restore','started',{id,actor,safetyBackupId:safety.id,target:'configured recovery project'});
  const work=await fs.promises.mkdtemp(path.join(os.tmpdir(),'researchhub-restore-'));try{
    const dump=decryptBuffer(await fs.promises.readFile(path.join(source,'database.dump.enc'))),dumpPath=path.join(work,'database.dump');await fs.promises.writeFile(dumpPath,dump,{mode:0o600});
    await run(pgRestore,['--clean','--if-exists','--no-owner','--no-privileges','--exit-on-error',dumpPath],{env:pgEnv(target)});
    const manifest=JSON.parse(decryptBuffer(await fs.promises.readFile(path.join(source,'manifest.enc'))).toString());
    for(const obj of manifest.objects){const bytes=decryptBuffer(await fs.promises.readFile(path.join(source,'objects',obj.file)));const {error}=await targetClient.storage.from('research-abstracts').upload(obj.path,bytes,{upsert:true,contentType:obj.metadata?.mimetype||'application/pdf',cacheControl:String(obj.metadata?.cacheControl||'3600')});if(error)throw error;}
    const {count,error}=await targetClient.from('topics').select('id',{count:'exact',head:true});if(error)throw error;
    const result=await record('restore','completed',{id,actor,safetyBackupId:safety.id,target:'configured recovery project',restoredObjectCount:manifest.objectCount,topicCount:count});await prune();return result;
  }catch(error){await record('restore','failed',{id,actor,safetyBackupId:safety.id,target:'configured recovery project',error:error.message});throw error;}finally{await fs.promises.rm(work,{recursive:true,force:true});}
}
export async function installBackupRoutes(app,{user,db}){
  app.get('/api/admin/backups',user,async(req,res,next)=>{try{if(req.user.role!=='admin')return res.status(403).json({error:'Administrator permission required.'});if(process.env.VERCEL)return res.json({backups:[],activity:[],configured:false,restoreConfigured:false,unsupported:true,message:'File-based backups are disabled on Vercel because function storage is temporary and scheduled workers do not remain running. Configure a separate persistent backup worker and secure storage before enabling backups.'});res.json({backups:await entries(),activity:await readActivity(),configured:Boolean(process.env.DATABASE_URL&&process.env.BACKUP_DIR&&process.env.BACKUP_ENCRYPTION_KEY),restoreConfigured:Boolean(process.env.RESTORE_TARGET_DATABASE_URL&&process.env.RESTORE_TARGET_SUPABASE_URL&&process.env.RESTORE_TARGET_SERVICE_ROLE_KEY)});}catch(e){next(e);}});
  app.post('/api/admin/backups',user,async(req,res,next)=>{try{if(req.user.role!=='admin')return res.status(403).json({error:'Administrator permission required.'});if(process.env.VERCEL)return res.status(503).json({error:'File-based backups are not available on Vercel serverless. Configure a persistent backup worker and storage.'});res.status(201).json(await exclusive(()=>runBackup(db,req.user.id)));}catch(e){next(e);}});
  app.post('/api/admin/backups/:id/restore',user,async(req,res,next)=>{try{if(req.user.role!=='admin')return res.status(403).json({error:'Administrator permission required.'});if(process.env.VERCEL)return res.status(503).json({error:'Restore is not available on Vercel serverless without a persistent backup worker and storage.'});if(req.body.confirmation!==`RESTORE ${req.params.id}`)return res.status(400).json({error:'Type the exact restore confirmation shown in the dialog.'});res.json(await exclusive(()=>restoreToRecovery(db,req.params.id,req.user.id)));}catch(e){next(e);}});
}
export async function scheduleBackups(client){
  if(!process.env.DATABASE_URL||!process.env.BACKUP_ENCRYPTION_KEY||!process.env.BACKUP_DIR){console.warn('Automatic backups are disabled: configure DATABASE_URL, BACKUP_DIR, and BACKUP_ENCRYPTION_KEY.');return;}
  if(process.env.BACKUP_SCHEDULE_MODE==='task-scheduler'){console.log('In-process backup scheduler disabled; Windows Task Scheduler owns the daily schedule.');return;}
  const day=24*60*60*1000;const last=(await entries()).find(x=>x.kind==='scheduled'&&x.status==='completed');const delay=last?Math.max(1000,new Date(last.createdAt).getTime()+day-Date.now()):1000;
  const cycle=async()=>{try{await exclusive(()=>makeBackup({client,actor:'scheduler',kind:'scheduled'}));}catch(e){console.error('Scheduled backup failed:',e.message);}setTimeout(cycle,day).unref();};setTimeout(cycle,delay).unref();console.log(`Automatic backups enabled; next run in ${Math.ceil(delay/60000)} minutes.`);
}
export async function runScheduledBackup(client){return exclusive(()=>makeBackup({client,actor:'task-scheduler',kind:'scheduled'}));}
