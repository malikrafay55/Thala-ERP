type Statement={bind(...args:string[]):Statement;first():Promise<{status:string}|null>;all():Promise<{results:unknown[]}>;run():Promise<unknown>}
type Env={DB:{prepare(sql:string):Statement;batch(s:Statement[]):Promise<unknown>};ADMIN_TOKEN:string;STATUS_PKCS8:string}
const response=(body:unknown,status=200)=>Response.json(body,{status,headers:{"cache-control":"no-store"}})
const hex=(data:ArrayBuffer)=>Array.from(new Uint8Array(data),v=>v.toString(16).padStart(2,'0')).join('')
async function authorized(r:Request,e:Env){
if(!e.ADMIN_TOKEN||e.ADMIN_TOKEN.length<32)return false
const digest=async(s:string)=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))
const a=await digest(r.headers.get("Authorization")??""),b=await digest("Bearer "+e.ADMIN_TOKEN)
return a.reduce((n,x,i)=>n|(x^b[i]),0)===0}
export default {async fetch(r:Request,e:Env){
try{
const path=new URL(r.url).pathname,now=new Date().toISOString()
if(path!='/heartbeat'&&path!='/licenses')return response({},404)
if(path==='/licenses'){
if(!await authorized(r,e))return response({},403)
if(r.method==='GET')return response((await e.DB.prepare("SELECT license_id,machine_id,status,health,last_seen,app_version FROM licenses ORDER BY license_id").all()).results)}
if(r.method!=='POST')return response({},405)
const raw=await r.text()
if(raw.length>2048)return response({},413)
const v=JSON.parse(raw) as Record<string,string>
const keys=path==='/heartbeat'?['license_id','machine_id','nonce','app_version','health']:['license_id','machine_id','status']
if(Object.keys(v).length!==keys.length||keys.some(k=>typeof v[k]!=='string'||!/^[a-zA-Z0-9_.-]{1,100}$/.test(v[k]))||!/^[a-f0-9]{64}$/.test(v.machine_id))return response({},400)
if(path==='/licenses'){
if(!['active','renewal_notice','suspended'].includes(v.status))return response({},400)
await e.DB.batch([e.DB.prepare("INSERT INTO licenses(id,created_at,updated_at,created_by,license_id,machine_id,status) VALUES(?,?,?,'vendor',?,?,?) ON CONFLICT(license_id) DO UPDATE SET updated_at=excluded.updated_at,machine_id=excluded.machine_id,status=excluded.status").bind(crypto.randomUUID(),now,now,v.license_id,v.machine_id,v.status),
e.DB.prepare("INSERT INTO history VALUES(?,?,?,'vendor',?,?)").bind(crypto.randomUUID(),now,now,v.license_id,v.status)])
return response({saved:true})}
if(v.health!=="online"||!/^\d+\.\d+\.\d+$/.test(v.app_version)||!/^[-a-f0-9]{36}$/.test(v.nonce))return response({},400)
const row=await e.DB.prepare("UPDATE licenses SET last_seen=?,health=?,app_version=?,updated_at=? WHERE license_id=? AND machine_id=? RETURNING status").bind(now,v.health,v.app_version,now,v.license_id,v.machine_id).first()
if(!row)return response({},403)
const payload=JSON.stringify({license_id:v.license_id,machine_id:v.machine_id,status:row.status,at:Math.floor(Date.now()/1000),nonce:v.nonce})
const key=await crypto.subtle.importKey("pkcs8",Uint8Array.from(atob(e.STATUS_PKCS8),c=>c.charCodeAt(0)),{name:"Ed25519"},false,["sign"])
return response({payload,signature:hex(await crypto.subtle.sign("Ed25519",key,new TextEncoder().encode(payload)))})
}catch{return response({},400)}
}}
