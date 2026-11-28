(() => {
  'use strict';
  const PORTAL = 'https://onoff.bitrix24.es';
  const HOSTS = new Set([PORTAL, 'https://onoff.a.ikono.im', 'https://onoff.s.ikono.im']);
  const QA_PATH = '/workgroups/group/53/tasks/';
  const QA_HASH = '#onoff-prueba-adjunto';
  const QA_TITLE = '[PRUEBA INTERNA] Carga de imagen';
  const QA_DESCRIPTION = 'Prueba técnica con imagen ficticia. No acredita un pago y no requiere gestión. No vincular CRM. Dejar en Finalizadas Solicitud.';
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

  function mountLauncher(panel, query, createTask) {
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
      showTaskTypes(open, query, '', createTask);
    });
  }

  function showTaskTypes(open, query, previousTc = '', createTask) {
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
        <button type="button" class="card" data-demo><strong>Prueba sin TC</strong><small>Usa una imagen ficticia. Prepara una prueba sin cliente ni Cartera. No guarda automáticamente.</small></button>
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
    kind.onclick = () => { form.hidden=false; field.focus(); };
    root.querySelector('[data-demo]').onclick = () => {
      if (!dialog.open) return;
      dialog.close();
      showQaRun(open, () => showTaskTypes(open, query, '', createTask));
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
        const select = ({deal, record}) => {
          if (!dialog.open || version !== revision) return;
          const name = clean(deal.title, 160) || 'Negociación';
          root.querySelector('[data-confirm-details]').textContent =
            '¿Confirmas TC' + record.tc + ' · ' + name + (record.name ? ' · Titular: ' + record.name : '') + '?';
          confirmation.hidden = false;
          confirmYes.onclick = () => {
            if (version !== revision || !dialog.open) return;
            dialog.close();
            showDraft(open, deal, () => showTaskTypes(open, query, tc, createTask), false, createTask);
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
    if (previousTc) { field.value = 'TC'+previousTc; kind.onclick(); }
  }

  function showDraft(open, deal, back, isDemo = false, createTask) {
    const record = isDemo ? null : fromDeal(deal);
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
          [data-proof-preview] { display:block; max-width:100%; max-height:220px; width:auto; height:auto; margin-inline:auto; border:1px solid #8ab09f; border-radius:8px; background:#fff; }
          pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#edf5ef; padding:.6rem; }
          [hidden] { display:none; }
        </style>
        <form>
          <h2>Desbloqueo de módulos</h2>
          <p data-case></p>
          <p data-client></p>
          <p data-document></p>
          <label>Subir comprobante de pago <input name="proof" type="file" accept="application/pdf,image/jpeg,image/png,image/webp"></label>
          <label>O pega la imagen del comprobante
            <textarea name="pasteProof" rows="2" placeholder="Haz clic aquí y presiona Ctrl+V"></textarea>
          </label>
          <div class="row" data-proof-state hidden>
            <span data-proof-name></span><button type="button" data-clear-proof>Quitar comprobante</button>
          </div>
          <canvas data-proof-preview hidden role="img" aria-label="Vista previa del comprobante"></canvas>
          <p role="status" aria-live="polite" data-status>Valida el comprobante y continúa en la negociación de Bitrix.</p>
          <pre hidden></pre>
          <section hidden data-qa-actions>
            <p>Descarga la imagen ficticia, abre el formulario, adjúntala en <strong>Archivos</strong> y pulsa <strong>Crear</strong> una sola vez. Deja la tarea en <strong>Finalizadas Solicitud</strong>.</p>
            <div class="row"><button type="button" data-qa-download>Descargar imagen de prueba</button><a data-qa-open target="_blank" rel="noopener noreferrer">Preparar prueba en Bitrix</a></div>
          </section>
          <section hidden data-direct>
            <button type="button" data-confirm-create data-primary>Confirmar y crear tarea</button>
          </section>
          <section hidden data-handoff aria-label="Continuar en Bitrix">
            <p>En la negociación, crea una tarea, pega el título y la descripción, adjunta el comprobante y guarda. Si copiaste la imagen, pégala en Bitrix antes de usar los botones que copian texto, o vuelve a copiar la imagen.</p>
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
      root.querySelector('[data-case]').textContent = isDemo ? 'Prueba de adjunto · Sin TC, sin cliente y sin Cartera' : 'TC' + record.tc + ' · ' + clean(deal.title, 160);
      root.querySelector('[data-client]').hidden = isDemo;
      root.querySelector('[data-client]').textContent = isDemo ? '' : 'Titular: ' + (record.name || 'No disponible');
      root.querySelector('[data-document]').hidden = isDemo;
      root.querySelector('[data-document]').textContent = isDemo ? '' : 'Documento: ' + (record.document || 'No disponible');
      let values;
      try {
        values = isDemo ? {title:QA_TITLE, description:QA_DESCRIPTION} : draft(record, record.name, record.document, '');
      }
      catch {
        status.textContent = 'Bitrix no devolvió todos los datos del titular. Revisa la negociación antes de continuar.';
        fields.proof.disabled = true;
        fields.pasteProof.disabled = true;
        root.querySelector('[type="submit"]').disabled = true;
      }
      const handoff = root.querySelector('[data-handoff]');
      const qaActions = root.querySelector('[data-qa-actions]');
      if (isDemo) {
        root.querySelector('[data-qa-open]').href = PORTAL + QA_PATH + QA_HASH;
        root.querySelector('[data-qa-download]').onclick = () => {
          if (!dialog.open || !selectedProof || qaActions.hidden) return;
          const url = URL.createObjectURL(selectedProof);
          const a = document.createElement('a');
          const extension = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[selectedProof.type];
          a.href = url;
          a.download = 'ONOFF-PRUEBA-SIN-VALOR.' + extension;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        };
      }
      if (isDemo) {
        handoff.remove();
        status.textContent = 'Modo de prueba: usa solamente una imagen ficticia. Preparar el formulario no guarda una tarea.';
        root.querySelector('[data-back]').textContent = 'Volver';
        root.querySelector('[data-primary]').textContent = 'Validar imagen de prueba';
      } else root.querySelector('[data-open-bitrix]').href = record.url;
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
      if (!isDemo) {
        root.querySelector('[data-copy-title]').onclick = () => copy('title');
        root.querySelector('[data-copy-description]').onclick = () => copy('description');
      }
      let selectedProof = null;
      let submitting = false;
      let outcomeUncertain = false;
      let directReady = false;
      const direct = root.querySelector('[data-direct]');
      const create = root.querySelector('[data-confirm-create]');
      const goBack = root.querySelector('[data-back]');
      const close = root.querySelector('[data-close]');
      const submit = root.querySelector('[type="submit"]');
      const clear = root.querySelector('[data-clear-proof]');
      create.onclick = async () => {
        if (isDemo || !dialog.open || !directReady || !selectedProof || submitting || outcomeUncertain || typeof createTask !== 'function') return;
        submitting = true;
        for (const el of [create, fields.proof, fields.pasteProof, goBack, close, submit, clear]) el.disabled = true;
        status.textContent = 'Creando la tarea en Bitrix…';
        try {
          const result = await createTask({ record, draft: values, proof: selectedProof });
          const id = confirmedTaskId(result);
          if (!id) {
            const problem = Error('Bitrix no confirmó la tarea y el adjunto. Revisa el resultado antes de volver a crearla.');
            problem.code = result?.saved === false ? 'NOT_SAVED' : 'UNCONFIRMED';
            throw problem;
          }
          dialog.close();
          showTaskResult(id);
        } catch (error) {
          outcomeUncertain = error?.code !== 'NOT_SAVED';
          status.textContent = outcomeUncertain
            ? 'No pude confirmar el resultado. Revisa Bitrix antes de crear otra tarea.'
            : 'No se creó la tarea. Revisa el borrador y vuelve a intentar.';
        } finally {
          submitting = false;
          for (const el of [fields.proof, fields.pasteProof, goBack, close, submit, clear]) el.disabled = false;
          create.disabled = outcomeUncertain;
        }
      };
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
        direct.hidden = true;
        handoff.hidden = true;
        qaActions.hidden = true;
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
          if (isDemo && !file.type.startsWith('image/')) throw Error('Usa una imagen ficticia para esta prueba.');
          if (current !== revision || !dialog.open) return;
          await showProofPreview(file, current);
          if (current !== revision || !dialog.open) return;
          selectedProof = file;
          proofName.textContent = source === 'clipboard' ? 'Imagen pegada' : 'Archivo: ' + clean(file.name, 120);
          proofState.hidden = false;
          status.textContent = 'Comprobante listo. Puedes validar el borrador.';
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
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        resetDraft();
        if (!values) return;
        if (!selectedProof) {
          status.textContent = 'Selecciona o pega un comprobante válido antes de continuar.';
          return;
        }
        output.textContent = values.title + '\n\n' + values.description;
        output.hidden = false;
        const canCreate = !isDemo && typeof createTask === 'function';
        directReady = canCreate;
        direct.hidden = !canCreate;
        handoff.hidden = isDemo || canCreate;
        qaActions.hidden = !isDemo;
        status.textContent = isDemo ? 'Imagen validada. Aún no se creó ninguna tarea en Bitrix.' : canCreate
          ? 'Revisa el borrador y confirma para crear la tarea.'
          : 'Borrador validado. La creación directa todavía no está habilitada. Continúa en Bitrix.';
      });
      root.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      root.querySelector('[data-back]').onclick = () => { dialog.close(); back(); };
      dialog.addEventListener('close', () => { revision++; selectedProof = null; fields.proof.value = ''; clearPreview(); }, {once:true});
      document.body.append(dialog);
      dialog.showModal();
  }

  function showQaRun(open, back) {
    const dialog = prepareDialog('Prueba sin TC',open);
    dialog.classList.add('onoff-create-task-open');
    const surface=document.createElement('div');
    dialog.append(surface);
    const root=surface.attachShadow({mode:'closed'});
    root.innerHTML = `<style>${theme} section{display:grid;gap:.85rem;width:min(26rem,76vw)}</style>
      <section><div class="head"><h2>Prueba sin TC</h2><button type="button" data-close aria-label="Cerrar">×</button></div>
      <p>Creará una tarea con una imagen ficticia, sin cliente ni TC, en <strong>SAC TiendasOn → Finalizadas Solicitud</strong>. No pasa por Cartera.</p>
      <p role="status" aria-live="polite"></p>
      <div class="row"><button type="button" data-create data-primary>Confirmar y crear prueba</button><button type="button" data-check>Consultar resultado</button><button type="button" data-back>Volver</button></div></section>`;
    const create=root.querySelector('[data-create]'), check=root.querySelector('[data-check]'), close=root.querySelector('[data-close]'), goBack=root.querySelector('[data-back]'), status=root.querySelector('[role="status"]');
    let pending=false;
    const run=async type=>{
      if (!dialog.open || pending) return;
      pending=true;
      for (const el of [create,check,close,goBack]) el.disabled=true;
      status.textContent=type==='ONOFF_BITRIX_QA_CREATE'?'Preparando el adjunto y la tarea en Bitrix…':'Consultando el radicado de la prueba…';
      try {
        const result=await chrome.runtime.sendMessage({type});
        const id=String(result?.taskId??'');
        if(result?.ok===true && result.attachmentVerified===true && result.stage==='Finalizadas Solicitud' && /^[1-9][0-9]{0,14}$/.test(id)) {
          dialog.close();
          showTaskResult(id);
        } else status.textContent=result?.error||'Bitrix no confirmó la prueba.';
      } catch { status.textContent='No se confirmó el resultado. Consulta el radicado antes de reintentar.'; }
      finally { pending=false;for(const el of [create,check,close,goBack])el.disabled=false; }
    };
    create.onclick=()=>run('ONOFF_BITRIX_QA_CREATE');
    check.onclick=()=>run('ONOFF_BITRIX_QA_CHECK');
    close.onclick=()=>dialog.close();
    goBack.onclick=()=>{dialog.close();back();};
    dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();});
    document.body.append(dialog);dialog.showModal();
  }

  function confirmedTaskId(result) {
    const id = String(result?.taskId ?? '');
    return result?.ok === true && result?.attachmentVerified === true && result?.crmVerified === true &&
      /^[1-9][0-9]{0,14}$/.test(id) ? id : null;
  }
  function showTaskResult(id) {
    if (!/^[1-9][0-9]{0,14}$/.test(id)) return;
    const panel = document.createElement('section');
    panel.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:calc(100vw - 32px);';
    const root = panel.attachShadow({mode:'closed'});
    root.innerHTML = `<style>${theme} article {display:grid;gap:.65rem;background:#fff;border:1px solid #8ab09f;border-radius:12px;padding:1rem;box-shadow:0 4px 20px #0002} article a {color:#195b47;font-weight:600}</style>
      <article aria-label="Tarea creada"><div class="head"><h2>Tarea creada</h2><button type="button" aria-label="Cerrar resultado">×</button></div>
      <a target="_blank" rel="noopener noreferrer"></a></article>`;
    const link = root.querySelector('a');
    link.href = PORTAL + QA_PATH + 'task/view/' + id + '/';
    link.textContent = 'Abrir tarea #' + id + ' en Bitrix';
    root.querySelector('button').onclick = () => panel.remove();
    document.body.append(panel);
    link.focus();
  }

  function mountQaInBitrix() {
    if (location.origin !== PORTAL || location.pathname !== QA_PATH || location.hash !== QA_HASH ||
        document.querySelector('[data-onoff-qa-native]')) return;
    const panel = document.createElement('section');
    panel.dataset.onoffQaNative = 'true';
    panel.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:12000;padding:12px;max-width:350px;background:#f7faf8;color:#16352b;border:1px solid #8ab09f;border-radius:8px;font:14px system-ui';
    panel.innerHTML = '<button type="button">Abrir borrador de prueba</button><p role="status">SAC TiendasOn · Sin TC, sin CRM y sin Cartera. No se guardará automáticamente.</p>';
    const button = panel.querySelector('button'), status = panel.querySelector('p');
    const stillQa = () => location.origin === PORTAL && location.pathname === QA_PATH && location.hash === QA_HASH;
    button.onclick = async () => {
      if (!stillQa() || button.disabled) return;
      button.disabled = true;
      try {
        const one = (root, selector) => {
          const visible = [...root.querySelectorAll(selector)].filter(e => e.getClientRects().length);
          return visible.length === 1 ? visible[0] : null;
        };
        if ([...document.querySelectorAll('[role="dialog"]')].some(el => el.getClientRects().length)) throw Error('Cierra el formulario abierto antes de iniciar otra prueba.');
        const start = one(document, '#tasks-buttonAdd');
        const create = start && [...start.querySelectorAll('button,[role="button"]')].filter(e => e.textContent.trim() === 'Crear' && e.getClientRects().length);
        if (create?.length !== 1) throw Error('No se encontró el botón Crear de SAC. Abre la tarea manualmente.');
        create[0].click();
        let form;
        for (let n = 0; n < 30 && stillQa(); n++) {
          form = one(document, '[role="dialog"][aria-label="Detalles de la tarea"]');
          if (form) break;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!form || !stillQa()) throw Error('No se pudo identificar el formulario nuevo. No se guardó nada.');
        if (!one(form,'[aria-label^="Proyecto:"][aria-label$="SAC TiendasOn"]')) throw Error('No se confirmó el proyecto SAC TiendasOn. No se rellenó el formulario.');
        const title = one(form,'textarea[aria-label="Nombre de la tarea"]');
        const description = one(form,'[contenteditable="true"][aria-label="Texto del mensaje"]');
        if (!title || !description || title.value.trim() || description.textContent.trim()) throw Error('El formulario no está vacío o cambió. No se sobrescribió nada.');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(title, QA_TITLE);
        title.dispatchEvent(new Event('input',{bubbles:true}));
        description.focus();
        document.execCommand('insertText', false, QA_DESCRIPTION);
        if (title.value !== QA_TITLE || !description.textContent.includes(QA_DESCRIPTION)) throw Error('No se completaron los campos. Revisa el borrador antes de guardar.');
        status.textContent = 'Borrador listo. Adjunta la imagen ficticia en Archivos, guarda una sola vez y mueve la tarea a Finalizadas Solicitud.';
      } catch (error) { status.textContent = error.message; }
      finally { button.disabled = false; }
    };
    document.body.append(panel);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { fromDeal, draft, validateProof, proofFromClipboard, confirmedTaskId };
  else { globalThis.onoffUnlockPreview = { mountLauncher }; mountQaInBitrix(); }
})();
