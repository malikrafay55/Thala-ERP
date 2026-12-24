import { spawn } from "node:child_process";
import { writeFileSync, createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const {TEST_EXE, TEST_INSTALLER, RUNNER_ENVIRONMENT} = process.env;
assert.equal(RUNNER_ENVIRONMENT,"github-hosted");
if(process.argv[2]==="prepare"){
 for(const [dir,prior] of [[process.env.RUNNER_TEMP+"/previous",true],[process.cwd(),false]]){
  const index=dir+"/index.html";
  writeFileSync(index,readFileSync(index,"utf8").replace("</body>",'<script type="module" src="/src/rehearsal.js"></script></body>'));
  writeFileSync(dir+"/src/rehearsal.js",'import {request} from "./shared/api/client";\n('+driver.toString()+')('+prior+',request);');
 }
 process.exit(0);
}
if(process.argv[2]==="compare"){
 const raw=readFileSync(process.env.CARGO_TARGET_DIR+"/release/thalas.exe");
 const installed=readFileSync(TEST_EXE);
 assert.equal(installed.length,raw.length);
 const marker="__TAURI_BUNDLE_TYPE_VAR_UNK";
 const offset=raw.indexOf(marker);
 const changes=[];
 for(let i=0;i<raw.length;i++) if(raw[i]!==installed[i] && changes.length<10) changes.push(i);
 console.log("Packaging marker offset",offset,"different byte offsets",changes);
 if(changes.length){
  assert(offset>=0 && raw.lastIndexOf(marker)===offset);
  assert.equal(installed.toString("ascii",offset,offset+marker.length),"__TAURI_BUNDLE_TYPE_VAR_NSS");
  raw.write("__TAURI_BUNDLE_TYPE_VAR_NSS",offset,"ascii");
 }
 assert(installed.equals(raw),"Unexplained byte change");
 console.log("PASS installed bytes match candidate with NSIS packaging marker");
 process.exit(0);
}
let completed=false, failed=false;

const sig = readFileSync(TEST_INSTALLER+".sig","utf8").trim();
let checks = 0, transfers = 0;
const entry = {signature:sig,url:"http://127.0.0.1:18641/installer.exe"};
const server=createServer((req,res)=>{
 res.setHeader("Access-Control-Allow-Origin","*");
 if(/^\/stage\/[a-z0-9-]+$/.test(req.url)){
  console.log("Rehearsal",req.url);
  completed ||= req.url==="/stage/verified";
  failed ||= req.url.startsWith("/stage/failure");
  res.writeHead(204).end();
 }else if(req.url==="/latest.json"){
  checks++;
  res.writeHead(200,{"Content-Type":"application/json"});
  res.end(JSON.stringify({version:"0.1.8",notes:"Synthetic update rehearsal",pub_date:new Date().toISOString(),platforms:{"windows-x86_64":entry,"windows-x86_64-nsis":entry}}));
 }else if(req.url==="/installer.exe"){
  transfers++;
  res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Length":statSync(TEST_INSTALLER).size});
  createReadStream(TEST_INSTALLER).pipe(res);
 }else res.writeHead(404).end();
});
await new Promise(resolve=>server.listen(18641,"127.0.0.1",resolve));
async function driver(prior,request){
 const signal=async event=>fetch("http://127.0.0.1:18641/stage/"+event,{cache:"no-store"});
 try{await signal(prior?"baseline":"candidate")}catch{return}
 if(!window.__CLINIC__?.review){await signal("failure-edition");return}
 const until=async f=>{
   for(let i=0;i<300;i++){
    const result=f();if(result)return result;
    await new Promise(r=>setTimeout(r,200));
   }
   throw Error("timeout");
 };
 const button=text=>until(()=>Array.from(document.querySelectorAll("button:enabled")).find(b=>b.textContent.trim()===text));
 const type=(name,text)=>{
   const el=document.querySelector('[name="'+name+'"]');
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,text);
   el.dispatchEvent(new Event("input",{bubbles:true}));
 };
 let stage="login";
 try{
  const enter=await button(prior?"Create account":"Sign in");
  type("username","demo-admin");
  type("password","sample-only-rehearsal-018");
  enter.click();
  if(prior){
    stage="review";
    await signal("account-submitted");
    (await button("Review update")).click();
    stage="check-version";
    await until(()=>document.body.innerText.includes("You are using version 0.1.7") && document.body.innerText.includes("Synthetic update rehearsal"));
    await signal("reviewed");
    stage="install";
    (await button("Install and restart")).click();
    await until(()=>document.querySelector("#update-title")?.closest("dialog")?.querySelector('[role="alert"]'));
    await signal("failure-installer");
  }else{
    stage="sidebar";
    await until(()=>document.querySelector('nav[aria-label="Main navigation"]'));
    stage="font";
    const faces=await document.fonts.load('700 17px "Google Sans Flex"');
    if(!faces.length)throw Error("offline font unavailable");
    await signal("font-loaded");
    stage="backup";
    const rows=(await request("/backups")).data;
    if(!rows.some(j=>j.operation==="safety"&&j.status==="verified"))throw Error("no backup");
    await signal("verified");
  }
 }catch{await signal("failure-"+stage)}
}
try{
 const {REHEARSAL_PASSWORD,...env}=process.env;
 const app=spawn(TEST_EXE,[],{env,stdio:"ignore",windowsHide:true});
 app.unref();
 for(let i=0;i<360&&!completed&&!failed;i++){
   if(i%30===0)console.log("Progress",i,"checks",checks,"transfers",transfers,"old process exit",app.exitCode);
   await delay(1000);
 }
 assert(completed && !failed && checks>0 && transfers>0 && app.exitCode!==null,"Missing update evidence");
 console.log("PASS verified installed update, restart, migrated sign-in and safety backup");
}finally{server.closeAllConnections();server.close()}
