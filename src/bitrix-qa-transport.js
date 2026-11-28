/* Restricted smoke test: uses the logged-in Bitrix UI and only a built-in fictitious image. */
const qaOrigin = 'https://onoff.bitrix24.es';
const qaRoot = '/workgroups/group/53/tasks/';
const qaKey = 'onoffBitrixQaNativeV2';
let qaBusy = false;

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function qaWait(check, limit = 12000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(300);
  }
  return null;
}
function qaRoute(url, prefix) {
  try { const u = new URL(url); return u.origin === qaOrigin && u.pathname.startsWith(prefix) ? u.pathname : ''; }
  catch { return ''; }
}
async function qaInject(tabId, func, ...args) {
  return (await chrome.scripting.executeScript({target:{tabId},func,args}))[0]?.result;
}

async function nativeOpenDetailed() {
  if (location.origin !== 'https://onoff.bitrix24.es' || location.pathname !== '/workgroups/group/53/tasks/') return false;
  const one = (root, selector) => {
    const els=[...root.querySelectorAll(selector)].filter(e=>e.getClientRects().length && !e.disabled);
    return els.length===1 ? els[0] : null;
  };
  let add;
  for(let n=0;n<40&&!add;n++){
    add=one(document,'#tasks-buttonAdd button[data-testid="tasks-filter-create-btn"]');
    // The board initially shows an empty shell while its controls load.
    if(!add){
      const root=document.querySelector('#tasks-buttonAdd');
      const named=[...(root?.querySelectorAll('button')||[])].filter(el=>el.getClientRects().length&&!el.disabled&&el.textContent.trim()==='Crear');
      if(named.length===1)add=named[0];
    }
    if(!add)await new Promise(resolve=>setTimeout(resolve,250));
  }
  if (!add || add.textContent.trim()!=='Crear' || one(document,'[role="dialog"][aria-modal="true"]')) return false;
  add.click();
  for(let n=0;n<32;n++) {
    const dialog=one(document,'[role="dialog"][aria-label="Detalles de la tarea"]');
    const buttons=dialog && [...dialog.querySelectorAll('button')].filter(b=>b.getClientRects().length && !b.disabled && b.textContent.trim()==='Formulario detallado');
    if (buttons?.length===1) {buttons[0].click();return true;}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  return false;
}

// Invoked in the extension's isolated world. No page runtime or network credentials are accessed.
async function nativePrepare(fixture, title, stage, existingId, verifyOnly = false) {
  const path = '/workgroups/group/53/tasks/';
  const source = 'https://onoff.bitrix24.es';
  if (location.origin !== source) return {error:'Abre sesión en Bitrix. No se creó una tarea.'};
  const one = (root, selector) => {
    const nodes = [...root.querySelectorAll(selector)].filter(e => e.getClientRects().length);
    return nodes.length === 1 ? nodes[0] : null;
  };
  const wait = async fn => {
    for (let n = 0; n < 40; n++) {
      const value = fn(); if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    return null;
  };
  const fileName = 'ONOFF-PRUEBA-SIN-VALOR.png';
  const matchesAttachment = root => {
    const editor=root.querySelector('[aria-label="Texto del mensaje"]');
    const name=/^Abrir (?:ONOFF-PRUEBA-SIN-VALOR|clipboard(?: \(\d+\))?)\.png$/i;
    const found=[...root.querySelectorAll('[aria-label^="Abrir "]')].some(el=>name.test(el.getAttribute('aria-label')));
    if(!found||!root.querySelector('[aria-label="Cargar archivos: 1"]'))return false;
    // Before clicking Crear, require the actual image preview inside the description.
    return existingId ? true : !!editor?.querySelector('img,[aria-label^="clipboard"],[aria-label^="ONOFF-PRUEBA-SIN-VALOR"]');
  };
  const editPath = path + 'task/edit/0/';
  if (!existingId) {
    if (location.pathname !== editPath) return {error:'El formulario no corresponde al grupo de prueba.'};
    const dialog = await wait(() => one(document,'[role="dialog"][aria-label="Tarea"]'));
    if (!dialog) return {error:'El formulario detallado no abrió. No se creó tarea.'};
    const subject = one(dialog,'textarea[aria-label="Nombre de la tarea"]');
    const body = one(dialog,'[contenteditable="true"][aria-label="Texto del mensaje"]');
    const project = one(dialog,'[aria-label="Proyecto:: SAC TiendasOn"]');
    if (!project || !subject || !body || subject.value.trim() || body.textContent.trim() ||
        dialog.querySelector('[aria-label^="Negociación:"],[aria-label^="Compañía:"]') ||
        one(dialog,'[aria-label^="Cargar archivos:"]')) return {error:'El formulario no está vacío o el proyecto no coincide.'};
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(subject,title);
    subject.dispatchEvent(new Event('input',{bubbles:true}));
    body.focus();
    const description = 'Prueba técnica. Imagen ficticia sin valor. Sin cliente, TC ni gestión de pago.';
    document.execCommand('insertText',false,description);
    if (subject.value !== title || !body.textContent.includes(description)) return {error:'Bitrix no confirmó el borrador de prueba.'};
    one(dialog,'[aria-label="Borrar fecha límite"]')?.click();
    const bytes = Uint8Array.from(atob(fixture), char => char.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes],fileName,{type:'image/png'}));
    body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true,composed:true}));
    const attachment = await wait(() => matchesAttachment(dialog));
    if (!attachment) return {error:'Bitrix no confirmó la carga de la imagen. No se guardó la tarea.'};
    const candidates = [...dialog.querySelectorAll('button')].filter(el=>el.getClientRects().length && el.textContent.trim()==='Crear' && !el.disabled);
    if (candidates.length !== 1 || subject.value !== title) return {error:'No se encontró un solo botón Crear. No se guardó la tarea.'};
    // Prepare only. A separate invocation performs the single click after the worker records the intent.
    return {prepared:true};
  }
  if (location.pathname !== path+'task/view/'+existingId+'/' && !new RegExp('^/company/personal/user/[1-9][0-9]*/tasks/task/view/'+existingId+'/$').test(location.pathname)) return {error:'No coincide la ruta de la tarea creada.'};
  const row = await wait(() => one(document,'textarea[aria-label="Nombre de la tarea"]'));
  if (!row || row.value !== title) return {error:'El título no coincide con esta prueba.'};
  const details = row.closest('[role="dialog"]');
  if (!details || !one(details,'[aria-label="Proyecto:: SAC TiendasOn"]') ||
      !matchesAttachment(details)) return {error:'Falta verificar el grupo o la imagen adjunta.'};
  if (details.querySelector('[aria-label^="Negociación:"],[aria-label^="Compañía:"]')) return {error:'La tarea tiene un vínculo CRM inesperado. No se movió de etapa.'};
  const stageButton = one(details,'[aria-label="Seleccionar etapa"]');
  if (!stageButton) return {error:'No se encontró el selector de etapa.'};
  if ((stageButton.getAttribute('title') || stageButton.textContent.trim()) !== stage) {
    if (verifyOnly) return {error:'La etapa no se confirmó después de recargar.'};
    stageButton.click();
    const exact = await wait(() => {
      const items = [...document.querySelectorAll('[role="menuitemcheckbox"]')].filter(el=>el.getClientRects().length && el.textContent.trim()===stage);
      return items.length===1 ? items[0] : null;
    });
    if (!exact) return {error:'No se encontró Finalizadas Solicitud. No se tocó Cartera.'};
    exact.click();
    if (!await wait(()=>(stageButton.getAttribute('title') || stageButton.textContent.trim())===stage)) return {error:'Bitrix no confirmó la etapa.'};
  }
  return {verified:true};
}

