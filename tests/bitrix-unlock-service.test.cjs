const test=require('node:test');
const assert=require('node:assert/strict');
const {runUnlock}=require('../lib/bitrix-unlock-service');
const {createHandler}=require('../lib/bitrix-unlock-handler');
const ref='1'.repeat(64);
const mapping=Object.fromEntries(['tc','product','priority','category','detail'].map(k=>[k,{field:'UF_CUSTOM_'+k.toUpperCase(),value:'verified '+k}]));
mapping.phone={field:'UF_AUTO_12345'};
function fixture({failAdd=false, wrongFile=false}={}){
  let task,nextTask=245;
  const records=new Map(),tasks=new Map();
  const methods=[];
  const data={reference:ref,creator:'9',responsible:'8',folder:'33',tcField:'UF_CRM_TC',identityField:'UF_CRM_NIT',mapping,
    journal:{read:async key=>records.get(key),claim:async(key,value)=>{if(records.has(key))return false;records.set(key,value);return true;},save:async(key,value)=>{records.set(key,value);}},
    bitrix:async(method,p)=>{
      methods.push(method);
      switch(method){
        case 'task.stages.get':return {51:{ID:51,TITLE:'Finalizadas Solicitud'},52:{ID:52,TITLE:'Escalado Cartera'}};
        case 'crm.deal.get':return {ID:99,COMPANY_ID:88,UF_CRM_TC:'12345-C'};
        case 'crm.company.get':return {ID:88,TITLE:'Comercial Ficticio',UF_CRM_NIT:'900000001',PHONE:[{VALUE:'3990000001'}]};
        case 'tasks.task.getFields':return {fields:Object.fromEntries(Object.values(mapping).map(v=>[v.field,{type:'string'}]))};
        case 'disk.folder.uploadFile':return {ID:27,PARENT_ID:33,SIZE:Buffer.from(p.fileContent[1],'base64').length};
        case 'tasks.task.add':{
          const id=nextTask++;task={...p.fields,id,stageId:2,UF_TASK_WEBDAV_FILES:[String(id-217)]};tasks.set(String(id),task);
          if(failAdd)throw Error('timeout');return {task:{id}};
        }
        case 'tasks.task.list':return {tasks:[...tasks.values()]};
        case 'tasks.task.get':return {task:{...tasks.get(String(p.taskId))}};
        case 'task.stages.movetask':tasks.get(String(p.id)).stageId=p.stageId;return true;
        case 'disk.attachedObject.get':return {OBJECT_ID:wrongFile?77:27,ENTITY_ID:Number(p.id)+217,ENTITY_TYPE:'tasks_task'};
        default:throw Error('Unexpected method');
      }
    }};
  return {data,methods,task:()=>task};
}
const live={confirmed:true,tc:'12345-C',dealId:'99',companyId:'88',name:'Comercial Ficticio',document:'900000001',contactPhone:'573990000000',proof:{mime:'application/pdf',base64:Buffer.from('%PDF-1.7').toString('base64')}};
const sample={mime:'image/png',base64:require('../lib/bitrix-unlock-fixture')};
test('QA uses the selected image, with no CRM or Cartera',async()=>{
  const f=fixture();
  assert.equal((await runUnlock({...f.data,mode:'qa',input:{confirmed:true,tc:'39',companyId:'11',proof:sample}})).stage,'Finalizadas Solicitud');
  assert.equal(f.task().UF_CRM_TASK,undefined);
  assert.ok(!f.methods.includes('crm.deal.get'));
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
  assert.ok(f.methods.includes('disk.attachedObject.get'));
});
test('two separately confirmed tests with the same image get distinct tasks and can each be recovered',async()=>{
  const f=fixture(), args={...f.data,mode:'qa'};
  const one={confirmed:true,attemptId:'11111111-1111-4111-8111-111111111111',proof:sample};
  const two={...one,attemptId:'22222222-2222-4222-8222-222222222222'};
  const a=await runUnlock({...args,input:one});
  const b=await runUnlock({...args,input:two});
  assert.notEqual(a.taskId,b.taskId);
  assert.deepEqual(await runUnlock({...args,input:one,check:true}),a);
  assert.deepEqual(await runUnlock({...args,input:two}),b);
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,2);
});
test('real write verifies both CRM links, customs, destination, and deduplicates',async()=>{
  const f=fixture();
  const args={...f.data,mode:'live',input:live};
  const a=await runUnlock(args),b=await runUnlock({...args,check:true});
  assert.deepEqual(a,b);
  assert.equal(a.url,'https://onoff.bitrix24.es/workgroups/group/53/tasks/task/view/245/');
  assert.equal(a.stage,'Escalado Cartera');
  assert.deepEqual(f.task().UF_CRM_TASK,['D_99','CO_88']);
  assert.equal(f.task().UF_CUSTOM_TC,'12345-C');
  assert.equal(f.task().CREATED_BY,'9');
  assert.equal(f.task().RESPONSIBLE_ID,'8');
  assert.equal(f.task().UF_AUTO_12345,'iKono 573990000000');
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
});
test('live ignores the CRM phone; explicit no-phone writes channel only; malformed input writes nothing',async()=>{
  const f=fixture();
  const args={...f.data,mode:'live'};
  for(const contactPhone of [undefined,'','tel:573990000000','20038']){
    await assert.rejects(runUnlock({...args,input:{...live,contactPhone}}),{status:400});
  }
  assert.deepEqual(f.methods,[]);
  await runUnlock({...args,input:{...live,contactPhone:null}});
  assert.equal(f.task().UF_AUTO_12345,'iKono');
});
test('ambiguous save is recovered by exact XML ID and never sent twice',async()=>{
  const f=fixture({failAdd:true});
  const args={...f.data,mode:'qa',input:{confirmed:true,proof:sample}};
  await assert.rejects(runUnlock(args),{status:425});
  assert.equal((await runUnlock({...args,check:true})).taskId,'245');
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
});
test('ambiguous attachment blocks success; mismatched company and missing confirmation cause no writes',async()=>{
  const f=fixture();
  await assert.rejects(runUnlock({...f.data,mode:'live',input:{...live,companyId:'989'}}),{status:409});
  await assert.rejects(runUnlock({...f.data,mode:'live',input:{...live,confirmed:false}}),{status:400});
  assert.ok(!f.methods.includes('tasks.task.add'));
  const g=fixture({wrongFile:true});
  await assert.rejects(runUnlock({...g.data,mode:'qa',input:{confirmed:true,proof:sample}}),{status:425});
  assert.ok(!g.methods.includes('task.stages.movetask'));
});
test('write route rejects read-only installation and does not access the writer when live is disabled',async()=>{
  const seen=[];
  const handler=createHandler({env:{BITRIX_UNLOCK_LIVE_REFS:ref},activation:()=>({authorized:async()=>true}),journal:()=>{throw Error('must not touch writes');}});
  const response={setHeader(){},status(n){seen.push(n);return this;},json(body){return body;}};
  await handler({method:'POST',headers:{},body:{mode:'qa'}},response);
  await handler({method:'POST',headers:{authorization:'Bearer onoff1.'+ref+'.'+'A'.repeat(43)},body:{mode:'live'}},response);
  assert.deepEqual(seen,[403,503]);
});
test('expiring diagnostics may use the existing Tipificador connection for QA, but never write',async()=>{
  const {createHash}=require('node:crypto');
  const credential='qa1.'+'I'.repeat(43);
  const env={
    BITRIX_UNLOCK_QA_PROBE_SHA256:createHash('sha256').update(credential).digest('hex'),
    BITRIX_UNLOCK_QA_PROBE_UNTIL:String(Date.now()+5000),
    BITRIX_UNLOCK_QA_USE_TIPIFICADOR:'true',BITRIX_UNLOCK_QA_ENABLED:'true',
    BITRIX_WEBHOOK_URL:'https://onoff.bitrix24.es/rest/1/mock/'
  };
  const calls=[];
  const handler=createHandler({env,journal:()=>{throw Error('no journal');},request:async(url,opts)=>{
    const method=new URL(url).pathname.split('/').at(-1).replace(/\.json$/,'');calls.push(method);
    const result={
      'disk.storage.getList':[{ENTITY_TYPE:'user',ENTITY_ID:'53',ROOT_OBJECT_ID:'3'},{ENTITY_TYPE:'group',ENTITY_ID:'53',ROOT_OBJECT_ID:'9'}],
      'disk.folder.get':{ID:'9'},'task.stages.get':{stages:[{TITLE:'Finalizadas Solicitud'}]},
      'task.stages.canmovetask':false
    }[method];
    return {ok:true,json:async()=>({result})};
  }});
  const response={setHeader(){},status(n){this.n=n;return this;},json(body){return body;}};
  const req={method:'POST',headers:{authorization:'Bearer '+credential},body:{mode:'qa',probe:true,confirmed:true}};
  assert.deepEqual(await handler(req,response),{ok:true,driveReadable:true,stageVerified:true,canMove:false,writeTested:false});
  assert.equal(calls.length,4);
  await handler({...req,body:{mode:'qa',confirmed:true}},response);
  assert.equal(response.n,403);
  await handler({...req,body:{mode:'live',probe:true}},response);
  assert.equal(response.n,403);
  env.BITRIX_UNLOCK_QA_PROBE_UNTIL='1';
  await handler(req,response);
  assert.equal(response.n,403);
  assert.equal(calls.length,4);
});

