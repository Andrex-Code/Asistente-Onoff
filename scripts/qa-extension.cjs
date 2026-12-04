// Browser QA uses a separate Chromium profile and local fixtures; it never calls production.
const fs=require('node:fs/promises'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const {chromium}=require(process.argv[2]||'playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'output','playwright');
const checks=[],errors=[],requests=[];let context,server,authenticated=false;
const owner={id:'100',fullName:'Asesor de prueba',ownerIds:['100']};
const task={id:'12345',title:'TC5900 · Confirmar actualización del servicio',status:'Abierta',responsible:'Asesor de prueba',priority:'Alta',createdAt:'2026-10-10T12:00:00Z',deadline:'2026-10-20T12:00:00Z',url:'https://onoff.bitrix24.es/company/personal/user/100/tasks/task/view/12345/'};
const record=(condition,label)=>{assert.ok(condition,label);checks.push(label);console.log('OK '+label);};
async function shot(page,name){await page.screenshot({path:path.join(out,name+'.png'),fullPage:false});}
async function fixtures(req,res){
  try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/')){
    res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Headers','Content-Type');res.setHeader('Content-Type','application/json');
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}let raw='';for await(const chunk of req)raw+=chunk;const body=raw?JSON.parse(raw):{};requests.push(url.pathname);let data={ok:true};
    if(url.pathname.includes('/admin/login')){authenticated=req.method!=='DELETE';}
    else if(url.pathname.includes('/admin/config')){if(!authenticated){res.writeHead(401);res.end(JSON.stringify({error:'Inicia sesión de prueba'}));return;}data.config={improvePrompt:'Redacta con claridad y empatía.',assistantPrompt:'Explica el siguiente paso usando el contexto visible.',knowledgeBase:'Atención: confirma la recepción del caso y orienta al cliente.',version:2,storageReady:true};}
    else if(url.pathname.includes('/admin/afacturar'))data.meta={ready:true,count:24,updatedAt:'2026-10-13T12:00:00Z',sourceName:'Base de prueba'};
    else if(url.pathname.includes('assistant-chat')){if(body.question==='Simular error'){res.writeHead(500);res.end(JSON.stringify({ok:false,error:'Error simulado de QA'}));return;}data.answer='El cliente solicita una actualización sobre su caso. Puedes confirmar la recepción y explicar el siguiente paso con claridad.';data.knowledgeUsed=true;data.knowledgeSources=['Guía de atención'];}
    else if(url.pathname.includes('search-client-tasks'))Object.assign(data,{users:[owner],owner,tasks:[task],open:[task],closed:[],counts:{open:1,closed:0},updatedAt:new Date().toISOString()});
    else if(url.pathname.includes('search-deal'))data.deals=[{id:'9001',tc:'5900',title:'Implementación del servicio',stage:'En seguimiento',client:'Cliente de prueba',responsible:'Asesor de prueba',updatedAt:'2026-10-13T12:00:00Z',url:'https://onoff.bitrix24.es/crm/deal/details/9001/'}];
    else if(url.pathname.includes('translate'))data.translatedText='Hola, ¿en qué puedo ayudarte?';
    else if(url.pathname.includes('improve'))data.improvedText='Con gusto, revisaremos tu solicitud.';
    else if(url.pathname.includes('transcribe')){
      if(req.method==='GET')data.modes=['pt-es','dictation'];
      else if(body.mode==='dictation'){assert.ok(body.audioBase64);Object.assign(data,{mode:'dictation',transcript:'Texto dictado de prueba.'});}
      else Object.assign(data,{transcript:'Olá, preciso de ajuda.',spanish:'Hola, necesito ayuda.'});
    }
    res.end(JSON.stringify(data));return;
  }
  if(url.pathname==='/qa'){res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<!doctype html><html lang="es"><head><title>ONOFF · Prueba local</title><style>body{margin:0;background:#edf1f4;font-family:Segoe UI,sans-serif;color:#324a50;padding:60px}main{max-width:760px;margin:auto;background:white;padding:36px;border-radius:20px}h1{font-size:22px}p{line-height:1.7}textarea{width:100%;padding:16px;box-sizing:border-box;border:1px solid #dbe3e4;border-radius:12px}@media(max-width:620px){body{padding:16px}main{padding:20px}}</style></head><body><main><h1>Conversación de prueba</h1><p>Datos ficticios para revisar la extensión localmente.</p><ul><li class="mx_EventTile" data-event-id="1" data-self="false"><div class="mx_EventTile_body translate">Hola, ¿ya hay novedades sobre mi solicitud?</div></li><li class="mx_EventTile" data-event-id="2" data-self="true"><div class="mx_EventTile_body translate">Claro, reviso el estado y te confirmo el siguiente paso.</div></li></ul><div class="mx_MessageComposer"><textarea aria-label="Respuesta de prueba">Olá, como posso ajudar?</textarea><button type="button" id="qa-send">Enviar</button></div></main></body></html>');return;}
  const file=path.resolve(root,'.'+url.pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  const extension=path.extname(file);res.setHeader('Content-Type',({'.html':'text/html;charset=utf-8','.css':'text/css','.js':'text/javascript','.png':'image/png'})[extension]||'application/octet-stream');res.end(await fs.readFile(file));
  }catch{res.writeHead(404);res.end('Not found');}
}
(async()=>{
 try{
  await fs.mkdir(out,{recursive:true});server=http.createServer(fixtures);await new Promise(resolve=>server.listen(0,resolve));const base='http://localhost:'+server.address().port;
  context=await chromium.launchPersistentContext(path.join(out,'profile-'+Date.now()),{executablePath:process.env.ONOFF_CHROMIUM||undefined,channel:'chromium',headless:true,args:['--disable-extensions-except='+root,'--load-extension='+root,'--proxy-server=127.0.0.1:9','--proxy-bypass-list=localhost;127.0.0.1;[::1]','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],viewport:{width:1366,height:768}});context.setDefaultTimeout(7000);context.on('request',request=>{const url=request.url();if(/^https?:/.test(url)&&new URL(url).hostname!=='localhost')errors.push('Solicitud externa bloqueada: '+url);});
  await context.grantPermissions(['microphone'],{origin:base});
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');await worker.evaluate(async()=>{for(let i=0;i<100;i++){if((await chrome.storage.sync.get('provider')).provider)return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Instalación no completada');});await worker.evaluate(async url=>{await chrome.storage.sync.set({backendUrl:url,provider:'backend-openai',onoffTheme:'light',onoffMascotMotionEnabled:true});},base);const id=new URL(worker.url()).host;
  const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/qa#/room/cliente-a');await page.locator('.onoff-mascot').waitFor();await page.locator('.onoff-mascot').click();await page.locator('.onoff-menu-head').waitFor();await shot(page,'menu-light');
  const menu=await page.locator('.ikono-translator-panel').boundingBox();record(menu.width<=284&&menu.height<=540,'Menú principal tiene tamaño compacto');record(await page.locator('.ikono-translator-panel').evaluate(panel=>{const r=panel.getBoundingClientRect();return [...panel.querySelectorAll(':scope>button[data-action]')].every(button=>{const b=button.getBoundingClientRect();return b.top>=r.top&&b.bottom<=r.bottom;});}),'Todas las herramientas del menú caben sin cortar filas');record(await page.locator('.onoff-mascot').getAttribute('title')===null,'Mascota no muestra la etiqueta negra del navegador');record(await page.locator('.onoff-mascot').getAttribute('aria-label')==='Abrir Asistente ONOFF','Mascota conserva nombre accesible');await page.locator('.ikono-translator-panel').screenshot({path:path.join(out,'menu-compact.png')});
  record(await page.locator('.onoff-menu-search').count()===0,'Menú no muestra el buscador eliminado');record(await page.locator('.onoff-menu-greeting').innerText()==='ESPACIO DE TRABAJO','Menú presenta encabezado compacto');await page.locator('[data-action=templates]').click();await page.locator('.ikono-translator-panel').waitFor({state:'hidden'});await page.locator('[data-template-search]').fill('resolucion');record(await page.locator('.onoff-template-item:visible').count()===3,'Plantillas busca sin acentos');await page.locator('[data-template-search]').fill('NO_EXISTE');record(await page.locator('.onoff-template-item:visible').count()===0,'Plantillas muestra ausencia de coincidencias');await page.locator('[data-template-search]').fill('');await shot(page,'templates-light');await page.locator('[data-template-search]').press('Escape');record(await page.locator('.onoff-templates-window').isHidden(),'Escape cierra la ventana y recupera foco');
  async function open(action){if(await page.locator('.ikono-translator-panel').isHidden())await page.locator('.onoff-mascot').click();await page.locator('[data-action='+action+']').click();await page.locator('.ikono-translator-panel').waitFor({state:'hidden'});}
  await open('assistant-chat');const chatBounds=await page.locator('.onoff-assistant-window').boundingBox();record(chatBounds.width<=350&&chatBounds.height<=460,'Conversación abre en ventana compacta');record(await page.locator('.ikono-translator-panel').isHidden(),'En escritorio abrir una herramienta cierra el menú');await page.locator('.onoff-assistant-form textarea').fill('¿Cuál es el siguiente paso?');await page.locator('.onoff-assistant-form button').click();await page.locator('.onoff-assistant-message.is-assistant button').waitFor();record(await page.locator('.onoff-assistant-empty').count()===0,'Chat retira bienvenida al responder');record(await page.locator('.onoff-assistant-form button').isEnabled(),'Chat libera controles al responder');await shot(page,'assistant-light');await page.locator('.onoff-assistant-form textarea').fill('Simular error');await page.locator('.onoff-assistant-form button').click();await page.locator('.onoff-assistant-message.is-error').waitFor();record(await page.locator('.onoff-mascot').getAttribute('data-state')==='error','Error real activa la expresión del robot');record(await page.locator('.onoff-assistant-form button').isEnabled(),'Chat permite reintentar tras error');await page.locator('.onoff-assistant-window [data-window-action=close]').click();
  await worker.evaluate(()=>chrome.storage.sync.set({onoffTheme:'dark'}));await open('bitrix-search');const bitrixBounds=await page.locator('.onoff-bitrix-search').boundingBox();record(bitrixBounds.width<=390&&bitrixBounds.height<=460,'Bitrix limita ancho y altura');await page.locator('.onoff-bitrix-search input').fill('TC5900');await page.locator('.onoff-bitrix-search-form button').click();await page.locator('.onoff-bitrix-card').waitFor();await page.locator('.onoff-bitrix-task').waitFor();record(await page.locator('.onoff-bitrix-search').getAttribute('data-theme')==='dark','Tema oscuro sincroniza ventanas');record(await page.locator('.onoff-bitrix-task-top strong').first().evaluate(el=>{const root=el.closest('.onoff-bitrix-search');const reference=document.createElement('span');reference.style.color='var(--on-text)';root.append(reference);const ok=getComputedStyle(el).color===getComputedStyle(reference).color;reference.remove();return ok;}),'Título de tareas Bitrix usa texto legible del tema oscuro');await shot(page,'bitrix-dark');await page.locator('.onoff-bitrix-search [data-close]').click();
  await open('followups');const followBounds=await page.locator('.onoff-followups-window').boundingBox();record(followBounds.width<=410&&followBounds.height<=490,'Seguimientos limita ancho y altura');await page.locator('.onoff-followups-window [data-name]').fill('Asesor');await page.locator('.onoff-followups-form [type=submit]').click();await page.locator('.onoff-followups-task').waitFor();record(await page.locator('.onoff-followups-form [type=submit]').isEnabled(),'Seguimientos carga tareas y libera consulta');await shot(page,'followups-dark');await page.locator('.onoff-followups-window [data-close]').click();
  if(await page.locator('.ikono-translator-panel').isVisible())await page.locator('[data-menu-close]').click();const r=await page.locator('.onoff-mascot').boundingBox();await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await page.mouse.down();await page.mouse.move(80,150,{steps:5});await page.mouse.up();const saved=await worker.evaluate(()=>chrome.storage.sync.get('launcherPosition'));record(Number.isFinite(saved.launcherPosition?.left),'Arrastre guarda posición');await page.reload();await page.locator('.onoff-mascot').waitFor();const restored=await page.locator('.onoff-mascot').boundingBox();record(Math.abs(restored.x-saved.launcherPosition.left)<2,'Posición sobrevive a recarga');
  await worker.evaluate(()=>chrome.storage.sync.set({onoffMascotMotionEnabled:false}));await page.locator('.onoff-mascot.is-motion-disabled').waitFor();record(await page.locator('.onoff-robot-float').evaluate(el=>getComputedStyle(el).animationName)==='none','Movimiento desactivado detiene animaciones');await worker.evaluate(()=>chrome.storage.sync.set({onoffMascotMotionEnabled:true}));await page.emulateMedia({reducedMotion:'reduce'});record(await page.locator('.onoff-robot-float').evaluate(el=>getComputedStyle(el).animationName)==='none','Se respeta movimiento reducido del sistema');await page.emulateMedia({reducedMotion:'no-preference'});
  await worker.evaluate(()=>chrome.storage.sync.remove('launcherPosition'));await page.setViewportSize({width:390,height:844});await open('templates');await page.locator('[data-template-search]').fill('resolucion');record(await page.locator('.ikono-translator-panel').isHidden(),'En móvil el menú deja paso a la herramienta');const mobile=await page.locator('.onoff-templates-window').boundingBox();record(mobile.x>=0&&mobile.x+mobile.width<=391&&mobile.y+mobile.height<=845,'Ventana cabe en pantalla pequeña');const tip=await page.locator('.onoff-robot-status').boundingBox();record(!tip||(tip.x>=0&&tip.x+tip.width<=391),'Aviso del robot permanece dentro de la pantalla');await shot(page,'templates-mobile');
  await worker.evaluate(()=>chrome.storage.sync.set({showCornerButton:false}));await page.locator('.onoff-mascot').waitFor({state:'detached'});await worker.evaluate(()=>chrome.storage.sync.set({showCornerButton:true}));await page.locator('.onoff-mascot').waitFor();await open('assistant-chat');record(await page.locator('.onoff-assistant-window').isVisible(),'Desactivar y reactivar la mascota conserva herramientas');await page.locator('.onoff-assistant-window [data-window-action=close]').click();

  await page.setViewportSize({width:1440,height:1000});
  await page.locator('.onoff-templates-window [data-close]').click();
  await page.locator('.mx_MessageComposer textarea').fill('Borrador que debo conservar');
  await page.locator('.mx_MessageComposer textarea').evaluate(el=>el.setSelectionRange(el.value.length,el.value.length));
  await page.locator('.mx_MessageComposer textarea').focus();
  await page.evaluate(()=>{window.qaSent=0;document.querySelector('#qa-send').addEventListener('click',()=>window.qaSent++);document.querySelector('.mx_MessageComposer').addEventListener('keydown',e=>{if(e.key==='Enter')window.qaSent++;});});
  // A competing listener can answer a shared one-off message before the backend does.
  await worker.evaluate(() => {
    chrome.runtime.onMessage.addListener((message, _sender, respond) => {
      if (message?.type === 'ONOFF_DICTATE_AUDIO') respond(null);
    });
  });
  await open('dictate');
  const dictation=page.locator('.onoff-dictation');
  await dictation.locator('[data-stop]').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('.onoff-dictation [data-clock]')?.textContent !== '00:00');
  await dictation.locator('[data-stop]').click();
  await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('.onoff-dictation')?.dataset.state));
  assert.equal(await dictation.locator('textarea').inputValue(),'Texto dictado de prueba.',await dictation.locator('[role=status]').innerText());
  await dictation.locator('[data-improve]').click();
  await page.waitForFunction(()=>document.querySelector('#onoff-dictation-text')?.value==='Con gusto, revisaremos tu solicitud.');
  await dictation.locator('[data-undo]').click();
  record(await dictation.locator('textarea').inputValue()==='Texto dictado de prueba.','Dictado permite revertir mejora');
  await dictation.locator('[data-insert]').click();
  record(await page.locator('.mx_MessageComposer textarea').inputValue()==='Borrador que debo conservar Texto dictado de prueba.','Dictado conserva borrador e inserta texto');
  record(await page.evaluate(()=>window.qaSent)===0,'Dictado nunca envía el mensaje');
  await open('dictate');await dictation.locator('[data-stop]').waitFor({state:'visible'});
  await dictation.locator('[data-close]').click();await dictation.waitFor({state:'detached'});
  record(await page.evaluate(()=>window.qaSent)===0,'Cancelar dictado no envía');
  await open('dictate');await dictation.locator('[data-stop]').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('.onoff-dictation [data-clock]')?.textContent !== '00:00');await dictation.locator('[data-stop]').click();
  await page.waitForFunction(()=>document.querySelector('#onoff-dictation-text')?.value==='Texto dictado de prueba.');
  await page.evaluate(()=>{location.hash='#/room/cliente-b';});
  await dictation.locator('[data-insert]').click();
  record((await dictation.locator('[role=status]').innerText()).includes('chat original'),'Cambio de sala bloquea la inserción');
  record(await page.evaluate(()=>window.qaSent)===0,'Cambiar de sala no envía');
  await dictation.locator('[data-close]').click();await dictation.waitFor({state:'detached'});
  const robot=page.locator('.onoff-mascot');await robot.click();
  const prefs=page.locator('.onoff-menu-preferences');await prefs.locator('summary').click();
  const menuWidth=(await page.locator('.ikono-translator-panel').boundingBox()).width;
  const fullWidth=(await robot.boundingBox()).width;
  for(let i=0;i<4;i++)await prefs.getByLabel('Reducir tamaño de la mascota').click();
  record(await prefs.locator('output').innerText()==='40%','Mascota configurable hasta 40%');
  record((await robot.boundingBox()).width<fullWidth*.5,'Solo se reduce la mascota');
  record(Math.abs((await page.locator('.ikono-translator-panel').boundingBox()).width-menuWidth)<1,'Menú conserva ancho al 100%');
  record(await prefs.evaluate(el=>getComputedStyle(el).getPropertyValue('--on-scale').trim())==='1','Interfaz mantiene escala 1');
  await page.locator('[data-menu-close]').click();
  await worker.evaluate(()=>chrome.storage.local.set({onoffMascotSize:100}));
  record(await page.locator('[data-action="scripts"], [data-action="sgc-search"]').count()===0,'Menú sin Scripts de YaDinero ni Buscar en SGC');

  const options=await context.newPage();options.on('pageerror',e=>errors.push(e.message));await options.goto('chrome-extension://'+id+'/src/options.html');await options.locator('#onoffMascotMotionEnabled').uncheck();await options.locator('#save').click();await page.locator('.onoff-mascot.is-motion-disabled').waitFor();record((await worker.evaluate(()=>chrome.storage.sync.get('onoffMascotMotionEnabled'))).onoffMascotMotionEnabled===false,'Ajustes persiste movimiento');await shot(options,'options-dark');
  const popup=await context.newPage();popup.on('pageerror',e=>errors.push(e.message));await popup.setViewportSize({width:380,height:600});await popup.goto('chrome-extension://'+id+'/src/popup.html');const popupBounds=await popup.locator('body').boundingBox();record(popupBounds.width<=320&&popupBounds.height<=480,'Popup ocupa menos espacio');await shot(popup,'popup-dark');await popup.locator('#audioFile').setInputFiles({name:'qa.wav',mimeType:'audio/wav',buffer:Buffer.from('qa-local-audio')});await popup.locator('#transcribeButton').click();await popup.locator('#spanishBox').waitFor({state:'visible'});record((await popup.locator('#spanish').textContent()).includes('necesito ayuda'),'Popup transcribe con transporte existente');await popup.screenshot({path:path.join(out,'popup-audio-dark.png'),fullPage:true});
  const admin=await context.newPage();admin.on('pageerror',e=>errors.push(e.message));await admin.goto(base+'/admin/index.html');await shot(admin,'admin-login');await admin.locator('#username').fill('qa');await admin.locator('#password').fill('qa-local');await admin.locator('#loginForm button').click();await admin.locator('#adminView').waitFor({state:'visible'});record((await admin.locator('#knowledgeBase').inputValue()).includes('Atención'),'Administración mantiene formulario de configuración');record((await admin.getByLabel('Tema de administración').inputValue())==='system','Tema de administración no se mezcla con la extensión');await shot(admin,'admin-light');record(errors.length===0,'Sin errores de JavaScript en navegador');
  await fs.writeFile(path.join(out,'qa-report.json'),JSON.stringify({checks,errors,requests,productionRequests:0},null,2));console.log(checks.length+' comprobaciones de navegador completadas.');
 }catch(error){console.error(error.stack);console.error(JSON.stringify({errors,requests}));process.exitCode=1;if(context){for(const p of context.pages().slice(-2))await shot(p,'failure-'+Date.now()).catch(()=>{});}}
 finally{await context?.close();await new Promise(resolve=>server?server.close(resolve):resolve());}
})();
