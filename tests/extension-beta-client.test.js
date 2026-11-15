import test from "node:test";
import assert from "node:assert/strict";
import {createBetaClient,betaOrigin} from "../extension/beta-client.js";
const feedbackId=`F-${crypto.randomUUID()}`;
function harness(options={}) {
 const values={};const calls=[];
 const storage={get:async key=>({[key]:structuredClone(values[key])}),set:async patch=>Object.assign(values,structuredClone(patch)),remove:async keys=>{for(const key of Array.isArray(keys)?keys:[keys])delete values[key];}};
 const reply=body=>({ok:true,status:200,json:async()=>body,headers:{get:()=>null}});
 const fetcher=async(url,init)=>{calls.push({url,body:JSON.parse(init.body),init});return options.network ? options.network(url,init,reply) : reply(url.endsWith("/events")?{ok:true,accepted:JSON.parse(init.body).events.length,duplicates:0}:{ok:true,feedback_id:feedbackId,duplicate:false});};
 const client=createBetaClient({storage,fetcher,base:"https://api.example.test",version:"0.4.0",platform:"mac",permission:async()=>true,...options.client});
 return {client,values,calls,storage};
}
test("Without consent events create neither IDs nor requests; empty configuration cannot enable",async()=>{
 const h=harness();assert.equal(await h.client.recordEvent("history_mode_enabled"),false);await h.client.flush();
 assert.equal(h.values.betaState,undefined);assert.equal(h.calls.length,0);
 const unconfigured=harness({client:{base:""}});await assert.rejects(()=>unconfigured.client.setConsent(true));assert.equal(unconfigured.calls.length,0);
});
test("Consent does not backfill previous history mode; future event names dedupe and payload is bounded",async()=>{
 const h=harness();await h.client.recordEvent("history_mode_enabled");await h.client.setConsent(true);
 assert.deepEqual(h.values.betaState.queue.map(e=>e.name),["consent_enabled"]);
 await h.client.recordEvent("history_mode_enabled");await h.client.recordEvent("history_mode_enabled");await h.client.flush();await h.client.flush();
 assert.equal(h.calls.length,1);assert.deepEqual(Object.keys(h.calls[0].body).sort(),["events","instance_id","schema_version"]);
 assert.deepEqual(h.calls[0].body.events.map(e=>e.name),["consent_enabled","history_mode_enabled"]);
 assert.ok(h.calls[0].body.events.every(e=>Object.keys(e).sort().join() === "event_id,name,platform,version"));
 assert.equal(h.calls[0].init.credentials,"omit");assert.equal(h.calls[0].init.redirect,"error");
});
test("Withdrawal aborts an in-flight event request and clears queued events/ID before future flush",async()=>{
 let started;const ready=new Promise(r=>started=r);
 const h=harness({network:async(url,init)=>new Promise((resolve,reject)=>{started();init.signal.addEventListener("abort",()=>reject(new Error("aborted")),{once:true});})});
 await h.client.setConsent(true);const pending=h.client.flush();await ready;
 await h.client.setConsent(false);await pending;await h.client.flush();
 assert.equal(h.calls.length,1);assert.equal(h.values.betaState.consent,false);assert.equal(h.values.betaState.instanceId,null);assert.deepEqual(h.values.betaState.queue,[]);
});
test("Offline event retries retain event IDs; rejection of arbitrary event names",async()=>{
 let offline=true,clock=1;const h=harness({client:{now:()=>clock},network:async(url,init,reply)=>{if(offline)throw new Error("offline");return reply({ok:true,accepted:1,duplicates:0});}});
 await h.client.setConsent(true);const id=h.values.betaState.queue[0].event_id;await h.client.flush();assert.equal(h.values.betaState.queue[0].event_id,id);
 offline=false;clock=99999999;await h.client.flush();assert.equal(h.calls[1].body.events[0].event_id,id);assert.equal(h.values.betaState.queue.length,0);
 await assert.rejects(()=>h.client.recordEvent("page_saved"));
});
test("Anonymous feedback stays unlinked even with telemetry consent; only explicit linkage adds instance",async()=>{
 const h=harness();await h.client.setConsent(true);
 await h.client.submitFeedback({category:"problem",message:"A useful report",email:"",linkInstance:false});
 assert.equal(h.calls[0].body.instance_id,undefined);assert.equal(h.calls[0].body.email,undefined);
 const duplicate=await h.client.submitFeedback({category:"problem",message:"A useful report",email:"",linkInstance:false});
 assert.equal(duplicate.feedback_id,feedbackId);assert.equal(h.calls.length,1);
 await h.client.submitFeedback({category:"suggestion",message:"Another report",email:"volunteer@example.com",linkInstance:true});
 assert.equal(h.calls[1].body.link_instance,true);assert.equal(h.calls[1].body.instance_id,h.values.betaState.instanceId);
 assert.equal(h.calls[1].body.email,"volunteer@example.com");
});
test("Feedback retry keeps the same request ID across client restarts and requires a real receipt",async()=>{
 let offline=true;const h=harness({network:async(url,init,reply)=>{if(offline)throw new Error("timeout");return reply({ok:true,feedback_id:feedbackId,duplicate:true});}});
 const form={category:"other",message:"Offline report",linkInstance:false};
 await assert.rejects(()=>h.client.submitFeedback(form));const requestId=h.values.betaFeedbackDraft.payload.request_id;assert.ok(requestId);
 offline=false;await h.client.submitFeedback(form);assert.equal(h.calls[1].body.request_id,requestId);assert.equal(h.values.betaFeedbackDraft,undefined);
 const malformed=harness({network:async(url,init,reply)=>reply({ok:true})});await assert.rejects(()=>malformed.client.submitFeedback(form),/真实反馈编号|real feedback reference/);assert.ok(malformed.values.betaFeedbackDraft);
});
test("Feedback rejects unknown fields, invalid email and invalid origins before sending",async()=>{
 const h=harness();await assert.rejects(()=>h.client.submitFeedback({category:"other",message:"hi",url:"https://private.test"}));
 await assert.rejects(()=>h.client.submitFeedback({category:"other",message:"hi",email:"bad"}));assert.equal(h.calls.length,0);
 assert.throws(()=>betaOrigin("http://external.test"));assert.throws(()=>betaOrigin("https://name:secret@api.test"));assert.equal(betaOrigin("http://127.0.0.1:8787"),"http://127.0.0.1:8787");
});

