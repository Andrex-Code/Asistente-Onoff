const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

for (const multiple of [false, true, 'demo', 'direct']) test('Create task without writes, ' + (multiple === 'demo' ? 'local fixture without TC, CRM or routing' : multiple === true ? 'explicit selection for two exact deals' : multiple === 'direct' ? 'explicit create and persistent link' : 'automatic fill from one exact deal'), async () => {
  const {document, window, Event} = parseHTML('<html><body><div class="ikono-translator-panel"><button data-action="templates">Plantillas</button></div></body></html>');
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
  const deal={tc:'12345-C',id:'42',url:'https://onoff.bitrix24.es/crm/deal/details/42/',client:'Titular ficticio',title:'Negociación ficticia',company:{status:'available',name:'Titular ficticio',identification:'900.000.001-0'}};
  const chrome = {
    storage:{local:{get:async()=>({})}},
    runtime:{sendMessage: async msg=>{
      messages.push(msg);
      return msg.action==='tc'?{ok:true,deals:[{...deal,tc:"12345"},deal,deal,...(multiple === true ? [{...deal,id:"77",title:"Otra negociación",url:"https://onoff.bitrix24.es/crm/deal/details/77/"}] : [])]}:{ok:true,open:[],closed:[]};
    }}
  };
  const context=vm.createContext({document,window,Event,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,URL,chrome,location:{origin:'https://onoff.a.ikono.im'},setTimeout,clearTimeout,console,createImageBitmap:async()=>({width:300,height:600,close(){}})});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/bitrix-unlock.js'),'utf8'),context);
  const writes=[];
  if (multiple === 'direct') {
    const mount=context.onoffUnlockPreview.mountLauncher;
    context.onoffUnlockPreview.mountLauncher=(panel,query)=>mount(panel,query,async request=>{
      writes.push(request);return {ok:true,taskId:'99901',attachmentVerified:true,crmVerified:true};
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
  if (multiple === 'demo') {
    menuUI.querySelector('[data-demo]').onclick();
    const demo=document.querySelector('dialog'), draft=roots.get(demo.firstElementChild).querySelector('form');
    assert.equal(draft.querySelector('[data-open-bitrix]'),null);
    assert.equal(draft.querySelector('[data-client]').hidden,true);
    assert.match(draft.querySelector('[data-case]').textContent,/Sin TC, sin cliente y sin Cartera/);
    draft.querySelector('[data-proof-preview]').getContext=()=>({drawImage(){}});
    const image=new File([new Uint8Array([137,80,78,71,13,10,26,10])],'ficticia.png',{type:'image/png'});
    const paste=new Event('paste',{cancelable:true});
    Object.defineProperty(paste,'clipboardData',{value:{files:[image]}});
    draft.querySelector('[name="pasteProof"]').dispatchEvent(paste);
    await new Promise(setImmediate);
    draft.dispatchEvent(new Event('submit'));
    assert.match(draft.querySelector('pre').textContent,/PRUEBA INTERNA/);
    assert.match(draft.querySelector('[data-status]').textContent,/no se creó ninguna tarea/);
    assert.equal(draft.querySelector('[data-qa-actions]').hidden,false);
    assert.equal(draft.querySelector('[data-qa-open]').href,'https://onoff.bitrix24.es/workgroups/group/53/tasks/#onoff-prueba-adjunto');
    assert.equal(messages.length,0);
    return;
  }
  const search=menuUI.querySelector('form');
  assert.equal(search.hidden,true);
  menuUI.querySelector('[data-kind]').onclick();
  assert.equal(search.hidden,false);
  search.querySelector('input').value='TC12345-C';
  search.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  if (multiple === true) {
    const choices=[...menuUI.querySelectorAll('li button')];
    assert.equal(choices.length,2);
    assert.match(choices[0].textContent,/Negociación ficticia/);
    choices[0].onclick();
  }
  assert.match(menuUI.querySelector('[data-confirm-details]').textContent,/TC12345-C/);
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
  assert.match(form.querySelector('[data-status]').textContent,/comprobante válido/);
  Object.defineProperty(fields.proof,'files',{configurable:true,value:[new File(['%PDF-1.7'],'fixture.pdf',{type:'application/pdf'})]});
  fields.proof.dispatchEvent(new Event('change'));
  await new Promise(setImmediate);
  form.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.match(form.querySelector('pre').textContent,/TC12345-C - DESBLOQUEO DE MÓDULOS/);
  if (multiple === 'direct') {
    assert.equal(form.querySelector('[data-direct]').hidden,false);
    assert.equal(writes.length,0);
    const create=form.querySelector('[data-confirm-create]');
    await Promise.all([create.onclick(),create.onclick()]);
    assert.equal(writes.length,1);
    assert.equal(writes[0].record.tc,'12345-C');
    const resultPanel=document.body.lastElementChild;
    const resultRoot=roots.get(resultPanel);
    assert.match(resultRoot.querySelector('h2').textContent,/Tarea creada/);
    assert.equal(resultRoot.querySelector('a').href,'https://onoff.bitrix24.es/workgroups/group/53/tasks/task/view/99901/');
    await new Promise(setImmediate);
    assert.equal(resultPanel.isConnected,true);
    resultRoot.querySelector('button').onclick();
    assert.equal(resultPanel.isConnected,false);
    return;
  }
  assert.match(form.querySelector('[data-status]').textContent,/creación directa todavía no está habilitada/);
  assert.equal(form.querySelector('[data-direct]').hidden,true);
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
  assert.match(form.querySelector('[data-status]').textContent,/comprobante válido/);
  assert.ok(messages.every(x=>x.type==='ONOFF_LOOKUP_AFACTURAR'||['tc','tasks'].includes(x.action)));
  form.querySelector('[data-close]').dispatchEvent(new Event('click'));
  assert.equal(document.querySelector('dialog'),null);
});

test('native handoff fills only the new SAC draft and never saves it', async () => {
  const {window, document, Event} = parseHTML('<html><body><div id="tasks-buttonAdd"><button>Crear</button></div></body></html>');
  window.Element.prototype.getClientRects = () => [{width:20}];
  // The production browser provides the native textarea setter; linkedom does not.
  const counts = {open:0, save:0};
  class FakeTextarea {}
  Object.defineProperty(FakeTextarea.prototype,'value',{set(v){this.setAttribute('data-test-value',v);}});
  document.querySelector('#tasks-buttonAdd button').onclick = () => {
    counts.open++;
    const form = document.createElement('div');
    form.setAttribute('role','dialog');
    form.setAttribute('aria-label','Detalles de la tarea');
    form.innerHTML = '<div aria-label="Proyecto:: SAC TiendasOn"></div><textarea aria-label="Nombre de la tarea"></textarea><div contenteditable="true" aria-label="Texto del mensaje"></div><button>Crear</button>';
    const title=form.querySelector('textarea');
    Object.defineProperty(title,'value',{get(){return this.getAttribute('data-test-value')||'';}});
    form.querySelector('button').onclick = () => counts.save++;
    document.body.append(form);
  };
  document.execCommand = (_,__,value) => { document.querySelector('[contenteditable]').textContent = value; return true; };
  const location={origin:'https://onoff.bitrix24.es',pathname:'/workgroups/group/53/tasks/',hash:'#onoff-prueba-adjunto'};
  const context=vm.createContext({document,window,location,Event,HTMLTextAreaElement:FakeTextarea,setTimeout,clearTimeout});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../src/bitrix-unlock.js'),'utf8'),context);
  const panel = document.querySelector('[data-onoff-qa-native]');
  await panel.querySelector('button').onclick();
  assert.match(document.querySelector('textarea').value,/PRUEBA INTERNA/);
  assert.match(document.querySelector('[contenteditable]').textContent,/No vincular CRM/);
  assert.deepEqual(counts,{open:1,save:0});
  await panel.querySelector('button').onclick();
  assert.deepEqual(counts,{open:1,save:0});
});

test('a result requires a valid ID, the attachment and the CRM links', () => {
  const {confirmedTaskId} = require('../src/bitrix-unlock.js');
  const verified = {ok:true, taskId:12345, attachmentVerified:true, crmVerified:true};
  assert.equal(confirmedTaskId(verified),'12345');
  assert.equal(confirmedTaskId({...verified, attachmentVerified:false}),null);
  assert.equal(confirmedTaskId({...verified, crmVerified:false}),null);
  assert.equal(confirmedTaskId({...verified, taskId:'1/../../'}),null);
  assert.equal(confirmedTaskId({...verified, ok:false}),null);
});
