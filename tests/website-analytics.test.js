import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {analyticsSettings,analyticsAllowedRoute} from "../website/analytics.mjs";
const config={domain:"https://shiye.app"};
const token="0123456789abcdef0123456789abcdef";
const loader=readFileSync(new URL("../website/assets/analytics.js",import.meta.url),"utf8");
test("Analytics remains disabled until a real site token is configured",()=>{
  assert.equal(analyticsSettings(config).enabled,false);
  assert.equal(analyticsSettings({...config,cloudflareWebAnalyticsToken:token}).enabled,true);
  assert.equal(analyticsSettings({...config,cloudflareWebAnalyticsToken:token},"").enabled,false);
  assert.throws(()=>analyticsSettings(config,'<script>alert(1)</script>'));
  assert.throws(()=>analyticsSettings(config,"account-api-key"));
});
test("Instrumentation is allowed only on public information pages",()=>{
  for(const route of ["","download","help","privacy"]) assert.equal(analyticsAllowedRoute(route),true);
  for(const route of ["app","demo","404","feedback","account","demo/workspace/app.html"]) assert.equal(analyticsAllowedRoute(route),false);
});
function simulate(hostname,protocol,pathname="/",data={token,hostname:"shiye.app"}) {
  const inserted=[];
  runInNewContext(loader,{
    location:{hostname,protocol,pathname},
    document:{currentScript:{dataset:data},createElement:()=>({dataset:{}}),head:{append:script=>inserted.push(script)}}
  });
  return inserted;
}
test("Loader never sends measurements from local, staging, insecure or private contexts",()=>{
  assert.equal(simulate("localhost","http:").length,0);
  assert.equal(simulate("127.0.0.1","https:").length,0);
  assert.equal(simulate("staging.shiye.app","https:").length,0);
  assert.equal(simulate("shiye.app","http:").length,0);
  assert.equal(simulate("shiye.app","https:","/demo/workspace/app.html").length,0);
  assert.equal(simulate("shiye.app","https:","/app/").length,0);
  assert.equal(simulate("shiye.app","https:","/",{}).length,0);
});
test("Production loader uses only official beacon with public site token",()=>{
  const [script]=simulate("shiye.app","https:","/download/");
  assert.equal(script.src,"https://static.cloudflareinsights.com/beacon.min.js");
  assert.deepEqual(JSON.parse(script.dataset.cfBeacon),{token});
  assert.equal(script.defer,true);
  assert.equal(script.type,"module");
});
