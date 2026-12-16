import worker from "./src/index.ts"
import assert from "node:assert/strict"
import {DatabaseSync} from "node:sqlite"
import {readFileSync} from "node:fs"
const db=new DatabaseSync(":memory:");db.exec(readFileSync(new URL("migrations/0001_control.sql",import.meta.url),"utf8"))
const key=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"])
const env={ADMIN_TOKEN:crypto.randomUUID(),STATUS_PKCS8:Buffer.from(await crypto.subtle.exportKey('pkcs8',key.privateKey)).toString('base64'),DB:{prepare(sql){const q=db.prepare(sql);return {bind(...args){return{run:()=>q.run(...args),first:()=>q.get(...args)}},all:()=>({results:q.all()})}},batch:items=>items.map(i=>i.run())}}
const send=(path,v,admin=false)=>worker.fetch(new Request('https://example.invalid/'+path,{method:"POST",body:JSON.stringify(v),headers:admin?{authorization:'Bearer '+env.ADMIN_TOKEN}:{}}),env)
const id={machine_id:"a".repeat(64),license_id:"test"}
const health={...id,nonce:crypto.randomUUID(),health:"online",app_version:"1.0.0"}
assert.equal((await send("licenses",id)).status,403)
assert.equal((await send("heartbeat",health)).status,403)
for(const status of ["active","renewal_notice","suspended"]){
assert.equal((await send("licenses",{...id,status},true)).status,200)
const {payload,signature}=await (await send("heartbeat",health)).json()
assert.equal(JSON.parse(payload).status,status)
assert(await crypto.subtle.verify("Ed25519",key.publicKey,Buffer.from(signature,'hex'),Buffer.from(payload)))}
assert.equal((await send("heartbeat",{...health,patient:"forbidden"})).status,400)
assert.equal(db.prepare('select count(*) n from history').get().n,3)
console.log("PASS local Worker status controls, D1 SQL, minimal heartbeat, signed responses and authorization")
