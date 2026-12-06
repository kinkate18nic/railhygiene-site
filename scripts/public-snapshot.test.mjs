import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadPublicSummary} from './public-snapshot.mjs';

test('static loader verifies generation, size, digest and as-of without Firebase fallback',async()=>{
  const summary={lastUpdated:'2026-12-05T00:00:00Z',statsByTrain:{'12345':{trainName:'TEST'}}};
  const text=JSON.stringify(summary)+'\n';
  const pointer={schemaVersion:1,version:'snapshot_123_1',preview:false,trainCount:1,asOf:summary.lastUpdated,files:{'dashboard-summary.json':{path:'snapshot_123_1/dashboard-summary.json',bytes:Buffer.byteLength(text),sha256:createHash('sha256').update(text).digest('hex')}}};
  let calls=0;const fetchImpl=async url=>{assert.ok(url.startsWith('https://railhygiene.in/data/feedback/'));calls++;return new Response(url.endsWith('latest.json')?JSON.stringify(pointer):text);};
  assert.deepEqual(await loadPublicSummary({fetchImpl}),summary);assert.equal(calls,2);
  pointer.preview=true;calls=0;await assert.rejects(loadPublicSummary({fetchImpl}),/Invalid public snapshot/);assert.equal(calls,1);
  pointer.preview=false;pointer.files['dashboard-summary.json'].sha256='0'.repeat(64);await assert.rejects(loadPublicSummary({fetchImpl}),/integrity/);
});