test("Feedback respects Retry-After while retaining the same pending request",async()=>{
 let clock=1,limited=true;
 const h=harness({client:{now:()=>clock},network:async(url,init,reply)=>limited?{ok:false,status:429,headers:{get:()=>"120"}}:reply({ok:true,feedback_id:feedbackId})});
 const form={category:"other",message:"Rate limited report"};
 await assert.rejects(()=>h.client.submitFeedback(form));const id=h.values.betaFeedbackDraft.payload.request_id;
 await assert.rejects(()=>h.client.submitFeedback(form),/限流|rate limited/i);assert.equal(h.calls.length,1);
 clock=120002;limited=false;await h.client.submitFeedback(form);assert.equal(h.calls[1].body.request_id,id);
});

test("A malformed API configuration disables optional networking without breaking local client construction",async()=>{
 const h=harness({client:{base:"http://external.test"}});assert.equal((await h.client.status()).configured,false);assert.match((await h.client.status()).error,/配置无效|Invalid feedback service configuration/);await h.client.flush();assert.equal(h.calls.length,0);
});
test("Consent and queue cannot transfer to a different configured service origin",async()=>{
 const h=harness();await h.client.setConsent(true);
 const other=createBetaClient({storage:h.storage,base:"https://another.example.test",version:"0.4.0",fetcher:async()=>{throw new Error("must not send");},permission:async()=>true});
 assert.equal((await other.status()).consent,false);assert.equal((await other.status()).queued,0);await other.flush();
});

test("Deleted feedback 410 is permanent and never queued for background retry",async()=>{
 const h=harness({network:async()=>({ok:false,status:410,headers:{get:()=>null}})});
 await assert.rejects(()=>h.client.submitFeedback({category:"problem",message:"Synthetic deleted report"}),error=>error.retryable===false && /已被删除|was deleted/.test(error.message) && /清除本机草稿|Clear local draft/.test(error.message));
 assert.equal(h.calls.length,1);assert.equal(h.values.betaFeedbackReceipt,undefined);
 assert.ok(h.values.betaFeedbackDraft.payload.request_id);
 await h.client.flush();
 const restarted=createBetaClient({storage:h.storage,fetcher:async()=>{throw new Error('Unexpected retry');},base:"https://api.example.test",version:"0.4.0",permission:async()=>true});
 await restarted.flush();assert.equal(h.calls.length,1);
 await restarted.clearDraft();assert.equal(h.values.betaFeedbackDraft,undefined);
});
