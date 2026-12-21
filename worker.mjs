import {grade} from './grader.mjs';
const keyHash='5e2bd9742da5b51469e7944c3823d079e45ce123fe59f0d2ad5c34ee91b6c510';
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
const reply=(data,status=200)=>Response.json(data,{status,headers:{'cache-control':'no-store','X-Content-Type-Options':'nosniff'}});
const bad=(s=400)=>reply({error:s},s);
const roomOf=s=>String(s||'').normalize('NFC').toUpperCase().replace(/[\s-]/gu,'').replace(/^(\d+)A$/,'$1А').replace(/^(\d+)B$/,'$1В');
const nameOf=s=>String(s||'').normalize('NFC').trim().replace(/\s+/gu,' ');
const classLifetime=30*86400000;
const setup=[
 'CREATE TABLE IF NOT EXISTS classrooms(room TEXT PRIMARY KEY,code TEXT UNIQUE NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pupils(id INTEGER PRIMARY KEY, archived INTEGER DEFAULT 0, label TEXT NOT NULL, room TEXT NOT NULL, code TEXT UNIQUE NOT NULL, UNIQUE(room,label))',
 'CREATE TABLE IF NOT EXISTS roster(pid INTEGER PRIMARY KEY REFERENCES pupils(id))',
 'CREATE TABLE IF NOT EXISTS runs(ticket TEXT PRIMARY KEY,pid INTEGER NOT NULL REFERENCES pupils(id),sec INTEGER,seed INTEGER,started INTEGER,finished INTEGER,scores TEXT)',
 'CREATE INDEX IF NOT EXISTS history ON runs(finished,pid)',
 'CREATE INDEX IF NOT EXISTS pending ON runs(pid,started)'
];
const code=()=>Array.from(crypto.getRandomValues(new Uint8Array(12)),v=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v%32]).join('');
async function api(req,db,path){
 if(req.method!=='POST'||req.headers.get('content-type')!=='application/json'||req.headers.get('origin')!==new URL(req.url).origin)return bad(403);
 const raw=await req.text();
 if(raw.length>16000)return bad(413);
 let b;try{b=JSON.parse(raw)}catch{return bad()}
 if(!b||typeof b!=='object')return bad();
 const sql=(s,...args)=>args.length?db.prepare(s).bind(...args):db.prepare(s);
 if(path.startsWith('/api/teacher/')){
  const token=req.headers.get('authorization')||'';
  if(!/^Bearer [\w-]{43}$/.test(token)||await hash(token.slice(7))!==keyHash)return bad(401);
  if(path.endsWith('/init')){
   await db.batch(setup.map(s=>sql(s)));
   await sql('DELETE FROM runs WHERE finished IS NULL AND started < CASE WHEN substr(ticket,1,1)=\'g\' THEN ? ELSE ? END',Date.now()-classLifetime,Date.now()-86400000).run();
   return reply({ok:true});
  }
  if(path.endsWith('/rooms')){
   const room=roomOf(b.room);
   if(b.action){
    if(!/^[\p{L}\d]{1,15}$/u.test(room))return bad();
    const c=code().slice(0,8);
    if(b.action==='new')await sql('INSERT OR IGNORE INTO classrooms(room,code) VALUES(?,?)',room,c).run();
    else if(b.action==='rotate')await sql('UPDATE classrooms SET code=? WHERE room=?',c,room).run();
    else if(b.action==='off')await sql('DELETE FROM classrooms WHERE room=?',room).run();
    else return bad();
   }
   return reply((await sql('SELECT room,code FROM classrooms ORDER BY room').all()).results);
  }
  if(path.endsWith('/add')){
   const room=roomOf(b.room),names=b.names;
   if(!/^[\p{L}\d][\p{L}\d -]{0,14}$/u.test(room||'')||!Array.isArray(names)||!names.length||names.length>60||names.some(n=>typeof n!=='string'||!/^\p{L}[\p{L}\p{M}\d .’'_-]{0,69}$/u.test(n)))return bad();
   const previous=(await sql('SELECT label FROM pupils WHERE room=?',room).all()).results;
   const key=n=>nameOf(n).toLowerCase();
   const list=names.map(n=>({label:previous.find(x=>key(x.label)===key(n))?.label||nameOf(n),code:code()}));
   const result=await db.batch(list.map(x=>sql('INSERT OR IGNORE INTO pupils(room,label,code) VALUES(?,?,?)',room,x.label,x.code)));
   await db.batch(list.map(x=>sql('INSERT OR IGNORE INTO roster(pid) SELECT id FROM pupils WHERE room=? AND label=?',room,x.label)));
   return reply(list.filter((x,i)=>result[i].meta.changes));
  }
  if(path.endsWith('/archive')){
   if(!Number.isInteger(b.id)||typeof b.off!=='boolean')return bad();
   const result=await db.batch([sql('UPDATE pupils SET archived=?,code=? WHERE id=?',b.off?1:0,code(),b.id),sql('DELETE FROM runs WHERE pid=? AND finished IS NULL',b.id)]);
   return reply({ok:!!result[0].meta.changes});
  }
  if(path.endsWith('/replace')){
   const c=code();
   const result=await db.batch([sql('UPDATE pupils SET code=? WHERE id=?',c,b.id),sql('DELETE FROM runs WHERE pid=? AND finished IS NULL',b.id)]);
   return result[0].meta.changes?reply({code:c}):bad();
  }
  if(path.endsWith('/list')){
   const data=await db.batch([sql('SELECT id,label,room,archived FROM pupils ORDER BY room,label'),sql('SELECT rowid AS seq,pid,sec,finished,scores,substr(ticket,1,1)=\'g\' AS shared FROM runs WHERE finished IS NOT NULL AND rowid>? ORDER BY rowid LIMIT 2000',Number(b.after)||0)]);
   return reply({people:data[0].results,runs:data[1].results});
  }
  return bad(404);
 }
 if(path==='/api/roster'){
  if(typeof b.code!=='string'||!/^[A-Z2-9]{8}$/.test(b.code)||typeof b.room!=='string')return bad(403);
  const group=await sql('SELECT room FROM classrooms WHERE code=?',b.code).first();
  if(!group||(roomOf(b.room)&&roomOf(b.room)!==group.room))return bad(403);
  const rows=(await sql('SELECT id,label,pupils.code FROM pupils JOIN roster ON pid=id WHERE room=? AND archived=0 ORDER BY label',group.room).all()).results;
  const shorts=rows.map(r=>{const [family,...rest]=nameOf(r.label).split(' ');return [family,rest.join(' ')]});
  const pupils=await Promise.all(rows.map(async(r,i)=>{
   const [family,name]=shorts[i];
   let k=1;
   while(k<name.length&&shorts.some(([f,n],j)=>i!==j&&f.toLowerCase()===family.toLowerCase()&&n.toLowerCase().slice(0,k)===name.toLowerCase().slice(0,k)))k++;
   return {id:r.id,slot:(await hash("practice:"+r.code)).slice(0,32),label:family+(name?' '+name.slice(0,k)+(k<name.length?'.':''):'')};
  }));
  return reply({room:group.room,pupils})
 }
 if(path==='/api/start'){
  if(![1,2,4,5].includes(b.sec)||typeof b.code!=='string'||typeof b.room!=='string')return bad();
  const shared=/^[A-Z2-9]{8}$/.test(b.code);
  let p;
  if(shared){
   const group=await sql('SELECT room FROM classrooms WHERE code=?',b.code).first();
   if(!group||(roomOf(b.room)&&roomOf(b.room)!==group.room))return bad(403);
   if(!Number.isSafeInteger(b.pid))return bad(403);
   p=await sql('SELECT id FROM pupils JOIN roster ON pid=id WHERE id=? AND room=? AND archived=0',b.pid,group.room).first();
  }else{
   if(!/^\w{12}$/.test(b.code))return bad();
   p=await sql('SELECT id FROM pupils WHERE code=? AND room=? AND archived=0',b.code,b.room).first();
  }
  if(!p)return bad(403);
  const now=Date.now(),uuid=crypto.randomUUID(),ticket=shared?'g'+uuid.slice(1):uuid,seed=crypto.getRandomValues(new Uint32Array(1))[0];
  // A reference alone cannot submit work. Recheck class, membership and section first.
  if(b.resume){
   if(!shared||typeof b.resume!=='string'||!/^[a-f0-9]{64}$/.test(b.resume)||!Number.isInteger(b.seed))return bad();
   const candidates=await sql("SELECT ticket,seed,started,finished,scores FROM runs WHERE pid=? AND sec=? AND seed=? AND substr(ticket,1,1)='g'",p.id,b.sec,b.seed).all();
   for(const run of candidates.results){
    if(await hash(run.ticket)!==b.resume)continue;
    if(run.finished)return reply({finished:true,scores:JSON.parse(run.scores)});
    if(now-run.started>classLifetime)return bad(410);
    if(b.restart===true){
     const changed=await sql('UPDATE runs SET ticket=?,started=?,seed=? WHERE ticket=? AND finished IS NULL',ticket,now,seed,run.ticket).run();
     if(!changed.meta.changes)return bad(409);
     return reply({ticket,seed,ref:await hash(ticket)});
    }
    return reply({ticket:run.ticket,seed:run.seed,ref:b.resume});
   }
   return bad(410)
  }
  const count=await sql('SELECT count(*) AS n FROM runs WHERE pid=? AND started>?',p.id,now-3600000).first();
  if(count.n>=60)return bad(429);
  await sql('INSERT INTO runs(ticket,pid,sec,seed,started) VALUES(?,?,?,?,?)',ticket,p.id,b.sec,seed,now).run();
  return reply(shared?{ticket,seed,ref:await hash(ticket)}:{ticket,seed});
 }
 if(path==='/api/finish'){
  if(typeof b.ticket!=='string'||b.ticket.length!==36)return bad();
  const r=await sql('SELECT * FROM runs WHERE ticket=?',b.ticket).first();
  if(!r)return bad(403);
  if(r.finished)return reply({scores:JSON.parse(r.scores)});
  if(Date.now()-r.started>(r.ticket.startsWith('g')?classLifetime:86400000))return bad(403);
  if(!Array.isArray(b.answers)||b.answers.some(v=>!Array.isArray(v)||v.length!==2||v.some(x=>typeof x!=='string'||x.length>150)))return bad();
  const scores=grade(r.sec,r.seed,b.answers);
  if(!scores)return bad();
  await sql('UPDATE runs SET scores=?,finished=? WHERE ticket=? AND finished IS NULL',JSON.stringify(scores),Date.now(),b.ticket).run();
  const saved=await sql('SELECT scores FROM runs WHERE ticket=?',b.ticket).first();
  return saved?reply({scores:JSON.parse(saved.scores)}):bad(409);
 }
 return bad(404)
}
export default {async fetch(req,env){
 const path=new URL(req.url).pathname;
 try{return await api(req,env.DB,path)}catch{return bad(503)}
}};
