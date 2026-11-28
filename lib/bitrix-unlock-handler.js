'use strict';
const {createActivationService}=require('./bitrix-read-activation');
const {runUnlock,journalFor}=require('./bitrix-unlock-service');
const PORTAL='https://onoff.bitrix24.es';
const allowed=/^[a-f0-9]{64}$/;
function config(env,mode){
  const flag=mode==='qa'?'BITRIX_UNLOCK_QA_ENABLED':'BITRIX_UNLOCK_LIVE_ENABLED';
  if(env[flag]!=='true')return null;
  let url;try{url=new URL(env.BITRIX_UNLOCK_WEBHOOK_URL);}catch{return null;}
  if(url.origin!==PORTAL||url.username||url.password||url.search||url.hash||!/^\/rest\/[1-9]\d*\/[A-Za-z0-9_-]+\/?$/.test(url.pathname))return null;
  const responsible=mode==='qa'?env.BITRIX_UNLOCK_QA_RESPONSIBLE_ID:env.BITRIX_UNLOCK_RESPONSIBLE_ID;
  const folder=env.BITRIX_UNLOCK_DRIVE_FOLDER_ID;
  if(![responsible,folder].every(v=>/^[1-9]\d{0,14}$/.test(v||'')))return null;
  let mapping;
  try { mapping=mode==='live'?JSON.parse(env.BITRIX_UNLOCK_TASK_FIELDS||'null'):null; } catch {return null;}
  const tcField=env.BITRIX_TC_FIELD||'UF_CRM_1642606760058',identityField=env.BITRIX_IDENTIFICATION_FIELD||'UF_CRM_1599251398';
  if(![tcField,identityField].every(v=>/^UF_CRM_[A-Z0-9_]+$/.test(v)))return null;
  return {base:url.href.replace(/\/+$/,'')+'/',folder,responsible,tcField,identityField,mapping};
}
function createHandler({env=process.env,activation=()=>createActivationService(),journal=()=>journalFor(),request=fetch}={}){
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    if(req.method!=='POST')return res.status(405).json({ok:false,saved:false,error:'Método no permitido.'});
    const mode=req.body?.mode;
    if(!['qa','live'].includes(mode))return res.status(400).json({ok:false,saved:false,error:'Tipo de tarea no permitido.'});
    const token=/^Bearer (onoff1\.([a-f0-9]{64})\.[\w-]{43})$/.exec(req.headers?.authorization||'');
    const refs=String(env[mode==='qa'?'BITRIX_UNLOCK_QA_REFS':'BITRIX_UNLOCK_LIVE_REFS']||'').split(',').map(s=>s.trim()).filter(s=>allowed.test(s));
    if(!token||!refs.includes(token[2]))return res.status(403).json({ok:false,saved:false,error:'Esta extensión no tiene acceso habilitado para crear estas tareas.'});
    let authenticated;
    try{authenticated=await activation().authorized(token[1]);}catch{return res.status(503).json({ok:false,saved:false,error:'No se pudo validar el acceso. No se envió la tarea.'});}
    if(!authenticated)return res.status(403).json({ok:false,saved:false,error:'La activación de esta extensión no está vigente.'});
    const settings=config(env,mode);
    if(!settings)return res.status(503).json({ok:false,saved:false,error:'La creación de tareas todavía no está habilitada en Bitrix.'});
    const bitrix=async(method,params={})=>{
      const response=await request(settings.base+method+'.json',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),
        redirect:'error',signal:AbortSignal.timeout(9000)});
      const data=await response.json();
      if(!response.ok||!data||data.error||!Object.hasOwn(data,'result'))throw Error('Bitrix no confirmó la operación.');
      return data.result;
    };
    try{
      const result=await runUnlock({...settings,mode,reference:token[2],bitrix,journal:journal(),input:req.body,check:req.body.check===true});
      return res.status(200).json(result);
    }catch(err){
      const status=Number.isInteger(err.status)?err.status:425;
      return res.status(status).json({ok:false,...([400,403,404,409,503].includes(status)?{saved:false}:{}),error:err.status?err.message:'Bitrix no confirmó el resultado. Consulta el radicado antes de crear otra tarea.'});
    }
  };
}
module.exports=createHandler();
module.exports.createHandler=createHandler;
