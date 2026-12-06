// Static public data only. No Firebase fallback when this backend is selected.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';

export const PUBLIC_DATA_BASE='https://railhygiene.in/data/feedback/';

export async function loadPublicSummary({fetchImpl=fetch,base=PUBLIC_DATA_BASE,directory=null}={}){
  if(base!==PUBLIC_DATA_BASE)throw Error('Unexpected public data origin');
  const get=async(url,max)=>{
    if(directory){
      const relative=url.slice(base.length);
      if(!/^(latest\.json|snapshot_\d+_\d+\/dashboard-summary\.json)$/.test(relative))throw Error('Invalid local snapshot path');
      const bytes=await readFile(path.join(directory,relative));if(bytes.length>max)throw Error('Public snapshot exceeds transfer guard');return bytes;
    }
    const response=await fetchImpl(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error(`Public snapshot unavailable (${response.status})`);
    const reader=response.body.getReader(),chunks=[];let size=0;
    while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('Public snapshot exceeds transfer guard');}chunks.push(value);}
    return Buffer.concat(chunks);
  };
  const pointer=JSON.parse((await get(base+'latest.json',32*1024)).toString());
  const file=pointer.files?.['dashboard-summary.json'];
  if(pointer.schemaVersion!==1||pointer.preview||!/^snapshot_\d+_\d+$/.test(pointer.version||'')||file?.path!==`${pointer.version}/dashboard-summary.json`||!Number.isSafeInteger(file.bytes)||file.bytes<1||file.bytes>64*1024*1024||!/^[a-f0-9]{64}$/.test(file.sha256||''))throw Error('Invalid public snapshot manifest');
  const bytes=await get(base+file.path,file.bytes);
  if(bytes.length!==file.bytes||createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('Public snapshot integrity check failed');
  const summary=JSON.parse(bytes.toString());
  if(summary.lastUpdated!==pointer.asOf||!summary.statsByTrain||typeof summary.statsByTrain!=='object'||Array.isArray(summary.statsByTrain)||Object.keys(summary.statsByTrain).length!==pointer.trainCount)throw Error('Public snapshot metadata mismatch');
  return summary;
}
