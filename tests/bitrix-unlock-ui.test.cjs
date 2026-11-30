const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');
const {contactTcs} = require('../src/bitrix-unlock');

test('suggest the TC from the contact title without taking phone numbers or truncating Esencial',()=>{
  for(const [label,expected] of [
    ['TC20038-1-2 Tienda de prueba (573990000000)',['20038-1-2']],
    ['20038-1-2 Tienda de prueba',['20038-1-2']],
    ['20038 Tienda de prueba',['20038']],
    ['Tienda de prueba - 8437 (573990000000)',['8437']],
    ['Tienda de prueba (573990000000)',[]],
    ['573990000000 Tienda de prueba',[]],
    ['Tienda de prueba - 2026',[]],
    ['TC8437 y TC20038-1-1',['8437','20038-1-1']]
  ])assert.deepEqual(contactTcs(label),expected,label);
});

for (const multiple of [false, true, 'direct', 'esencial']) test('Create task without writes, ' + (multiple === true ? 'explicit selection for two exact deals' : multiple === 'direct' ? 'explicit create and persistent link' : 'automatic fill from one exact deal'), async () => {
  const {document, window, Event} = parseHTML('<html><body><div class="mx_RoomHeader"><h1 class="mx_RoomHeader_name">'+(multiple==='esencial'?'TC20038-1-1 ':'TC12345-C ')+'Contacto de prueba (573990000000)</h1></div><div class="ikono-translator-panel"><button data-action="templates">Plantillas</button></div></body></html>');
  const roots = new WeakMap();
  const attach = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (options) { const root=attach.call(this,options); roots.set(this,root); return root; };
  const start = document.createElement.bind(document);
  document.createElement = function (name) {
    const e=start(name);
    if(name==='dialog'){
      e.showModal=()=>{e.open=true;};
      e.close=()=>{e.open=false;e.dispatchEvent(new Event('close'));};
    }
    return e;
  };
  const messages = [];
  const deal={...(multiple==='esencial'?{originalTc:'20038-1-1'}:{}),tc:'12345-C',id:'42',url:'https://onoff.bitrix24.es/crm/deal/details/42/',client:'Titular ficticio',title:'Negociación ficticia',company:{status:'available',id:'66',name:'Titular ficticio',identification:'900.000.001-0'}};
  const chrome = {
    storage:{local:{get:async()=>({})}},
    runtime:{sendMessage: async msg=>{
      messages.push(msg);
      return msg.action==='unlockTc'?{ok:true,deals:[{...deal,tc:"12345"},deal,deal,...(multiple === true ? [{...deal,id:"77",title:"Otra negociación",url:"https://onoff.bitrix24.es/crm/deal/details/77/"}] : [])]}:{ok:true,open:[],closed:[]};
    }}
  };
  const copies=[];
  const location={origin:'https://onoff.a.ikono.im',hash:'#/room/fixture'};
  const context=vm.createContext({document,window,Event,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,URL,chrome,btoa,crypto:require('node:crypto'),navigator:{clipboard:{writeText:async value=>copies.push(value)}},location,setTimeout,clearTimeout,console,createImageBitmap:async()=>({width:300,height:600,close(){}})});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/bitrix-unlock.js'),'utf8'),context);
  const writes=[];
  if (multiple === 'direct') {
    const mount=context.onoffUnlockPreview.mountLauncher;
    context.onoffUnlockPreview.mountLauncher=(panel,query)=>mount(panel,query,async request=>{
      writes.push(request);return {ok:true,taskId:'99901',attachmentVerified:true,crmVerified:true,stage:'Escalado Cartera'};
    });
  }
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/bitrix-search.js'),'utf8'),context);
  const launcher=document.querySelector('[data-action="create-task"]');
  assert.equal(launcher.previousElementSibling.dataset.action,'templates');
  assert.equal(document.querySelector('.onoff-bitrix-search'),null);
  launcher.dispatchEvent(new Event('click'));
  const menu=document.querySelector('dialog');
  assert.equal(menu.getAttribute('aria-label'),'Crear tarea');
  const menuUI=roots.get(menu.firstElementChild);
  assert.equal(menuUI.querySelector('[data-demo], [data-test-deal]'),null);
  const search=menuUI.querySelector('form');
  assert.equal(search.hidden,true);
  menuUI.querySelector('[data-kind]').onclick();
  assert.equal(search.hidden,false);
  assert.equal(search.querySelector('input').value,multiple==='esencial'?'TC20038-1-1':'TC12345-C');
  assert.equal(messages.length,1);
  assert.equal(messages[0].action,'unlockTc');
  if(multiple==='esencial'){
    search.querySelector('input').value='20038';
    search.dispatchEvent(new Event('input'));
    search.dispatchEvent(new Event('submit'));
  }
  await new Promise(setImmediate);
  if (multiple === true) {
    const choices=[...menuUI.querySelectorAll('li button')];
    assert.equal(choices.length,2);
    assert.match(choices[0].textContent,/Negociación ficticia/);
    choices[0].onclick();
  }
  assert.match(menuUI.querySelector('[data-confirm-details]').textContent,multiple==='esencial'?/TC20038-1-1/:/TC12345-C/);
  assert.equal(document.querySelector('dialog'),menu);
  assert.equal(writes.length,0);
  menuUI.querySelector('[data-confirm-yes]').onclick();
  const dialog=document.querySelector('dialog'), form=roots.get(dialog.firstElementChild).querySelector('form');
  const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
  assert.equal(dialog.getAttribute('aria-label'),'Desbloqueo de módulos');
  assert.deepEqual(Object.keys(fields),['proof','pasteProof']);
  assert.match(form.querySelector('[data-client]').textContent,/Titular ficticio/);
  assert.match(form.querySelector('[data-document]').textContent,/900.000.001-0/);
  Object.defineProperty(fields.proof,'files',{configurable:true,value:[]});
  form.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.equal(form.querySelector('[data-confirm-create]').disabled,true);
  if(multiple==='direct'){
    form.querySelector('canvas').getContext=()=>({drawImage(){}});
    const png=new File([Buffer.from(require('../lib/bitrix-unlock-fixture'),'base64')],'fixture.png',{type:'image/png'});
    const paste=new Event('paste',{cancelable:true});
    Object.defineProperty(paste,'clipboardData',{value:{files:[png]}});
    fields.pasteProof.dispatchEvent(paste);
  }else{
    Object.defineProperty(fields.proof,'files',{configurable:true,value:[new File(['%PDF-1.7'],'fixture.pdf',{type:'application/pdf'})]});
    fields.proof.dispatchEvent(new Event('change'));
  }
  await new Promise(setImmediate);
  form.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.match(form.querySelector('pre').textContent,multiple==='esencial'?/TC20038-1-1 - DESBLOQUEO DE MÓDULOS/:/TC12345-C - DESBLOQUEO DE MÓDULOS/);
  if (multiple === 'direct') {
    assert.equal(form.querySelector('[data-confirm-create]').disabled,false);
    assert.equal(form.querySelector('canvas').hidden,false);
    assert.equal(writes.length,0);
    assert.equal(form.querySelector('[data-gestion]').textContent,'Gestión SAC: iKono 573990000000');
    location.hash='#/room/other';
    await form.querySelector('[data-confirm-create]').onclick();
    assert.equal(writes.length,0);
    location.hash='#/room/fixture';
    const create=form.querySelector('[data-confirm-create]');
    await Promise.all([create.onclick(),create.onclick()]);
    assert.equal(writes.length,1);
    assert.equal(writes[0].record.tc,'12345-C');
    const resultPanel=document.querySelector('.onoff-task-result-stack').lastElementChild;
    const resultRoot=roots.get(resultPanel);
    assert.match(resultRoot.querySelector('h2').textContent,/Tarea creada/);
    assert.equal(resultRoot.querySelector('a').href,'https://onoff.bitrix24.es/workgroups/group/53/tasks/task/view/99901/');
    await resultRoot.querySelector('[data-copy-link]').onclick();
    assert.deepEqual(copies,[resultRoot.querySelector('a').href]);
    await new Promise(setImmediate);
    assert.equal(resultPanel.isConnected,true);
    resultRoot.querySelector('button').onclick();
    assert.equal(resultPanel.isConnected,false);
    return;
  }
  assert.match(form.querySelector('[data-status]').textContent,/confirma la creación/);
  assert.equal(form.querySelector('[data-confirm-create]').disabled,false);
  form.querySelector('[data-proof-preview]').getContext=()=>({drawImage(){}});
  const image=new File([new Uint8Array([137,80,78,71,13,10,26,10])],'demo.png',{type:'image/png'});
  const event=new Event('paste',{cancelable:true});
  Object.defineProperty(event,'clipboardData',{value:{files:[image]}});
  fields.pasteProof.dispatchEvent(event);
  await new Promise(setImmediate);
  assert.match(form.querySelector('[data-proof-name]').textContent,/Imagen pegada/,form.querySelector('[data-status]').textContent);
  assert.equal(form.querySelector('[data-proof-preview]').hidden,false);
  assert.equal(form.querySelector('[data-proof-preview]').height,220);
  form.querySelector('[data-clear-proof]').onclick();
  assert.equal(form.querySelector('[data-proof-preview]').hidden,true);
  form.dispatchEvent(new Event('submit'));
  assert.equal(form.querySelector('[data-confirm-create]').disabled,true);
  assert.ok(messages.every(x=>x.type==='ONOFF_LOOKUP_AFACTURAR'||['unlockTc','tasks'].includes(x.action)));
  form.querySelector('[data-close]').dispatchEvent(new Event('click'));
  assert.equal(document.querySelector('dialog'),null);
});

