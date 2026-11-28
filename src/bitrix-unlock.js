(() => {
  'use strict';
  const PORTAL = 'https://onoff.bitrix24.es';
  const HOSTS = new Set([PORTAL, 'https://onoff.a.ikono.im', 'https://onoff.s.ikono.im']);
  const MAX_BYTES = 8 * 1024 * 1024;
  const signatureTypes = {
    'application/pdf': b => [37, 80, 68, 70, 45].every((x, i) => b[i] === x),
    'image/jpeg': b => b[0] === 255 && b[1] === 216 && b[2] === 255,
    'image/png': b => [137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => b[i] === x),
    'image/webp': b => [82, 73, 70, 70].every((x, i) => b[i] === x) && [87, 69, 66, 80].every((x, i) => b[i + 8] === x)
  };

  const clean = (value, max) => String(value ?? '').trim().replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);

  function fromDeal(deal) {
    const tc = clean(deal?.tc, 32).toUpperCase().replace(/^TC\s*/, '').replace(/\s+/g, '');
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
      throw Error('Usa un PDF o una imagen JPG, PNG o WEBP de hasta 8 MB.');
    }
    if (!signatureTypes[file.type](new Uint8Array(await file.slice(0, 12).arrayBuffer()))) {
      throw Error('El contenido no coincide con el tipo del archivo. Selecciona el comprobante original.');
    }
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

  function mountLauncher(panel, query) {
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
      showTaskTypes(open, query);
    });
  }

  function showTaskTypes(open, query, previousTc = '') {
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
        <button type="button" class="card" data-kind><strong>Desbloqueo de módulos</strong><small>Busca la negociación y prepara el borrador con un comprobante.</small></button>
        <form hidden>
          <label>Número de TC <input name="tc" maxlength="32" placeholder="Ej. TC5900 o TC6143-C" autocomplete="off" required></label>
          <div class="row"><button type="submit" data-primary>Buscar negociación</button></div>
        </form>
        <p role="status" aria-live="polite"></p>
        <ul></ul>
      </main>`;
    const kind = root.querySelector('[data-kind]');
    const form = root.querySelector('form');
    const field = form.querySelector('input');
    const submit = form.querySelector('button');
    const status = root.querySelector('[role="status"]');
    const list = root.querySelector('ul');
    let revision = 0;
    kind.onclick = () => { form.hidden=false; field.focus(); };
    form.addEventListener('input', () => { revision++; list.replaceChildren(); status.textContent=''; submit.disabled=false; });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const tc = normalizeTc(field.value);
      const version = ++revision;
      list.replaceChildren();
      if (!TC_FORMAT.test(tc)) { status.textContent='Escribe una TC válida, incluido el sufijo si aplica.'; return; }
      submit.disabled = true;
      status.textContent = 'Consultando Bitrix…';
      try {
        const result = await query('tc', tc);
        if (version !== revision || !dialog.open) return;
        const matches = [];
        const seen = new Set();
        for (const deal of Array.isArray(result.deals) ? result.deals : []) {
          try {
            const record = fromDeal(deal);
            if (record.tc !== tc || seen.has(record.url)) continue;
            seen.add(record.url); matches.push({deal, record});
          } catch { /* Ignore records that cannot be verified. */ }
        }
        const select = deal => { if (!dialog.open) return; dialog.close(); showDraft(open, deal, () => showTaskTypes(open, query, tc)); };
        if (matches.length === 1) { select(matches[0].deal); return; }
        status.textContent = matches.length ? 'Selecciona la negociación correcta.' : 'No encontré una coincidencia exacta. Confirma la TC y su sufijo.';
        for (const {deal,record} of matches) {
          const item = document.createElement('li'), pick = document.createElement('button');
          pick.type='button'; pick.className='card';
          pick.textContent='TC' + record.tc + ' · ' + (clean(deal.title,160) || record.name || 'Negociación');
          pick.onclick=() => select(deal);
          item.append(pick); list.append(item);
        }
      } catch (error) {
        if (version === revision && dialog.open) status.textContent=error.message || 'No fue posible consultar Bitrix.';
      } finally { if (version === revision && dialog.open) submit.disabled=false; }
    });
    root.querySelector('[data-close]').onclick=() => dialog.close();
    dialog.addEventListener('close', () => {revision++;}, {once:true});
    document.body.append(dialog); dialog.showModal();
    if (previousTc) { field.value = 'TC'+previousTc; kind.onclick(); }
  }

  function showDraft(open, deal, back) {
    const record = fromDeal(deal);
    const dialog = prepareDialog('Desbloqueo de módulos',open);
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
          pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#edf5ef; padding:.6rem; }
          [hidden] { display:none; }
        </style>
        <form>
          <h2>Desbloqueo de módulos</h2>
          <p data-case></p>
          <p data-client></p>
          <p data-document></p>
          <label>Comprobante de pago <input name="proof" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required></label>
          <p role="status" aria-live="polite" data-status>Valida el comprobante y continúa en la negociación de Bitrix.</p>
          <pre hidden></pre>
          <section hidden data-handoff aria-label="Continuar en Bitrix">
            <p>En la negociación, crea una tarea, pega el título y la descripción, adjunta el comprobante desde tu equipo y guarda.</p>
            <div class="row" style="margin-top:.5rem">
              <button type="button" data-copy-title>Copiar título</button>
              <button type="button" data-copy-description>Copiar descripción</button>
              <a data-open-bitrix target="_blank" rel="noopener noreferrer">Abrir negociación en Bitrix</a>
            </div>
          </section>
          <div class="row"><button type="submit" data-primary>Validar borrador</button><button type="button" data-back>Cambiar TC</button><button type="button" data-close>Cerrar</button></div>
        </form>`;
      const form = root.querySelector('form'), output = root.querySelector('pre'), status = root.querySelector('[data-status]');
      const title = root.querySelector('h2');
      const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
      title.id = 'onoff-unlock-heading';
      dialog.setAttribute('aria-label', title.textContent);
      root.querySelector('[data-case]').textContent = 'TC' + record.tc + ' · ' + clean(deal.title, 160);
      root.querySelector('[data-client]').textContent = 'Titular: ' + (record.name || 'No disponible');
      root.querySelector('[data-document]').textContent = 'Documento: ' + (record.document || 'No disponible');
      let values;
      try { values = draft(record, record.name, record.document, ''); }
      catch {
        status.textContent = 'Bitrix no devolvió todos los datos del titular. Revisa la negociación antes de continuar.';
        fields.proof.disabled = true;
        root.querySelector('[type="submit"]').disabled = true;
      }
      const handoff = root.querySelector('[data-handoff]');
      root.querySelector('[data-open-bitrix]').href = record.url;
      let revision = 0;
      const copy = async key => {
        const current = revision;
        if (!values || handoff.hidden || !dialog.open) return;
        try {
          await navigator.clipboard.writeText(values[key]);
          if (current === revision && dialog.open) status.textContent = key === 'title' ? 'Título copiado.' : 'Descripción copiada.';
        } catch {
          if (current === revision && dialog.open) status.textContent = 'No se pudo copiar automáticamente. Puedes seleccionar el texto del borrador y copiarlo.';
        }
      };
      root.querySelector('[data-copy-title]').onclick = () => copy('title');
      root.querySelector('[data-copy-description]').onclick = () => copy('description');
      form.addEventListener('input', () => { revision++; handoff.hidden = true; output.hidden = true; output.textContent = ''; status.textContent = 'Valida el comprobante y continúa en la negociación de Bitrix.'; });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const current = ++revision;
        handoff.hidden = true;
        output.hidden = true;
        output.textContent = '';
        try {
          if (!values) return;
          await validateProof(fields.proof.files[0]);
          if (current !== revision || !dialog.open) return;
          output.textContent = values.title + '\n\n' + values.description;
          output.hidden = false;
          handoff.hidden = false;
          status.textContent = 'Borrador validado. El comprobante solo se sube cuando lo adjuntas en Bitrix.';
        } catch (error) {
          if (current === revision && dialog.open) status.textContent = error.message;
        }
      });
      root.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      root.querySelector('[data-back]').onclick = () => { dialog.close(); back(); };
      dialog.addEventListener('close', () => { revision++; }, {once:true});
      document.body.append(dialog);
      dialog.showModal();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { fromDeal, draft, validateProof };
  else globalThis.onoffUnlockPreview = { mountLauncher };
})();
