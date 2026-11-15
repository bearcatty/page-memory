import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadRecorder, postBeta} from '../website/assets/beta-feedback.js';
import {betaApiBase} from '../website/beta.mjs';
const store = () => { const data = new Map(); return {getItem: key => data.get(key), setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)}; };
test('Beta API disabled by default and rejects arbitrary upload endpoints', async () => {
  assert.equal(betaApiBase(), ''); assert.throws(() => betaApiBase('https://other.invalid'));
  let calls = 0;
  await assert.rejects(postBeta('', '/feedback', {}, {fetchImpl: () => { calls++; }}), /disabled/);
  assert.equal(calls, 0);
});
test('Download observation requires separate consent, never waits or throws on network failure', async () => {
  const bodies = [], recorder = downloadRecorder({base: '/api/v1', version: '0.4.0', storage: store(), uuid: () => 'local-test-id', fetchImpl: async (url, args) => { bodies.push(JSON.parse(args.body)); throw new Error('offline'); }});
  recorder.click(); assert.equal(bodies.length, 0);
  recorder.setConsent(true); assert.equal(recorder.click(), undefined);
  await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(bodies, [{schema_version: 1, click_id: 'local-test-id', version: '0.4.0'}]);
  recorder.setConsent(false); recorder.click(); assert.equal(bodies.length, 1);
});
test('Withdrawing click consent aborts pending sends and does not create new ones', async () => {
  let observed, calls = 0;
  const recorder = downloadRecorder({base: '/api/v1', version: '0.4.0', storage: store(), uuid: () => 'test', fetchImpl: (_url, args) => { calls++; observed = args.signal; return new Promise((_resolve, reject) => args.signal.addEventListener('abort', () => reject(new Error('aborted')))); }});
  recorder.setConsent(true); recorder.click(); assert.equal(calls, 1); recorder.setConsent(false);
  assert.equal(observed.aborted, true); recorder.click(); assert.equal(calls, 1);
});

test('Deleted feedback preserves the permanent server error code without reporting a receipt',async()=>{
 let calls=0;
 await assert.rejects(postBeta('/api/v1','/feedback',{request_id:'retained-id'},{fetchImpl:async()=>{calls++;return {ok:false,status:410,json:async()=>({ok:false,error:{code:'feedback_deleted',retryable:false}})};}}),/feedback_deleted/);
 assert.equal(calls,1);
});
