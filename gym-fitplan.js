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
 'barbell-rdl':[6,10,11,6],'standing-barbell-press':[8,12,12,6],
 'seated-bayesian-curl':[8,12,12,6],'cable-rope-hammer-curl':[8,12,12,6],'cable-spider-curl':[8,12,12,6],
 'incline-cable-fly':[10,12,12,6],'high-to-low-cable-fly':[10,12,12,6],
 'cuffed-lateral-raise':[10,12,12,6],'db-reverse-fly':[10,12,12,6],
 'seated-overhead-rope-extension':[8,12,12,6],'unilateral-prone-leg-curl':[8,12,12,6],
 'unilateral-leg-extension':[8,12,12,6],'calf-raise-block':[8,12,12,6],
 'kneeling-cable-crunch':[8,12,12,6],'straight-arm-pulldown':[8,12,12,6]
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
const getRule=id=>{const d=defaults[id]||[8,12,12,6];return {min:d[0],max:d[1],increaseAt:d[2],...localGet(ruleKey(),{})[id],reduceBelow:6}};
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
  return {first:row.first==='R'||(!row.first&&side==='R')?'R':'L',i:row.i,e:row.e,s:row.s,side,r:row.r,q:['hoch','prüfen','unzureichend','manuell'].includes(row.q)?row.q:'prüfen',src:['pose','pose-position','fixture','manual'].includes(row.src)?row.src:'manual',n:Array.isArray(row.n)?row.n.filter(n=>typeof n==='string').slice(0,4).map(n=>n.slice(0,300)):[],t:Number.isFinite(row.t)?Math.max(0,Math.min(60,row.t)):null,rom:row.rom===true,m:Number.isFinite(row.m)?Math.max(0,Math.min(180,row.m)):null,corrected:row.corrected===true,w:typeof row.w==='string'?row.w.slice(0,80):''};
 });
 if(draft)for(const e of entries)if(exerciseFor(batch.code,e.e).unilateral)e.r=e.r.map(()=>null);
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
function activeBatch(code,day){
 return pending?.code===code&&pending.date===day?pending:null;
}
function imported(code,day,idx,set){
 return activeBatch(code,day)?.entries.filter(e=>e.e===idx&&e.s===set)||[];
}
async function preview(){
 if(!user||!pending)return;
 try{
  pending=validate(pending,true);
  selectedWorkout=pending.code;
  trainingDate=pending.date;
  $('gymReport').open=false;
  $('gymImportDate').value=pending.date;
  $('gymImportDay').replaceChildren(...Object.entries(WORKOUTS).map(([code,w])=>new Option(code+' · '+w.day+' · '+w.name,code)));
  $('gymImportDay').value=pending.code;
  $('gymImportPanel').hidden=false;
  $('gymImportTitle').textContent=WORKOUTS[pending.code].name;
  await switchView('training');
  if(!activeBatch(selectedWorkout,trainingDate))return;
  $('gymImportStatus').textContent='Video zugeordnet. Vorhandene Einträge bleiben erhalten.';
  $('exerciseList').querySelector('[data-imported]')?.scrollIntoView?.({block:'center'});
 }catch(e){$('gymImportStatus').textContent=e.message}
}
function manualFields(ex,sn,reps,first){
 const label=escapeAttr(ex.name+' · Satz '+sn);
 if(!ex.unilateral)return '<div><label>Wiederholungen</label><input aria-label="'+label+' Wiederholungen" class="reps" inputmode="numeric" value="'+escapeAttr(reps)+'"></div>';
 const sides=sidesFromText(reps,true);
 const fields=['L','R'].map(side=>{
  const title=side==='L'?'Links':'Rechts';
  return '<label data-side="'+side+'">'+title+'<input class="side-reps" aria-label="'+label+' '+title+'" inputmode="numeric" maxlength="2" value="'+(sides[side]??'')+'"></label>';
 }).join('');
 return '<div class="side-fields" data-first="'+escapeAttr(first)+'">'+fields+'<input type="hidden" class="reps" value="'+escapeAttr(reps)+'"></div>';
}
function startControl(ex){
 if(!ex.unilateral)return '';
 return '<div class="manual-count"><b>Wiederholungen selbst zählen</b><label>Startseite<select class="first-side" aria-label="Startseite '+escapeAttr(ex.name)+'"><option value="L">Links zuerst</option><option value="R">Rechts zuerst</option></select></label></div>';
}
function bindSides(root){
 for(const select of root.querySelectorAll('.first-side')){
  const exercise=select.closest('.exercise'),sets=[...exercise.querySelectorAll('.set')];
  select.value=sets.find(s=>s.dataset.first)?.dataset.first||'L';
  function order(){
   for(const set of sets){
    const row=set.querySelector('.side-fields');
    row.dataset.first=select.value;
    row.prepend(row.querySelector('[data-side="'+select.value+'"]'));
   }
  }
  order();
  select.onchange=()=>{
   order();
   for(const set of sets){
    set.dataset.first=select.value;
    if(set.querySelector('.reps').value||set.hasAttribute('data-imported'))set.querySelector('.reps').dispatchEvent(new Event('input'));
   }
  };
  for(const set of sets){
   const hidden=set.querySelector('.reps');
   for(const field of set.querySelectorAll('.side-reps')){
    field.oninput=()=>{
     const parts={};
     for(const side of ['L','R']){
      const value=set.querySelector('[data-side="'+side+'"] input').value.trim();
      if(value&&!/^[1-9][0-9]?$/.test(value)){field.setCustomValidity('1 bis 99 Wiederholungen');return}
      if(value)parts[side]=Number(value);
     }
     field.setCustomValidity('');
     hidden.value=repsString(parts);
     hidden.dispatchEvent(new Event('input'));
    };
    field.onblur=()=>hidden.dispatchEvent(new Event('blur'));
   }
  }
 }
}
function metaFor(ex,day,code,sn,reps,first,existing){
 const entries=imported(code,day,ex.dbIndex,sn);
 if(!existing&&!entries.length&&!ex.unilateral)return null;
 const values=sidesFromText(reps,ex.unilateral);
 const items=entries.length?entries:existing?.items||[];
 const cleaned=items.map(x=>{
  const r=(x.side==='both'?['L','R']:[x.side]).map(k=>values[k]??null);
  const corrected=x.corrected||ex.unilateral||r.some((v,i)=>v!==x.r?.[i]);
  return {...x,r,corrected};
 });
 return {...existing,v:1,items:cleaned,values,first:ex.unilateral?first:undefined,
  clips:[...new Set([...(existing?.clips||[]),...cleaned.map(x=>x.i)])],batch:entries.length?pending.id:existing?.batch};
}
function feedback(ex,rows){
 const clips=rows.flatMap(r=>r.meta?.items||[]);
 const notes=[];
 if(clips.some(n=>n.rom))notes.push('Am Satzende wurde der Bewegungsweg kürzer. Nutze für die letzte Wiederholung denselben kontrollierten Endpunkt wie für die erste.');
 const angle=Math.max(0,...clips.map(n=>Number(n.m)||0));
 if(angle>18)notes.push('Der Oberkörperwinkel schwankte um etwa '+Math.round(angle)+'°. Prüfe, ob du zum Satzende Schwung holst.');
 if(clips.some(n=>n.t>0&&n.t<1.2))notes.push('Sehr schnelle Wiederholungen. Bremse die Rückbewegung bewusst ab.');
 if(ex.unilateral){
  const pair=rows.map(r=>sidesFromText(r.reps,true)).find(v=>v.L&&v.R&&Math.abs(v.L-v.R)>=2);
  if(pair)notes.push('Beginne mit '+(pair.L<pair.R?'links':'rechts')+' und gleiche den Bewegungsweg auf beiden Seiten an.');
 }
 notes.push(ex.cues[1]);
 return notes.join(' ');
}
// One comparable working set. Keep plate counts separate from kilogram add-ons.
function recommendation(ex,row){
 const rule=getRule(ex.exerciseId);
 const raw=String(row?.weight??'').trim(),load=raw.toLowerCase().replace(/\s/g,'').replace(/,/g,'.');
 const kg=load.match(/^(\d+(?:\.\d+)?)(?:kg)?$/);
 const stack=load.match(/^(\d+(?:\.\d+)?p|fullstack|stack)(?:\+(\d+(?:\.\d+)?)(?:kg)?)?$/);
 const num=kg?Number(kg[1]):null;
 const fmt=n=>n.toLocaleString('de-DE',{maximumFractionDigits:2});
 function advice(delta,why){
  let target='';
  if(num!=null&&num+delta>0)target=fmt(num+delta)+' kg';
  if(stack){
   const extra=Number(stack[2]||0)+delta;
   const base=stack[1]==='fullstack'?'Full Stack':stack[1]==='stack'?'Stack':stack[1].toUpperCase().replace('.',',');
   if(extra>=0)target=base+(extra?' + '+fmt(extra)+' kg':'');
  }
  const action=delta===0?'Halten':(delta>0?'Erhöhen +':'Verringern −')+fmt(Math.abs(delta))+' kg';
  const label=action+(target?' → '+target:'');
  return {kind:delta===0?'hold':delta>0?'up':'down',target,label,why,text:label+' · '+why};
 }
 function missing(why){return {kind:'unknown',target:'',label:'Noch offen',why,text:why}}
 if(!row?.reps)return missing(raw?'Keine Wiederholungen erfasst.':'Erster Eintrag für diesen Satz.');
 const sides=sidesFromText(row.reps,ex.unilateral);
 if(ex.unilateral&&(!sides.L||!sides.R))return missing('Angaben für beide Seiten erforderlich.');
 if(!ex.unilateral&&!/^\d{1,2}$/.test(String(row.reps).trim()))return missing('Wiederholungen prüfen.');
 const reps=ex.unilateral?Math.min(sides.L,sides.R):sides.single;
 if(!reps)return missing('Wiederholungen prüfen.');
 if(!raw||num===0)return missing('Gewicht ergänzen.');
 const reason=(ex.unilateral?(sides.L===sides.R?'Beide Seiten · ':sides.L<sides.R?'Links · ':'Rechts · '):'')+reps+' Wdh.';
 const items=row.meta?.items||[];
 if(!ex.unilateral&&items.some(n=>n.q==='unzureichend'&&!n.corrected))return missing('Unsichere Zählung prüfen.');
 if(reps<rule.reduceBelow)return advice(reps<=4?-1:-.5,reason+' · unter 6.');
 if(items.some(n=>n.rom||n.m>18))return advice(0,'Bewegungsweg und Rumpf zuerst stabilisieren.');
 if(reps<rule.increaseAt)return advice(0,reason+' · erhöhen ab '+rule.increaseAt+'.');
 if(ex.exerciseId==='belt-squat')return advice(0,'Vor einer Erhöhung die Belastbarkeit der Standfläche prüfen.');
 const extra=reps-rule.increaseAt;
 let step=extra>=2?1:.5;
 if(num>0){
  const calf=ex.exerciseId==='calf-raise-block';
  const compound=['barbell-rdl','lat-pulldown','chest-supported-cable-row','standing-barbell-press','close-grip-barbell-bench-press'].includes(ex.exerciseId);
  const fraction=calf?(extra>=6 ? .08 : extra>=3 ? .05 : .025):compound?(extra>=4 ? .05 : extra>=2 ? .03 : 0):extra>=5 ? .04 : 0;
  step=Math.min(Math.max(step,Math.round(num*fraction*2)/2),Math.max(.5,Math.floor(num*.2)/2));
 }
 return advice(step,reason+' · bei sauberer Technik steigern.');
}
function setPlan(ex,row,caption){
 const r=getRule(ex.exerciseId),a=recommendation(ex,row);
 return '<div class="set-plan '+a.kind+'"><div class="plan-caption">'+escapeHtml(caption)+' · Ziel '+r.min+'–'+r.max+' Wdh.'+(ex.unilateral?' je Seite':'')+'</div><strong>'+escapeHtml(a.label)+'</strong><div class="plan-why">'+escapeHtml(a.why)+'</div></div>';
}
function notesText(meta){
 if(!meta?.items?.length)return '';
 return [...new Set(meta.items.flatMap(x=>x.n||[]))].join(' ');
}
function noteHtml(meta,label='Videoanalyse',open=false){
 if(!meta?.items?.length)return '';
 const counts=meta.values?repsString(meta.values):'',items=meta.items,quality=items.some(x=>x.side!=='single')?'selbst gezählt':'Video';
 const notes=[...new Set(items.flatMap(x=>x.n||[]))];
 return `<details class="gym-set-note" ${open?'open':''}><summary>${escapeHtml(label)} · ${escapeHtml(counts)} Wdh. · ${escapeHtml(quality)}</summary><ul>${notes.map(n=>`<li>${escapeHtml(n)}</li>`).join('')}</ul></details>`;
}
function cue(ex){
 const r=getRule(ex.exerciseId),sets=ex.sets.length;
 return sets+(sets>1?' Arbeitssätze':' Arbeitssatz')+' · '+r.min+'–'+r.max+' Wdh.'+(ex.unilateral?' · je Seite':'');
}
function ruleInputs(ex){
 const r=getRule(ex.exerciseId);
 return `<details class="gym-rule-inline"><summary>Progression · ${r.min}–${r.max} Wdh.</summary><div class="gym-rule-grid" data-rule-id="${escapeAttr(ex.exerciseId)}"><label>Ziel min.<input type="number" min="1" max="40" class="rule-min" value="${r.min}"></label><label>Ziel max.<input type="number" min="1" max="40" class="rule-max" value="${r.max}"></label><label>Erhöhen ab<input type="number" min="2" max="50" class="rule-inc" value="${r.increaseAt}"></label><label>Reduzieren unter<input type="number" readonly class="rule-dec" value="${r.reduceBelow}"></label><button type="button" class="btn secondary gym-rule-save">Speichern</button></div><div class="notice">Erhöhen nur bei sauberer Technik und passender Wiederholungsreserve. Bei Schmerzen abbrechen.</div></details>`;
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
  button.textContent='Gespeichert ✓';outer?.dispatchEvent(new Event('rules'));
  if(report)displayReport(report);
 }));
}
function makeReport(date,code,rows){
 const exercises=[];
 for(const ex of WORKOUTS[code]?.exercises||[]){
  const entries=[...rows].filter(r=>r.exercise_index===ex.dbIndex&&r.completed&&r.reps).map(r=>({completed:true,set:r.set_number,reps:r.reps,weight:r.weight,meta:decodeMeta(r.exercise_name)||getMeta(date,code,ex.dbIndex,r.set_number)}));
  if(!entries.length)continue;
  entries.sort((a,b)=>a.set-b.set);
  exercises.push({idx:ex.dbIndex,name:ex.name,entries});
 }
 return {date,code,exercises};
}
function displayReport(value){
 if(!value?.exercises?.length)return;
 report=value;
 $('gymReportDate').value=value.date;$('gymReportDay').value=value.code;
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
  const ex=exerciseFor(value.code,item.idx);
  const row=document.createElement('article');row.className='gym-protocol-row';
  const head=document.createElement('b');head.textContent=item.name;row.append(head);

  if(ex){const technique=document.createElement('p');technique.className='training-focus';technique.textContent=feedback(ex,item.entries);row.append(technique);
   const setup=document.createElement('div');setup.className='tiny muted';setup.textContent=[ex.cues[0],ex.dbIndex===28?ex.cues[2]:''].filter(Boolean).join(' ');row.append(setup)}
  for(const set of item.entries){
   const el=document.createElement('div');el.className='tiny muted';
   el.textContent='Satz '+set.set+' · '+(set.weight?set.weight+' × ':'')+set.reps+' Wdh.';row.append(el);
   if(ex){
    const advice=document.createElement('div');advice.className='gym-recommendation';
    advice.innerHTML=setPlan(ex,set,'Nächstes Mal');row.append(advice);
   }
   if(set.meta?.items?.length){const note=document.createElement('div');note.className='gym-report-note';const seconds=set.meta.items.map(x=>x.t).filter(Boolean);note.textContent=seconds.length?'Ø '+seconds.join(' / ')+' s pro Wiederholung':'';if(note.textContent)row.append(note)}
  }

  list.append(row);
 }
 try{localSet(reportKey(),value)}catch{}
}
async function refreshReport(date=dateKey(),code=selectedWorkout){
 if(!WORKOUTS[code]||!user)return;
 try{const map=await rowsFor(date,code);const r=makeReport(date,code,[...map.values()]);if(r.exercises.length)displayReport(r);else{const box=$('gymReport');box.hidden=false;box.open=true;$('gymReportTitle').textContent=fmtDate(date)+' · '+WORKOUTS[code].day;$('gymReportList').textContent='Für dieses Datum sind noch keine abgeschlossenen Sätze gespeichert.'}}catch{const box=$('gymReport');box.hidden=false;box.open=true;$('gymReportTitle').textContent=fmtDate(date);$('gymReportList').textContent='Protokoll konnte nicht geladen werden. Verbindung prüfen.'}
}
function receipt(batch,ids){
 const value={id:batch.id,ids};
 // The Focus app can read this directly when the browser shares origin storage.
 // The return fragment is the fallback for separately installed web apps.
 try{localSet(RECEIPT_PREFIX+batch.id,value)}catch{}
 const link=$('gymReturnToFocus');link.href=FOCUS_URL+'#gym-ack='+encode(value);link.hidden=false;
}
async function confirmImport(code,day){
 const batch=activeBatch(code,day);if(!batch)return;
 const records=await rowsFor(day,code);
 for(const group of groupEntries(batch)){
  const row=records.get(group.idx+':'+group.set),meta=decodeMeta(row?.exercise_name);
  const cache=readLocalDay(day,code)[group.idx+':'+group.set];
  if(!row?.completed||!cache||row.reps!==cache.reps||row.weight!==cache.weight||!group.entries.every(x=>meta?.items?.some(m=>m.i===x.i))){
   throw Error('Speicherung nicht vollständig bestätigt. Aufnahmen behalten.');
  }
 }
 if(!batch.film)receipt(batch,batch.entries.map(e=>e.i));
 $('gymImportStatus').textContent='Satzdaten gespeichert und geprüft.';
 localStorage.removeItem(PENDING);pending=null;$('gymImportPanel').hidden=true;
}
function loadText(text){
 const raw=JSON.parse(text);
 if(raw?.code==='T5'&&raw.entries?.some?.(e=>e.e===40)){
  if(!confirm('Dieser Film enthält die frühere Schulterübung. Hast du diese Sätze im Stehen mit der Langhantel gemacht? Bei Abbrechen bleibt der Plan unverändert.'))return;
  for(const entry of raw.entries)if(entry.e===40){entry.e=41;entry.n=[];entry.w=''}
 }
 const value=validate(raw,true);
 pending=value;localSet(PENDING,value);
 return preview();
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
    if(ex.unilateral){entries.push({first:row.first,i:row.i,e:row.e,s:row.s,side:row.side,r:Array(expected).fill(null),q:result.confidence,src:result.source,n:result.notes,t:result.cadence,rom:result.shorter,m:result.movement});continue}
    if(result.counts.length!==expected||result.counts.some(n=>n<1||n>50)){skipped.push(ex.name+' Satz '+row.s);continue}
    entries.push({first:row.first,i:row.i,e:row.e,s:row.s,side:row.side,r:result.counts,q:result.confidence,src:result.source,n:result.notes,t:result.cadence,rom:result.shorter,m:result.movement,corrected:false});
   }catch{skipped.push(ex.name+' Satz '+row.s)}
  }
  for(const {row} of items)if(!entries.some(e=>e.i===row.i))entries.push({first:row.first,i:row.i,e:row.e,s:row.s,side:row.side,r:Array(row.side==='both'?2:1).fill(null),q:'unzureichend',src:'manual',n:[]});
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
 $('gymImportDay').onchange=e=>{
  if(!pending)return;
  const code=e.target.value;
  try{
   const entries=pending.entries.map(entry=>{
    const from=exerciseFor(pending.code,entry.e);
    const to=WORKOUTS[code].exercises.find(x=>x.exerciseId===from.exerciseId);
    if(!to||entry.s>to.sets.length)throw Error(from.name+' · Satz '+entry.s+' fehlt in '+code+'. Bitte in FocusFrame unter „Training wählen“ zuordnen und neu kopieren.');
    return {...entry,e:to.dbIndex};
   });
   const batch=validate({...pending,code,entries},true);
   localSet(PENDING,batch);pending=batch;preview();
  }catch(err){e.target.value=pending.code;$('gymImportStatus').textContent=err.message}
 };
 $('gymImportDate').addEventListener('change',e=>{if(pending&&/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)){pending.date=e.target.value;localSet(PENDING,pending);preview()}});
 $('gymImportCancel').onclick=()=>{
  pending=null;localStorage.removeItem(PENDING);trainingDate=dateKey();
  $('gymImportPanel').hidden=true;$('gymImportStatus').textContent='';renderTraining()
 };
 $('gymImportFile').addEventListener('change',async e=>{
  const file=e.target.files?.[0];if(!file)return;
  try{if(file.name.toLowerCase().endsWith('.mp4')||file.type==='video/mp4'){
   const suffix=await file.slice(-8).arrayBuffer(),length=new DataView(suffix).getUint32(0);
   if(new TextDecoder().decode(suffix.slice(4))!=='FF01'||length>500016||length<=16||length>file.size)throw Error('Kein FocusFrame-Film mit Satzdaten.');
   loadText(await file.slice(8-length,-8).text());
  }else if(file.name.endsWith('.focusgym'))await analyzeBundle(file);else loadText(await file.text())}catch(error){$('gymImportStatus').textContent='Datei nicht importiert: '+error.message}
  finally{e.target.value=''}
 });
 $('openProtocol').onclick=async()=>{
  await switchView('protocol');
  if(report)displayReport(report);
  else if(WORKOUTS[selectedWorkout])await refreshReport(trainingDate,selectedWorkout);
 };
 $('backFromProtocol').onclick=()=>switchView('training');
 $('gymReportOpen').onclick=()=>refreshReport(dateKey(),$('gymReportDay').value);
 $('gymReportDate').value=dateKey();
 $('gymReportDay').innerHTML=Object.entries(WORKOUTS).map(([code,w])=>`<option value="${code}">${escapeHtml(w.day+" · "+w.name)}</option>`).join('');
 $('gymReportDay').value=WORKOUTS[selectedWorkout]?selectedWorkout:'T1';
 $('gymReportLoad').onclick=()=>refreshReport($('gymReportDate').value,$('gymReportDay').value);
 window.addEventListener('hashchange',()=>{capture();if(user)switchView('training').then(preview)});
}
async function afterLogin(){
 if(!user)return;
 if(pending){await preview()}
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
 if(batch.entries.some(e=>exerciseFor(batch.code,e.e).unilateral))throw Error('Einseitige Übungen in Proteinplan links und rechts selbst eintragen.');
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
  const advice=recommendation(w.ex,{...w.row,meta:w.meta});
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
global.FitGym={batchId:()=>pending?.id,activeDate:code=>pending?.code===code?pending.date:null,activeBatch,imported,manualFields,startControl,bindSides,metaFor,setPlan,confirmImport,feedback,loadText,saveSession,initialize,afterLogin,decodeMeta,nameWithMeta,noteFromRow,getMeta,putMeta,ruleInputs,bindRules,cue,noteHtml,recommendation,refreshReport,preview,_test:{validate,valuesFor,repsString,mergedMeta,conflict,getRule,parseNumbers}};
})(window);
