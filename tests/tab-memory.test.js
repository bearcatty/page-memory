import test from "node:test";
import assert from "node:assert/strict";
import {mergeTabMetadata, removeRedirectEvent, normalizeTabMemory, MAX_TAB_OPENS, tabObservation, tabStopKey} from "../extension/tab-memory.js";
import {mergeCapture, filterRecords, DEFAULT_SETTINGS, canonicalUrl, localDateKey} from "../extension/core.js";
const event = (overrides = {}) => ({url: "https://example.com/article?utm_source=x", title: "Unopened article", eventId: "open1", openedAt: 1000, ...overrides});
test("Tab memory is off by default, with no body/history invented for an unopened link", () => {
  assert.equal(DEFAULT_SETTINGS.tabMemoryEnabled, false);
  const r = mergeTabMetadata(undefined, event());
  assert.equal(r.id, "https://example.com/article"); assert.equal(r.text, ""); assert.equal(r.summary, "");
  assert.deepEqual(r.visits, []); assert.equal(r.tabMemory.pending, true); assert.equal(r.captureStatus, "link");
});
test("Late titles and repeated events do not inflate opens; reopen stays the same URL", () => {
  const first = mergeTabMetadata(undefined, event());
  const late = mergeTabMetadata(first, event({title: "Late title", newOpen: false}));
  assert.equal(late.title, "Late title"); assert.equal(late.tabMemory.openCount, 1);
  const again = mergeTabMetadata(late, event({eventId: "open2", openedAt: 2000}));
  assert.equal(again.id, first.id); assert.equal(again.tabMemory.openCount, 2);
  assert.equal(again.tabMemory.firstOpened, 1000); assert.equal(again.tabMemory.lastOpened, 2000);
});
test("Metadata and body capture merge both ways without downgrading organization", () => {
  const link = mergeTabMetadata(undefined, event());
  link.tabMemory.pending = false;
  const body = mergeCapture({...link, tags: ["keep"], archived: true, starred: true}, {url: link.url, title: "Article title", text: "A meaningful article sentence. ".repeat(30), navigationId: "doc1"}, 1500);
  const meta = mergeTabMetadata(body, event({title: "Loading", eventId: "open2", openedAt: 2000}));
  assert.equal(meta.text, body.text); assert.equal(meta.title, "Article title"); assert.deepEqual(meta.tags, ["keep"]);
  assert.equal(meta.archived, true); assert.equal(meta.starred, true); assert.equal(meta.tabMemory.pending, false);
  assert.equal(meta.lastVisited, 1500); assert.equal(meta.tabMemory.lastOpened, 2000); assert.deepEqual(meta.visits, [1500]);
});
test("Bounded opens stay bounded; updating an old live tab does not append it again", () => {
  let record;
  for(let i=0;i<100;i++) record=mergeTabMetadata(record,event({eventId:`open${i}`,openedAt:1000+i}));
  assert.equal(record.tabMemory.opens.length, MAX_TAB_OPENS); assert.equal(record.tabMemory.openCount,100);
  const after=mergeTabMetadata(record,event({eventId:"open0",newOpen:false}));
  assert.equal(removeRedirectEvent(record,"open99").tabMemory.firstOpened,1000);
  assert.equal(after.tabMemory.openCount,100); assert.equal(after.tabMemory.opens.length,MAX_TAB_OPENS);
});
test("Redirect removes only its provisional open, preserving other opens/body/user edits", () => {
  const provisional=mergeTabMetadata(undefined,event());
  assert.equal(removeRedirectEvent(provisional,"open1"),null);
  const another=mergeTabMetadata(provisional,event({eventId:"open2",openedAt:2000}));
  assert.equal(removeRedirectEvent(another,"open1").tabMemory.openCount,1);
  const kept=removeRedirectEvent({...provisional,tags:["keep"]},"open1");
  assert.deepEqual(kept.tags,["keep"]); assert.equal(kept.tabMemory,undefined);
});
test("Routes keep meaningful hashes/query distinct, tracking-only variants merge", () => {
  assert.notEqual(canonicalUrl("https://x.test/#/one"),canonicalUrl("https://x.test/#/two"));
  assert.notEqual(canonicalUrl("https://x.test/?id=1"),canonicalUrl("https://x.test/?id=2"));
  assert.equal(mergeTabMetadata(undefined,event()).url,"https://example.com/article");
});
test("Tab filters use opening dates even without body visits, include archived records and honor pending", () => {
  const time=new Date(2026,10,15,12).getTime();
  const record=mergeTabMetadata(undefined,event({openedAt:time})); record.archived=true;
  const filters={view:"tabs",query:"example.com",from:localDateKey(time),to:localDateKey(time)};
  assert.equal(filterRecords([record],{...filters,tabStatus:"pending"}).length,1);
  assert.equal(filterRecords([record],{...filters,tabStatus:"done"}).length,0);
  assert.equal(filterRecords([record],{...filters,from:"2099-01-01"}).length,0);
  assert.equal(filterRecords([record],{view:"all"}).length,0);
});
test("Backup tab metadata validates timestamps, bounds sources and does not infer referrers", () => {
  const r=mergeTabMetadata(undefined,event({source:{url:"https://source.test/post",title:"Parent",kind:"opener"}}));
  assert.deepEqual(normalizeTabMemory(r.tabMemory),r.tabMemory);
  assert.equal(normalizeTabMemory({firstOpened:100,lastOpened:1}),undefined);
  const invalid=normalizeTabMemory({...r.tabMemory,opens:[{eventId:"e",openedAt:1000,source:{url:"javascript:alert(1)"}}]});
  assert.equal(invalid.opens[0].source,null);
});