test('QA rejects absent and invalid images before any Bitrix request and does not replace a saved image', async()=>{
  const f=fixture();
  const qa={...f.data,mode:'qa'};
  await assert.rejects(runUnlock({...qa,input:{confirmed:true}}),{status:400});
  await assert.rejects(runUnlock({...qa,input:{confirmed:true,proof:live.proof}}),{status:400});
  await assert.rejects(runUnlock({...qa,input:{confirmed:true,proof:{mime:'image/png',base64:live.proof.base64}}}),{status:400});
  assert.equal(f.methods.length,0);
  const input={confirmed:true,proof:sample};
  assert.equal((await runUnlock({...qa,input})).taskId,'245');
  const other={mime:'image/png',base64:Buffer.concat([Buffer.from(sample.base64,'base64'),Buffer.from([25])]).toString('base64')};
  await assert.rejects(runUnlock({...qa,input:{confirmed:true,proof:other}}),{status:409});
  assert.equal(f.methods.filter(x=>x==='tasks.task.add').length,1);
});

test('QA with a TC verifies the sole configured CRM fixture and saves only to Finalizadas Solicitud',async()=>{
  const f=fixture();
  const fixtureDeal={tc:'12345-C',dealId:'99',companyId:'88',dealTitle:'TIENDA INTERNA (PRUEBA)',companyTitle:'COMPAÑÍA INTERNA (PRUEBA)'};
  const original=f.data.bitrix;
  f.data.bitrix=async(method,params)=>{
    const result=await original(method,params);
    if(method==='crm.deal.get')return {...result,TITLE:fixtureDeal.dealTitle};
    if(method==='crm.company.get')return {...result,TITLE:fixtureDeal.companyTitle};
    return result;
  };
  const args={...f.data,mode:'qa-deal',qaDeal:fixtureDeal,input:{...live,proof:sample,attemptId:'33333333-3333-4333-8333-333333333333'}};
  await assert.rejects(runUnlock({...args,input:{...args.input,companyId:'101'}}),{status:403});
  await assert.rejects(runUnlock({...args,input:{...args.input,proof:live.proof}}),{status:400});
  assert.deepEqual(f.methods,[]);
  await assert.rejects(runUnlock({...args,qaDeal:{...fixtureDeal,dealTitle:'OTHER (PRUEBA)'}}),{status:409});
  assert.ok(!f.methods.includes('disk.folder.uploadFile'));
  const saved=await runUnlock(args);
  assert.equal(saved.stage,'Finalizadas Solicitud');
  assert.deepEqual(f.task().UF_CRM_TASK,['D_99','CO_88']);
  assert.equal(f.task().STAGE_ID,'51');
  assert.equal(f.task().CREATED_BY,'9');
  assert.equal(f.task().RESPONSIBLE_ID,'8');
  assert.equal(f.task().UF_CUSTOM_TC,'12345-C');
  assert.equal(f.task().UF_AUTO_12345,'PRUEBA INTERNA');
  assert.equal(f.task().TITLE,'TC12345-C - DESBLOQUEO DE MÓDULOS [PRUEBA INTERNA]');
  assert.match(f.task().DESCRIPTION,/No escalar a Cartera ni desbloquear/);
  assert.deepEqual(saved,await runUnlock({...args,check:true}));
  f.task().TITLE='[PRUEBA INTERNA] TC12345-C - DESBLOQUEO DE MÓDULOS';
  assert.deepEqual(saved,await runUnlock({...args,check:true}));
  f.task().TITLE='[PRUEBA INTERNA] TC12345 - DESBLOQUEO DE MÓDULOS';
  await assert.rejects(runUnlock({...args,check:true}),{status:425});
  assert.equal(f.methods.filter(x=>x==='tasks.task.add').length,1);
  const second=await runUnlock({...args,input:{...args.input,attemptId:'44444444-4444-4444-8444-444444444444'}});
  assert.notEqual(second.taskId,saved.taskId);
  assert.equal(f.methods.filter(x=>x==='tasks.task.add').length,2);
});
test('production writes verify authenticated creator and SAC folder before touching the journal',async()=>{
  const credential='Bearer onoff1.'+ref+'.'+'A'.repeat(43);
  const base={BITRIX_UNLOCK_LIVE_ENABLED:'true',BITRIX_UNLOCK_LIVE_USE_TIPIFICADOR:'true',BITRIX_WEBHOOK_URL:'https://onoff.bitrix24.es/rest/9/mock/',
    BITRIX_UNLOCK_RESPONSIBLE_ID:'8',BITRIX_UNLOCK_TASK_FIELDS:JSON.stringify(mapping),
    BITRIX_UNLOCK_LIVE_REFS:ref,BITRIX_UNLOCK_LIVE_ACTORS:JSON.stringify({[ref]:'9'})};
  const req={method:'POST',headers:{authorization:credential},body:{...live,mode:'live'}};
  const res={setHeader(){},status(n){this.n=n;return this;},json(b){return b;}};
  for(const scenario of ['wrong-owner','wrong-profile','correct']){
    const seen=[];
    const f=fixture();
    const env={...base,BITRIX_UNLOCK_LIVE_ACTORS:JSON.stringify({[ref]:scenario==='wrong-owner'?'7':'9'})};
    const handler=createHandler({env,activation:()=>({authorized:async()=>true}),journal:()=>f.data.journal,request:async(url,opts)=>{
      const method=new URL(url).pathname.split('/').at(-1).replace(/\.json$/,'');
      seen.push(method);
      const result=method==='profile'?{ID:scenario==='wrong-profile'?7:9}:method==='disk.storage.getList'?[
        {ENTITY_TYPE:'group',ENTITY_ID:'53',ROOT_OBJECT_ID:'33'}
      ]:await f.data.bitrix(method,JSON.parse(opts.body));
      return {ok:true,json:async()=>({result})};
    }});
    env.BITRIX_TC_FIELD='UF_CRM_TC';env.BITRIX_IDENTIFICATION_FIELD='UF_CRM_NIT';
    const result=await handler(req,res);
    assert.equal(res.n,scenario==='correct'?200:503);
    if(scenario==='correct'){
      assert.equal(result.stage,'Escalado Cartera');
      assert.equal(f.task().TITLE,'TC12345-C - DESBLOQUEO DE MÓDULOS');
      assert.equal(f.task().STAGE_ID,'52');
    }else assert.ok(!seen.includes('tasks.task.add'));
  }
});
test('production never escalates a marked internal deal',async()=>{
  const f=fixture();
  const bitrix=async(method,p)=>method==='crm.deal.get'?{ID:99,COMPANY_ID:88,UF_CRM_TC:'12345-C',TITLE:'Negociación (PRUEBA)'}:f.data.bitrix(method,p);
  await assert.rejects(runUnlock({...f.data,mode:'live',input:live,bitrix}),{status:403});
  assert.ok(!f.methods.includes('tasks.task.add'));
});

