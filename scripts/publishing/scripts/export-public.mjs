// Produces immutable static files only after a complete, consistent export.
// This script contains no Firebase SDK, credential or direct Firestore fallback.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {aggregateRecords} from '../src/domain.mjs';
import {assertPublic} from '../src/public-contract.mjs';
import {buildHomePulse} from '../src/home-pulse.mjs';

const base='https://railhygiene-feedback-api.kinkate18nic.workers.dev';
const root=fileURLToPath(new URL('../',import.meta.url));
const args=process.argv.slice(2),outputIndex=args.indexOf('--output');
if(outputIndex<0||!args[outputIndex+1])throw Error('explicit_output_directory_required');
const output=path.resolve(args[outputIndex+1]),preview=args.includes('--allow-shadow');
if(preview&&!output.startsWith(path.join(root,'private')+path.sep))throw Error('shadow_preview_must_remain_private');
const token=process.env.RAILHYGIENE_PUBLICATION_TOKEN;
if(!token||token.length<32)throw Error('publication_token_required');

async function request(endpoint,input={}){
  const response=await fetch(base+endpoint,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(30000),redirect:'error'});
  if(!response.ok){
    const failure=await response.json().catch(()=>({}));
    const code=/^[a-z_]{1,80}$/.test(failure.error||'')?failure.error:'upstream_error';
    throw Error(response.status===409?'source_changed':`publication_http_${response.status}_${code}`);
  }
  const reader=response.body.getReader();const chunks=[];let size=0;
  while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>2*1024*1024){await reader.cancel();throw Error('publication_page_too_large');}chunks.push(value);}
  return JSON.parse(Buffer.concat(chunks).toString());
}

let observations,start;
for(let attempt=0;attempt<3;attempt++){
  try{
    start=await request('/internal/publication/status');
    if(!preview&&(start.mode!=='live'||!start.ready))throw Error('public_cutover_not_ready');
    if(!Number.isSafeInteger(start.sourceCount)||start.sourceCount<1||!Number.isFinite(Date.parse(start.asOf)))throw Error('invalid_publication_metadata');
    observations=[];let cursor=0,bytes=0;
    do{
      const page=await request('/internal/publication/page',{revision:start.revision,cursor,lastRow:start.lastRow});
      if(!Array.isArray(page.observations)||page.observations.length>100)throw Error('invalid_publication_page');
      assertPublic(page.observations);bytes+=Buffer.byteLength(JSON.stringify(page.observations));
      if(bytes>64*1024*1024)throw Error('publication_memory_guard_exceeded');
      observations.push(...page.observations);
      if(page.nextCursor!==null&&(!Number.isSafeInteger(page.nextCursor)||page.nextCursor<=cursor))throw Error('non_advancing_publication_cursor');
      cursor=page.nextCursor;
    }while(cursor!==null);
    const finish=await request('/internal/publication/status');
    if(finish.revision!==start.revision||finish.sourceCount!==start.sourceCount||finish.lastRow!==start.lastRow)throw Error('source_changed');
    if(observations.length!==start.sourceCount)throw Error('publication_count_mismatch');
    break;
  }catch(error){if(error.message!=='source_changed'||attempt===2)throw error;}
}

const aggregate=aggregateRecords(observations.map((data,index)=>({id:String(index).padStart(12,'0'),data})));
const pulse=buildHomePulse(observations,start.asOf);
assertPublic(pulse);
const generation=`snapshot_${Date.now()}_${start.revision}`;
const target=path.join(output,generation);
await fs.mkdir(path.join(target,'trains'),{recursive:true});
const files={};
async function write(name,value){
  assertPublic(value);const content=JSON.stringify(value)+'\n';
  files[name]={path:`${generation}/${name}`,bytes:Buffer.byteLength(content),sha256:createHash('sha256').update(content).digest('hex')};
  await fs.writeFile(path.join(target,name),content);
}
await write('dashboard-summary.json',{lastUpdated:start.asOf,statsByTrain:aggregate.statsByTrain,overallStats:aggregate.overallStats});
await write('home-pulse.json',pulse);
for(const [train,data] of Object.entries(aggregate.statsByTrain))await write(`trains/${train}.json`,{lastUpdated:start.asOf,trainNo:train,data});
const manifest={schemaVersion:1,version:generation,asOf:start.asOf,sourceRevision:start.revision,
  sourceCount:observations.length,trainCount:Object.keys(aggregate.statsByTrain).length,preview,files};
await fs.writeFile(path.join(target,'manifest.json'),JSON.stringify(manifest)+'\n');
// The caller commits/publishes the complete directory and pointer together.
// A failed run never replaces this pointer or removes the last good generation.
await fs.mkdir(output,{recursive:true});
const pointer={...manifest,files:{'dashboard-summary.json':files['dashboard-summary.json'],'home-pulse.json':files['home-pulse.json']}};
await fs.writeFile(path.join(output,'latest.pending'),JSON.stringify(pointer)+'\n');
await fs.rename(path.join(output,'latest.pending'),path.join(output,'latest.json'));
// Retain three complete public generations; never recurse into an unrecognized
// directory. Git retains older committed snapshots if recovery is needed.
const candidates=(await fs.readdir(output,{withFileTypes:true})).filter(e=>e.isDirectory()&&/^snapshot_\d+_\d+$/.test(e.name)).map(e=>e.name).sort((a,b)=>Number(b.split('_')[1])-Number(a.split('_')[1]));
for(const old of candidates.slice(3)){
  if(old===generation)continue;
  const folder=path.resolve(output,old);
  if(path.dirname(folder)!==output)throw Error('unsafe_retention_target');
  try{const marker=JSON.parse(await fs.readFile(path.join(folder,'manifest.json'),'utf8'));
    if(marker.schemaVersion===1&&marker.version===old&&typeof marker.preview==='boolean')await fs.rm(folder,{recursive:true});
  }catch(error){if(error.code!=='ENOENT')throw error;}
}
console.log(JSON.stringify({output,generation,asOf:start.asOf,feedback:observations.length,trains:manifest.trainCount,preview,firestoreReads:0,canonicalWrites:0}));
