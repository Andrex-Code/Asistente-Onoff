const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync(require('node:path').join(__dirname,'../src/bitrix-qa-transport.js'),'utf8');

function setup(mode='ok') {
  const root='https://onoff.bitrix24.es/workgroups/group/53/tasks/';
  const state={url:root,calls:[],saved:{},listener:null,mode};
  let now=0;
  const chrome={
    runtime:{id:'onoff-test',onMessage:{addListener(fn){state.listener=fn}}},
    tabs:{
      async create({url}){assert.equal(url,root);state.url=url;return{id:3}},
      async get(){now+=500;return{url:state.url,status:'complete'}},
      async reload(){state.calls.push('reload')}
    },
    storage:{local:{
      async get(k){return{[k]:state.saved[k]}},
      async set(obj){Object.assign(state.saved,obj)},
      async remove(k){delete state.saved[k]}
    }},
    scripting:{async executeScript({func,args}){
      state.calls.push(func.name);
      if(func.name==='nativeOpenDetailed'){state.url=root+'task/edit/0/';return[{result:true}]}
      if(func.name==='nativeSubmit'){
        assert.equal(Object.keys(state.saved).length,1);
        if(state.mode==='ambiguous')throw Error('connection dropped');
        state.url=root+'task/view/99903/';return[{result:true}];
      }
      if(args[3]){
        assert.equal(args[2],'Finalizadas Solicitud');
        assert.equal(args[3],'99903');
        return [{result:{verified:mode!=='unverified'}}];
      }
      assert.match(args[1],/^\[PRUEBA INTERNA\]/);
      assert.match(args[0],/^iVBOR/);
      return [{result:mode==='no-image'?{error:'Sin adjunto'}:{prepared:true}}];
    }}
  };
  const ctx=vm.createContext({chrome,URL,crypto:{randomUUID:()=> '01234567-test'},Date:{now:()=>now+=500},setTimeout:f=>f()});
  vm.runInContext(code,ctx);
  const run=(type='ONOFF_BITRIX_QA_CREATE',sender={url:'https://onoff.a.ikono.im/',id:'onoff-test',frameId:0})=>new Promise(resolve=>{
    if(!state.listener({type},sender,resolve))resolve(null);
  });
  return {state,run};
}
test('creates one test with an internally generated image and validates the readback after reload',async()=>{
  const {state,run}=setup();
  const result=await run();
  assert.equal(result.taskId,'99903');
  assert.equal(result.attachmentVerified,true);
  assert.equal(result.stage,'Finalizadas Solicitud');
  assert.deepEqual(state.calls,['nativeOpenDetailed','nativePrepare','nativeSubmit','nativePrepare','reload','nativePrepare']);
  assert.equal(Object.values(state.saved)[0].confirmed,true);
  assert.equal((await run()).taskId,'99903');
  assert.equal(state.calls.filter(x=>x==='nativeSubmit').length,1);
});
test('cannot save when Bitrix does not confirm an attachment',async()=>{
  const {state,run}=setup('no-image');
  assert.equal((await run()).ok,false);
  assert.equal(state.calls.includes('nativeSubmit'),false);
});
test('after an ambiguous write, a second click only checks, never submits again',async()=>{
  const {state,run}=setup('ambiguous');
  assert.equal((await run()).ok,false);
  assert.equal((await run()).ok,false);
  assert.equal(state.calls.filter(x=>x==='nativeSubmit').length,1);
  assert.equal(Object.keys(state.saved).length,1);
});
test('rejects calls not sent by the extension on its allowed origins',async()=>{
  const {state,run}=setup();
  assert.equal(await run('ONOFF_BITRIX_QA_CREATE',{url:'https://example.com/',id:'onoff-test',frameId:0}),null);
  assert.equal(await run('ONOFF_BITRIX_QA_CREATE',{url:'https://onoff.a.ikono.im/',id:'other',frameId:0}),null);
  assert.equal(state.calls.length,0);
});

test('submit accepts the in-description clipboard preview with a numbered Bitrix filename, not an unrelated attachment',()=>{
  const {parseHTML}=require('linkedom');
  const {document,window}=parseHTML('<html><body><section role="dialog" aria-label="Tarea"><textarea aria-label="Nombre de la tarea"></textarea><div aria-label="Proyecto:: SAC TiendasOn"></div><button aria-label="Cargar archivos: 1"></button><div aria-label="Texto del mensaje"><div aria-label="clipboard (1).png"></div><button aria-label="Abrir clipboard (1).png"></button></div><button id="submit">Crear</button></section></body></html>');
  window.Element.prototype.getClientRects=()=>[{width:10}];
  document.querySelector('textarea').value='[PRUEBA INTERNA] Carga de imagen 01234567';
  let count=0;
  document.querySelector('#submit').click=()=>count++;
  const chrome={runtime:{onMessage:{addListener(){}}}};
  const ctx=vm.createContext({chrome,document,location:new URL('https://onoff.bitrix24.es/workgroups/group/53/tasks/task/edit/0/')});
  vm.runInContext(code,ctx);
  assert.equal(ctx.nativeSubmit('[PRUEBA INTERNA] Carga de imagen 01234567'),true);
  document.querySelector('[aria-label="clipboard (1).png"]').remove();
  assert.equal(ctx.nativeSubmit('[PRUEBA INTERNA] Carga de imagen 01234567'),false);
  assert.equal(count,1);
});
