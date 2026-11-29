(() => {
  'use strict';
  const PORTAL = 'https://onoff.bitrix24.es';
  const HOSTS = new Set([PORTAL, 'https://onoff.a.ikono.im', 'https://onoff.s.ikono.im']);
  const GROUP_TASK_PATH = '/workgroups/group/53/tasks/';
  const MAX_BYTES = 3 * 1024 * 1024;
  const signatureTypes = {
    'application/pdf': b => [37, 80, 68, 70, 45].every((x, i) => b[i] === x),
    'image/jpeg': b => b[0] === 255 && b[1] === 216 && b[2] === 255,
    'image/png': b => [137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => b[i] === x),
    'image/webp': b => [82, 73, 70, 70].every((x, i) => b[i] === x) && [87, 69, 66, 80].every((x, i) => b[i + 8] === x)
  };

  const clean = (value, max) => String(value ?? '').trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);

  function contactTcs(name) {
    const label=String(name??'').normalize('NFKC').trim();
    const found=new Set();
    for(const match of label.matchAll(/\bTC\s*[-:]?\s*(\d{3,9}(?:-[A-Z0-9]{1,5}){0,4})(?![A-Z0-9-]|[.,/]\d)/gi))found.add(match[1].toUpperCase());
    for(const match of label.matchAll(/(?:^|\()\s*(\d{3,9}(?:-\d{1,5}-\d{1,5})?)(?![\d-])(?:\s+|\s*[-–—:]\s*|(?=\p{L}))(?=\p{L})/gu))found.add(match[1]);
    const suffix=label.match(/^[^()\d]{1,120}[-–—]\s*(\d{3,9})(?=\s*(?:\(|$))/u);
    if(suffix&&!(suffix[1].length===4&&Number(suffix[1])>=1900&&Number(suffix[1])<=2099))found.add(suffix[1]);
    const bare=label.match(/^\s*(\d{3,8}(?:-\d{1,5}-\d{1,5})?)\s*(?:\(\s*\+?\d{10,15}\s*\))?\s*$/);
    if(bare)found.add(bare[1]);
    return [...found];
  }

  function ikonoContact() {
    if (location.origin === PORTAL || !HOSTS.has(location.origin)) return null;
    const header = document.querySelectorAll('.mx_RoomHeader');
    const room = location.hash || '';
    if (header.length !== 1 || !room) return null;
    const label = (header[0].innerText ?? header[0].textContent).trim();
    if (!label) return null;
    const phones = new Set([...label.matchAll(/\(\+?((?:57)?3\d{9})\)/g)].map(match => match[1]));
    const title=header[0].querySelector('.mx_RoomHeader_name')?.textContent?.trim()||header[0].querySelector('h1')?.textContent?.trim()||
      document.querySelector('[aria-label^="Abrir sala "][aria-selected="true"]')?.getAttribute('aria-label')?.replace(/^Abrir sala /,'').replace(/ con \d+ mensajes? sin leer\.?$/,'')||'';
    return {room, title, candidates:contactTcs(title), phone:phones.size === 1 ? [...phones][0] : null};
  }

  function fromDeal(deal) {
    const tc = clean(deal?.originalTc || deal?.tc, 32).toUpperCase().replace(/^TC[\s:-]*/, '').replace(/\s+/g, '');
    const url = new URL(deal?.url || '', PORTAL);
    if (!/^\d{3,10}(?:-[A-Z0-9]{1,5}){0,4}$/.test(tc) || url.origin !== PORTAL ||
        !/^\/crm\/deal\/details\/[1-9]\d*\/?$/.test(url.pathname) ||
        (deal?.id != null && url.pathname.split('/')[4] !== String(deal.id))) {
      throw Error('Selecciona una negociación válida de Bitrix.');
    }
    const company = deal.company?.status === 'available' ? deal.company : {};
    return { tc, url: PORTAL + url.pathname, name: clean(company.name || deal.client, 160), document: clean(company.identification, 32) };
  }

  function draft(record, name, document, note) {
    name = clean(name, 160);
    document = clean(document, 32);
    if (!name || /^(?:no (?:disponible|especificado|registrado)|sin (?:nombre|identificaci[oó]n)|-|–)$/i.test(name) ||
        !/^[0-9A-Z .-]{4,32}$/i.test(document) || !/\d/.test(document)) {
      throw Error('Confirma el nombre del titular y su documento según la negociación.');
    }
    const text = [
      'Cliente: ' + name,
      'Documento: ' + document,
      '',
      'El cliente reporta que realizó el pago y solicita el desbloqueo de la plataforma. Se adjunta el comprobante de pago.'
    ];
    const observation = clean(note, 500);
    if (observation) text.push('', 'Observación: ' + observation);
    return { title: 'TC' + record.tc + ' - DESBLOQUEO DE MÓDULOS', description: text.join('\n'), negotiationUrl: record.url };
  }

  async function validateProof(file) {
    if (!file) throw Error('Adjunta el comprobante de pago.');
    if (!file.size || file.size > MAX_BYTES || !Object.hasOwn(signatureTypes, file.type)) {
      throw Error('Usa un PDF o una imagen JPG, PNG o WEBP de hasta 3 MB.');
    }
    if (!signatureTypes[file.type](new Uint8Array(await file.slice(0, 12).arrayBuffer()))) {
      throw Error('El contenido no coincide con el tipo del archivo. Selecciona el comprobante original.');
    }
  }


  function proofFromClipboard(clipboard) {
    const items = Array.from(clipboard?.items || []).filter(item => item.kind === 'file');
    const files = items.length ? items.map(item => item.getAsFile()) : Array.from(clipboard?.files || []);
    if (files.length !== 1 || !files[0]?.type.startsWith('image/')) {
      throw Error('Copia una sola imagen del comprobante, no el enlace. También puedes subir el archivo.');
    }
    return files[0];
  }

  const TC_FORMAT = /^\d{3,10}(?:-[A-Z0-9]{1,5}){0,4}$/;
  const normalizeTc = value => clean(value,32).toUpperCase().replace(/^TC[\s:-]*/,'').replace(/\s+/g,'');
  const panelStyle = `
    color-scheme: light; color:#16352b; background:#f7faf8;
    border:1px solid #8ab09f; border-radius:16px; padding:18px;
    max-width:calc(100vw - 24px); max-height:calc(100vh - 24px);
    box-sizing:border-box; overflow:auto; font:14px system-ui,sans-serif;
  `;
  const theme = `
    :host { font:14px system-ui,sans-serif; color:#16352b; }
    h2,p,pre { margin:0; } h2 { font-size:1.15rem; }
    input,textarea,button { font:inherit; padding:.5rem; box-sizing:border-box; color:#16352b; background:#fff; border:1px solid #789c8c; border-radius:8px; }
    button:not(:disabled) {cursor:pointer;} button:focus-visible,input:focus-visible,textarea:focus-visible {outline:2px solid #195b47;outline-offset:2px;}
    [data-primary] {background:#195b47;color:#fff;border-color:#195b47;font-weight:600;}
    [data-close] {margin-left:auto;} [hidden] {display:none!important;}
    .head,.row {display:flex;gap:.55rem;align-items:center;flex-wrap:wrap;}
  `;
  function prepareDialog(label, parent, onClose) {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = panelStyle;
    dialog.setAttribute('aria-label', label);
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (parent?.isConnected) parent.focus();
      if (onClose) onClose();
    }, {once:true});
    return dialog;
  }

  function sendUnlock(request) {
    return chrome.runtime.sendMessage({type:'ONOFF_BITRIX_UNLOCK_WRITE',request});
  }

  async function writeUnlock({record,deal,proof,contactPhone,attemptId,check=false,qa=false,internal=false}) {
    const companyId=String(deal?.company?.id??'');
    if(!qa&&!/^[1-9][0-9]{0,14}$/.test(companyId)) return {ok:false,saved:false,error:'Falta confirmar la compañía en Bitrix.'};
    const bytes=new Uint8Array(await proof.arrayBuffer());
    let binary='';
    for(let offset=0;offset<bytes.length;offset+=8192) binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
    const customer=qa?{}:{tc:record.tc,dealId:new URL(record.url).pathname.split('/')[4],companyId,name:record.name,document:record.document};
    return sendUnlock({mode:qa?'qa':internal?'qa-deal':'live',...customer,...(qa||internal?{attemptId}:{contactPhone}),proof:{mime:proof.type,base64:btoa(binary)},confirmed:!check,check});
  }

  function mountLauncher(panel, query, createTask=writeUnlock) {
    if (!HOSTS.has(location.origin) || !panel || panel.querySelector('[data-action="create-task"]')) return;
    const open = document.createElement('button');
    open.type = 'button';
    open.dataset.action = 'create-task';
    open.innerHTML = '<span>Crear tarea</span><span class="onoff-chevron">›</span>';
    open.setAttribute('aria-haspopup','dialog');
    const templates = panel.querySelector('[data-action="templates"]');
    if (templates) templates.after(open);
    else panel.insertBefore(open, panel.querySelector('[data-subview]') || null);
    open.addEventListener('click', event => {
      event.preventDefault(); event.stopPropagation();
      if (document.querySelector('dialog.onoff-create-task-open')) return;
      showTaskTypes(open, query, '', createTask, false, ikonoContact());
    });
  }

  function showTaskTypes(open, query, previousTc = '', createTask, internalMode = false, contact = null) {
    const dialog = prepareDialog('Crear tarea', open);
    dialog.classList.add('onoff-create-task-open');
    const surface = document.createElement('div');
    dialog.append(surface);
    const root = surface.attachShadow({mode:'open'});
    root.innerHTML = `
      <style>${theme}
        main {display:grid;gap:.85rem;width:min(29rem,76vw);}
        form,label,ul {display:grid;gap:.5rem;} ul {list-style:none;margin:0;padding:0;}
        .card {display:grid;gap:.25rem;width:100%;text-align:left;padding:.8rem;}
        small,p {line-height:1.5;}
      </style>
      <main>
        <div class="head"><h2>Crear tarea</h2><button type="button" data-close>Cerrar</button></div>
        <p>Elige el tipo de tarea que quieres preparar.</p>
        <button type="button" class="card" data-kind><strong>Desbloqueo de módulos</strong><small>Confirma la TC y crea la tarea con el comprobante.</small></button>
        <button type="button" class="card" data-demo><strong>Prueba sin TC</strong><small>Usa el mismo flujo de guardado, sin cliente ni Cartera.</small></button>
        <button type="button" class="card" data-test-deal><strong>Prueba con TC</strong><small>Solo una negociación interna autorizada. Sin Cartera.</small></button>
        <form hidden>
          <label>Número de TC <input name="tc" maxlength="32" placeholder="Ej. TC5900 o TC6143-C" autocomplete="off" required></label>
          <div class="row"><button type="submit" data-primary>Buscar negociación</button></div>
        </form>
        <p role="status" aria-live="polite"></p>
        <ul></ul>
        <section hidden data-confirm-tc>
          <p data-confirm-details></p>
          <div class="row"><button type="button" data-confirm-yes data-primary>Sí, confirmar TC</button><button type="button" data-confirm-no>Corregir TC</button></div>
        </section>
      </main>`;
    const kind = root.querySelector('[data-kind]');
    const form = root.querySelector('form');
    const field = form.querySelector('input');
    const submit = form.querySelector('button');
    const status = root.querySelector('[role="status"]');
    const list = root.querySelector('ul');
    const confirmation = root.querySelector('[data-confirm-tc]');
    const confirmYes = root.querySelector('[data-confirm-yes]');
    const resetConfirmation = () => {
      confirmation.hidden = true;
      confirmYes.onclick = null;
      root.querySelector('[data-confirm-details]').textContent = '';
    };
    root.querySelector('[data-confirm-no]').onclick = () => { resetConfirmation(); field.focus(); field.select?.(); };
    let revision = 0;
    let internal = internalMode;
    function pickMode(testing) {
      internal=testing;
      revision++;
      list.replaceChildren();
      resetConfirmation();
      submit.disabled=false;
      form.hidden=false;
      if(!field.value&&contact?.candidates.length===1){
        field.value='TC'+contact.candidates[0];
        status.textContent='TC sugerida por el nombre del chat de iKono. Puedes corregirla antes de buscar en Bitrix.';
        field.focus();
        return true;
      }else if(!field.value&&contact?.candidates.length>1){
        status.textContent='Hay varias TC en el nombre del chat: '+contact.candidates.map(tc=>'TC'+tc).join(', ')+'. Ingresa la que corresponda.';
      }else status.textContent=internal?'Usa la TC de una negociación interna autorizada.':'';
      field.focus();
      return false;
    }
    kind.onclick=()=>pickMode(false);
    root.querySelector('[data-test-deal]').onclick=()=>{
      if(pickMode(true))form.dispatchEvent(new Event('submit',{cancelable:true}));
    };
    root.querySelector('[data-demo]').onclick = () => {
      if (!dialog.open) return;
      dialog.close();
      showDraft(open, null, () => showTaskTypes(open, query, '', createTask, false, contact), createTask, true);
    };
    form.addEventListener('input', () => { revision++; list.replaceChildren(); resetConfirmation(); status.textContent=''; submit.disabled=false; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const tc = normalizeTc(field.value);
      const version = ++revision;
      list.replaceChildren();
      resetConfirmation();
      if (!TC_FORMAT.test(tc)) { status.textContent='Escribe una TC válida, incluido el sufijo si aplica.'; return; }
      submit.disabled = true;
      status.textContent = 'Consultando Bitrix…';
      try {
        const result = await query('unlockTc', tc);
        if (version !== revision || !dialog.open) return;
        if(result.refine){status.textContent='Hay más negociaciones. Escribe la TC completa con su sufijo.';return;}
        const matches = [];
        const seen = new Set();
        for (const deal of Array.isArray(result.deals) ? result.deals : []) {
          try {
            const record = fromDeal(deal);
            const esencial=/^2\d{4}$/.test(tc)&&record.tc.startsWith(tc+'-')&&/^\d{1,5}-\d{1,5}$/.test(record.tc.slice(tc.length+1));
            if ((record.tc !== tc && !esencial) || seen.has(record.url)) continue;
            seen.add(record.url); matches.push({deal, record});
          } catch { /* Ignore records that cannot be verified. */ }
        }
        const select = ({deal, record}) => {
          if (!dialog.open || version !== revision) return;
          const name = clean(deal.title, 160) || 'Negociación';
          root.querySelector('[data-confirm-details]').textContent =
            '¿Confirmas TC' + record.tc + ' · ' + name + (record.name ? ' · Titular: ' + record.name : '') + '?';
          confirmation.hidden = false;
          confirmYes.onclick = () => {
            if (version !== revision || !dialog.open) return;
            dialog.close();
            showDraft(open, deal, () => showTaskTypes(open, query, tc, createTask, internal, contact), createTask, false, internal, contact);
          };
          confirmYes.focus();
        };
        if (matches.length === 1) { status.textContent = 'Revisa la TC y el titular antes de seguir.'; select(matches[0]); return; }
        status.textContent = matches.length ? 'Selecciona la negociación correcta.' : 'No encontré una coincidencia exacta. Confirma la TC y su sufijo.';
        for (const {deal,record} of matches) {
          const item = document.createElement('li'), pick = document.createElement('button');
          pick.type='button'; pick.className='card';
          pick.textContent='TC' + record.tc + ' · ' + (clean(deal.title,160) || record.name || 'Negociación');
          pick.onclick=() => select({deal, record});
          item.append(pick); list.append(item);
        }
      } catch (error) {
        if (version === revision && dialog.open) status.textContent=error.message || 'No fue posible consultar Bitrix.';
      } finally { if (version === revision && dialog.open) submit.disabled=false; }
    });
    root.querySelector('[data-close]').onclick=() => dialog.close();
    dialog.addEventListener('close', () => {revision++;}, {once:true});
    document.body.append(dialog); dialog.showModal();
    if (internalMode) pickMode(true);
    if (previousTc) { field.value = 'TC'+previousTc; pickMode(internalMode); }
  }

  function showDraft(open, deal, back, createTask, qa=false, internal=false, contact=null) {
    const record = qa?null:fromDeal(deal);
    const testing = qa||internal;
    const dialog = prepareDialog(qa?'Prueba sin TC':'Desbloqueo de módulos',open);
    dialog.classList.add('onoff-create-task-open');
      const surface = document.createElement('div');
      dialog.append(surface);
      const root = surface.attachShadow({mode:'closed'});
      root.innerHTML = `
        <style>
          ${theme}
          form { display:grid; gap:.75rem; width:min(29rem, 78vw); }
          h2,p,pre { margin:0; }
          label { display:grid;gap:.25rem; }
          input,textarea,button { font:inherit; padding:.4rem; box-sizing:border-box; }
          input:not([type=checkbox]),textarea { width:100%; }
          .row { display:flex; gap:.5rem; flex-wrap:wrap; }
          [data-proof-preview] { display:block; max-width:100%; max-height:220px; width:auto; height:auto; margin-inline:auto; border:1px solid #8ab09f; border-radius:8px; background:#fff; }
          pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#edf5ef; padding:.6rem; }
          [hidden] { display:none; }
        </style>
        <form>
          <h2>Desbloqueo de módulos</h2>
          <p data-case></p>
          <p data-client></p>
          <p data-document></p>
          <p data-gestion hidden></p>
          <label>Subir comprobante de pago <input name="proof" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
          <label>O pega la imagen del comprobante
            <textarea name="pasteProof" rows="2" placeholder="Haz clic aquí y presiona Ctrl+V"></textarea>
          </label>
          <div class="row" data-proof-state hidden>
            <span data-proof-name></span><button type="button" data-clear-proof>Quitar comprobante</button>
          </div>
          <canvas data-proof-preview hidden role="img" aria-label="Vista previa del comprobante"></canvas>
          <p role="status" aria-live="polite" data-status>Adjunta o pega el comprobante para revisar la tarea.</p>
          <pre hidden></pre>
          <section hidden data-direct>
            <button type="button" data-confirm-create data-primary>Confirmar y crear tarea</button>
            <button type="button" data-check-create hidden>Consultar resultado</button>
          </section>
          <div class="row"><button type="button" data-back>Cambiar TC</button><button type="button" data-close>Cerrar</button></div>
        </form>`;
      const form = root.querySelector('form'), output = root.querySelector('pre'), status = root.querySelector('[data-status]');
      const title = root.querySelector('h2');
      const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
      if(testing){
        title.textContent=internal?'Prueba con TC':'Prueba sin TC';
        root.querySelector('[data-confirm-create]').textContent='Confirmar y crear prueba';
        if(qa)root.querySelector('[data-back]').textContent='Volver';
        fields.proof.accept='image/jpeg,image/png,image/webp';
      }
      title.id = 'onoff-unlock-heading';
      dialog.setAttribute('aria-label', title.textContent);
      root.querySelector('[data-case]').textContent = qa?'SAC TiendasOn → Finalizadas Solicitud. Sin cliente ni Cartera. Usa solo una imagen ficticia.':'TC' + record.tc + ' · ' + clean(deal.title, 160) + (internal?' · Finalizadas Solicitud, sin Cartera ni TryAdmin. Usa una imagen ficticia.':'');
      root.querySelector('[data-client]').textContent = qa?'':'Titular: ' + (record.name || 'No disponible');
      root.querySelector('[data-document]').textContent = testing?'':'Documento: ' + (record.document || 'No disponible');
      const gestion = root.querySelector('[data-gestion]');
      gestion.hidden = qa;
      gestion.textContent = internal ? 'Gestión SAC: PRUEBA INTERNA' :
        contact?.phone ? 'Gestión SAC: iKono ' + contact.phone :
        contact ? 'Gestión SAC: iKono (el chat no muestra un celular único)' : 'Abre el chat del contacto en iKono e inicia el flujo allí.';
      let values;
      try {
        values = testing?{title:internal?'TC'+record.tc+' - DESBLOQUEO DE MÓDULOS [PRUEBA INTERNA]':'[PRUEBA INTERNA] Desbloqueo de módulos',description:'Comprobante ficticio. No requiere gestión.'}:draft(record, record.name, record.document, '');
      }
      catch {
        status.textContent = 'Bitrix no devolvió todos los datos del titular. Revisa la negociación antes de continuar.';
        fields.proof.disabled = true;
        fields.pasteProof.disabled = true;

      }
      let revision = 0;
      let selectedProof = null;
      let submitting = false;
      let outcomeUncertain = false;
      let attemptId;
      let directReady = false;
      const direct = root.querySelector('[data-direct]');
      const create = root.querySelector('[data-confirm-create]');
      create.disabled=true;
      if(qa)direct.hidden=false;
      const goBack = root.querySelector('[data-back]');
      const close = root.querySelector('[data-close]');
      const check = root.querySelector('[data-check-create]');
      const clear = root.querySelector('[data-clear-proof]');
      const send = async (checking) => {
        if (!dialog.open || !directReady || !selectedProof || submitting || (!checking && outcomeUncertain)) return;
        if (!testing && !checking) {
          const current = ikonoContact();
          if (!contact || current?.room !== contact.room || current.title !== contact.title || current.phone !== contact.phone) {
            status.textContent = 'No se pudo confirmar el mismo contacto. Abre su chat en iKono e inicia de nuevo.';
            return;
          }
        }
        submitting = true;
        for (const el of [create,check,fields.proof,fields.pasteProof,goBack,close,clear]) el.disabled = true;
        status.textContent = checking ? 'Consultando el radicado en Bitrix…' : 'Creando la tarea en Bitrix…';
        try {
          if(testing&&!attemptId)attemptId=crypto.randomUUID();
          const result = await createTask({record,deal,draft:values,proof:selectedProof,check:checking,qa,internal,...(testing?{attemptId}:{contactPhone:contact?.phone})});
          const id=confirmedTaskId(result,testing?'Finalizadas Solicitud':'Escalado Cartera');
          if (!id) {
            outcomeUncertain = outcomeUncertain || result?.saved !== false;
            status.textContent = result?.error || 'Bitrix no confirmó el resultado. Consulta antes de repetir.';
          } else {
            dialog.close();
            showTaskResult(id);
          }
        } catch {
          outcomeUncertain = true;
          status.textContent = 'No pude confirmar el resultado. Usa Consultar resultado para no crear un duplicado.';
        } finally {
          submitting = false;
          check.hidden = !outcomeUncertain;
          check.disabled = false;
          for (const el of [fields.proof,fields.pasteProof,goBack,clear,create]) el.disabled = outcomeUncertain;
          close.disabled=false;
        }
      };
      create.onclick=()=>send(false);
      check.onclick=()=>send(true);
      dialog.addEventListener('cancel', event => { if (submitting) event.preventDefault(); });
      const proofState = root.querySelector('[data-proof-state]');
      const proofName = root.querySelector('[data-proof-name]');
      const preview = root.querySelector('[data-proof-preview]');
      const clearPreview = () => {
        preview.hidden = true;
        preview.width = 0;
        preview.height = 0;
      };
      async function showProofPreview(file, current) {
        if (!file.type.startsWith('image/')) return;
        let bitmap;
        try {
          bitmap = await createImageBitmap(file);
          if (current !== revision || !dialog.open) return;
          const scale = Math.min(1, 440 / bitmap.width, 220 / bitmap.height);
          preview.width = Math.max(1, Math.round(bitmap.width * scale));
          preview.height = Math.max(1, Math.round(bitmap.height * scale));
          const context = preview.getContext('2d');
          if (!context) throw Error('No se pudo mostrar la imagen.');
          context.drawImage(bitmap, 0, 0, preview.width, preview.height);
          preview.hidden = false;
        } catch {
          if (current === revision && dialog.open) clearPreview();
          throw Error('No se pudo leer la imagen del comprobante. Intenta pegarla otra vez o subir el archivo original.');
        } finally {
          bitmap?.close();
        }
      }
      const resetDraft = () => {
        directReady = false;
        direct.hidden = !qa;
        create.disabled=true;

        output.hidden = true;
        output.textContent = '';
      };
      const setProof = async (file, source) => {
        const current = ++revision;
        resetDraft();
        clearPreview();
        selectedProof = null;
        proofState.hidden = true;
        proofName.textContent = '';
        if (!file) {
          status.textContent = 'Selecciona un archivo o pega la imagen del comprobante.';
          return;
        }
        status.textContent = 'Validando comprobante…';
        try {
          await validateProof(file);
          if(testing&&!file.type.startsWith('image/'))throw Error('Para la prueba adjunta una imagen ficticia en PNG, JPG o WEBP.');
          if (current !== revision || !dialog.open) return;
          await showProofPreview(file, current);
          if (current !== revision || !dialog.open) return;
          selectedProof = file;
          proofName.textContent = source === 'clipboard' ? 'Imagen pegada' : 'Archivo: ' + clean(file.name, 120);
          proofState.hidden = false;
          status.textContent = 'Revisa los datos y confirma la creación en Bitrix.';
          output.textContent = values.title + '\n\n' + values.description;
          output.hidden = false;
          directReady = true;
          create.disabled=false;
          direct.hidden = !directReady;
        } catch (error) {
          if (current === revision && dialog.open) {
            fields.proof.value = '';
            status.textContent = error.message;
          }
        }
      };
      fields.proof.addEventListener('change', () => setProof(fields.proof.files[0], 'file'));
      fields.pasteProof.addEventListener('input', () => { fields.pasteProof.value = ''; });
      fields.pasteProof.addEventListener('paste', event => {
        event.preventDefault();
        if (!values) return;
        fields.proof.value = '';
        try {
          return setProof(proofFromClipboard(event.clipboardData), 'clipboard');
        } catch (error) {
          setProof(null);
          status.textContent = error.message;
        }
      });
      root.querySelector('[data-clear-proof]').onclick = () => {
        fields.proof.value = '';
        return setProof(null);
      };
      form.addEventListener('submit', event=>event.preventDefault());
      root.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      root.querySelector('[data-back]').onclick = () => { dialog.close(); back(); };
      dialog.addEventListener('close', () => { revision++; selectedProof = null; fields.proof.value = ''; clearPreview(); }, {once:true});
      document.body.append(dialog);
      dialog.showModal();
  }

  function confirmedTaskId(result,stage='Escalado Cartera') {
    const id = String(result?.taskId ?? '');
    return result?.ok === true && result?.attachmentVerified === true && result?.crmVerified === true && result?.stage===stage &&
      /^[1-9][0-9]{0,14}$/.test(id) ? id : null;
  }
  function showTaskResult(id) {
    if (!/^[1-9][0-9]{0,14}$/.test(id)) return;
    const panel = document.createElement('section');
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:calc(100vw - 32px);';
    const root = panel.attachShadow({mode:'closed'});
    root.innerHTML = `<style>${theme} article {display:grid;gap:.65rem;background:#fff;border:1px solid #8ab09f;border-radius:12px;padding:1rem;box-shadow:0 4px 20px #0002} article a {color:#195b47;font-weight:600}</style>
      <article aria-label="Tarea creada"><div class="head"><h2>Tarea creada</h2><button type="button" aria-label="Cerrar resultado">×</button></div>
      <div class="row"><a target="_blank" rel="noopener noreferrer"></a><button type="button" data-copy-link>Copiar enlace</button></div>
      <input type="url" aria-label="Enlace de la tarea" readonly hidden><p role="status" aria-live="polite"></p></article>`;
    const link = root.querySelector('a');
    link.href = PORTAL + GROUP_TASK_PATH + 'task/view/' + id + '/';
    link.textContent = 'Abrir tarea #' + id + ' en Bitrix';
    root.querySelector('button').onclick = () => panel.remove();
    root.querySelector('[data-copy-link]').onclick = async () => {
      const status=root.querySelector('p');
      try{await navigator.clipboard.writeText(link.href);status.textContent='Enlace copiado.';}
      catch{const field=root.querySelector('input');field.hidden=false;field.value=link.href;field.focus();field.select();status.textContent='Presiona Ctrl+C para copiar el enlace.';}
    };
    document.body.append(panel);
    link.focus();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { fromDeal, draft, validateProof, proofFromClipboard, confirmedTaskId, contactTcs };
  else { globalThis.onoffUnlockPreview = { mountLauncher }; }
})();
