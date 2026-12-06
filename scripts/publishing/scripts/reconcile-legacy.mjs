// No Firebase credential is present in this driver. It can only request the
// scoped, read-only canonical sync; authentication never appears in URLs/logs.
const base='https://railhygiene-feedback-api.kinkate18nic.workers.dev';
const token=process.env.LEGACY_SYNC_TOKEN;
if(!token||token.length<32)throw Error('LEGACY_SYNC_TOKEN is required');
const stepArg=process.argv.find(a=>a.startsWith('--max-steps='));
const maxSteps=stepArg?Number(stepArg.split('=')[1]):2000;
if(!Number.isInteger(maxSteps)||maxSteps<1||maxSteps>2500)throw Error('invalid_max_steps');
const deadline=Date.now()+45*60000;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(endpoint,input={}){
  let failure='sync_request_unavailable';
  for(let attempt=0;attempt<3&&Date.now()<deadline;attempt++){
    try{
      const response=await fetch(`${base}/internal/legacy-sync/${endpoint}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(input),signal:AbortSignal.timeout(20000)});
      const result=await response.json();
      if(response.ok)return result;
      failure=/^[a-z_]+$/.test(result.error||'')?result.error:`sync_http_${response.status}`;
      if(response.status<500)throw Object.assign(Error(failure),{stop:true});
    }catch(error){if(error.stop)throw error;}
    if(attempt<2)await pause(1000*(attempt+1));
  }
  throw Error(failure);
}
try{
  let status=await request('start');
  console.log(JSON.stringify({stage:'started',...status}));
  for(let step=0;step<maxSteps&&Date.now()<deadline&&['scanning','deleting'].includes(status.state);step++){
    status=await request('step',{runId:status.runId});
    if(step%20===0||!['scanning','deleting'].includes(status.state))console.log(JSON.stringify({step:step+1,...status}));
    if(status.busy)await pause(1000);
  }
  if(status.state!=='complete')throw Error(status.reason||'sync_incomplete_checkpoint_retained');
  console.log(JSON.stringify({stage:'complete',...status,canonicalWrites:0}));
}catch(error){
  const safe=/^[a-z_0-9]+$/.test(error.message)?error.message:'sync_failed_details_suppressed';
  console.error(JSON.stringify({error:safe,canonicalWrites:0}));process.exitCode=1;
}
