(() => {
  'use strict';
  const MAX_SECONDS = 90;
  const MAX_BYTES = 2.5 * 1024 * 1024;
  const EDITOR = '.mx_MessageComposer textarea, .mx_MessageComposer [contenteditable="true"], .mx_BasicMessageComposer textarea, .mx_BasicMessageComposer [contenteditable="true"], .mx_BasicMessageComposer_input[contenteditable="true"]';
  let active = null;

  document.addEventListener('click', event => {
    if (!event.target.closest?.('button[data-action="dictate"]')) return;
    event.preventDefault();
    if (active) return;
    const candidates = [...document.querySelectorAll(EDITOR)].filter(el =>
      el.getClientRects().length && getComputedStyle(el).visibility === 'visible' && !el.disabled && !el.readOnly && el.getAttribute('aria-disabled') !== 'true');
    const roots = candidates.filter(el => !candidates.some(other => other !== el && other.contains(el)));
    const editor = roots.find(el => el === document.activeElement || el.contains(document.activeElement)) || (roots.length === 1 ? roots[0] : null);
    open(editor);
  });
  window.addEventListener('pagehide', () => { if (active) close(active); });

  function open(editor) {
    const panel = document.querySelector('.ikono-translator-panel');
    if (panel) panel.hidden = true;
    document.querySelector('.ikono-translator-launcher')?.setAttribute('aria-expanded', 'false');

    const dialog = document.createElement('dialog');
    dialog.className = 'onoff-dictation onoff-ui';
    dialog.setAttribute('aria-labelledby', 'onoff-dictation-title');
    dialog.innerHTML = '<div class="onoff-dictation-head"><strong id="onoff-dictation-title">Dictar respuesta</strong><button type="button" data-close aria-label="Cerrar dictado">×</button></div>' +
      '<div class="onoff-dictation-body"><p class="onoff-dictation-status" role="status" aria-live="polite"></p>' +
      '<div class="onoff-dictation-record"><span data-clock aria-label="Tiempo grabado">00:00</span><button type="button" data-record>Grabar</button><button type="button" data-stop hidden>Detener y transcribir</button></div>' +
      '<label for="onoff-dictation-text">Texto de la respuesta</label><textarea id="onoff-dictation-text" rows="6" placeholder="El texto aparecerá aquí."></textarea>' +
      '<div class="onoff-dictation-actions"><button type="button" data-improve>Mejorar redacción</button><button type="button" data-undo hidden>Deshacer mejora</button><button type="button" data-copy>Copiar</button><button type="button" data-insert>Insertar en el chat</button></div>' +
      '<small>Solo se genera texto. Revísalo antes de enviarlo. La grabación se procesa mediante IA y no se guarda en la extensión.</small></div>';
    const session = { dialog, editor, room: location.href, state: 'idle', generation: 0, chunks: [], stream: null, recorder: null, timer: null, deadline: null, previous: null };
    active = session;
    const $ = selector => dialog.querySelector(selector);
    session.$ = $;
    session.text = $('#onoff-dictation-text');
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(session); });
    $('[data-close]').onclick = () => close(session);
    $('[data-record]').onclick = () => start(session);
    $('[data-stop]').onclick = () => stopRecording(session);
    $('[data-improve]').onclick = () => improve(session);
    $('[data-undo]').onclick = () => {
      if (session.previous == null) return;
      session.text.value = session.previous;
      session.previous = null;
      refresh(session);
      status(session, 'Se restauró el texto anterior.');
    };
    $('[data-copy]').onclick = async () => {
      try { await navigator.clipboard.writeText(session.text.value.trim()); status(session, 'Texto copiado.'); }
      catch { session.text.focus(); session.text.select(); status(session, 'Copia el texto seleccionado con Ctrl+C.'); }
    };
    $('[data-insert]').onclick = () => insert(session);
    session.text.addEventListener('input', () => refresh(session));
    document.body.append(dialog);
    dialog.showModal();
    start(session);
  }

  function status(s, message) {
    if (active === s) s.$('.onoff-dictation-status').textContent = message;
  }

  function refresh(s) {
    if (active !== s) return;
    const busy = ['permission', 'recording', 'transcribing', 'improving'].includes(s.state);
    const hasText = !!s.text.value.trim();
    s.dialog.dataset.state = s.state;
    s.$('[data-record]').hidden = s.state === 'recording';
    s.$('[data-record]').disabled = busy;
    s.$('[data-record]').textContent = hasText ? 'Grabar de nuevo' : 'Grabar';
    s.$('[data-stop]').hidden = s.state !== 'recording';
    s.text.readOnly = busy;
    s.$('[data-improve]').disabled = busy || !hasText;
    s.$('[data-copy]').disabled = busy || !hasText;
    s.$('[data-insert]').disabled = busy || !hasText || !s.editor;
    s.$('[data-undo]').hidden = s.previous == null;
    s.$('[data-undo]').disabled = busy;
  }

  function current(s, token) { return active === s && s.generation === token; }
  function release(s) {
    clearInterval(s.timer); clearTimeout(s.deadline);
    s.timer = s.deadline = null;
    s.stream?.getTracks().forEach(track => track.stop());
    s.stream = null;
  }
  function close(s) {
    s.generation++;
    active = null;
    if (s.recorder?.state === 'recording' || s.recorder?.state === 'paused') {
      try { s.recorder.stop(); } catch {}
    }
    release(s);
    s.chunks = [];
    s.recorder = null;
    s.text.value = '';
    s.previous = null;
    s.dialog.close();
    s.dialog.remove();
  }

  async function start(s) {
    if (active !== s || !['idle','ready','error'].includes(s.state)) return;
    if (s.text.value.trim() && !confirm('¿Descartar el texto actual y grabar de nuevo?')) return;
    const token = ++s.generation;
    s.state = 'permission';
    s.$('[data-clock]').textContent = '00:00';
    status(s, 'Solicitando permiso del micrófono…');
    refresh(s);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') throw new Error('El navegador no admite grabación en esta página. Usa iKono con HTTPS.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!current(s, token)) { stream.getTracks().forEach(track => track.stop()); return; }
      s.stream = stream;
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      if (!mime) throw new Error('No se encontró un formato de audio compatible.');
      const recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 });
      s.recorder = recorder;
      s.chunks = [];
      recorder.ondataavailable = e => { if (current(s, token) && e.data?.size) s.chunks.push(e.data); };
      recorder.onerror = () => {
        if (!current(s, token)) return;
        s.generation++;
        release(s); s.chunks = []; s.recorder = null;
        s.state = 'error'; status(s, 'No se pudo grabar. Comprueba el micrófono y reintenta.'); refresh(s);
      };
      recorder.onstop = () => finish(s, token, recorder.mimeType || mime);
      recorder.start();
      s.text.value = ''; s.previous = null;
      s.state = 'recording';
      const started = Date.now();
      const tick = () => {
        const seconds = Math.min(MAX_SECONDS, Math.floor((Date.now() - started) / 1000));
        s.$('[data-clock]').textContent = String(Math.floor(seconds / 60)).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0');
      };
      s.timer = setInterval(tick, 250);
      s.deadline = setTimeout(() => stopRecording(s), MAX_SECONDS * 1000);
      status(s, 'Grabando… Habla con claridad (máximo 1:30).');
      refresh(s);
      s.$('[data-stop]').focus();
    } catch (error) {
      if (!current(s, token)) return;
      release(s); s.recorder = null; s.chunks = [];
      s.state = 'error';
      status(s, error.name === 'NotAllowedError' ? 'Permiso denegado. Habilita el micrófono para iKono en el navegador y vuelve a grabar.' :
        error.name === 'NotFoundError' ? 'No se encontró un micrófono conectado.' : error.message || 'No se pudo iniciar el micrófono.');
      refresh(s);
    }
  }

  function stopRecording(s) {
    if (active !== s || s.state !== 'recording') return;
    s.state = 'transcribing';
    clearInterval(s.timer); clearTimeout(s.deadline);
    status(s, 'Transcribiendo en español…');
    refresh(s);
    try { s.recorder.stop(); }
    catch { release(s); s.state = 'error'; status(s, 'No se pudo finalizar el audio.'); refresh(s); }
  }

  async function finish(s, token, mime) {
    if (!current(s, token)) return;
    release(s); s.recorder = null;
    s.state = 'transcribing'; refresh(s);
    const blob = new Blob(s.chunks, { type: mime });
    s.chunks = [];
    try {
      if (!blob.size) throw new Error('No se recibió audio. Intenta grabar otra vez.');
      if (blob.size > MAX_BYTES) throw new Error('Audio demasiado grande. Graba un mensaje más corto.');
      const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
      const audioBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(new Error('No se pudo leer la grabación.'));
        reader.readAsDataURL(blob);
      });
      if (!current(s, token)) return;
      const response = await requestTranscript({ audioBase64, fileName: 'dictado.' + ext, mimeType: mime });
      if (!current(s, token)) return;
      if (!response?.ok) throw new Error(response?.error || 'La extensión no devolvió una respuesta de dictado.');
      if (typeof response.transcript !== 'string' || !response.transcript.trim()) throw new Error('El servicio devolvió una transcripción vacía.');
      s.text.value = response.transcript.trim();
      s.state = 'ready';
      status(s, s.editor ? 'Transcripción lista. Revisa el texto antes de insertarlo.' : 'Transcripción lista. Copia el texto para pegarlo en el chat.');
      s.text.focus();
    } catch (error) {
      if (!current(s, token)) return;
      s.state = 'error';
      status(s, error.message || 'No se pudo transcribir.');
    }
    refresh(s);
  }

  function requestTranscript(audio) {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: 'ONOFF_DICTATION' });
      port.onMessage.addListener(response => {
        port.disconnect();
        resolve(response);
      });
      port.onDisconnect.addListener(() => {
        const detail = chrome.runtime.lastError?.message;
        reject(new Error(detail || 'Se perdió la conexión con el dictado. Vuelve a intentarlo.'));
      });
      try {
        port.postMessage(audio);
      } catch (error) {
        port.disconnect();
        reject(error);
      }
    });
  }

  async function improve(s) {
    if (active !== s || !['ready','error','idle'].includes(s.state) || !s.text.value.trim()) return;
    const before = s.text.value;
    const token = ++s.generation;
    s.state = 'improving'; status(s, 'Mejorando redacción…'); refresh(s);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'ONOFF_IMPROVE', text: before, mode: 'dictation' });
      if (!current(s, token)) return;
      if (!result?.ok || !result.improvedText?.trim()) throw new Error(result?.error || 'No se pudo mejorar el texto.');
      s.previous = before;
      s.text.value = result.improvedText.trim();
      status(s, 'Revisa que los datos y el sentido original se mantengan.');
    } catch (error) {
      if (!current(s, token)) return;
      status(s, error.message || 'No se pudo mejorar. Conservamos tu texto.');
    }
    s.state = 'ready'; refresh(s);
  }

  function insert(s) {
    const editor = s.editor;
    const text = s.text.value.trim();
    if (!text || !editor?.isConnected || location.href !== s.room || !editor.matches(EDITOR) || !editor.getClientRects().length || getComputedStyle(editor).visibility !== 'visible' || editor.disabled || editor.readOnly || editor.getAttribute('aria-disabled') === 'true') {
      status(s, 'El chat original ya no está disponible. Copia el texto y pégalo manualmente.');
      return;
    }
    s.dialog.close();
    try {
      editor.focus();
      if (editor.tagName === 'TEXTAREA') {
        const value = editor.value;
        const addition = (value && !/\s$/.test(value) ? ' ' : '') + text;
        const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setValue.call(editor, value + addition);
        editor.setSelectionRange(editor.value.length, editor.value.length);
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: addition }));
      } else if (editor.isContentEditable) {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(editor); range.collapse(false);
        selection.removeAllRanges(); selection.addRange(range);
        const addition = (editor.textContent && !/\s$/.test(editor.textContent) ? ' ' : '') + text;
        if (!document.execCommand('insertText', false, addition)) throw new Error('El editor no admite inserción directa.');
      } else throw new Error('Editor no compatible.');
      close(s);
      editor.focus();
    } catch {
      s.dialog.showModal();
      status(s, 'No se pudo insertar automáticamente. Copia el texto y pégalo manualmente.');
    }
  }
})();
