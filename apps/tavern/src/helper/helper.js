// Executed only inside an opaque sandbox. No host globals, provider settings or credentials.
(() => {
  'use strict';
  addEventListener('message', function init(event) {
    if (event.source !== parent || !event.ports[0]) return;
    removeEventListener('message', init);
    const port = event.ports[0];
    const send = (type, data) => port.postMessage({ type, data });
    const copy = v => JSON.parse(JSON.stringify(v));
    const { source, id, initial, saved } = event.data;
    const error = e => send('error', String(e?.message ?? e).slice(0, 240));
    addEventListener('error', error);
    addEventListener('unhandledrejection', e => error(e.reason));
    const handlers = new Map();
    function eventOn(name, fn) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(fn);
      return { stop: () => handlers.get(name)?.delete(fn) };
    }
    function eventEmit(name, ...args) {
      for (const fn of [...handlers.get(name) ?? []]) {
        try { fn(...args); } catch (e) { error(e); }
      }
    }
    const events = Object.fromEntries(('MESSAGE_RECEIVED MESSAGE_SENT MESSAGE_EDITED MESSAGE_DELETED MESSAGE_SWIPED CHAT_CHANGED GENERATION_STARTED GENERATION_ENDED GENERATION_AFTER_COMMANDS CHAT_COMPLETION_SETTINGS_READY PRESET_CHANGED APP_READY').split(' ').map(k => [k, k]));
    const eventSource = { on: eventOn, emit: eventEmit, off: (name, fn) => handlers.get(name)?.delete(fn) };
    const vars = { chat: {}, global: {}, script: initial.scriptData ?? {}, ...saved };
    const storage = new Map();
    const local = {
      getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k), clear: () => storage.clear(),
    };
    for (const key of ['localStorage','sessionStorage']) {
      try { Object.defineProperty(window, key, { value: local }); } catch {}
    }
    const metadata = {};
    const ctx = {
      eventSource, event_types: events, eventTypes: events, mainApi: 'openai', chatMetadata: metadata,
      getCurrentChatId: () => ctx.chatId, saveMetadata() {}, saveMetadataDebounced() {},
      getPresetManager: () => ({ getSelectedPresetName: () => ctx.chatCompletionSettings.preset_settings_openai }),
      getTokenCountAsync: async text => Math.ceil(String(text).length / 2),
      saveSettingsDebounced() {
        const entries = ctx.chatCompletionSettings.prompt_order[0].order;
        send('flags', Object.fromEntries(entries.map(e => [e.identifier, !!e.enabled])));
      },
    };
    let rows = [], entries = [];
    function update(data) {
      if (data.rows) {
        rows = data.rows;
        ctx.chat = rows.map(m => ({ mes: m.message, is_user: m.role === 'user', is_system: m.role === 'system', name: m.name }));
      }
      if (data.entries) entries = data.entries;
      if (data.preset) ctx.chatCompletionSettings = data.preset;
      if (data.state) {
        local.setItem('CatGod_Oracle_State', JSON.stringify(data.state));
        const oracle = window.CatGodOracle;
        const old = oracle?.state;
        if (old && (old.mode !== data.state.mode || old.deepThink !== data.state.deepThink ||
          old.chat.autoReturn !== data.state.chat.autoReturn || old.note.text !== data.state.note.text ||
          old.note.autoClear !== data.state.note.autoClear)) oracle.setState(data.state);
      }
      if (data.names) Object.assign(ctx, data.names);
    }
    update(initial);
    const scope = opt => ['script','global'].includes(opt?.type) ? opt.type : 'chat';
    function replaceVariables(value, opt) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      vars[scope(opt)] = copy(value);
      send('variables', vars);
    }
    function getChatMessages(range, options = {}) {
      const match = /^(-?\d+)(?:-(-?\d+))?$/.exec(String(range));
      if (!match) return [];
      const idx = n => n < 0 ? Math.max(0, rows.length + n) : n;
      return copy(rows.slice(idx(+match[1]), idx(+(match[2] ?? match[1])) + 1)
        .filter(m => !options.role || options.role === 'all' || m.role === options.role));
    }
    const getWorldbook = async () => copy(entries);
    const getCharWorldbookNames = () => ({ primary: 'current', additional: [] });
    const api = {
      getScriptId: () => id, getChatMessages, getLastMessageId: () => rows.length - 1,
      getVariables: opt => copy(vars[scope(opt)]),
      replaceVariables, updateVariablesWith: (fn, opt) => {
        const value = copy(vars[scope(opt)]);
        const next = fn(value) ?? value;
        replaceVariables(next, opt);
        return next;
      },
      getWorldbook, getLorebookEntries: getWorldbook, getCharWorldbookNames,
      getCharLorebooks: getCharWorldbookNames, getWorldbookNames: () => ['current'],
      getLorebooks: () => ['current'], getGlobalWorldbookNames: () => [],
      getChatWorldbookName: () => null, getChatLorebook: () => null,
      getButtonEvent: name => 'button:' + name,
      eventOnButton: (name, fn) => eventOn('button:' + name, fn),
      eventOn, eventEmit, eventRemoveListener: eventSource.off, tavern_events: events,
      eventOnce(name, fn) {
        const once = eventOn(name, (...args) => { once.stop(); fn(...args); });
        return once;
      },
      async triggerSlash(cmd) {
        const m = /^\/(?:send|setinput)\s+([\s\S]+?)\s*(?:\|\s*\/trigger)?$/i.exec(cmd);
        if (!m) throw Error('仅支持将 /send 或 /setinput 放入草稿');
        send('draft', m[1]);
      },
    };
    Object.assign(window, api, {
      TavernHelper: api, SillyTavern: { getContext: () => ctx, extensionSettings: {}, ...ctx },
      toastr: Object.fromEntries(['error','warning','info','success'].map(k => [k, text => send('notice', String(text))])),
    });
    window.addEventListener('catgod-oracle:change', e => send('settings', e.detail?.state));
    window.addEventListener('catgod-oracle:prompts', e => send('flags', e.detail?.changes));
    function run(code) {
      const el = document.createElement('script');
      el.textContent = code;
      document.body.appendChild(el);
      el.remove();
    }
    // Nested opaque frames cannot share a parent DOM. Mount this card's bundled phone
    // in the same private document as its controller, never in the application document.
    window.__mountPhone = (html, frame) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const scripts = [...doc.scripts].map(s => s.textContent);
      doc.querySelectorAll('script').forEach(s => s.remove());
      const panel = document.createElement('div');
      panel.id = 'lr-phone-frame';
      panel.style.cssText = 'width:100%;height:100%;overflow:auto';
      frame.replaceWith(panel);
      document.head.append(...doc.head.querySelectorAll('style,meta[name=color-scheme]'));
      panel.append(...doc.body.childNodes);
      for (const [key, fn] of Object.entries(window.__LR_API)) {
        if (!(key in api)) window[key] = fn;
      }
      window.__LR_OVERLAY = true;
      window.__LR_close = () => send('hide');
      for (const sc of scripts) run(sc.replace(/\b(?:window\.)?parent\.(?=__LR_|SillyTavern|document)/g, 'window.'));
    };
    port.onmessage = ({ data }) => {
      if (data.type === 'show') {
        if (data.button && !(window.__LR_API && document.getElementById('view'))) eventEmit('button:' + data.button);
        window.__LR_refresh?.();
        window.CatGodOracle?.open();
        return;
      }
      update(data);
      for (const ev of data.events ?? []) eventEmit(ev, rows.length - 1);
      if (data.seq) send('synced', data.seq);
    };
    try {
      let code = source;
      if (code.includes('const PHONE_HTML = ') && code.includes('P.__LR_API =')) {
        code = code.replace('const P = window.parent || window;', 'const P = window;')
          .replace('fr.srcdoc = html;', 'window.__mountPhone(PHONE_HTML, fr);')
          .replace('setTimeout(() => _fbWrite(1), 3500);', '');
      }
      run(code);
      // Queue after the imported script's own $(ready) callbacks and button registration.
      window.jQuery(() => {
        const gallery = document.querySelector('#ewg-root .ewg-fab');
        if (gallery) {
          new MutationObserver(() => {
            if (gallery.getAttribute('aria-expanded') === 'false') send('hide');
          }).observe(gallery, { attributes: true, attributeFilter: ['aria-expanded'] });
        }
        eventEmit(events.APP_READY);
        send('ready', { phone: !!window.__LR_API, menu: !!window.CatGodOracle, gallery: !!gallery });
      });
    } catch (e) { error(e); }
  });
})();
