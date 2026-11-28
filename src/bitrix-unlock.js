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

  function mount(container, deal) {
    if (!HOSTS.has(location.origin)) return;
    let record;
    try { record = fromDeal(deal); } catch { return; }
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'onoff-bitrix-link';
    open.textContent = 'Desbloqueo de módulos';
    container.append(open);
    open.addEventListener('click', () => {
      const dialog = document.createElement('dialog');
      const surface = document.createElement('div');
      dialog.append(surface);
      const root = surface.attachShadow({mode:'closed'});
      root.innerHTML = `
        <style>
          :host { font: 14px system-ui,sans-serif; color:#16352b; }
          form { display:grid; gap:.75rem; width:min(29rem, 78vw); }
          h2,p,pre { margin:0; }
          label { display:grid;gap:.25rem; }
          input,textarea,button { font:inherit; padding:.4rem; box-sizing:border-box; }
          input:not([type=checkbox]),textarea { width:100%; }
          .row { display:flex; gap:.5rem; flex-wrap:wrap; }
          .confirm { display:flex;align-items:center; }
          pre { white-space:pre-wrap; overflow-wrap:anywhere; background:#edf5ef; padding:.6rem; }
          [hidden] { display:none; }
        </style>
        <form>
          <h2>Desbloqueo de módulos</h2>
          <p data-case></p>
          <label>Nombre del titular <input name="client" maxlength="160" required autocomplete="off"></label>
          <label>Documento (CC o NIT) <input name="doc" maxlength="32" required autocomplete="off"></label>
          <label>Observación (opcional) <textarea name="note" rows="2" maxlength="500"></textarea></label>
          <label>Comprobante de pago <input name="proof" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" required></label>
          <label class="confirm"><input name="confirm" type="checkbox" required> Confirmo los datos de la negociación seleccionada.</label>
          <p role="status" aria-live="polite" data-status>Vista de prueba: no se envía el comprobante ni se crea una tarea en Bitrix.</p>
          <pre hidden></pre>
          <div class="row"><button type="submit">Validar borrador</button><button type="button" data-close>Cerrar</button></div>
        </form>`;
      const form = root.querySelector('form'), output = root.querySelector('pre'), status = root.querySelector('[data-status]');
      const title = root.querySelector('h2');
      const fields = Object.fromEntries([...form.querySelectorAll("[name]")].map(el => [el.getAttribute("name"), el]));
      title.id = 'onoff-unlock-heading';
      dialog.setAttribute('aria-label', title.textContent);
      root.querySelector('[data-case]').textContent = 'TC' + record.tc + ' · ' + clean(deal.title, 160);
      fields.client.value = record.name;
      fields.doc.value = record.document;
      let revision = 0;
      form.addEventListener('input', () => { revision++; output.hidden = true; output.textContent = ''; });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const current = ++revision;
        output.hidden = true;
        output.textContent = '';
        try {
          if (!fields.confirm.checked) throw Error('Confirma la negociación.');
          const values = draft(record, fields.client.value, fields.doc.value, fields.note.value);
          await validateProof(fields.proof.files[0]);
          if (current !== revision || !dialog.open) return;
          output.textContent = values.title + '\n\n' + values.description;
          output.hidden = false;
          status.textContent = 'Borrador validado. Esta versión de prueba no crea tareas.';
        } catch (error) {
          if (current === revision && dialog.open) status.textContent = error.message;
        }
      });
      root.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => { revision++; dialog.remove(); open.focus(); }, {once:true});
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { fromDeal, draft, validateProof };
  else globalThis.onoffUnlockPreview = { mount };
})();
