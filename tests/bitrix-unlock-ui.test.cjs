const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

for (const multiple of [false, true]) test('Create task without writes, ' + (multiple ? 'explicit selection for two exact deals' : 'automatic fill from one exact deal'), async () => {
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
      return msg.action==='tc'?{ok:true,deals:[{...deal,tc:"12345"},deal,deal,...(multiple ? [{...deal,id:"77",title:"Otra negociación",url:"https://onoff.bitrix24.es/crm/deal/details/77/"}] : [])]}:{ok:true,open:[],closed:[]};
    }}
  };
  const context=vm.createContext({document,window,Event,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,URL,chrome,location:{origin:'https://onoff.a.ikono.im'},setTimeout,clearTimeout,console});
  for(const file of ['bitrix-unlock.js','bitrix-search.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../src',file),'utf8'),context);
  const launcher=document.querySelector('[data-action="create-task"]');
  assert.equal(launcher.previousElementSibling.dataset.action,'templates');
  assert.equal(document.querySelector('.onoff-bitrix-search'),null);
  launcher.dispatchEvent(new Event('click'));
  const menu=document.querySelector('dialog');
  assert.equal(menu.getAttribute('aria-label'),'Crear tarea');
  const menuUI=roots.get(menu.firstElementChild);
  const search=menuUI.querySelector('form');
  assert.equal(search.hidden,true);
  menuUI.querySelector('[data-kind]').onclick();
  assert.equal(search.hidden,false);
  search.querySelector('input').value='TC12345-C';
  search.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  if (multiple) {
    const choices=[...menuUI.querySelectorAll('li button')];
    assert.equal(choices.length,2);
    assert.match(choices[0].textContent,/Negociación ficticia/);
    choices[0].onclick();
  }
  const dialog=document.querySelector('dialog'), form=roots.get(dialog.firstElementChild).querySelector('form');
  const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
  assert.equal(dialog.getAttribute('aria-label'),'Desbloqueo de módulos');
  assert.deepEqual(Object.keys(fields),['proof']);
  assert.match(form.querySelector('[data-client]').textContent,/Titular ficticio/);
  assert.match(form.querySelector('[data-document]').textContent,/900.000.001-0/);
  Object.defineProperty(fields.proof,'files',{configurable:true,value:[]});
  form.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.match(form.querySelector('[data-status]').textContent,/Adjunta el comprobante/);
  Object.defineProperty(fields.proof,'files',{configurable:true,value:[new File(['%PDF-1.7'],'fixture.pdf',{type:'application/pdf'})]});
  form.dispatchEvent(new Event('submit'));
  await new Promise(setImmediate);
  assert.match(form.querySelector('pre').textContent,/TC12345-C - DESBLOQUEO DE MÓDULOS/);
  assert.match(form.querySelector('[data-status]').textContent,/no crea tareas/);
  assert.ok(messages.every(x=>x.type==='ONOFF_LOOKUP_AFACTURAR'||['tc','tasks'].includes(x.action)));
  form.querySelector('[data-close]').dispatchEvent(new Event('click'));
  assert.equal(document.querySelector('dialog'),null);
});
