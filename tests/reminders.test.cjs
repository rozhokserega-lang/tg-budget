const {test}=require('node:test');const assert=require('node:assert/strict');const {readFileSync}=require('node:fs');const {runInNewContext}=require('node:vm');
function setup(clock){let now=clock||Date.now();class Clock extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}let demo=true;const root={Api:{isDemo:()=>demo},Fmt:{todayIso:()=> '2026-11-03',escapeHtml:s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}};const ctx={window:root,Intl,Date:Clock};for(const f of ['payments-calendar','reminders-api','reminders-views','reminders'])runInNewContext(readFileSync(require.resolve('../src/'+f+'.js'),'utf8'),ctx);let scope='user-a:family';const call=(m,q={})=>root.RemindersApi.invoke(m,{scope,from:'2026-01-01',until:'2026-11-30',timezone:'UTC',...q});const p={title:'Доктор',description:'',date:'2026-01-31',time:'09:00',timezone:'UTC',priority:'normal',repeat:null,notifications:[1440,60,15,0]};return {root,call,p,setNow:value=>now=Date.parse(value),setScope:s=>scope=s,production:()=>demo=false};}
test('personal ownership, one-off completion removes definition, completion retry is safe',async()=>{const {call,p,setScope}=setup();await call('save',{reminder:p});const a=await call('list');assert.equal(a.occurrences.length,1);setScope('user-b:family');assert.equal((await call('list')).reminders.length,0);await assert.rejects(call('complete',{occurrence_id:a.occurrences[0].id,date:p.date}));setScope('user-a:family');const q={occurrence_id:a.occurrences[0].id,date:p.date};await call('complete',q);await call('complete',q);assert.equal((await call('list')).reminders.length,0);});
test('monthly anchors, leap years, custom weekdays and single-occurrence completion',async()=>{const {call,p}=setup();await call('save',{reminder:{...p,repeat:{unit:'month',interval:1,weekdays:[]}}});let a=await call('list');assert.equal(a.occurrences[1].date,'2026-02-28');assert.equal(a.occurrences[2].date,'2026-03-31');await call('complete',{occurrence_id:a.occurrences[0].id,date:p.date});a=await call('list');assert.equal(a.reminders.length,1);assert.equal(a.occurrences[0].date,'2026-02-28');await call('save',{reminder:{...p,title:'Дни',date:'2026-11-02',repeat:{unit:'week',interval:2,weekdays:[1,5]}}});a=await call('list');assert.deepEqual(Array.from(a.occurrences.filter(x=>x.date>='2026-11-02'&&x.reminder_id===a.reminders[1].id),x=>x.date),['2026-11-02','2026-11-06','2026-11-16','2026-11-20','2026-11-30']);const c=setup();await c.call('save',{reminder:{...p,date:'2024-02-29',repeat:{unit:'year',interval:1,weekdays:[]}}});assert.equal((await c.call('list',{until:'2028-03-01'})).occurrences.at(-1).date,'2028-02-29');});
test('overdue survives from filter; paused overdue stays actionable and resume preserves schedule',async()=>{const {call,p}=setup();await call('save',{reminder:p});let a=await call('list',{from:'2026-11-01'});assert.equal(a.occurrences.length,1);const id=a.reminders[0].id;await call('pause',{id,paused:true});a=await call('list');assert.equal(a.reminders[0].paused,true);assert.equal(a.occurrences.length,1);await call('pause',{id,paused:false});assert.equal((await call('list')).reminders[0].paused,false);await call('remove',{id});assert.equal((await call('list')).occurrences.length,0);});
test('timezone conversion and DST retain wall clock; western display date is not lost',async()=>{const {call,p}=setup();await call('save',{reminder:{...p,date:'2026-03-28',time:'09:00',timezone:'Europe/Berlin',repeat:{unit:'day',interval:1,weekdays:[]}}});const a=await call('list',{from:'2026-03-28',until:'2026-03-30'});assert.equal(a.occurrences[0].due_at,'2026-03-28T08:00:00.000Z');assert.equal(a.occurrences[1].due_at,'2026-03-29T07:00:00.000Z');const c=setup();await c.call('save',{reminder:{...p,date:'2026-02-01',time:'00:30',timezone:'Asia/Tokyo'}});const rows=(await c.call('list',{until:'2026-01-31',timezone:'America/New_York'})).occurrences;assert.equal(rows[0].date,'2026-01-31');await c.call('complete',{occurrence_id:rows[0].id,date:rows[0].date,timezone:'America/New_York'});});
test('invalid inputs rejected; production never silently falls back to mock',async()=>{const {root,call,p,production}=setup();for(const patch of [{title:''},{time:'25:00'},{timezone:'invalid'},{notifications:[-1]},{repeat:{unit:'week',interval:0,weekdays:[]}}])await assert.rejects(call('save',{reminder:{...p,...patch}}));production();assert.equal(root.RemindersApi.available(),false);await assert.rejects(call('list'));root.APP_REMINDERS_ADAPTER={list:()=>({reminders:[],occurrences:[]})};assert.equal(root.RemindersApi.available(),true);assert.equal((await call('list')).occurrences.length,0);});
test('views escape content, sort by instant not priority, show selected dates and notifications',()=>{const {root,p}=setup();const defs=[{...p,id:'a',title:'<script>',priority:'important'},{...p,id:'b'}],occurrences=[{id:'2',reminder_id:'a',date:'2026-11-03',time:'10:00',due_at:'2026-11-03T10:00:00Z'},{id:'1',reminder_id:'b',date:'2026-11-03',time:'09:00',due_at:'2026-11-03T09:00:00Z'}];const html=root.RemindersViews.page({month:'2026-11',selected:'2026-11-03',timezone:'UTC',data:{reminders:defs,occurrences}});assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.indexOf('data-id="1"')<html.indexOf('data-id="2"'));assert.ok(html.includes('reminder-important'));assert.ok(root.RemindersViews.form(p,p.date,'UTC').includes('1440, 60, 15, 0'));});
test('controller rejects stale responses after account change',async()=>{const {root}=setup();let scope='a',resolve,html='';root.APP_REMINDERS_ADAPTER={list:()=>new Promise(r=>resolve=r)};const controller=root.Reminders.create({scope:()=>scope,active:()=>true,enter:()=>{},render:h=>html=h});const pending=controller.open();await Promise.resolve();scope='b';resolve({reminders:[{id:'a',title:'SECRET',date:'2026-11-03',time:'09:00',timezone:'UTC'}],occurrences:[]});await pending;assert.ok(!html.includes('SECRET'));});

