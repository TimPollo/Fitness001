/*
 * FitPlan video-result import and per-set technique notes.
 * Uses the existing Supabase training_entries schema. The name retains the
 * human-readable exercise name, with a versioned JSON suffix for the note.
 * Existing rows are never reassigned. A receipt is issued only after readback.
 */
(function(global){
'use strict';
const TAG='\n[fitplan-gym-v1]';
const PENDING='fitplan-gym-import-pending-v1';
const FOCUS_URL='https://timpollo.github.io/FocusApp-/';
const RECEIPT_PREFIX='fitplan-gym-receipt:';
const defaults={
 'db-flat-bench-press':[8,10,11,6],'db-incline-bench-press':[8,10,11,6],'close-grip-barbell-bench-press':[8,10,11,6],
 'lat-pulldown':[8,10,11,6],'chest-supported-cable-row':[8,10,11,6],'belt-squat':[8,10,11,6],
 'barbell-rdl':[6,10,11,6],'seated-db-shoulder-press':[8,10,11,6],
 'seated-bayesian-curl':[8,12,13,6],'cable-rope-hammer-curl':[8,12,13,6],'cable-spider-curl':[8,12,13,6],
 'incline-cable-fly':[10,15,16,8],'high-to-low-cable-fly':[10,15,16,8],
 'cuffed-lateral-raise':[12,20,21,10],'db-reverse-fly':[12,20,21,10],
 'seated-overhead-rope-extension':[10,15,16,8],'unilateral-prone-leg-curl':[10,15,16,8],
 'unilateral-leg-extension':[10,15,16,8],'calf-raise-block':[10,15,16,8],
 'kneeling-cable-crunch':[10,15,16,8],'straight-arm-pulldown':[10,15,16,8]
};
const $=id=>document.getElementById(id);
let pending=null,importing=false,report=null;
const localGet=(k,fallback=null)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??fallback}catch{return fallback}};
const localSet=(k,v)=>localStorage.setItem(k,JSON.stringify(v));
const encode=data=>{const bytes=new TextEncoder().encode(JSON.stringify(data));let str='';for(const byte of bytes)str+=String.fromCharCode(byte);return btoa(str).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
const decodeUrl=data=>JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))));
const metaKey=(uid,date,code,idx,set)=>`fitplan-gym-note-v1:${uid}:${date}:${code}:${idx}:${set}`;
const ruleKey=()=>`fitplan-gym-rules-v1:${user?.id||'anon'}`;
const reportKey=()=>`fitplan-gym-report-v1:${user?.id||'anon'}`;
const getRule=id=>{const d=defaults[id]||[8,12,13,6];return localGet(ruleKey(),{})[id]||{min:d[0],max:d[1],increaseAt:d[2],reduceBelow:d[3]}};
function getMeta(date,code,idx,set){return user?localGet(metaKey(user.id,date,code,idx,set)):null}
function putMeta(date,code,idx,set,note){if(user&&note){try{localSet(metaKey(user.id,date,code,idx,set),note)}catch{}}}
function decodeMeta(name){
 if(typeof name!=='string')return null;
 const i=name.indexOf(TAG);if(i<0)return null;
 try{const data=JSON.parse(name.slice(i+TAG.length));return data?.v===1&&Array.isArray(data.clips)?data:null}catch{return null}
}
function nameWithMeta(name,meta){return meta?name+TAG+JSON.stringify(meta):name}
function capture(){
 const prefix='#gym-import=';
 if(location.hash.startsWith(prefix)){
  try{
   const value=decodeUrl(location.hash.slice(prefix.length));
   if(value?.v!==1)throw Error('Unbekanntes Importformat.');
   localSet(PENDING,value);pending=value;
   history.replaceState(null,'',location.pathname+location.search);
  }catch(e){try{$('gymImportStatus').textContent='Ergebnislink konnte nicht gelesen werden.'}catch{}}
 }else pending=localGet(PENDING);
}
function exerciseFor(code,idx){return WORKOUTS[code]?.exercises.find(e=>e.dbIndex===Number(idx))}
function parseNumbers(value){return (String(value||'').match(/\d+/g)||[]).map(Number)}
function validate(batch,draft=false){
 if(!batch||batch.v!==1||typeof batch.id!=='string'||batch.id.length>100||!/^[a-zA-Z0-9-]+$/.test(batch.id)||!WORKOUTS[batch.code]||!/^\d{4}-\d{2}-\d{2}$/.test(batch.date)||!Number.isFinite(new Date(batch.date+'T12:00:00').getTime())||!Array.isArray(batch.entries)||!batch.entries.length||batch.entries.length>48)throw Error('Ungültiger Trainingsimport.');
 const ids=new Set(),sides=new Set();
 const entries=batch.entries.map(row=>{
  const ex=exerciseFor(batch.code,row.e);
  if(!ex||!Number.isInteger(row.e)||!Number.isInteger(row.s)||row.s<1||row.s>ex.sets.length||typeof row.i!=='string'||row.i.length>100||!row.i||ids.has(row.i)||!Array.isArray(row.r)||!row.r.length||row.r.length>2||row.r.some(n=>!(draft&&n===null)&&(!Number.isInteger(n)||n<1||n>50)))throw Error('Ungültige Übung, Satz oder Wiederholungszahl.');
  ids.add(row.i);
  const side=ex.unilateral?row.side:'single';
  if(!['both','L','R','single'].includes(side)||ex.unilateral&&side==='single'||side==='both'&&row.r.length!==2||side!=='both'&&row.r.length!==1)throw Error('Ungültige Seitenzuordnung.');
  for(const s of side==='both'?['L','R']:[side]){const k=row.e+':'+row.s+':'+s;if(sides.has(k))throw Error('Doppelte Satzzuordnung.');sides.add(k)}
  return {i:row.i,e:row.e,s:row.s,side,r:row.r,q:['hoch','prüfen','unzureichend','manuell'].includes(row.q)?row.q:'prüfen',src:['pose','pose-position','fixture','manual'].includes(row.src)?row.src:'manual',n:Array.isArray(row.n)?row.n.filter(n=>typeof n==='string').slice(0,4).map(n=>n.slice(0,300)):[],t:Number.isFinite(row.t)?Math.max(0,Math.min(60,row.t)):null,rom:row.rom===true,m:Number.isFinite(row.m)?Math.max(0,Math.min(180,row.m)):null,corrected:row.corrected===true,w:typeof row.w==='string'?row.w.slice(0,80):''};
 });
 return {v:1,film:batch.film===true,id:batch.id,date:batch.date,code:batch.code,entries};
}
function groupEntries(batch){
 const groups=new Map();
 for(const entry of batch.entries){
  const k=entry.e+':'+entry.s;
  if(!groups.has(k))groups.set(k,{idx:entry.e,set:entry.s,entries:[]});
  groups.get(k).entries.push(entry);
 }
 return [...groups.values()];
}
function valuesFor(entries){
 const sides={};
 for(const e of entries){
  if(e.side==='both'){sides.L=e.r[0];sides.R=e.r[1]}
  else sides[e.side]=e.r[0];
 }
 return sides;
}
function repsString(sides){
 if(sides.single!=null)return String(sides.single);
 return [sides.L!=null?'L '+sides.L:'',sides.R!=null?'R '+sides.R:''].filter(Boolean).join(' | ');
}
function sidesFromText(txt,unilateral){
 const s=String(txt||'').trim();if(!s)return {};
 if(!unilateral)return {single:parseNumbers(s)[0]};
 const l=s.match(/\bL\s*(\d+)/i),r=s.match(/\bR\s*(\d+)/i);
 if(l||r)return {...(l?{L:+l[1]}:{}),...(r?{R:+r[1]}:{})};
 const nums=parseNumbers(s);
 if(nums.length===2)return {L:nums[0],R:nums[1]};
 return nums.length?{unknown:nums[0]}:{};
}
function mergedMeta(batch,group,existing){
 const old=decodeMeta(existing?.exercise_name);
 const fresh=group.entries;
 const bySide=new Map();
 for(const item of old?.items||[]){
  for(const side of item.side==='both'?['L','R']:[item.side])bySide.set(side,item);
 }
 for(const item of fresh){
  for(const side of item.side==='both'?['L','R']:[item.side])bySide.set(side,item);
 }
 const unique=[...new Map([...bySide.values()].map(item=>[item.i,item])).values()];
 const clips=[...new Set([...(old?.clips||[]),...fresh.map(x=>x.i)])];
 const values={...sidesFromText(existing?.reps,exerciseFor(batch.code,group.idx).unilateral),...valuesFor(fresh)};
 delete values.unknown;
 return {v:1,batch:batch.id,clips,items:unique,values};
}
function conflict(existing,group,code){
 if(!existing?.reps)return false;
 const a=sidesFromText(existing.reps,exerciseFor(code,group.idx).unilateral),b=valuesFor(group.entries);
 if(a.unknown!=null)return Object.values(b).some(v=>v!==a.unknown);
 for(const k of Object.keys(b))if(a[k]!=null&&a[k]!==b[k])return true;
 return false;
}
function readLocalDay(date,code){return localGet(`fitplan_cloudcache_${user.id}_${date}_${code}`,{})}
function writeLocalDay(date,code,cache){localSet(`fitplan_cloudcache_${user.id}_${date}_${code}`,cache)}
async function rowsFor(date,code){
 const {data,error}=await sb.from('training_entries').select('exercise_index,set_number,exercise_name,weight,reps,completed,updated_at').eq('user_id',user.id).eq('session_date',date).eq('workout_code',code);
 if(error)throw error;
 return new Map((data||[]).map(r=>[`${r.exercise_index}:${r.set_number}`,r]));
}
function currentRow(cloud,cache,key){
 const row=cloud.get(key),local=cache[key];
 if(!local?.pending&&row)return row;
 if(!local)return row;
 return {...row,weight:local.weight??row?.weight,reps:local.reps??row?.reps,exercise_name:row?.exercise_name};
}
function preview(){
 if(!user||!pending)return;
 let batch;
 try{batch=validate(pending,true)}catch(error){$('gymImportStatus').textContent=error.message;return}
 $('gymImportPanel').hidden=false;
 const list=$('gymImportList');list.replaceChildren();
 $('gymImportTitle').textContent=fmtDate(batch.date)+' · '+WORKOUTS[batch.code].name;$('gymImportDate').value=batch.date;
 for(const group of groupEntries(batch)){
  const ex=exerciseFor(batch.code,group.idx),node=document.createElement('div');node.className='gym-protocol-row';
  const strong=document.createElement('b');strong.textContent=ex.name+' · Satz '+group.set;node.append(strong);
  const details=document.createElement('div');details.className='tiny muted';details.textContent=group.entries.every(x=>x.q==='hoch')?'Gute Erkennung':'Automatische Schätzung · bei Bedarf korrigieren';node.append(details);
  for(const entry of group.entries){
   const original=pending.entries.find(e=>e.i===entry.i);
   for(const [index,count] of entry.r.entries()){
    const label=document.createElement('label');
    label.textContent='Wiederholungen '+(entry.side==='both'?['links','rechts'][index]:entry.side==='single'?'':entry.side);
    const input=document.createElement('input');
    input.type='text';input.inputMode='numeric';input.maxLength=2;
    input.value=count??'';input.placeholder='Bitte eintragen';
    input.oninput=()=>{
     original.r[index]=/^[1-9]\d?$/.test(input.value)&&+input.value<=50?+input.value:null;
     input.setCustomValidity(original.r[index]===null?'1 bis 50 Wiederholungen eingeben':'');
     original.corrected=true;localSet(PENDING,pending)
    };
    label.append(input);node.append(label)
   }
   const weight=document.createElement('label');weight.textContent='Gewicht oder Stack · falls noch leer';
   const field=document.createElement('input');field.value=entry.w;field.maxLength=80;
   field.oninput=()=>{original.w=field.value.trim();localSet(PENDING,pending)};
   weight.append(field);node.append(weight);
   if(entry.n.length){const notes=document.createElement('div');notes.className='tiny muted';notes.textContent=entry.n.join(' ');node.append(notes)}
  }
  list.append(node);
 }
 $('gymImportStatus').textContent='Vorhandene Gewichte bleiben erhalten. Nur diese zugeordneten Sätze werden importiert.';
 $('gymImportPanel').scrollIntoView?.({block:'start',behavior:'smooth'});
}
function repMin(value){const a=parseNumbers(value);return a.length?Math.min(...a):null}
function repMax(value){const a=parseNumbers(value);return a.length?Math.max(...a):null}
function recommendation(ex,rows){
 const rule=getRule(ex.exerciseId),usable=rows.filter(r=>r.reps&&repMin(r.reps)!=null);
 if(!usable.length)return {text:'Noch keine eingetragenen Sätze.',kind:'hold'};
 const issues=usable.flatMap(r=>(r.meta?.items||[]).filter(n=>n.rom||(n.m??0)>18));
 const limited=usable.some(r=>(r.meta?.items||[]).some(n=>n.src!=='pose'||n.q!=='hoch'));
 if(usable.some(r=>r.meta?.items?.some(n=>n.q!=='hoch'&&!n.corrected)))return {text:'Last halten. Unsichere Wiederholungszahlen vor einer Steigerung prüfen.',kind:'hold'};
 if(usable.some(r=>repMin(r.reps)<rule.reduceBelow))return {text:'Gewicht prüfen: unter '+rule.reduceBelow+' Wdh. in mindestens einem Satz. Bei gleichem Setup eher eine kleine Stufe reduzieren.',kind:'down'};
 if(issues.length)return {text:'Gewicht halten oder leicht reduzieren, falls die geringere Bewegungsweite / Oberkörperbewegung nicht beabsichtigt war. Technik zuerst.',kind:'hold'};
 if(usable.every(r=>repMin(r.reps)>=rule.increaseAt)){
  if(usable.length<ex.sets.length||limited)return {text:'Last halten. Erst steigern, wenn alle geplanten Sätze mit kontrollierter Technik im Zielbereich liegen.',kind:'hold'};
  if(ex.exerciseId==='belt-squat')return {text:'Wiederholungsziel überschritten. Last erst nach geklärter Standflächen- und Gerätefreigabe steigern.',kind:'hold'};
  return {text:'Kleinste Laststufe erhöhen, wenn alle Sätze sauber waren und die geplante Reserve eingehalten wurde.'+(limited?' Videoqualität war begrenzt – Technik zuerst bestätigen.':''),kind:limited?'hold':'up'};
 }
 if(usable.some(r=>repMin(r.reps)<rule.min))return {text:'Last zunächst halten. Zielbereich '+rule.min+'–'+rule.max+' Wdh.; bei wiederholtem Unterschreiten oder Formverlust reduzieren.',kind:'hold'};
 return {text:'Last halten; sauber auf '+rule.increaseAt+' Wdh. steigern und Reserve beachten.',kind:'hold'};
}
function notesText(meta){
 if(!meta?.items?.length)return '';
 return [...new Set(meta.items.flatMap(x=>x.n||[]))].join(' ');
}
function noteHtml(meta,label='Videoanalyse',open=false){
 if(!meta?.items?.length)return '';
 const counts=meta.values?repsString(meta.values):'',items=meta.items,quality=items.every(x=>x.q==='hoch'&&x.src==='pose')?'gute Erkennung':'Schätzung · kontrollieren';
 const notes=[...new Set(items.flatMap(x=>x.n||[]))];if(meta.recommendation)notes.push(meta.recommendation);
 return `<details class="gym-set-note" ${open?'open':''}><summary>${escapeHtml(label)} · ${escapeHtml(counts)} Wdh. · ${escapeHtml(quality)}</summary><ul>${notes.map(n=>`<li>${escapeHtml(n)}</li>`).join('')}</ul></details>`;
}
function cue(ex){
 const r=getRule(ex.exerciseId),sets=ex.sets.length;
 return sets+' Arbeitssatz'+(sets>1?'e':'')+' · '+r.min+'–'+r.max+' Wdh.'+(ex.unilateral?' · je Seite':'');
}
function ruleInputs(ex){
 const r=getRule(ex.exerciseId);
 return `<details class="gym-rule-inline"><summary>Progression · ${r.min}–${r.max} Wdh.</summary><div class="gym-rule-grid" data-rule-id="${escapeAttr(ex.exerciseId)}"><label>Ziel min.<input type="number" min="1" max="40" class="rule-min" value="${r.min}"></label><label>Ziel max.<input type="number" min="1" max="40" class="rule-max" value="${r.max}"></label><label>Erhöhen ab<input type="number" min="2" max="50" class="rule-inc" value="${r.increaseAt}"></label><label>Reduzieren unter<input type="number" min="1" max="30" class="rule-dec" value="${r.reduceBelow}"></label><button type="button" class="btn secondary gym-rule-save">Speichern</button></div><div class="notice">Erhöhen nur bei sauberer Technik und passender Wiederholungsreserve. Bei Schmerzen abbrechen.</div></details>`;
}
function bindRules(root){
 root.querySelectorAll('.gym-rule-save').forEach(button=>button.addEventListener('click',()=>{
  const row=button.closest('[data-rule-id]'),id=row.dataset.ruleId;
  const r={min:Number(row.querySelector('.rule-min').value),max:Number(row.querySelector('.rule-max').value),increaseAt:Number(row.querySelector('.rule-inc').value),reduceBelow:Number(row.querySelector('.rule-dec').value)};
  if(!Object.values(r).every(Number.isInteger)||r.min<1||r.max<r.min||r.increaseAt<r.max||r.increaseAt>50||r.reduceBelow<1||r.reduceBelow>r.min){alert('Bitte sinnvolle Wiederholungsgrenzen eingeben: Reduzieren ≤ Minimum ≤ Maximum ≤ Erhöhen.');return}
  const all=localGet(ruleKey(),{});all[id]=r;localSet(ruleKey(),all);
  const ex=WORKOUTS[selectedWorkout]?.exercises.find(e=>e.exerciseId===id);
  const outer=row.closest('.exercise');if(ex&&outer)outer.querySelector('.cue').firstChild.textContent=cue(ex);
  row.closest('details').querySelector('summary').textContent='Progression · '+r.min+'–'+r.max+' Wdh.';
  button.textContent='Gespeichert ✓';
  if(report)displayReport(report);
 }));
}
function makeReport(date,code,rows){
 const exercises=[];
 for(const ex of WORKOUTS[code]?.exercises||[]){
  const entries=[...rows].filter(r=>r.exercise_index===ex.dbIndex&&r.completed&&r.reps).map(r=>({set:r.set_number,reps:r.reps,weight:r.weight,meta:decodeMeta(r.exercise_name)||getMeta(date,code,ex.dbIndex,r.set_number)}));
  if(!entries.length)continue;
  const rec=recommendation(ex,entries);
  exercises.push({idx:ex.dbIndex,name:ex.name,entries,rec});
 }
 return {date,code,exercises};
}
function displayReport(value){
 if(!value?.exercises?.length)return;
 report=value;
 const box=$('gymReport'),list=$('gymReportList');box.hidden=false;box.open=true;
 $('gymReportTitle').textContent=fmtDate(value.date)+' · '+WORKOUTS[value.code]?.day;
 list.replaceChildren();
 const sets=value.exercises.flatMap(item=>item.entries);
 const evaluated=sets.filter(s=>s.meta?.items?.length);
 const limited=evaluated.filter(s=>s.meta.items.some(x=>x.src!=='pose'||x.q!=='hoch'));
 const form=evaluated.filter(s=>s.meta.items.some(x=>x.rom||x.m>18));
 const overview=document.createElement('p');
 overview.textContent=sets.length+' Sätze · '+evaluated.length+' mit Videoauswertung. '+
  (limited.length?limited.length+' nur eingeschränkt erkennbar. ':'')+
  (form.length?form.length+' mit möglicher Änderung der Bewegungsweite oder Oberkörperposition. Bitte unten prüfen.':'')+
  (!evaluated.length?'Ohne Video lässt sich die Ausführung nicht beurteilen.':'');
 list.append(overview);
 for(const item of value.exercises){
  const ex=exerciseFor(value.code,item.idx),rec=ex?recommendation(ex,item.entries):item.rec;
  const row=document.createElement('article');row.className='gym-protocol-row';
  const head=document.createElement('b');head.textContent=item.name;row.append(head);
  for(const set of item.entries){
   const el=document.createElement('div');el.className='tiny muted';
   el.textContent='Satz '+set.set+' · '+(set.weight?set.weight+' × ':'')+set.reps+' Wdh.';row.append(el);
   if(set.meta){const note=document.createElement('div');note.className='gym-report-note';note.textContent=notesText(set.meta);row.append(note)}
  }
  const msg=document.createElement('div');msg.className='gym-recommendation '+rec.kind;msg.textContent=rec.text;row.append(msg);
  list.append(row);
 }
 try{localSet(reportKey(),value)}catch{}
}
async function refreshReport(date=dateKey(),code=selectedWorkout){
 if(!WORKOUTS[code]||!user)return;
 try{const map=await rowsFor(date,code);const r=makeReport(date,code,[...map.values()]);if(r.exercises.length)displayReport(r);else{const box=$('gymReport');box.hidden=false;box.open=true;$('gymReportTitle').textContent=fmtDate(date)+' · '+WORKOUTS[code].day;$('gymReportList').textContent='Für dieses Datum sind noch keine abgeschlossenen Sätze gespeichert.'}}catch{}
}
function receipt(batch,ids){
 const value={id:batch.id,ids};
 // The Focus app can read this directly when the browser shares origin storage.
 // The return fragment is the fallback for separately installed web apps.
 try{localSet(RECEIPT_PREFIX+batch.id,value)}catch{}
 const link=$('gymReturnToFocus');link.href=FOCUS_URL+'#gym-ack='+encode(value);link.hidden=false;
}
async function applyPending(){
 if(importing||!user||!pending)return;
 if(pending.entries.some(e=>e.r.includes(null)))throw Error('Fehlende Wiederholungen ergänzen (1 bis 50 je Seite).');
 const batch=validate(pending),groups=groupEntries(batch),btn=$('gymImportAccept');importing=true;btn.disabled=true;
 const status=$('gymImportStatus');status.textContent='Prüfe bestehende Gewichtseinträge …';
 const ack=[];const failures=[];const overwrite=$('gymOverwrite').checked;
 try{
  const cloud=await rowsFor(batch.date,batch.code),cache=readLocalDay(batch.date,batch.code);
  for(const group of groups){
   const key=group.idx+':'+group.set,old=currentRow(cloud,cache,key),ex=exerciseFor(batch.code,group.idx);
   const existingMeta=decodeMeta(old?.exercise_name)||getMeta(batch.date,batch.code,group.idx,group.set);
   // Idempotent re-import after navigation, retry or partial success.
   if(cloud.get(key)?.completed&&existingMeta&&group.entries.every(e=>existingMeta.items?.some(item=>item.i===e.i&&JSON.stringify(item)===JSON.stringify(e)))&&!conflict(old,group,batch.code)&&(old?.weight||!group.entries.some(e=>e.w))){
    ack.push(...group.entries.map(e=>e.i));continue;
   }
   if(conflict(old,group,batch.code)&&!overwrite){failures.push(ex.name+' Satz '+group.set+': vorhandene Wdh. weichen ab');continue}
   const meta=mergedMeta(batch,group,old),reps=repsString(meta.values);
   const planned=groups.filter(g=>g.idx===group.idx).map(g=>{
    const current=currentRow(cloud,cache,g.idx+':'+g.set),m=mergedMeta(batch,g,current);
    return {reps:repsString(m.values),meta:m};
   });
   const weight=old?.weight||group.entries.find(e=>e.w)?.w||'';
   meta.recommendation=(weight?'Ausgangslast '+weight+' · ':'')+recommendation(ex,planned).text;
   const row={user_id:user.id,session_date:batch.date,workout_code:batch.code,exercise_index:group.idx,set_number:group.set,exercise_name:nameWithMeta(ex.name,meta),weight:old?.weight||group.entries.find(e=>e.w)?.w||'',reps,completed:true,updated_at:new Date().toISOString()};
   try{
    // Preserve the weight already entered and any separately uploaded side.
    const {error}=await sb.from('training_entries').upsert(row,{onConflict:'user_id,session_date,workout_code,exercise_index,set_number'});
    if(error)throw error;
    const {data:verified,error:readError}=await sb.from('training_entries').select('exercise_name,weight,reps,completed,updated_at').eq('user_id',user.id).eq('session_date',batch.date).eq('workout_code',batch.code).eq('exercise_index',group.idx).eq('set_number',group.set).maybeSingle();
    const verifiedMeta=decodeMeta(verified?.exercise_name);
    if(readError||!verified?.completed||verified.weight!==row.weight||verified.exercise_name!==row.exercise_name||verified.reps!==reps||!group.entries.every(e=>verifiedMeta?.clips.includes(e.i)))throw Error('Gespeicherte Auswertung nicht bestätigt.');
    putMeta(batch.date,batch.code,group.idx,group.set,verifiedMeta);
    const latestCache=readLocalDay(batch.date,batch.code);
    latestCache[key]={weight:verified.weight||'',reps:verified.reps,pending:false,completed:true,updatedAt:verified.updated_at};
    try{writeLocalDay(batch.date,batch.code,latestCache)}catch{}
    ack.push(...group.entries.map(e=>e.i));
   }catch(error){failures.push(ex.name+' Satz '+group.set+': '+(error.message||'Cloud-Fehler'))}
  }
  if(!failures.length&&ack.length===batch.entries.length){
   const confirmed=await rowsFor(batch.date,batch.code);
   for(const group of groups){
    const row=confirmed.get(group.idx+':'+group.set),meta=decodeMeta(row?.exercise_name);
    if(!row?.completed||conflict(row,group,batch.code)||!group.entries.every(e=>meta?.items?.some(item=>item.i===e.i&&JSON.stringify(item)===JSON.stringify(e))))
     throw Error('Bestätigung der vollständigen Einheit fehlt.');
   }
   if(batch.film)$('gymReturnToFocus').hidden=true;
   else receipt(batch,ack);
  }
  if(failures.length){status.textContent=ack.length+' Videos bestätigt; '+failures.length+' Sätze offen. '+failures.join(' · ')+' · Alle Videos bleiben bis zur vollständigen Bestätigung erhalten.'}
  else {status.textContent=ack.length+' Aufnahmen ausgewertet. Satzdaten gespeichert und geprüft.'+(batch.film?' Die Aufnahmen kannst du jetzt in FocusFrame löschen.':'');localStorage.removeItem(PENDING);pending=null;btn.hidden=true;$('gymImportPanel').hidden=true}
  await refreshReport(batch.date,batch.code);
  if(!failures.length)$('gymReport').scrollIntoView?.({block:'start'});
  if(batch.date===dateKey()){selectedWorkout=batch.code;await switchView('training')}else if(selectedWorkout===batch.code)await renderTraining();
 }catch(error){status.textContent='Import konnte nicht abgeschlossen werden: '+error.message+' · Videos bleiben erhalten.'}
 finally{importing=false;btn.disabled=false}
}
function loadText(text){
 const value=validate(JSON.parse(text),true);$('gymOverwrite').checked=false;pending=value;localSet(PENDING,value);$('gymImportAccept').hidden=false;preview();
}
async function analyzeBundle(file){
 if(importing)throw Error('Eine Session wird bereits verarbeitet.');
 const head=new Uint8Array(await file.slice(0,12).arrayBuffer());
 if(head.length!==12||new TextDecoder().decode(head.slice(0,8))!=='FOCUSGYM')throw Error('Ungültige Session-Datei.');
 const len=new DataView(head.buffer).getUint32(8,true);if(len>100000||len<2||12+len>file.size)throw Error('Ungültiger Session-Kopf.');
 const m=JSON.parse(await file.slice(12,12+len).text());
 if(m.v!==1||!WORKOUTS[m.code]||!Array.isArray(m.entries)||!m.entries.length||m.entries.length>48)throw Error('Ungültige Session-Zuordnung.');
 let offset=12+len;
 const items=[];
 for(const row of m.entries){
  const ex=exerciseFor(m.code,row.e);if(!ex||!Number.isSafeInteger(row.size)||row.size<1||offset+row.size>file.size||!['single','both','L','R'].includes(row.side))throw Error('Ungültiges Video in Session-Datei.');
  items.push({row,ex,video:file.slice(offset,offset+row.size,typeof row.mime==='string'&&row.mime.startsWith('video/')?row.mime:'video/mp4')});offset+=row.size;
 }
 if(offset!==file.size)throw Error('Dateigröße stimmt nicht.');
 importing=true;let wake;try{wake=await navigator.wakeLock?.request('screen')}catch{}
 const entries=[],skipped=[];const status=$('gymImportStatus');
 try{
  for(const [index,item] of items.entries()){
   const {row,ex,video}=item;status.textContent=`Video ${index+1}/${items.length}: ${ex.name} · Analyse läuft lokal …`;
   try{
    const result=await GymAnalysis.analyze(video,ex.exerciseId,{side:row.side,start:row.start||0,end:row.end||undefined,onProgress:p=>status.textContent=`Video ${index+1}/${items.length}: ${ex.name} · ${Math.round(p*100)} %`});
    const expected=row.side==='both'?2:1;
    if(result.counts.length!==expected||result.counts.some(n=>n<1||n>50)){skipped.push(ex.name+' Satz '+row.s);continue}
    entries.push({i:row.i,e:row.e,s:row.s,side:row.side,r:result.counts,q:result.confidence,src:result.source,n:result.notes,t:result.cadence,rom:result.shorter,m:result.movement,corrected:false});
   }catch{skipped.push(ex.name+' Satz '+row.s)}
  }
  if(!entries.length)throw Error('Keine Wiederholungen zuverlässig erkannt. Videos bleiben in Focus erhalten.');
  loadText(JSON.stringify({v:1,id:m.id,date:m.date,code:m.code,entries}));
  if(skipped.length)status.textContent='Nicht eindeutig erkannt: '+skipped.join(', ')+'. Diese Videos bleiben in Focus erhalten; bitte dort kontrollieren.';
 }finally{importing=false;try{await wake?.release()}catch{}}
}
function initialize(){
 capture();
 $('gymPaste').onclick=async()=>{
  if(pending&&!confirm('Die noch offenen Eingaben durch ein anderes Training ersetzen?'))return;
  if(window.webkit?.messageHandlers?.pasteFilm){window.webkit.messageHandlers.pasteFilm.postMessage('paste');return}
  try{const value=await navigator.clipboard.readText();loadText(value)}catch{$('gymPasteBox').hidden=false;$('gymPasteText').focus()}};
 $('gymPasteAccept').onclick=()=>{try{loadText($('gymPasteText').value);$('gymPasteBox').hidden=true}catch(e){$('gymImportStatus').textContent=e.message}};
 $('gymImportDate').addEventListener('change',e=>{if(pending&&/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)){pending.date=e.target.value;localSet(PENDING,pending);preview()}});
 $('gymImportAccept').onclick=()=>applyPending().catch(e=>{$('gymImportStatus').textContent=e.message});
 $('gymImportFile').addEventListener('change',async e=>{
  const file=e.target.files?.[0];if(!file)return;
  try{if(file.name.toLowerCase().endsWith('.mp4')||file.type==='video/mp4'){
   const suffix=await file.slice(-8).arrayBuffer(),length=new DataView(suffix).getUint32(0);
   if(new TextDecoder().decode(suffix.slice(4))!=='FF01'||length>500016||length<=16||length>file.size)throw Error('Kein FocusFrame-Film mit Satzdaten.');
   loadText(await file.slice(8-length,-8).text());
  }else if(file.name.endsWith('.focusgym'))await analyzeBundle(file);else loadText(await file.text())}catch(error){$('gymImportStatus').textContent='Datei nicht importiert: '+error.message}
  finally{e.target.value=''}
 });
 $('gymReportOpen').onclick=async()=>refreshReport();
 $('gymReportDate').value=dateKey();
 $('gymReportDay').innerHTML=Object.entries(WORKOUTS).map(([code,w])=>`<option value="${code}">${escapeHtml(w.day+" · "+w.name)}</option>`).join('');
 $('gymReportDay').value=WORKOUTS[selectedWorkout]?selectedWorkout:'T1';
 $('gymReportLoad').onclick=()=>refreshReport($('gymReportDate').value,$('gymReportDay').value);
 window.addEventListener('hashchange',()=>{capture();if(user)switchView('training').then(preview)});
}
async function afterLogin(){
 if(!user)return;
 if(pending){await switchView('training');preview()}
 else{const last=localGet(reportKey());if(last){displayReport(last);$('gymReport').open=false}}
}
function noteFromRow(row,date,code,idx,set){
 const note=decodeMeta(row?.exercise_name);
 if(note)putMeta(date,code,idx,set,note);
 return note||getMeta(date,code,idx,set);
}
// Same-origin Focus session. Never accept automatic writes from URL fragments.
async function saveSession(input){
 const {data,error}=await sb.auth.getSession();
 if(error||!data?.session?.user||!user||user.id!==data.session.user.id)throw Error('FitPlan-Anmeldung fehlt.');
 const uid=user.id,batch=validate(input);
 if(batch.entries.some(e=>!e.n.length||e.q!=='hoch'||e.src!=='pose'))throw Error('Unsichere Analyse. Bitte Ergebnisse prüfen.');
 const groups=groupEntries(batch),cloud=await rowsFor(batch.date,batch.code),cache=readLocalDay(batch.date,batch.code);
 const writes=groups.map(group=>{
  const key=group.idx+':'+group.set,old=cloud.get(key),ex=exerciseFor(batch.code,group.idx);
  if(cache[key]?.pending||conflict(old,group,batch.code))throw Error(ex.name+' · Satz '+group.set+': vorhandenen Eintrag prüfen.');
  const normalize=w=>w.toLowerCase().replace(/\s/g,'').replace(',','.').replace(/^([0-9.]+)kg$/,'$1');
  const loads=[old?.weight,...group.entries.map(e=>e.w)].filter(Boolean);
  if(new Set(loads.map(normalize)).size>1)throw Error(ex.name+' · Satz '+group.set+': Gewicht weicht ab. Bitte prüfen.');
  const weight=loads[0]||'';
  const meta=mergedMeta(batch,group,old),reps=repsString(meta.values);
  return {key,old,meta,ex,row:{user_id:uid,session_date:batch.date,workout_code:batch.code,exercise_index:group.idx,set_number:group.set,weight,reps,completed:true,updated_at:new Date().toISOString()}};
 });
 for(const w of writes){
  const relevant=writes.filter(v=>v.ex.dbIndex===w.ex.dbIndex).map(v=>({...v.row,meta:v.meta}));
  const advice=recommendation(w.ex,relevant);
  w.meta.recommendation=(w.row.weight?'Ausgangslast '+w.row.weight+' · ':'')+advice.text;
  w.row.exercise_name=nameWithMeta(w.ex.name,w.meta);
 }
 for(const {old,row} of writes){
  if(user?.id!==uid)throw Error('Konto gewechselt.');
  if(old?.completed&&old.exercise_name===row.exercise_name&&old.reps===row.reps&&old.weight===row.weight)continue;
  const table=sb.from('training_entries');
  let op;
  if(!old)op=table.insert(row);
  else{
   op=table.update(row).eq('user_id',uid).eq('session_date',batch.date).eq('workout_code',batch.code).eq('exercise_index',row.exercise_index).eq('set_number',row.set_number);
   for(const k of ['updated_at','weight','reps','exercise_name'])op=old[k]==null?op.is(k,null):op.eq(k,old[k]);
  }
  const {error}=await op;if(error)throw error;
 }
 const verified=await rowsFor(batch.date,batch.code);
 for(const {key,row} of writes){
  const v=verified.get(key);
  if(user?.id!==uid||!v?.completed||v.reps!==row.reps||v.weight!==row.weight||v.exercise_name!==row.exercise_name)
   throw Error('Speicherprüfung fehlgeschlagen: '+key);
 }
 const latest=readLocalDay(batch.date,batch.code);
 for(const {key,row,meta} of writes){
  if(latest[key]?.pending)throw Error('Offene Änderung in FitPlan.');
  putMeta(batch.date,batch.code,row.exercise_index,row.set_number,meta);
  latest[key]={weight:row.weight,reps:row.reps,pending:false,completed:true,updatedAt:verified.get(key).updated_at};
 }
 writeLocalDay(batch.date,batch.code,latest);
 localSet(reportKey(),makeReport(batch.date,batch.code,[...verified.values()]));
 return {id:batch.id,ids:batch.entries.map(e=>e.i)};
}
global.FitGym={loadText,applyPending,saveSession,initialize,afterLogin,decodeMeta,nameWithMeta,noteFromRow,getMeta,putMeta,ruleInputs,bindRules,cue,noteHtml,recommendation,refreshReport,preview,_test:{validate,valuesFor,repsString,mergedMeta,conflict,getRule,parseNumbers}};
})(window);