test("Title updates during navigation do not turn a new destination into an old-page redirect", () => {
  const initial={url:"https://example.com/a",eventId:"a",openedAt:1000,ready:true,source:null};
  const observation=(previous,url,info,now=2000)=>tabObservation(previous,{title:"",status:info.status||"loading"},info,{url,source:null,eventId:"new",now});
  const loading=observation(initial,initial.url,{status:"loading"});assert.equal(loading.deferred,true);
  const title=observation(loading.state,initial.url,{title:"Loading"});assert.equal(title.state.nextNavigation,true);
  const destination=observation(title.state,"https://example.com/b",{url:"https://example.com/b"});
  assert.equal(destination.newOpen,true);assert.equal(destination.from,null);assert.equal(destination.state.eventId,"new");
  const redirect=observation(destination.state,"https://example.com/final",{url:"https://example.com/final"});
  assert.equal(redirect.newOpen,false);assert.equal(redirect.from,"https://example.com/b");
});

test("A later navigation does not inherit the initial opener as a fabricated new source", () => {
  const source={url:"https://social.test/post",title:"Parent",kind:"opener"};
  const result=tabObservation({url:"https://example.com/a",ready:true,eventId:"a",openedAt:1000,source},{status:"loading",title:"B"},{url:"https://example.com/b"},{url:"https://example.com/b",source,eventId:"b",now:2000});
  assert.equal(result.state.source,null);
});

test("Late reliable opener fills the same event without increasing opens or replacing organization",()=>{
 const first=mergeTabMetadata(undefined,event());
 const source={url:"https://parent.test/post",title:"Actual parent",kind:"opener"};
 const next=mergeTabMetadata({...first,tags:["keep"]},event({source,newOpen:false}));
 assert.equal(next.tabMemory.openCount,1);assert.equal(next.tabMemory.opens.length,1);assert.deepEqual(next.tabMemory.opens[0].source,source);assert.deepEqual(next.tags,["keep"]);
});
test("Clear suppression fingerprints canonicalize URL variants without retaining raw URLs",async()=>{
 const url="https://private.example/path?secret=sensitive&utm_source=x";
 const key=await tabStopKey(url);assert.match(key,/^sha256:[0-9a-f]{64}$/);assert.ok(!key.includes("private"));assert.ok(!key.includes("sensitive"));assert.equal(key,await tabStopKey("https://private.example/path?secret=sensitive"));
});