test('a result requires a valid ID, the attachment and the CRM links', () => {
  const {confirmedTaskId} = require('../src/bitrix-unlock.js');
  const verified = {ok:true, taskId:12345, attachmentVerified:true, crmVerified:true, stage:'Escalado Cartera'};
  assert.equal(confirmedTaskId(verified),'12345');
  assert.equal(confirmedTaskId({...verified, attachmentVerified:false}),null);
  assert.equal(confirmedTaskId({...verified, crmVerified:false}),null);
  assert.equal(confirmedTaskId({...verified, taskId:'1/../../'}),null);
  assert.equal(confirmedTaskId({...verified, ok:false}),null);
});

for(const withChat of [false,true]) test('manual + flow, '+(withChat?'ignores an unrelated chat':'works without a chat'),async()=>{
  const {document,window,Event}=parseHTML('<html><body>'+(withChat?'<div class="mx_RoomHeader"><h1 class="mx_RoomHeader_name">TC9999 Contacto distinto (573990000001)</h1></div>':'')+'<div id="panel"></div></body></html>');
  const roots=new WeakMap();
  const attach=window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow=function(options){const root=attach.call(this,options);roots.set(this,root);return root;};
  const start=document.createElement.bind(document);
  document.createElement=function(name){
    const e=start(name);
    if(name==='dialog'){
      e.showModal=()=>{e.open=true;};
      e.close=()=>{e.open=false;e.dispatchEvent(new Event('close'));};
    }
    return e;
  };
  const location={origin:'https://onoff.a.ikono.im',hash:withChat?'#/room/unrelated':''};
  const context=vm.createContext({document,window,Event,URL,btoa,location});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/bitrix-unlock.js'),'utf8'),context);
  const reads=[],writes=[];
  const deal={tc:'12345-C',id:'42',url:'https://onoff.bitrix24.es/crm/deal/details/42/',title:'Negociación ficticia',company:{status:'available',id:'66',name:'Titular ficticio',identification:'900.000.001-0'}};
  context.onoffUnlockPreview.mountLauncher(document.querySelector('#panel'),async(action,tc)=>{
    reads.push({action,tc});return {deals:[deal]};
  },async request=>{
    writes.push(request);
    return {ok:true,taskId:'99902',attachmentVerified:true,crmVerified:true,stage:'Escalado Cartera'};
  });
  document.querySelector('[data-action="create-task"]').dispatchEvent(new Event('click'));
  const menu=roots.get(document.querySelector('dialog').firstElementChild);
  if(!withChat){
    menu.querySelector('[data-kind]').onclick();
    assert.match(menu.querySelector('[role=status]').textContent,/sin chat/);
  }
  const plus=menu.querySelector('[data-manual]');
  assert.equal(plus.textContent,'+');
  assert.equal(plus.getAttribute('aria-label'),'Crear sin chat de iKono');
  plus.onclick();
  assert.equal(menu.querySelector('input').value,'');
  assert.equal(reads.length,0);
  menu.querySelector('input').value='TC12345-C';
  menu.querySelector('form').dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.deepEqual(reads,[{action:'unlockTc',tc:'12345-C'}]);
  assert.match(menu.querySelector('[data-confirm-details]').textContent,/TC12345-C/);
  assert.equal(writes.length,0);
  menu.querySelector('[data-confirm-yes]').onclick();
  const ui=roots.get(document.querySelector('dialog').firstElementChild);
  const source=ui.querySelector('[name=source]'), proof=ui.querySelector('[name=proof]'), create=ui.querySelector('[data-confirm-create]');
  assert.equal(create.disabled,true);
  Object.defineProperty(proof,'files',{value:[new File(['%PDF-1.7'],'fixture.pdf',{type:'application/pdf'})]});
  proof.dispatchEvent(new Event('change'));
  await new Promise(setImmediate);
  assert.equal(create.disabled,true);
  assert.match(ui.querySelector('[data-status]').textContent,/Selecciona el origen/);
  source.querySelector('[value=call]').selected=true;
  source.dispatchEvent(new Event('change'));
  assert.equal(create.disabled,false);
  assert.match(ui.querySelector('pre').textContent,/Origen de la solicitud: Llamada/);
  assert.equal(ui.querySelector('[data-gestion]').textContent,'Gestión SAC: Llamada');
  assert.equal(writes.length,0);
  location.hash='#/room/different';
  await create.onclick();
  assert.equal(writes.length,1);
  assert.equal(writes[0].source,'call');
  assert.ok(!Object.hasOwn(writes[0],'contactPhone'));
  assert.equal(writes[0].record.tc,'12345-C');
  assert.ok(document.querySelector('.onoff-task-result-stack'));
});
