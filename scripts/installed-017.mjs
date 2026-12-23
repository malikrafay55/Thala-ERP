import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const {TEST_EXE, TEST_INSTALLER, RUNNER_ENVIRONMENT} = process.env;
assert.equal(RUNNER_ENVIRONMENT,"github-hosted");
const pw = randomUUID();
const sig = readFileSync(TEST_INSTALLER+".sig","utf8").trim();
let checks = 0, transfers = 0;
const entry = {signature:sig,url:"http://127.0.0.1:18641/installer.exe"};
const server=createServer((req,res)=>{
 if(req.url==="/latest.json"){
  checks++;
  res.writeHead(200,{"Content-Type":"application/json"});
  res.end(JSON.stringify({version:"0.1.7",notes:"Synthetic update rehearsal",pub_date:new Date().toISOString(),platforms:{"windows-x86_64":entry,"windows-x86_64-nsis":entry}}));
 }else if(req.url==="/installer.exe"){
  transfers++;
  res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":statSync(TEST_INSTALLER).size});
  createReadStream(TEST_INSTALLER).pipe(res);
 }else res.writeHead(404).end();
});
await new Promise(resolve=>server.listen(18641,"127.0.0.1",resolve));
const cdp = "http://127.0.0.1:19273";
async function connect(){
 for(let i=0;i<150;i++){
  await delay(1000);
  const targets = await fetch(cdp+"/json/list").then(r=>r.json()).catch(()=>[]);
  if(!targets.some(t=>t.url.startsWith("http://tauri.localhost"))) continue;
  const browser=await chromium.connectOverCDP(cdp,{timeout:15000});
  const page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("http://tauri.localhost"));
  if(!page) throw Error("Missing Review WebView");
  page.setDefaultTimeout(60000);
  await page.waitForFunction(()=>window.__CLINIC__?.review===true);
  return {browser,page};
 }
 throw Error("WebView2 did not start");
}
const button=(page,name)=>page.getByRole("button",{name,exact:true}).first();
async function login(page,action){
 await button(page,action).waitFor();
 await page.locator('[name="username"]').fill("demo-admin");
 await page.locator('[name="password"]').fill(pw);
 await button(page,action).click();
}
try {
 const { REHEARSAL_PASSWORD, ...env }=process.env;
 env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=19273 --remote-debugging-address=127.0.0.1";
 const app=spawn(TEST_EXE,[],{env,stdio:"ignore",windowsHide:true});
 app.unref();
 const first=await connect();
 await login(first.page,"Create account");
 console.log("Created synthetic owner in installed Review.");
 await button(first.page,"Review update").click();
 await first.page.getByText(/You are using version 0\.1\.6/).waitFor();
 await first.page.getByText("Synthetic update rehearsal").waitFor();
 assert(checks>0);
 console.log("PASS installed 0.1.6 reviewed candidate from local feed.");
 await button(first.page,"Install and restart").click({noWaitAfter:true}).catch(e=>{if(first.browser.isConnected()) throw e});
 for(let i=0;i<180 && first.browser.isConnected();i++)await delay(1000);
 assert(transfers>0);
 assert(!first.browser.isConnected(),"Old WebView did not exit");
 console.log("PASS update downloaded and old WebView exited.");
 const next=await connect();
 const {page}=next;
 const api=await page.evaluate(()=>window.__CLINIC__.url);
 assert.match(api,/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/);
 const authed=page.waitForRequest(r=>r.url().startsWith(api+"/") && !!r.headers().authorization);
 await login(page,"Sign in");
 await page.getByRole("navigation",{name:"Main navigation"}).waitFor();
 const request=await authed;
 const backup=await page.evaluate(async ({api,auth})=>{
   const r=await fetch(api+"/backups",{headers:{Authorization:auth}});
   const body=await r.json();
   return r.ok && body.data.some(j=>j.operation==="safety" && j.status==="verified");
 },{api,auth:request.headers().authorization});
 assert(backup,"Missing verified safety snapshot");
 console.log("PASS automatic restart, migrated account sign-in, new sidebar and verified safety backup.");
 await next.browser.close();
}finally{server.close();}
