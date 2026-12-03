(() => {
  'use strict';
  const WINDOWS = '.onoff-assistant-window,.onoff-bitrix-search,.onoff-sgc-search,.onoff-followups-window,.onoff-templates-window,.onoff-scripts-window';
  const ROOTS = WINDOWS + ',.ikono-translator-panel,.ikono-translator-bubble,.ikono-translator-toolbar,.ikono-translator-launcher,.onoff-task-surface,.onoff-task-result-stack,.onoff-image-scan,.onoff-dictation';
  const IKONO = /^(?:.+\.)?ikono\.im$/i.test(location.hostname);
  const THEME_MARKERS = ['data-theme', 'data-color-scheme', 'class', 'style'];
  const SIZE_KEY = 'onoffMascotSize';
  const SIZES = [40, 55, 70, 85, 100, 115, 130, 150];
  const icons = {
    chat: '<rect x="3" y="5" width="18" height="14" rx="5"/><path d="M8 10h.1M16 10h.1M8 14h8"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6"/>',
    tasks: '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="m8 9 2 2 5-5M8 16h8"/>',
    templates: '<path d="M6 3h9l4 4v14H6Z M15 3v5h4M9 12h7M9 16h7"/>'
  };
  const media = matchMedia('(prefers-color-scheme: dark)');
  let theme = 'system', size = 100, motion = true, menuObserver, matrixRoot;
  let themed = '', themeFrame;
  const svg = paths => '<svg viewBox="0 0 24 24" aria-hidden="true">' + paths + '</svg>';
  const cleanTheme = value => ['light', 'dark'].includes(value) ? value : 'system';
  const cleanSize = value => SIZES.includes(value) ? value : 100;

  function hostTheme() {
    if (IKONO) {
      const roots = [matrixRoot, document.body, document.documentElement].filter(Boolean);
      for (const root of roots) {
        const explicit = root.dataset.theme ?? root.dataset.colorScheme;
        if (/^(?:dark|light)(?:[-_]|$)/i.test(explicit ?? '')) return explicit.toLowerCase().startsWith('dark') ? 'dark' : 'light';
        for (const name of root.classList) {
          const marker = name.match(/^(?:(?:mx[_-])?(?:theme[-_])?)?(dark|light)(?:theme|[-_](?:theme|high[-_]contrast))?$/i);
          if (marker) return marker[1].toLowerCase();
        }
      }
      // Matrix forks can skin rooms without setting a theme class on the root.
      // Respect a rendered iKono surface, never change or persist host settings.
      for (const root of [document.querySelector('.mx_RoomView'), ...roots].filter(Boolean)) {
        const style = getComputedStyle(root);
        if (/^(?:light|dark)$/.test(style.colorScheme)) return style.colorScheme;
        const rgba = style.backgroundColor.match(/^rgba?\(([^)]+)\)$/)?.[1].split(',').map(Number);
        if (!rgba || rgba.length < 3 || (rgba.length === 4 && rgba[3] < .9)) continue;
        const [r, g, b] = rgba.map(value => {
          const c = value / 255;
          return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
        });
        return .2126 * r + .7152 * g + .0722 * b < .2 ? 'dark' : 'light';
      }
    }
    return media.matches ? 'dark' : 'light';
  }

  function appearance(root) {
    root.dataset.theme = themed || (theme === 'system' ? hostTheme() : theme);
    root.style.setProperty('--on-scale', '1');
    if (root.matches('.onoff-mascot')) root.style.setProperty('--on-mascot-scale', size / 100);
    root.classList.toggle('onoff-motion-reduced', !motion);
  }

  function decorate(root) {
    root.classList.add('onoff-ui');
    appearance(root);
    if (root.matches('.onoff-mascot')) {
      // Re-clamp a saved position after the real size is applied on mount/reload.
      requestAnimationFrame(() => {
        if (root.isConnected) window.dispatchEvent(new Event('onoff:appearance-resized'));
      });
    }
    const header = root.querySelector('header');
    if (header && !header.classList.contains('onoff-window-header')) {
      header.classList.add('onoff-window-header');
      const heading = header.querySelector(':scope>div');
      if (heading) {
        heading.classList.add('onoff-window-heading');
        const mark = document.createElement('span');
        mark.className = 'onoff-tool-mark';
        mark.innerHTML = svg(root.matches('.onoff-assistant-window') ? icons.chat : root.matches('.onoff-bitrix-search,.onoff-sgc-search') ? icons.search : root.matches('.onoff-followups-window') ? icons.tasks : icons.templates);
        heading.prepend(mark);
      }
      header.querySelectorAll('button').forEach(button => {
        if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label', button.title || 'Cerrar');
      });
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-label', heading?.querySelector('strong')?.textContent || 'Asistente ONOFF');
    }
    if (!root.matches('.ikono-translator-panel')) return;
    menuObserver?.disconnect();
    decorateMenu(root);
    if (!root.dataset.onoffMobileNavigation) {
      root.dataset.onoffMobileNavigation = 'true';
      root.addEventListener('click', event => {
        const action = event.target.closest('button[data-action]')?.dataset.action;
        if (['assistant-chat','bitrix-search','sgc-search','followups','templates','scripts','create-task'].includes(action)) {
          setTimeout(() => {
            root.hidden = true;
            document.querySelector('.ikono-translator-launcher')?.setAttribute('aria-expanded', 'false');
          }, 180);
        }
      }, true);
    }
    menuObserver = new MutationObserver(() => decorateMenu(root));
    menuObserver.observe(root, {childList:true, subtree:true});
  }

  function decorateMenu(panel) {
    if (!panel.querySelector('.onoff-menu-head')) {
      const head = document.createElement('div');
      head.className = 'onoff-menu-head';
      head.innerHTML = '<div class="onoff-menu-title"><span class="onoff-brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v8M7 6.7a8 8 0 1 0 10 0"/></svg></span><div><span class="onoff-menu-greeting">ESPACIO DE TRABAJO</span><h2>Asistente ONOFF</h2></div></div><button class="onoff-icon-button" type="button" data-menu-close aria-label="Cerrar menú" title="Cerrar menú">×</button>';
      const quick = document.createElement('div');
      quick.className = 'onoff-menu-caption';
      quick.dataset.group = 'quick';
      quick.textContent = 'Conversaciones';
      const workspace = document.createElement('div');
      workspace.className = 'onoff-menu-caption';
      workspace.dataset.group = 'workspace';
      workspace.textContent = 'Gestión y consultas';
      panel.prepend(head, quick);
      panel.append(workspace);
      head.querySelector('button').addEventListener('click', () => closeMenu(panel));
    }
    let footer = panel.querySelector('.onoff-menu-preferences');
    if (!footer) {
      footer = document.createElement('details');
      footer.className = 'onoff-menu-preferences';
      const systemLabel = IKONO ? 'Igual que iKono' : 'Automática';
      footer.innerHTML = '<summary>Personalizar</summary><label class="onoff-theme-select">Apariencia<select class="onoff-theme-control" aria-label="Tema de la extensión"><option value="system">'+systemLabel+'</option><option value="light">Clara</option><option value="dark">Oscura</option></select></label><div class="onoff-size-control" role="group" aria-label="Tamaño de la mascota"><span>Mascota</span><div><button type="button" data-size-step="-1" aria-label="Reducir tamaño de la mascota" title="Reducir tamaño">−</button><output aria-live="polite">100%</output><button type="button" data-size-step="1" aria-label="Aumentar tamaño de la mascota" title="Aumentar tamaño">+</button></div></div>';
      panel.append(footer);
      footer.querySelector('select').value = theme;
      footer.querySelectorAll('[data-size-step]').forEach(button => button.addEventListener('click', () => {
        const next = SIZES[SIZES.indexOf(size) + Number(button.dataset.sizeStep)];
        if (next == null) return;
        applySize(next);
        chrome.storage.local.set({[SIZE_KEY]: next}).catch(() => {});
      }));
      updateSizeControls(footer);
    }
    panel.querySelectorAll(':scope>.ikono-translator-panel-check').forEach(label => footer.append(label));
  }

  function updateSizeControls(root) {
    const output = root.querySelector('.onoff-size-control output');
    if (output && output.value !== size + '%') output.value = size + '%';
    root.querySelector('[data-size-step="-1"]')?.setAttribute('aria-disabled', String(size === SIZES[0]));
    root.querySelector('[data-size-step="1"]')?.setAttribute('aria-disabled', String(size === SIZES.at(-1)));
  }

  function applySize(value) {
    const next = cleanSize(value);
    if (next === size) return;
    size = next;
    refresh();
    window.dispatchEvent(new Event('onoff:appearance-resized'));
  }

  function closeMenu(panel) {
    panel.hidden = true;
    const launcher = document.querySelector('.ikono-translator-launcher');
    launcher?.setAttribute('aria-expanded', 'false');
    launcher?.focus({preventScroll:true});
  }

  function refresh() {
    themed = theme === 'system' ? hostTheme() : theme;
    document.querySelectorAll(ROOTS).forEach(appearance);
    document.querySelectorAll('.onoff-ui .onoff-theme-control').forEach(select => { select.value = theme; });
    document.querySelectorAll('.onoff-menu-preferences').forEach(updateSizeControls);
  }

  function refreshHost() {
    if (theme !== 'system') return;
    cancelAnimationFrame(themeFrame);
    themeFrame = requestAnimationFrame(() => {
      if (themed !== hostTheme()) refresh();
    });
  }

  const hostObserver = new MutationObserver(refreshHost);
  function observeMatrixRoot() {
    if (!IKONO) return;
    const root = document.getElementById('matrixchat');
    if (matrixRoot === root) return;
    matrixRoot = root;
    hostObserver.disconnect();
    for (const target of [document.documentElement, document.body, matrixRoot].filter(Boolean)) {
      hostObserver.observe(target, {attributes:true, attributeFilter:THEME_MARKERS});
    }
    refreshHost();
  }

  chrome.storage.sync.get(['onoffTheme', 'onoffMascotMotionEnabled'], saved => {
    theme = cleanTheme(saved.onoffTheme);
    motion = saved.onoffMascotMotionEnabled ?? true;
    refresh();
  });
  chrome.storage.local.get(SIZE_KEY).then(saved => applySize(saved[SIZE_KEY])).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[SIZE_KEY]) applySize(changes[SIZE_KEY].newValue);
    if (area !== 'sync') return;
    if (changes.onoffTheme) theme = cleanTheme(changes.onoffTheme.newValue);
    if (changes.onoffMascotMotionEnabled) motion = changes.onoffMascotMotionEnabled.newValue ?? true;
    if (changes.onoffTheme || changes.onoffMascotMotionEnabled) refresh();
  });
  media.addEventListener('change', refreshHost);
  document.addEventListener('change', event => {
    if (event.target.matches('.onoff-ui .onoff-theme-control')) {
      theme = cleanTheme(event.target.value);
      refresh();
      chrome.storage.sync.set({onoffTheme:theme});
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const root = event.target.closest?.(ROOTS);
    if (!root || root.matches('.onoff-task-surface')) return;
    if (root.matches('.ikono-translator-panel,.ikono-translator-launcher')) {
      const panel = document.querySelector('.ikono-translator-panel');
      if (!panel?.hidden) { event.preventDefault(); closeMenu(panel); }
    } else {
      const close = root.querySelector('[data-close],[data-window-action=close],button[aria-label=Cerrar]');
      if (close) {
        event.preventDefault();
        close.click();
        document.querySelector('.ikono-translator-launcher')?.focus({preventScroll:true});
      }
    }
  });
  observeMatrixRoot();
  document.querySelectorAll(ROOTS).forEach(decorate);
  new MutationObserver(records => {
    observeMatrixRoot();
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === 1 && node.matches(ROOTS)) decorate(node);
    }
  }).observe(document.body, {childList:true});
})();
