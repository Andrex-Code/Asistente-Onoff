const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseHTML } = require('linkedom');

test('from MAIN search result to validated draft without any write', async () => {
  const {document, window, Event} = parseHTML('<html><body><div class="ikono-translator-panel"></div></body></html>');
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
      return msg.action==='tc'?{ok:true,deals:[deal]}:{ok:true,open:[],closed:[]};
    }}
  };
  const context=vm.createContext({document,window,Event,MutationObserver:window.MutationObserver,CustomEvent:window.CustomEvent,URL,chrome,location:{origin:'https://onoff.a.ikono.im'},setTimeout,clearTimeout,console});
  for(const file of ['bitrix-unlock.js','bitrix-search.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../src',file),'utf8'),context);
  document.querySelector('[data-action="bitrix-search"]').dispatchEvent(new Event('click'));
  const search=document.querySelector('.onoff-bitrix-search form');
  search.querySelector('input').value='TC12345-C';
  search.onsubmit(new Event('submit'));
  await new Promise(setImmediate);
  const unlock=[...document.querySelectorAll('article button')].find(e=>e.textContent==='Desbloqueo de módulos');
  assert.ok(unlock);
  unlock.dispatchEvent(new Event('click'));
  const dialog=document.querySelector('dialog'), form=roots.get(dialog.firstElementChild).querySelector('form');
  const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
  assert.equal(fields.client.value,'Titular ficticio');
  assert.equal(fields.doc.value,'900.000.001-0');
  fields.confirm.checked=true;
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