test('DST gaps and half-hour overlap follow explicit policy; edit retains overdue occurrence',async()=>{
 const {call,p}=setup();
 for(const [date,time,timezone,expected] of [
 ['2026-03-29','02:30','Europe/Berlin','2026-03-29T01:30:00.000Z'],
 ['2026-10-25','02:30','Europe/Berlin','2026-10-25T00:30:00.000Z'],
 ['2026-04-05','01:45','Australia/Lord_Howe','2026-04-04T14:45:00.000Z']]){
   await call('save',{reminder:{...p,date,time,timezone}});
   const data=await call('list');assert.ok(data.occurrences.some(o=>o.due_at===expected));
 }
 const a=await call('list'),old=a.occurrences[0],definition=a.reminders.find(r=>r.id===old.reminder_id);
 await call('save',{reminder:{...definition,date:'2027-01-01'}});
 assert.ok((await call('list')).occurrences.some(o=>o.id===old.id&&o.due_at===old.due_at));
});

test('resume skips paused recurring dates without backlog, one-off stays manually actionable',async()=>{
 const {call,p,setNow}=setup(Date.parse('2026-01-01T10:00:00Z'));
 await call('save',{reminder:{...p,date:'2026-01-01',repeat:{unit:'day',interval:1,weekdays:[]}}});
 let data=await call('list',{until:'2026-01-05'}),id=data.reminders[0].id;
 await call('pause',{id,paused:true});setNow('2026-01-04T10:00:00Z');await call('pause',{id,paused:false});
 data=await call('list',{until:'2026-01-05'});
 assert.deepEqual(Array.from(data.occurrences,o=>o.date),['2026-01-01','2026-01-05']);
 await call('save',{reminder:{...p,date:'2026-01-05'}});id=(await call('list',{until:'2026-01-05'})).reminders[1].id;
 await call('pause',{id,paused:true});setNow('2026-01-06T10:00:00Z');await call('pause',{id,paused:false});
 const occurrence=(await call('list',{until:'2026-01-06'})).occurrences.find(o=>o.reminder_id===id);
 assert.ok(occurrence);await call('complete',{occurrence_id:occurrence.id,date:occurrence.date});
 assert.ok(!(await call('list')).reminders.some(r=>r.id===id));
});
test('reminder form keeps original metadata and creation key until a new form is opened',async()=>{
 const {root,p}=setup();let version=3,captured=[];
 root.APP_REMINDERS_ADAPTER={list:async()=>({reminders:[{...p,id:'r',server:{version}}],occurrences:[]}),save:async q=>{captured.push(q);throw Error('offline');}};
 const c=root.Reminders.create({scope:()=> 'owner',active:()=>true,enter(){},render(){},sheet(){},close(){},toast(){},lock(){},expired:()=>false});
 await c.open();await c.action('reminder-edit',{getAttribute:()=> 'r'});version=4;await c.refresh();
 const elements={};for(const [k,v] of Object.entries({title:'Changed',description:'',date:'2030-01-31',time:'09:00',timezone:'UTC',priority:'normal',repeat:'once',interval:'1',notifications:''}))elements[k]={value:v};
 const error={textContent:''},form={elements,isConnected:true,getAttribute:()=> 'r',querySelectorAll:()=>[],querySelector:s=>s==='[type="submit"]'?{disabled:false}:error};
 await c.submit(form);assert.equal(captured[0].reminder.server.version,3);
 await c.action('reminder-new',{getAttribute:()=> null});const createForm={...form,getAttribute:()=>''};await c.submit(createForm);await c.submit(createForm);
 assert.ok(captured[1].idempotency_key);assert.equal(captured[1].idempotency_key,captured[2].idempotency_key);
});

