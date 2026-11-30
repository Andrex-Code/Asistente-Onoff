'use strict';
const {createHash}=require('node:crypto');
const exactTc=value=>String(value??'').trim().toUpperCase().match(/^(?:TC[\s:-]*)?(\d{3,10}(?:-[A-Z0-9]{1,5}){0,4})$/)?.[1]||'';
const GROUP='53';
const STAGES={qa:'Finalizadas Solicitud','qa-deal':'Finalizadas Solicitud',live:'Escalado Cartera'};
const MAX=3*1024*1024;
const id=v=>/^[1-9]\d{0,14}$/.test(String(v??''))?String(v):'';
const validQaAttempt=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
const clean=(v,n)=>String(v??'').replace(/[\u0000-\u001f\u007f\[\]<>]/g,' ').trim().slice(0,n);
const val=(v,name)=>Object.entries(v||{}).find(([k])=>k.replace(/_/g,'').toLowerCase()===name.replace(/_/g,'').toLowerCase())?.[1];
const hash=(...parts)=>{const h=createHash('sha256');for(const p of parts)h.update(p);return h.digest('hex');};
const fail=(status,message)=>Object.assign(Error(message),{status});
const media={
  'image/png':['png',[137,80,78,71,13,10,26,10]],
  'image/jpeg':['jpg',[255,216,255]],
  'image/webp':['webp',[82,73,70,70,null,null,null,null,87,69,66,80]],
  'application/pdf':['pdf',[37,80,68,70,45]]
};
function proof(raw){
  const m=Object.hasOwn(media,raw?.mime)?media[raw.mime]:null;
  const b64=raw?.base64;
  if(!m||typeof b64!=='string'||b64.length>MAX/3*4||b64.length%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))throw fail(400,'Adjunta un comprobante válido de hasta 3 MB.');
  const bytes=Buffer.from(b64,'base64');
  if(bytes.toString('base64')!==b64||!m[1].every((x,i)=>x===null||bytes[i]===x))throw fail(400,'El formato del comprobante no coincide.');
  return {bytes,b64,ext:m[0]};
}
function custom(mapping,tc,phone){
  const keys=['tc','product','priority','category','detail'];
  if(!mapping||keys.some(k=>!/^UF_[A-Z0-9_]+$/.test(mapping[k]?.field||'')||['UF_CRM_TASK','UF_TASK_WEBDAV_FILES'].includes(mapping[k]?.field)||
    (k!=='tc'&&(typeof mapping[k].value!=='string'||!mapping[k].value.trim()||mapping[k].value.length>150)))||
    !/^UF_AUTO_\d+$/.test(mapping?.phone?.field||'')||
    new Set([...keys,'phone'].map(k=>mapping[k].field)).size!==keys.length+1) throw fail(503,'Falta validar los campos de la tarea de desbloqueo.');
  return {...Object.fromEntries(keys.map(k=>[mapping[k].field,k==='tc'?tc:mapping[k].value])),
    ...(phone?{[mapping.phone.field]:phone}:{})};
}
function ikonoGestion(phone){
  if(phone===null)return 'iKono';
  if(typeof phone!=='string'||!/^(?:57)?3\d{9}$/.test(phone))throw fail(400,'Inicia la tarea desde el chat de iKono para confirmar el contacto.');
  return 'iKono '+phone;
}
const MANUAL_CHANNELS=Object.freeze({call:'Llamada',email:'Correo',internal:'Gestión interna'});
function resolveGestion(input){
  if(input?.source===undefined)return ikonoGestion(input?.contactPhone);
  if(typeof input.source!=='string'||!Object.hasOwn(MANUAL_CHANNELS,input.source)||input.contactPhone!==undefined)
    throw fail(400,'Selecciona un origen válido y no incluyas datos de un chat para la tarea manual.');
  return MANUAL_CHANNELS[input.source];
}
function journalFor(storage=require('@vercel/blob')){
  const path=key=>'onoff/unlock-v1/'+key+'.json';
  const read=async key=>{
    const r=await storage.get(path(key),{access:'private',useCache:false});
    if(!r||r.statusCode===404)return null;
    if(r.statusCode!==200||!r.stream)throw Error('Registro no disponible');
    return new Response(r.stream).json();
  };
  const save=(key,record,overwrite)=>storage.put(path(key),JSON.stringify(record),{
    access:'private',contentType:'application/json',addRandomSuffix:false,allowOverwrite:overwrite});
  return {read,save:(key,record)=>save(key,record,true),
    claim:async(key,record)=>{try{await save(key,record,false);return true;}catch{if(await read(key))return false;throw Error('No se pudo reservar el envío');}}};
}
function validateQaProof(input){
  if(!['image/png','image/jpeg','image/webp'].includes(input?.mime))throw fail(400,'Adjunta o pega una imagen ficticia en PNG, JPG o WEBP antes de confirmar.');
  return proof(input);
}
async function runUnlock({input,mode,reference,bitrix,journal,folder,responsible,tcField,identityField,mapping,qaDeal,creator,check=false}) {
  if(!Object.hasOwn(STAGES,mode)||!id(folder)||!id(responsible))throw fail(503,'Falta configurar la escritura en Bitrix.');
  const qa=mode==='qa';
  const internal=mode==='qa-deal';
  const testing=qa||internal;
  if(!qa&&!id(creator))throw fail(503,'Falta vincular el propietario de la tarea.');
  const tc=qa?'':exactTc(input?.tc);
  const dealId=qa?'':id(input?.dealId);
  const companyId=qa?'':id(input?.companyId);
  if(!qa&&(!tc||!dealId||!companyId))throw fail(400,'Selecciona y confirma la TC y el titular.');
  if(internal&&(!qaDeal||tc!==qaDeal.tc||dealId!==qaDeal.dealId||companyId!==qaDeal.companyId))throw fail(403,'La prueba solo admite la negociación interna autorizada.');
  const receipt=testing?validateQaProof(input?.proof):proof(input?.proof);
  const proofHash=testing?hash(receipt.bytes):undefined;
  const attempt=testing?input?.attemptId:undefined;
  if(attempt!==undefined&&!validQaAttempt(attempt))throw fail(400,'Identificador de prueba no válido.');
  const key=testing?(attempt?hash('qa-attempt-v1:',mode,':',reference,':',tc,':',dealId,':',companyId,':',attempt):hash(mode==='qa'?'test:':'test-crm:',reference)):hash('live:',tc,':',dealId,':',receipt.bytes);
  const xmlId='ONOFF_UNLOCK_'+key.slice(0,36);
  const baseTitle='TC'+tc+' - DESBLOQUEO DE MÓDULOS';
  const title=qa?'[PRUEBA INTERNA] Desbloqueo de módulos '+key.slice(0,8):baseTitle+(internal?' [PRUEBA INTERNA]':'');
  const legacyTitle=internal?'[PRUEBA INTERNA] '+baseTitle:null;
  const crm=qa?[]:['D_'+dealId,'CO_'+companyId];
  const gestion=testing?null:resolveGestion(input);
  const fields=qa?{}:custom(mapping,tc,internal?'PRUEBA INTERNA':gestion);
  let prior=await journal.read(key);
  if(testing&&prior&&prior.proofHash!==proofHash)throw fail(409,'Ya existe una prueba con otra imagen. Para recuperar su resultado, selecciona la misma imagen.');
  if(!prior&&!check&&input?.confirmed!==true)throw fail(400,'Confirma la creación antes de enviar.');
  if(!prior&&check)throw fail(404,'No se encontró un envío anterior.');
  const stageData=await bitrix('task.stages.get',{entityId:GROUP});
  const stages=Object.values(stageData?.stages||stageData||{}).filter(x=>String(val(x,'title')||'').trim().toLowerCase()===STAGES[mode].toLowerCase());
  const stageId=id(val(stages[0],'id'));
  if(stages.length!==1||!stageId)throw fail(503,'La etapa de destino no se pudo verificar.');
  const filename=(testing?'PRUEBA-SIN-VALOR-':'comprobante-')+key.slice(0,20)+'.'+receipt.ext;
  if(!prior){
    let desc='Prueba técnica con comprobante ficticio. No acredita un pago, no tiene cliente y no requiere gestión.';
    if(internal){
      const [deal,company,taskFields]=await Promise.all([bitrix('crm.deal.get',{id:dealId}),bitrix('crm.company.get',{id:companyId}),bitrix('tasks.task.getFields')]);
      const platform=val(deal,tcField);
      if(id(deal?.ID)!==dealId||id(deal?.COMPANY_ID)!==companyId||id(company?.ID)!==companyId||
        clean(deal?.TITLE,160)!==qaDeal.dealTitle||clean(company?.TITLE,160)!==qaDeal.companyTitle||
        !(Array.isArray(platform)?platform:[platform]).some(value=>exactTc(value)===tc))
        throw fail(409,'La negociación interna cambió. No se creó una tarea.');
      if(Object.keys(fields).some(k=>!val(taskFields?.fields||taskFields,k)))throw fail(503,'Bitrix no reconoce los campos de desbloqueo configurados.');
      desc='Prueba interna con '+qaDeal.dealTitle+' y plataforma '+tc+'. Comprobante ficticio, sin valor. No escalar a Cartera ni desbloquear en TryAdmin.';
    }else if(!qa){
      const [deal,company,taskFields]=await Promise.all([bitrix('crm.deal.get',{id:dealId}),bitrix('crm.company.get',{id:companyId}),bitrix('tasks.task.getFields')]);
      const name=clean(company?.TITLE,160), document=clean(company?.[identityField],32);
      const platform=val(deal,tcField);
      if(id(deal?.ID)!==dealId||id(deal?.COMPANY_ID)!==companyId||id(company?.ID)!==companyId||!(Array.isArray(platform)?platform:[platform]).some(value=>exactTc(value)===tc)||
        !name||!/^[0-9A-Z .-]{4,32}$/i.test(document)||!/\d/.test(document)||name!==clean(input?.name,160)||document!==clean(input?.document,32))throw fail(409,'La negociación o el titular cambió. Vuelve a confirmar la TC.');
      if(/(?:^|[^\p{L}])PRUEBA(?:S)?(?:$|[^\p{L}])/iu.test([deal?.TITLE,company?.TITLE].join(' ')))
        throw fail(403,'Las negociaciones internas no se escalan a Cartera.');
      if(Object.keys(fields).some(k=>!val(taskFields?.fields||taskFields,k)))throw fail(503,'Bitrix no reconoce los campos de desbloqueo configurados.');
      desc='Cliente: '+name+'\nDocumento: '+document+'\n\nEl cliente reporta que realizó el pago y solicita el desbloqueo de la plataforma. Se adjunta el comprobante de pago.';
      if(input.source!==undefined)desc=desc.replace("El cliente reporta que realizó el pago y solicita el desbloqueo de la plataforma. Se adjunta el comprobante de pago.",'Se solicita el desbloqueo de módulos. Se adjunta el comprobante de pago.')+'\n\nOrigen de la solicitud: '+gestion+'.';
    }
    const reserved={reference,stageId,at:Date.now(),...(testing?{proofHash}:{})};
    if(await journal.claim(key,reserved)){
      try{
        const upload=await bitrix('disk.folder.uploadFile',{id:folder,data:{NAME:filename},fileContent:[filename,receipt.b64]});
        const driveId=id(upload?.ID);
        if(!driveId||id(upload?.PARENT_ID)!==folder||Number(upload?.SIZE)!==receipt.bytes.length)throw Error('Adjunto no confirmado');
        prior={...reserved,driveId};
        await journal.save(key,prior);
        const result=await bitrix('tasks.task.add',{fields:{...fields,TITLE:title,DESCRIPTION:desc,GROUP_ID:GROUP,RESPONSIBLE_ID:responsible,
          ...(!qa?{UF_CRM_TASK:crm,CREATED_BY:creator}:{}),...(!qa?{STAGE_ID:stageId}:{}),UF_TASK_WEBDAV_FILES:['n'+driveId],XML_ID:xmlId,REPLICATE:'N'}});
        const taskId=id(val(result?.task||result,'id'));
        if(!taskId)throw Error('Radicado no confirmado');
        prior={...prior,taskId};
        await journal.save(key,prior);
      }catch{throw fail(425,'El envío quedó pendiente de confirmar. Usa Consultar resultado; no crees otra tarea.');}
    }else prior=await journal.read(key);
  }
  if(testing&&prior&&prior.proofHash!==proofHash)throw fail(409,'La prueba existente corresponde a otra imagen.');
  if(!prior||prior.reference!==reference||prior.stageId!==stageId||!id(prior.driveId))throw fail(425,'No se pudo confirmar el resultado. No se repetirá el envío.');
  let taskId=id(prior.taskId);
  if(!taskId){
    const r=await bitrix('tasks.task.list',{filter:{GROUP_ID:GROUP,XML_ID:xmlId},select:['ID','XML_ID','GROUP_ID']});
    const exact=(Array.isArray(r?.tasks)?r.tasks:[]).filter(x=>val(x,'xmlId')===xmlId&&id(val(x,'groupId'))===GROUP);
    if(exact.length===1)taskId=id(val(exact[0],'id'));
    if(!taskId)throw fail(425,'Aún no se recuperó el radicado. No se repetirá el envío.');
  }
  const read=async()=>{
    const r=await bitrix('tasks.task.get',{taskId,select:['ID','TITLE','XML_ID','GROUP_ID','RESPONSIBLE_ID','CREATED_BY','STAGE_ID','UF_CRM_TASK','UF_TASK_WEBDAV_FILES',...Object.keys(fields)]});
    return r?.task||r;
  };
  const verify=async t=>{
    const links=val(t,'ufCrmTask')||[];
    const attachments=val(t,'ufTaskWebdavFiles');
    const actualTitle=val(t,'title');
    if(id(val(t,'id'))!==taskId||(actualTitle!==title&&!(legacyTitle&&actualTitle===legacyTitle))||val(t,'xmlId')!==xmlId||id(val(t,'groupId'))!==GROUP||
      id(val(t,'responsibleId'))!==responsible||(!qa&&id(val(t,'createdBy'))!==creator)||!Array.isArray(links)||links.length!==crm.length||!crm.every(x=>links.includes(x))||
      !Object.entries(fields).every(([k,v])=>{const got=val(t,k);return String(Array.isArray(got)&&got.length===1?got[0]:got)===v;})||
      !Array.isArray(attachments)||attachments.length!==1||!id(attachments[0]))throw fail(425,'La tarea no coincide con lo esperado. No se creará otra.');
    const file=await bitrix('disk.attachedObject.get',{id:attachments[0]});
    if(id(file?.OBJECT_ID)!==prior.driveId||String(file?.ENTITY_TYPE||'').toLowerCase()!=='tasks_task'||id(file?.ENTITY_ID)!==taskId)throw fail(425,'No se pudo verificar el comprobante en la tarea.');
  };
  let task=await read();
  await verify(task);
  if(id(val(task,'stageId'))!==stageId){
    if(prior.complete)throw fail(425,'La etapa de la tarea cambió después de crearla. Revisa el radicado.');
    await bitrix('task.stages.movetask',{id:taskId,stageId});
    task=await read();
    await verify(task);
    if(id(val(task,'stageId'))!==stageId)throw fail(425,'Bitrix aún no confirmó la etapa de la tarea.');
  }
  if(!prior.complete)await journal.save(key,{...prior,taskId,complete:true});
  return {ok:true,taskId,url:'https://onoff.bitrix24.es/workgroups/group/53/tasks/task/view/'+taskId+'/',attachmentVerified:true,crmVerified:true,stage:STAGES[mode]};
}
module.exports={runUnlock,journalFor,validateQaProof,validQaAttempt};
