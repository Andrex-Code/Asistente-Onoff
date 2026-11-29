// Dedicated task-write route. Never falls back to the read webhook or another backend.
const unlockBackend='https://asistente-onoff.vercel.app/api/bitrix/search-deal';
const unlockHosts=new Set(['https://onoff.bitrix24.es','https://onoff.a.ikono.im','https://onoff.s.ikono.im']);
chrome.runtime.onMessage.addListener((m,sender,reply)=>{
  if(m?.type!=='ONOFF_BITRIX_UNLOCK_WRITE')return false;
  let origin;
  try{origin=new URL(sender.url).origin;}catch{return false;}
  if(sender.id!==chrome.runtime.id||sender.frameId!==0||!unlockHosts.has(origin))return false;
  (async()=>{
    const {onoffBitrixReadToken:token}=await chrome.storage.local.get('onoffBitrixReadToken');
    if(typeof token!=='string'||!/^onoff1\.[a-f0-9]{64}\.[\w-]{43}$/.test(token)){
      return {ok:false,saved:false,error:'Activa el acceso a Bitrix desde Opciones. La creación requiere autorización para esta instalación.'};
    }
    const req=m.request;
    if(!['qa','qa-deal','live'].includes(req?.mode))return {ok:false,saved:false,error:'Tipo de tarea no permitido.'};
    if(req.mode==='live'&&origin==='https://onoff.bitrix24.es')return {ok:false,saved:false,error:'Abre el chat del contacto en iKono e inicia la tarea allí.'};
    const resp=await fetch(unlockBackend,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({...req,action:'unlock-task'}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(55000)});
    const data=await resp.json().catch(()=>null);
    if(!data||typeof data.ok!=='boolean')return {ok:false,error:'No se confirmó el resultado. Consulta antes de repetir.'};
    return data;
  })().then(reply,()=>reply({ok:false,error:'No se confirmó el resultado. Consulta el radicado antes de repetir.'}));
  return true;
});