function nativeSubmit(title) {
  if (location.origin !== 'https://onoff.bitrix24.es' || location.pathname !== '/workgroups/group/53/tasks/task/edit/0/') return false;
  const forms = [...document.querySelectorAll('[role="dialog"][aria-label="Tarea"]')].filter(el=>el.getClientRects().length);
  if (forms.length !== 1) return false;
  const f = forms[0], subject = f.querySelector('textarea[aria-label="Nombre de la tarea"]');
  const buttons = [...f.querySelectorAll('button')].filter(el=>el.getClientRects().length && !el.disabled && el.textContent.trim()==='Crear');
  if (buttons.length!==1 || subject?.value!==title || !f.querySelector('[aria-label="Proyecto:: SAC TiendasOn"]') ||
      !f.querySelector('[aria-label="Cargar archivos: 1"]') ||
      ![...f.querySelectorAll('[aria-label^="Abrir "]')].some(el=>/^Abrir (?:ONOFF-PRUEBA-SIN-VALOR|clipboard(?: \(\d+\))?)\.png$/i.test(el.getAttribute('aria-label'))) ||
      !f.querySelector('[aria-label="Texto del mensaje"]')?.querySelector('img,[aria-label^="clipboard"],[aria-label^="ONOFF-PRUEBA-SIN-VALOR"]') ||
      f.querySelector('[aria-label^="Negociación:"],[aria-label^="Compañía:"]')) return false;
  buttons[0].click();
  return true;
}
async function runQa(resume = false) {
  if (qaBusy) return {ok:false,error:'Ya hay una prueba en curso.'};
  qaBusy = true;
  try {
    const prior = (await chrome.storage.local.get(qaKey))[qaKey];
    if (resume || prior) {
      return prior ? await verifyQa(prior) : {ok:false,error:'No hay una prueba pendiente.'};
    }
    const title = '[PRUEBA INTERNA] Carga de imagen ' + crypto.randomUUID().slice(0,8);
    const stage = 'Finalizadas Solicitud';
    const tab = await chrome.tabs.create({url:qaOrigin+qaRoot,active:true});
    if (!await qaWait(async()=>{const t=await chrome.tabs.get(tab.id); return (t.status==='complete'||t.status==='loading') && qaRoute(t.url||t.pendingUrl,qaRoot)===qaRoot;},18000)) {
      return {ok:false,error:'No se abrió el tablero de SAC. No se guardó nada.'};
    }
    let opened;
    try { opened=await qaWait(async()=> {
      try { const result=await qaInject(tab.id,nativeOpenDetailed); return {result}; }
      catch { const tabState=await chrome.tabs.get(tab.id);return qaRoute(tabState.url,qaRoot+'task/edit/0/')?{result:true}:null; }
    },18000); } catch {}
    if(!opened)return {ok:false,error:'No se pudo abrir el editor de Bitrix. No se guardó nada.'};
    opened=opened.result;
    if (opened === false) return {ok:false,error:'No se abrió el formulario detallado. No se guardó nada.'};
    const loaded = await qaWait(async()=>{
      const t = await chrome.tabs.get(tab.id);
      return t.status==='complete' && qaRoute(t.url,qaRoot+'task/edit/0/');
    });
    if (!loaded) return {ok:false,error:'No se abrió el formulario de SAC. No se guardó nada.'};
    const prepared = await qaInject(tab.id,nativePrepare,QA_PNG,title,stage,null);
    if (!prepared?.prepared) return {ok:false,error:prepared?.error||'No se preparó el formulario. No se guardó nada.'};
    const journal={title,stage,tabId:tab.id};
    await chrome.storage.local.set({[qaKey]:journal});
    let sent;
    try { sent=await qaInject(tab.id,nativeSubmit,title); } catch { /* A navigation can interrupt return after the click. */ }
    if (sent === false) {
      await chrome.storage.local.remove(qaKey);
      return {ok:false,error:'Cambió el borrador antes de guardar. No se envió la tarea.'};
    }
    return await verifyQa(journal);
  } catch { return {ok:false,error:'No se confirmó el resultado. Revisa Bitrix antes de reintentar.'}; }
  finally { qaBusy = false; }
}
function findExactTaskLink(title){
  if(location.origin!=='https://onoff.bitrix24.es'||location.pathname!=='/workgroups/group/53/tasks/')return null;
  const matches=new Set([...document.querySelectorAll('a[href]')].filter(a=>a.getClientRects().length&&a.textContent.trim()===title)
    .map(a=>{const u=new URL(a.href);return u.origin===location.origin?u.pathname.match(/\/task\/view\/([1-9][0-9]{0,14})\/$/)?.[1]:'';}).filter(Boolean));
  return matches.size===1?[...matches][0]:null;
}
async function verifyQa(journal) {
  let {tabId}=journal;
  const {title,stage}=journal;
  if(!/^\[PRUEBA INTERNA\] Carga de imagen [a-f0-9]{8}$/.test(title)||stage!=='Finalizadas Solicitud')return {ok:false,error:'La prueba pendiente no es reconocible.'};
  const tab=await chrome.tabs.get(tabId).catch(()=>null);
  let taskId=String(journal.taskId||'');
  if(!/^[1-9][0-9]{0,14}$/.test(taskId))taskId='';
  if(taskId&&(!tab||!qaRoute(tab.url,qaRoot+'task/view/'+taskId+'/'))){
    const replacement=await chrome.tabs.create({url:qaOrigin+qaRoot+'task/view/'+taskId+'/',active:true});
    tabId=replacement.id;
  }
  if(!taskId&&tab){
    taskId=await qaWait(async()=>{
      const t=await chrome.tabs.get(tabId).catch(()=>null);
      const path=qaRoute(t?.url,qaRoot+'task/view/')||qaRoute(t?.url,'/company/personal/user/');
      if(path)return path.match(/\/task\/view\/([1-9][0-9]{0,14})\/$/)?.[1];
      if(t?.status==='complete'&&qaRoute(t.url,qaRoot)===qaRoot)return qaInject(tabId,findExactTaskLink,title).catch(()=>null);
      return null;
    },14000);
  }
  if(!taskId)return {ok:false,error:'Bitrix no confirmó el radicado. No se repetirá el envío. Busca en SAC: '+title};
  await chrome.storage.local.set({[qaKey]:{...journal,tabId,taskId}});
  const target=qaOrigin+qaRoot+'task/view/'+taskId+'/';
  const loaded=await chrome.tabs.get(tabId).catch(()=>null);
  if(loaded&&qaRoute(loaded.url,qaRoot)===qaRoot)await chrome.tabs.update(tabId,{url:target});
  if(!await qaWait(async()=>{
    const t=await chrome.tabs.get(tabId).catch(()=>null);
    return t?.status==='complete'&&(qaRoute(t.url,qaRoot+'task/view/')||qaRoute(t.url,'/company/personal/user/')).endsWith('/task/view/'+taskId+'/');
  },14000))return {ok:false,error:'No se pudo volver a abrir la tarea.',taskId};
  const result=await qaInject(tabId,nativePrepare,'',title,stage,taskId,!!journal.confirmed);
  if(!result?.verified)return {ok:false,error:result?.error||'Falta verificar adjunto y etapa.',taskId};
  if(!journal.confirmed){
    await chrome.tabs.reload(tabId);
    if(!await qaWait(async()=>{const t=await chrome.tabs.get(tabId);return t.status==='complete'&&!!qaRoute(t.url,'/');}))return {ok:false,error:'No se pudo volver a abrir la tarea.',taskId};
    const readback=await qaInject(tabId,nativePrepare,'',title,stage,taskId,true);
    if(!readback?.verified)return {ok:false,error:readback?.error||'Falta verificar la tarea tras recargar.',taskId};
    await chrome.storage.local.set({[qaKey]:{...journal,tabId,taskId,confirmed:true}});
  }
  return {ok:true,taskId,attachmentVerified:true,stage};
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (!['ONOFF_BITRIX_QA_CREATE','ONOFF_BITRIX_QA_CHECK'].includes(message?.type)) return false;
  let url;
  try { url=new URL(sender.url); } catch { return false; }
  if (sender.id!==chrome.runtime.id || sender.frameId!==0 ||
      ![qaOrigin,'https://onoff.a.ikono.im','https://onoff.s.ikono.im'].includes(url.origin)) return false;
  runQa(message.type==='ONOFF_BITRIX_QA_CHECK').then(reply);
  return true;
});

const QA_PNG = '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';