test('manual channels record the actual origin without a client or CRM phone',async()=>{
  for(const [source,label] of [['call','Llamada'],['email','Correo'],['internal','Gestión interna']]){
    const f=fixture(), {contactPhone,...rest}=live;
    const args={...f.data,mode:'live',input:{...rest,source}};
    await assert.rejects(runUnlock({...args,input:{...args.input,confirmed:false}}),{status:400});
    assert.ok(!f.methods.includes('tasks.task.add'));
    const result=await runUnlock(args);
    assert.equal(result.stage,'Escalado Cartera');
    assert.equal(f.task().UF_AUTO_12345,label);
    assert.ok(f.task().DESCRIPTION.includes('Origen de la solicitud: '+label+'.'));
    assert.ok(!/iKono|3990000001|573990000000/.test(f.task().DESCRIPTION));
    assert.deepEqual(f.task().UF_CRM_TASK,['D_99','CO_88']);
    assert.deepEqual(await runUnlock({...args,check:true}),result);
    assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
  }
});
test('rejects ambiguous or invented origins before using Bitrix',async()=>{
  const f=fixture(),{contactPhone,...rest}=live;
  for(const delta of [{source:'whatsapp'},{source:''},{source:'constructor'},{source:null},{source:[]},{source:'call',contactPhone},{source:'call',contactPhone:null}]){
    await assert.rejects(runUnlock({...f.data,mode:'live',input:{...rest,...delta}}),{status:400});
  }
  assert.deepEqual(f.methods,[]);
});
test('an existing receipt never creates a second task when moving between manual and chat',async()=>{
  const f=fixture(),{contactPhone,...rest}=live;
  await runUnlock({...f.data,mode:'live',input:live});
  await assert.rejects(runUnlock({...f.data,mode:'live',input:{...rest,source:'call'}}),{status:425});
  assert.equal(f.task().UF_AUTO_12345,'iKono 573990000000');
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
  assert.equal(f.methods.filter(m=>m==='disk.folder.uploadFile').length,1);
});
