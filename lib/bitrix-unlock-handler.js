'use strict';
const {createActivationService}=require('./bitrix-read-activation');
const {runUnlock,journalFor,validateQaProof,validQaAttempt}=require('./bitrix-unlock-service');
const {createHash,timingSafeEqual}=require('node:crypto');
const PORTAL='https://onoff.bitrix24.es';
const allowed=/^[a-f0-9]{64}$/;
const id=v=>/^[1-9]\d{0,14}$/.test(String(v??''))?String(v):'';
function qaAuth(env,authorization,operation='PROBE'){
  const secret=/^Bearer (qa1\.[\w-]{43})$/.exec(authorization||'')?.[1];
  const expected=env['BITRIX_UNLOCK_QA_'+operation+'_SHA256'];
  return !!secret&&allowed.test(expected||'')&&Number(env['BITRIX_UNLOCK_QA_'+operation+'_UNTIL'])>Date.now()&&
    timingSafeEqual(createHash('sha256').update(secret).digest(),Buffer.from(expected,'hex'));
}
async function resolveSacFolder(bitrix,folder){
  if(folder)return folder;
  const result=await bitrix('disk.storage.getList',{filter:{ENTITY_TYPE:'group',ENTITY_ID:'53'}});
  const exact=(Array.isArray(result)?result:[]).filter(x=>x.ENTITY_TYPE==='group'&&id(x.ENTITY_ID)==='53'&&id(x.ROOT_OBJECT_ID));
  if(exact.length!==1)throw Error('Drive del grupo no verificado');
  return id(exact[0].ROOT_OBJECT_ID);
}
function config(env,mode,{readOnly=false}={}){
  const flag=mode!=='live'?'BITRIX_UNLOCK_QA_ENABLED':'BITRIX_UNLOCK_LIVE_ENABLED';
  if(env[flag]!=='true'&&!readOnly)return null;
  const useTipificador=env[mode==='live'?'BITRIX_UNLOCK_LIVE_USE_TIPIFICADOR':'BITRIX_UNLOCK_QA_USE_TIPIFICADOR']==='true';
  let url;try{url=new URL(env.BITRIX_UNLOCK_WEBHOOK_URL||(useTipificador?env.BITRIX_WEBHOOK_URL:''));}catch{return null;}
  if(url.origin!==PORTAL||url.username||url.password||url.search||url.hash||!/^\/rest\/[1-9]\d*\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))return null;
  const responsible=mode==='qa'?env.BITRIX_UNLOCK_QA_RESPONSIBLE_ID:env.BITRIX_UNLOCK_RESPONSIBLE_ID;
  const folder=env.BITRIX_UNLOCK_DRIVE_FOLDER_ID;
  if(mode==='live'&&!id(responsible))return null;
  if(folder&&!id(folder))return null;
  let mapping;
  try { mapping=mode!=='qa'?JSON.parse(env.BITRIX_UNLOCK_TASK_FIELDS||'null'):null; } catch {return null;}
  const tcField=env.BITRIX_TC_FIELD||'UF_CRM_1642606760058',identityField=env.BITRIX_IDENTIFICATION_FIELD||'UF_CRM_1599251398';
  if(![tcField,identityField].every(v=>/^UF_CRM_[A-Z0-9_]+$/.test(v)))return null;
  let qaDeal;
  if(mode==='qa-deal'){
    try{qaDeal=JSON.parse(env.BITRIX_UNLOCK_QA_DEAL||'null');}catch{return null;}
    if(!qaDeal||!id(qaDeal.dealId)||!id(qaDeal.companyId)||!/^\d{3,10}(?:-[A-Z0-9]{1,5}){0,4}$/.test(qaDeal.tc||'')||
      ![qaDeal.dealTitle,qaDeal.companyTitle].every(v=>typeof v==='string'&&v.length<=160&&/PRUEBA/i.test(v)))return null;
  }
  return {qaDeal,base:url.href.replace(/\/+$/,'')+'/',folder,responsible,tcField,identityField,mapping};
}
function createHandler({env=process.env,activation=()=>createActivationService(),journal=()=>journalFor(),request=fetch}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST')return res.status(405).json({ok:false,saved:false,error:'Método no permitido.'});
    const mode=req.body?.mode;
    if(!['qa','qa-deal','live'].includes(mode))return res.status(400).json({ok:false,saved:false,error:'Tipo de tarea no permitido.'});
    const authorization=req.headers?.authorization||'';
    const liveProbe=mode==='live'&&req.body.probe===true&&qaAuth(env,authorization,'LIVE_PROBE');
    const probe=liveProbe||(mode==='qa'&&req.body.probe===true&&qaAuth(env,authorization));
    const token=/^Bearer (onoff1\.([a-f0-9]{64})\.[\w-]{43})$/.exec(authorization);
    let creator;
    if(!probe){
      const refs=String(env[mode!=='live'?'BITRIX_UNLOCK_QA_REFS':'BITRIX_UNLOCK_LIVE_REFS']||'').split(',').map(s=>s.trim()).filter(s=>allowed.test(s));
      if(!token||!refs.includes(token[2]))return res.status(403).json({ok:false,saved:false,error:'Esta extensión no tiene acceso habilitado para crear estas tareas.'});
      let authenticated;
      try{authenticated=await activation().authorized(token[1]);}catch{return res.status(503).json({ok:false,saved:false,error:'No se pudo validar el acceso. No se envió la tarea.'});}
      if(mode==='qa-deal'&&refs.length===1)creator=id(env.BITRIX_UNLOCK_QA_CREATOR_ID);
      if(mode==='live'){
        try{
          const actors=JSON.parse(env.BITRIX_UNLOCK_LIVE_ACTORS||'null');
          if(actors&&Object.hasOwn(actors,token[2]))creator=id(actors[token[2]]);
        }catch{}
      }
      if(!authenticated)return res.status(403).json({ok:false,saved:false,error:'La activación de esta extensión no está vigente.'});
    }
    if(liveProbe){
      try{
        const refs=String(env.BITRIX_UNLOCK_LIVE_REFS||'').split(',').filter(r=>allowed.test(r));
        if(refs.length===1)creator=id(JSON.parse(env.BITRIX_UNLOCK_LIVE_ACTORS||'{}')[refs[0]]);
      }catch{}
    }
    const settings=config(env,mode,{readOnly:liveProbe});
    if(!settings)return res.status(503).json({ok:false,saved:false,error:'La creación de tareas todavía no está habilitada en Bitrix.'});
    if(mode!=='qa'&&(!creator||!id(settings.responsible)))
      return res.status(503).json({ok:false,saved:false,error:'Falta vincular el propietario de esta instalación y el responsable de SAC.'});
    const bitrix=async(method,params={})=>{
      const response=await request(settings.base+method+'.json',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),
        redirect:'error',signal:AbortSignal.timeout(9000)});
      const data=await response.json();
      if(!response.ok||!data||data.error||!Object.hasOwn(data,'result'))throw Object.assign(Error('Bitrix no confirmó la operación.'),{permissionDenied:/^(?:insufficient_scope|access_denied|ERROR_ACCESS_DENIED)$/i.test(data?.error||'')});
      return data.result;
    };
    if(mode==='live'){
      // Never write using another person's webhook. The user embedded in the
      // webhook and the identity reported by Bitrix must both match.
      if(new URL(settings.base).pathname.split('/')[2]!==creator)
        return res.status(503).json({ok:false,saved:false,error:'La cuenta de Bitrix no coincide con el propietario autorizado. No se creó una tarea.'});
      try {
        const [profile, folder] = await Promise.all([bitrix('profile'), resolveSacFolder(bitrix, settings.folder)]);
        if(id(profile?.ID)!==creator)throw Error('Propietario no verificado');
        settings.folder=folder;
        if(liveProbe){
          const [disk,stages,fields]=await Promise.all([bitrix('disk.folder.get',{id:folder}),bitrix('task.stages.get',{entityId:'53'}),bitrix('tasks.task.getFields')]);
          const list=Object.values(stages?.stages||stages||{});
          const target=list.filter(x=>String(x?.TITLE??x?.title??'').trim().toLowerCase()==='escalado cartera'&&id(x?.ID??x?.id));
          const fieldMap=fields?.fields||fields;
          const keys=['tc','product','priority','category','detail','phone'];
          const fieldsOk=keys.every(k=>Object.keys(fieldMap||{}).some(f=>f.replace(/_/g,'').toLowerCase()===String(settings.mapping?.[k]?.field||'').replace(/_/g,'').toLowerCase()));
          if(id(disk?.ID)!==folder||target.length!==1||!fieldsOk)throw Error('Configuración no verificada');
          return res.status(200).json({ok:true,ownerVerified:true,driveReadable:true,stageVerified:true,fieldsVerified:true,writeTested:false});
        }
      }catch{
        return res.status(503).json({ok:false,saved:false,error:'No se pudo verificar el propietario de Bitrix o el acceso al Drive de SAC. No se creó una tarea.'});
      }
    }
    if(mode!=='live'){
      if(mode==='qa-deal'&&(String(req.body.tc)!==settings.qaDeal.tc||String(req.body.dealId)!==settings.qaDeal.dealId||String(req.body.companyId)!==settings.qaDeal.companyId))return res.status(403).json({ok:false,saved:false,error:'La prueba solo admite la negociación interna autorizada.'});
      if(!probe&&(req.body.check!==true||req.body.attemptId!==undefined)&&!validQaAttempt(req.body.attemptId))
        return res.status(400).json({ok:false,saved:false,error:'Recarga MAIN en Edge y actualiza iKono antes de iniciar una prueba nueva.'});
      if(!probe){try{validateQaProof(req.body.proof);}catch(err){return res.status(400).json({ok:false,saved:false,error:err.message});}}
      try{settings.folder=await resolveSacFolder(bitrix,settings.folder);}
      catch(err){return res.status(403).json({ok:false,saved:false,code:err.permissionDenied?'QA_DRIVE_DENIED':'QA_DRIVE_UNVERIFIED',error:'La conexión del Tipificador no pudo consultar el Drive de SAC. No se creó una tarea.'});}
      if(probe){
        try{
          const [folder,stages,canMove]=await Promise.all([bitrix('disk.folder.get',{id:settings.folder}),bitrix('task.stages.get',{entityId:'53'}),bitrix('task.stages.canmovetask',{entityType:'G',entityId:'53'})]);
          const verified=id(folder?.ID)===settings.folder&&Object.values(stages?.stages||stages||{}).filter(x=>String(x?.TITLE??x?.title??'').trim().toLowerCase()==='finalizadas solicitud').length===1;
          if(verified)return res.status(200).json({ok:true,driveReadable:true,stageVerified:true,canMove:canMove===true,writeTested:false});
        }catch{}
        return res.status(403).json({ok:false,saved:false,code:'QA_ACCESS_UNVERIFIED',error:'No se pudo verificar Drive y etapa en SAC.'});
      }
      if(!id(settings.responsible))return res.status(503).json({ok:false,saved:false,error:'Falta confirmar el responsable de la prueba en SAC.'});
    }
    try{
      const baseReference=mode==='qa'?'onoff-sactiendas-qa-image-v2':mode==='qa-deal'?'onoff-sactiendas-qa-deal-v1':token[2];
      const reference=mode!=='live'&&req.body.attemptId?baseReference+':'+token[2]:baseReference;
      const result=await runUnlock({...settings,creator,mode,reference,bitrix,journal:journal(),input:req.body,check:req.body.check===true});
      return res.status(200).json(result);
    }catch(err){
      const status=Number.isInteger(err.status)?err.status:425;
      return res.status(status).json({ok:false,...([400,403,404,409,503].includes(status)?{saved:false}:{}),error:err.status?err.message:'Bitrix no confirmó el resultado. Consulta el radicado antes de crear otra tarea.'});
    }
  };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
