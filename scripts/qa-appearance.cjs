// Runs main extension source assets in isolated Chromium with a mocked extension API and a
// synthetic iKono room. No real customer data, API calls or Bitrix writes.
const {chromium} = require('playwright');
const path = require('node:path');
const fs = require('node:fs/promises');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname,'..');
const out = path.join(root,'output','playwright');
const ikono = 'https://onoff.a.ikono.im';
const initialSize = 100;
const fixture = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>iKono · entorno local de revisión</title>
<style>
:root{font:16px system-ui,sans-serif;background:#eef1f3;color:#263a43}
html.mx_Dark{color-scheme:dark;background:#15191e;color:#e6edf2}
body{margin:0}
main{display:grid;grid-template-columns:240px 1fr;min-height:100vh}
aside,article{padding:24px}
aside{background:#fff4;border-right:1px solid #77868b50}
article{max-width:660px}
header{border-bottom:1px solid #77868b50}
p{line-height:1.5}
aside ul{padding-left:20px;line-height:2.6}
.bubble{background:#77868b26;border-radius:9px;padding:9px 14px;width:fit-content}
small{opacity:.8}textarea{width:100%;padding:8px;box-sizing:border-box}
@media(max-width:620px){main{display:block}aside{display:none}}
</style></head><body><main id="matrixchat"><aside><strong>iKono Chat</strong><ul><li>Atención SAC</li><li>Consultas de clientes</li></ul></aside>
<article class="mx_RoomView"><header class="mx_RoomHeader"><h1 class="mx_RoomHeader_name">TC20038-1-1 · Comercio ficticio</h1><p>Revisión visual · datos de prueba</p></header>
<p class="bubble">Hola, ¿ya hay novedades sobre mi solicitud?</p><p class="bubble">Claro, te confirmo el siguiente paso.</p>
<div class="mx_MessageComposer"><textarea aria-label="Mensaje" placeholder="Escribe una respuesta"></textarea></div></article></main></body></html>`;

async function openMenu(page) {
  const panel = page.locator('#onoff-launcher-menu');
  if (await panel.isHidden()) await page.getByRole('button',{ name:'Abrir Asistente ONOFF' }).click();
  await panel.waitFor({state:'visible'});
  return panel;
}
async function setUiTheme(page, value) {
  const panel = await openMenu(page);
  const details = panel.locator('.onoff-menu-preferences');
  if (await details.getAttribute('open') === null) await details.locator('summary').click();
  await panel.getByLabel('Tema de la extensión').selectOption(value);
  return panel;
}
async function waitTheme(page, selector, value) {
  await page.waitForFunction(([s,v]) => document.querySelector(s)?.dataset.theme === v,[selector,value]);
}
function ratio(a,b) {
  const luminance = rgb => {
    const [r,g,b] = rgb.match(/\d+/g).slice(0,3).map(Number).map(v => {
      v /= 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return .2126*r+.7152*g+.0722*b;
  };
  const [l,h] = [luminance(a),luminance(b)].sort((x,y)=>x-y);
  return (h+.05)/(l+.05);
}
async function auditPalette(panel, theme) {
  const colors = await panel.evaluate(panel => {
    const keys = ['text','muted','ink','surface','raised','tint','accent','focus','control','danger','error-bg','info','info-bg','warning','warning-bg'];
    const swatch = document.createElement('span');
    panel.append(swatch);
    const colors = Object.fromEntries(keys.map(key => {
      swatch.style.color = 'var(--on-'+key+')';
      return [key,getComputedStyle(swatch).color];
    }));
    swatch.remove();
    return colors;
  });
  const checks = [['text','surface',4.5],['muted','raised',4.5],['ink','tint',4.5],['white','accent',4.5],['control','surface',3],['focus','surface',3],['danger','error-bg',4.5],['info','info-bg',4.5],['warning','warning-bg',4.5]];
  colors.white='rgb(255,255,255)';
  return Object.fromEntries(checks.map(([fg,bg,min])=>{
    const value = ratio(colors[fg], colors[bg]);
    assert.ok(value >= min, theme+': '+fg+'/'+bg+' = '+value.toFixed(2)+', mínimo '+min);
    return [fg+'/'+bg,+value.toFixed(2)];
  }));
}
async function shot(page, name) {
  await page.screenshot({path:path.join(out,name+'.png'), animations:'disabled'});
}

(async () => {
  await fs.mkdir(out,{recursive:true});
  let browser;
  try {
    const errors = [];
    browser = await chromium.launch({
      executablePath:process.env.ONOFF_CHROMIUM||undefined,
      headless:true,
      args:['--no-zygote','--single-process']
    });
    const context = await browser.newContext({viewport:{width:1280,height:820}, colorScheme:'light', reducedMotion:'reduce'});
    context.setDefaultTimeout(7000);
    await context.route('**/*', route => route.request().url().startsWith(ikono+'/') ?
      route.fulfill({contentType:'text/html',body:fixture}) : route.abort('blockedbyclient'));
    const assets=JSON.parse(await fs.readFile(path.join(root,'manifest.json'),'utf8')).content_scripts[0];
    const scripts=await Promise.all(assets.js.map(name=>fs.readFile(path.join(root,name),'utf8')));
    const css=await Promise.all(assets.css.map(name=>fs.readFile(path.join(root,name),'utf8')));
    await context.addInitScript(({scripts,css})=>{
      const listeners=[];
      function area(name, defaults={}) {
        function read(){return JSON.parse(localStorage.getItem('fixture-'+name)||'null')||{...defaults};}
        function write(updated, callback) {
          const before=read(), changes=Object.fromEntries(Object.entries(updated).map(([key,newValue])=>[key,{oldValue:before[key],newValue}]));
          localStorage.setItem('fixture-'+name,JSON.stringify({...before,...updated}));
          queueMicrotask(()=>listeners.forEach(listener=>listener(changes,name)));
          return callback ? callback() : Promise.resolve();
        }
        return {get(keys, cb) {
          const values=read();
          const result=keys==null ? values : typeof keys==='string' ? {[keys]:values[keys]} :
            Array.isArray(keys) ? Object.fromEntries(keys.map(key=>[key,values[key]])) : Object.assign({},keys,values);
          if(cb){queueMicrotask(()=>cb(result));return;}return Promise.resolve(result);
        },set:write,remove(keys){
          const values=read();
          for(const key of Array.isArray(keys)?keys:[keys]) delete values[key];
          localStorage.setItem('fixture-'+name,JSON.stringify(values));
          return Promise.resolve();
        }};
      }
      Object.defineProperty(window,'chrome',{value:{
        storage:{sync:area('sync',{onoffTheme:'system',onoffMascotMotionEnabled:false,showCornerButton:true}),local:area('local'),onChanged:{addListener(cb){listeners.push(cb);}}},
        runtime:{id:'fixture-extension',getURL:()=>'',onMessage:{addListener(){}},sendMessage(_message, cb){const response={ok:true,users:[],tasks:[]};if(cb){queueMicrotask(()=>cb(response));return;}return Promise.resolve(response);}}
      }});
      document.addEventListener('DOMContentLoaded',()=>{
        const style=document.createElement('style');style.textContent=css.join('\n');document.head.append(style);
        for(const source of scripts){const script=document.createElement('script');script.textContent=source;document.body.append(script);}
      },{once:true});
    },{scripts,css});
    const page=await context.newPage();
    page.on('pageerror', error=>errors.push(error.message));
    await page.goto(ikono+'/#/room/cliente-ficticio');
    const panel=await openMenu(page);
    await waitTheme(page,'#onoff-launcher-menu','light');
    assert.equal(await panel.getByRole('button',{name:'Crear tarea',exact:true}).count(),1);
    const light=await auditPalette(panel,'claro');
    await page.waitForFunction(()=>{
      const p=document.querySelector('#onoff-launcher-menu').getBoundingClientRect();
      const r=document.querySelector('.onoff-mascot').getBoundingClientRect();
      return p.right<r.left || p.left>r.right;
    });
    await shot(page,'asistente-menu-claro');
    const before = await panel.boundingBox();
    const robot = page.locator('.onoff-mascot');
    const robotBefore = await robot.boundingBox();
    await panel.locator('.onoff-menu-preferences summary').click();
    const sizeText = panel.locator('output');
    assert.equal(await sizeText.innerText(), initialSize+'%');
    await panel.getByLabel('Aumentar tamaño de la mascota').click();
    assert.equal(await sizeText.innerText(),'115%');
    assert.ok(Math.abs((await panel.boundingBox()).width - before.width) < 1);
    assert.ok((await robot.boundingBox()).width > robotBefore.width);
    await panel.getByLabel('Aumentar tamaño de la mascota').click();
    assert.equal(await sizeText.innerText(),'130%');
    await panel.getByLabel('Aumentar tamaño de la mascota').click();
    assert.equal(await sizeText.innerText(),'150%');
    assert.equal(await panel.getByLabel('Aumentar tamaño de la mascota').getAttribute('aria-disabled'),'true');
    assert.equal((await page.evaluate(()=>chrome.storage.local.get('onoffMascotSize'))).onoffMascotSize,150);
    await page.reload();
    await openMenu(page);
    await panel.locator('.onoff-menu-preferences summary').click();
    assert.equal(await sizeText.innerText(),'150%');
    await panel.getByLabel('Reducir tamaño de la mascota').click();
    assert.equal(await sizeText.innerText(),'130%');
    await page.evaluate(()=>document.documentElement.classList.add('mx_Dark'));
    await waitTheme(page,'#onoff-launcher-menu','dark');
    const dark=await auditPalette(panel,'oscuro');
    await shot(page,'asistente-personalizar-oscuro');
    await setUiTheme(page,'light');
    await waitTheme(page,'#onoff-launcher-menu','light');
    assert.ok(await page.locator('html.mx_Dark').count(),'Tema manual no cambia iKono');
    await setUiTheme(page,'system');
    await waitTheme(page,'#onoff-launcher-menu','dark');
    await panel.getByRole('button',{name:'Crear tarea',exact:true}).click();
    const dialog=page.getByRole('dialog',{name:/Crear tarea|Desbloqueo de módulos/});
    await dialog.waitFor({state:'visible'});
    const taskSurface=page.locator('.onoff-task-surface[open]');
    if(await taskSurface.count()) await waitTheme(page,'.onoff-task-surface[open]','dark');
    await panel.waitFor({state:'hidden'});
    await shot(page,'asistente-crear-tarea-oscuro');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});

    await openMenu(page);
    await panel.getByRole('button',{name:'Capturar texto o código de barras'}).click();
    await waitTheme(page,'.onoff-image-scan','dark');
    const scan=page.getByRole('dialog',{name:'Texto y códigos de la imagen'});
    await scan.waitFor({state:'visible'});
    await shot(page,'asistente-captura-oscura');
    await scan.getByRole('button',{name:'Cerrar',exact:true}).click();
    const checks=[
      ['assistant-chat','.onoff-assistant-window','.onoff-assistant-window [data-window-action=close]','conversacion'],
      ['bitrix-search','.onoff-bitrix-search','.onoff-bitrix-search [data-close]','bitrix'],
      ['followups','.onoff-followups-window','.onoff-followups-window [data-close]','seguimientos'],
      ['templates','.onoff-templates-window','.onoff-templates-window [data-close]','plantillas']
    ];
    for(const [action, selector, close, name] of checks) {
      await openMenu(page);
      await panel.locator('[data-action='+action+']').click();
      const surface=page.locator(selector);
      await surface.waitFor({state:'visible'});
      await panel.waitFor({state:'hidden'});
      await waitTheme(page,selector,'dark');
      const r=await surface.boundingBox();
      assert.ok(r.x>=0 && r.x+r.width<=1281 && r.y>=0 && r.y+r.height<=821,name+' cabe en pantalla');
      if(name==='bitrix'){
        await surface.locator('[type=submit]').click();
        await surface.locator('[data-type=error]').waitFor({state:'visible'});
      }
      await shot(page,'asistente-'+name+'-oscuro');
      await page.locator(close).click();
    }
    await page.setViewportSize({width:360,height:640});
    await openMenu(page);
    await panel.locator('[data-action=templates]').click();
    await panel.waitFor({state:'hidden'});
    const small=await page.locator('.onoff-templates-window').boundingBox();
    assert.ok(small.x>=0&&small.x+small.width<=361&&small.y>=0&&small.y+small.height<=641,'Plantillas a escala fija cabe en pantalla angosta');
    await shot(page,'asistente-plantillas-estrecha');
    assert.deepEqual(errors,[]);
    await fs.writeFile(path.join(out,'appearance-report.json'),JSON.stringify({light,dark,sizes:[40,55,70,85,100,115,130,150],surfaces:checks.map(x=>x[3]),productionWrites:0},null,2));
    console.log('Revisión visual: tema de iKono, selección manual, tamaño persistente, ventanas, captura, estrecho y 18 pares de contraste OK.');
  } finally {
    await browser?.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
