const test=require('node:test');
const assert=require('node:assert/strict');
const {runUnlock}=require('../lib/bitrix-unlock-service');
const {createHandler}=require('../lib/bitrix-unlock-handler');
const ref='1'.repeat(64);
const mapping=Object.fromEntries(['tc','product','priority','category','detail'].map(k=>[k,{field:'UF_CUSTOM_'+k.toUpperCase(),value:'verified '+k}]));
function fixture({failAdd=false, wrongFile=false}={}){
  let record,task;
  const methods=[];
  const data={reference:ref,responsible:'8',folder:'33',tcField:'UF_CRM_TC',identityField:'UF_CRM_NIT',mapping,
    journal:{read:async()=>record,claim:async(_,value)=>{if(record)return false;record=value;return true;},save:async(_,value)=>{record=value;}},
    bitrix:async(method,p)=>{
      methods.push(method);
      switch(method){
        case 'task.stages.get':return {51:{ID:51,TITLE:'Finalizadas Solicitud'},52:{ID:52,TITLE:'Escalado Cartera'}};
        case 'crm.deal.get':return {ID:99,COMPANY_ID:88,UF_CRM_TC:'12345-C'};
        case 'crm.company.get':return {ID:88,TITLE:'Comercial Ficticio',UF_CRM_NIT:'900000001'};
        case 'tasks.task.getFields':return {fields:Object.fromEntries(Object.values(mapping).map(v=>[v.field,{type:'string'}]))};
        case 'disk.folder.uploadFile':return {ID:27,PARENT_ID:33,SIZE:Buffer.from(p.fileContent[1],'base64').length};
        case 'tasks.task.add':task={...p.fields,id:245,stageId:2,UF_TASK_WEBDAV_FILES:['28']};if(failAdd)throw Error('timeout');return {task:{id:245}};
        case 'tasks.task.list':return {tasks:task?[task]:[]};
        case 'tasks.task.get':return {task:{...task}};
        case 'task.stages.movetask':task.stageId=p.stageId;return true;
        case 'disk.attachedObject.get':return {OBJECT_ID:wrongFile?77:27,ENTITY_ID:245,ENTITY_TYPE:'tasks_task'};
        default:throw Error('Unexpected method');
      }
    }};
  return {data,methods,task:()=>task};
}
const live={confirmed:true,tc:'12345-C',dealId:'99',companyId:'88',name:'Comercial Ficticio',document:'900000001',proof:{mime:'application/pdf',base64:Buffer.from('%PDF-1.7').toString('base64')}};
test('QA uses same upload, save and verification, with only the built-in attachment and no CRM or Cartera',async()=>{
  const f=fixture();
  assert.equal((await runUnlock({...f.data,mode:'qa',input:{confirmed:true,tc:'39',companyId:'11',proof:live.proof}})).stage,'Finalizadas Solicitud');
  assert.equal(f.task().UF_CRM_TASK,undefined);
  assert.ok(!f.methods.includes('crm.deal.get'));
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
  assert.ok(f.methods.includes('disk.attachedObject.get'));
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
  assert.equal(f.methods.filter(m=>m==='tasks.task.add').length,1);
});
test('ambiguous save is recovered by exact XML ID and never sent twice',async()=>{
  const f=fixture({failAdd:true});
  const args={...f.data,mode:'qa',input:{confirmed:true}};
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
  await assert.rejects(runUnlock({...g.data,mode:'qa',input:{confirmed:true}}),{status:425});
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
