const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('src/desktop.js','utf8');
function setup(storage = new Map(), width = 1280, platform = 'tdesktop') {
  const attributes = new Map();
  const doc = {documentElement:{clientWidth:width,setAttribute:(k,v)=>attributes.set(k,v),getAttribute:k=>attributes.get(k)},querySelectorAll:()=>[]};
  const window = {document:doc,localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}};
  vm.runInNewContext(source,{window});
  return {desktop:window.Desktop,doc,attributes,storage};
}
test('automatic interface considers Telegram platform and actual window width',()=>{
  const {desktop:d}=setup();
  for(const width of [360,390,767]) assert.equal(d.resolveMode(width,'tdesktop','auto'),'mobile');
  for(const width of [768,1024,1280,1366,1440,1920,2560]) assert.equal(d.resolveMode(width,'tdesktop','auto'),'desktop');
  assert.equal(d.resolveMode(844,'ios','auto'),'mobile');
  assert.equal(d.resolveMode(1024,'android','auto'),'desktop');
  assert.equal(d.resolveMode(1024,'unknown','invalid'),'desktop');
});
test('manual preferences persist, apply on narrow windows and survive width changes',()=>{
  const env=setup();
  env.desktop.setMode('desktop');
  env.doc.documentElement.clientWidth=360;
  env.desktop.refresh();
  assert.equal(env.attributes.get('data-interface'),'desktop');
  assert.equal(env.attributes.get('data-desktop-size'),'narrow');
  assert.equal(env.storage.get('budget.interfaceMode'),'desktop');
  const next=setup(env.storage,390);
  next.desktop.refresh();
  assert.equal(next.attributes.get('data-interface'),'desktop');
  next.desktop.setMode('mobile');
  next.doc.documentElement.clientWidth=2560;
  next.desktop.refresh();
  assert.equal(next.attributes.get('data-interface'),'mobile');
  next.desktop.setMode('auto');
  assert.equal(next.attributes.get('data-interface'),'desktop');
});
test('resize updates only layout attributes without replacing route or form DOM',()=>{
  const {desktop:d,doc,attributes}=setup();
  const form={value:'unsaved'};
  const screen={scrollTop:400,form};
  doc.screen=screen;
  d.refresh();
  doc.documentElement.clientWidth=390;
  d.refresh();
  assert.equal(attributes.get('data-interface'),'mobile');
  assert.equal(doc.screen,screen);
  assert.equal(doc.screen.form,form);
  assert.equal(form.value,'unsaved');
  assert.equal(screen.scrollTop,400);
});