test('timeline filters use instants, exclude paused overdue and keep calendar date explicit',()=>{
 const {root,p}=setup(Date.parse('2026-11-03T12:00:00Z')); const day='2026-11-03';
 const data={reminders:[{...p,id:'active'},{...p,id:'paused',paused:true}],occurrences:[
 {id:'late',reminder_id:'active',date:day,time:'09:00',due_at:day+'T09:00:00Z'},
 {id:'next',reminder_id:'active',date:day,time:'19:00',due_at:day+'T19:00:00Z'},
 {id:'paused-late',reminder_id:'paused',date:day,time:'08:00',due_at:day+'T08:00:00Z'}]};
 const state={month:'2026-11',selected:day,timezone:'UTC',data};
 const late=root.RemindersViews.page({...state,filter:'overdue'});
 assert.ok(late.includes('data-id="late"'));assert.ok(!late.includes('data-id="next"'));assert.ok(!late.includes('data-id="paused-late"'));
 const future=root.RemindersViews.page({...state,filter:'upcoming'});
 assert.ok(future.includes('data-id="next"'));assert.ok(!future.includes('data-id="late"'));
 const selected=root.RemindersViews.page({...state,filter:'date'});
 assert.ok(selected.includes('data-id="paused-late"'));assert.equal((selected.match(/data-filter="[^"]+" aria-pressed="true"/g)||[]).length,0);
 assert.equal((selected.match(/data-action="reminder-day"/g)||[]).length,7);
 assert.equal((root.RemindersViews.page({...state,expanded:true}).match(/data-action="reminder-day"/g)||[]).length,30);
});
test('calendar preserves selection through expansion and clamps month navigation at month end',async()=>{
 const {root}=setup();let html='';root.APP_REMINDERS_ADAPTER={list:async()=>({reminders:[],occurrences:[]})};
 const c=root.Reminders.create({scope:()=> 'owner',active:()=>true,enter(){},render:h=>html=h});
 const node=attrs=>({getAttribute:k=>attrs[k]||null});
 await c.open();c.action('reminder-day',node({'data-date':'2026-01-31'}));c.action('reminder-expand',node({}));
 assert.match(html,/data-date="2026-01-31" aria-pressed="true"/);
 await c.action('reminder-month',node({'data-delta':'1'}));assert.match(html,/data-date="2026-02-28" aria-pressed="true"/);
 c.action('reminder-expand',node({}));assert.equal((html.match(/data-action="reminder-day"/g)||[]).length,7);
 assert.match(html,/data-date="2026-02-28" aria-pressed="true"/);
});
test('rapid timeline completion sends only one request',async()=>{
 const {root,p}=setup();let finish,calls=0;
 root.APP_REMINDERS_ADAPTER={list:async()=>({reminders:[{...p,id:'r'}],occurrences:[{id:'o',reminder_id:'r',date:p.date,time:p.time,due_at:p.date+'T09:00:00Z'}]}),complete:()=>{calls++;return new Promise(r=>finish=r);}};
 const c=root.Reminders.create({scope:()=> 'owner',active:()=>true,enter(){},render(){},lock(){},toast(){},expired:()=>false});await c.open();
 const node={getAttribute:()=> 'o'};const pending=c.action('reminder-complete',node);c.action('reminder-complete',node);await Promise.resolve();assert.equal(calls,1);finish({ok:true});await pending;
});

test('desktop home reminders share controller, deduplicate requests and isolate accounts',async()=>{
 const {root,p}=setup(Date.parse('2026-11-03T12:00:00Z')); let calls=0,owner='owner-a';
 root.APP_REMINDERS_ADAPTER={list:async()=>{calls++;return {reminders:[{...p,title:'Private event',id:'r'}],occurrences:[{id:'o',reminder_id:'r',date:'2026-11-04',time:'09:00',due_at:'2026-11-04T09:00:00Z'}]};}};
 const c=root.Reminders.create({scope:()=>owner,active:()=>false,enter(){},render(){throw Error('home must not navigate');}});
 await Promise.all([c.loadHome(),c.loadHome()]);
 assert.equal(calls,1);
 assert.match(c.homeHtml(),/Private event/);
 await c.loadHome();
 assert.equal(calls,1);
 owner='owner-b';
 assert.doesNotMatch(c.homeHtml(),/Private event/);
 await c.loadHome();
 assert.equal(calls,2);
});
