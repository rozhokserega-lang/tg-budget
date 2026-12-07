/** Presentation only: VK-inspired sidebar, using the current Telegram router and DOM. */
(function (root) {
  'use strict';
  var KEY = 'budget.interfaceMode', COLLAPSED = 'budget.desktopCollapsed';
  function normalize(value) { return ['auto', 'mobile', 'desktop'].indexOf(value) >= 0 ? value : 'auto'; }
  function resolveMode(width, platform, preference) {
    preference = normalize(preference);
    if (preference !== 'auto') return preference;
    // Telegram Desktop открывает Mini App в окне шириной около 376 px — как
    // телефон. Боковая панель там только мешает, поэтому десктопная оболочка
    // включается, когда окно действительно широкое.
    if (/^(ios|android|android_x)$/i.test(platform || '')) return width >= 1024 ? 'desktop' : 'mobile';
    return width >= 768 ? 'desktop' : 'mobile';
  }
  function read(key) { try { return root.localStorage.getItem(key); } catch (_) { return null; } }
  function write(key, value) { try { root.localStorage.setItem(key, value); } catch (_) {} }
  var preference = normalize(read(KEY)), collapsed = read(COLLAPSED) === '1';
  var doc = root.document, sdk, sidebar, nav, frame, pending = false, timer, unavailable = false;
  var current = '', signedIn = false, callbacks, entryOpen = false, syncModal = function () {};
  var entries = [
    ['summary','Главная','home'], ['tx','Финансы','wallet'], ['plans','Модули','goals'],
    ['payments','Платежи','wallet'], ['reminders','Напоминания','bell'], ['tasks','Трекер задач','check'],
    ['leisure','Развлечения и отдых','calendar'], ['settings','Профиль','settings']
  ];
  function supported() {
    return !!(sdk && sdk.initData && !unavailable && typeof sdk.requestFullscreen === 'function' &&
      typeof sdk.exitFullscreen === 'function' && typeof sdk.isVersionAtLeast === 'function' && sdk.isVersionAtLeast('8.0'));
  }
  function isDesktop() { return doc.documentElement.getAttribute('data-interface') === 'desktop'; }
  function refresh() {
    var width = doc.documentElement.clientWidth || root.innerWidth;
    var mode = resolveMode(width, sdk && sdk.platform, preference);
    var previousMode = doc.documentElement.getAttribute('data-interface');
    doc.documentElement.setAttribute('data-interface', mode);
    doc.querySelectorAll('.finance-operation [data-tx-delete],.finance-operation .tx__edit-inline').forEach(function (button) {
      button.tabIndex = mode === 'desktop' || button.closest('.tx--open') ? 0 : -1;
    });
    doc.documentElement.setAttribute('data-desktop-size', width < 768 ? 'narrow' : width < 1024 ? 'compact' : width < 1440 ? 'normal' : 'wide');
    doc.documentElement.setAttribute('data-desktop-collapsed', String(collapsed));
    if (sidebar) {
      sidebar.hidden = !signedIn || mode !== 'desktop';
      var entryModal = signedIn && mode === 'desktop' && entryOpen;
      sidebar.inert = entryModal;
      if (entryModal) doc.documentElement.setAttribute('data-desktop-entry', 'true');
      else doc.documentElement.removeAttribute('data-desktop-entry');
      var viewport = doc.querySelector('#screen-viewport');
      if (entryModal) { viewport.setAttribute('role','dialog'); viewport.setAttribute('aria-modal','true'); viewport.setAttribute('aria-label','Финансовая операция'); }
      else { viewport.removeAttribute('role'); viewport.removeAttribute('aria-modal'); viewport.removeAttribute('aria-label'); }
      syncModal();
    }
    doc.querySelectorAll('[data-interface-mode]').forEach(function (select) { select.value = preference; });
    doc.querySelectorAll('[data-desktop-fullscreen]').forEach(function (button) {
      button.hidden = !supported();
      button.disabled = pending;
      var label = sdk && sdk.isFullscreen ? 'Выйти из полного экрана' : 'Полный экран';
      // Иконка + подпись: в свёрнутом рейле подпись скрывает CSS, но текст
      // не должен оставаться без иконки.
      var text = button.querySelector('span');
      if (!text) {
        button.innerHTML = (root.BudgetIcons ? root.BudgetIcons.icon('fullscreen') : '') + '<span></span>';
        text = button.querySelector('span');
      }
      if (text && text.textContent !== label) text.textContent = label;
      button.title = label;
      button.setAttribute('aria-label', label);
    });
    if (previousMode !== mode && callbacks && callbacks.modeChanged) callbacks.modeChanged(mode);
  }
  function schedule() {
    if (frame != null) return;
    frame = root.requestAnimationFrame(function () { frame = null; refresh(); });
  }
  function finish(error) {
    pending = false; root.clearTimeout(timer);
    if (error && callbacks) callbacks.toast('Полноэкранный режим недоступен в этом клиенте Telegram.');
    refresh();
  }
  function fullscreen() {
    if (!supported() || pending) return;
    pending = true; refresh();
    timer = root.setTimeout(function () { finish(true); }, 4000);
    try { if (sdk.isFullscreen) sdk.exitFullscreen(); else sdk.requestFullscreen(); }
    catch (_) { finish(true); }
  }
  function setMode(value) { preference = normalize(value); write(KEY, preference); refresh(); }
  function route(name, member, rawRoute) {
    current = name; signedIn = !!member; entryOpen = rawRoute === 'add';
    if (!sidebar) return;
    nav.querySelectorAll('[data-desktop-route]').forEach(function (button) {
      var active = button.getAttribute('data-desktop-route') === current;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current','page'); else button.removeAttribute('aria-current');
    });
    refresh();
  }
  function settings() {
    return '<div class="desktop-settings"><label>Режим интерфейса<select class="input" data-interface-mode>' +
      [['auto','Автоматически'],['mobile','Мобильный'],['desktop','Десктопный']].map(function (pair) {
        return '<option value="'+pair[0]+'"'+(pair[0]===preference?' selected':'')+'>'+pair[1]+'</option>';
      }).join('')+'</select></label><button type="button" class="btn" data-desktop-fullscreen hidden>Полный экран</button></div>';
  }
  function init(options) {
    if (callbacks) return;
    callbacks = options;
    sdk = root.Telegram && root.Telegram.WebApp;
    sidebar = doc.querySelector('#desktop-sidebar');
    nav = sidebar.querySelector('nav');
    nav.innerHTML = entries.map(function (entry) {
      return '<button type="button" class="d-nav__item" data-desktop-route="'+entry[0]+'" title="'+entry[1]+'" aria-label="'+entry[1]+'">'+root.BudgetIcons.icon(entry[2])+'<span>'+entry[1]+'</span></button>';
    }).join('');
    doc.addEventListener('change', function (event) { if (event.target.matches('[data-interface-mode]')) setMode(event.target.value); });
    doc.addEventListener('click', function (event) {
      var button = event.target.closest('[data-desktop-route],[data-desktop-collapse],[data-desktop-fullscreen],[data-desktop-add]');
      if (!button) return;
      if (button.hasAttribute('data-desktop-fullscreen')) fullscreen();
      else if (button.hasAttribute('data-desktop-collapse')) {
        collapsed = !collapsed; write(COLLAPSED, collapsed ? '1' : '0'); button.setAttribute('aria-expanded',String(!collapsed)); refresh();
      } else if (button.hasAttribute('data-desktop-add')) callbacks.add();
      else callbacks.navigate(button.getAttribute('data-desktop-route'));
    });
    // Desktop dialogs keep keyboard focus within the active overlay.
    var priorFocus = null, activeModal = null;
    syncModal = function () {
      var next = !doc.querySelector('#dialog').hidden ? doc.querySelector('#dialog .dialog__box') :
        !doc.querySelector('#sheet').hidden ? doc.querySelector('#sheet .sheet__panel') : entryOpen ? doc.querySelector('#screen-viewport') : null;
      if (!isDesktop()) { activeModal = null; priorFocus = null; return; }
      if (next === activeModal) return;
      if (next) {
        if (!activeModal) priorFocus = doc.activeElement;
        activeModal = next;
        if (!next.contains(doc.activeElement)) {
          next.tabIndex = -1;
          next.focus({preventScroll:true});
        }
      } else {
        activeModal = null;
        if (priorFocus && priorFocus.isConnected && !priorFocus.closest('[hidden]')) priorFocus.focus({preventScroll:true});
        else if (!sidebar.hidden) { var fallback = sidebar.querySelector('[data-desktop-add]'); if (fallback) fallback.focus({preventScroll:true}); }
        priorFocus = null;
      }
    };
    if (root.MutationObserver) {
      var observer = new root.MutationObserver(syncModal);
      ['#dialog','#sheet'].forEach(function (selector) { observer.observe(doc.querySelector(selector), {attributes:true,attributeFilter:['hidden']}); });
    }
    doc.addEventListener('keydown', function (event) {
      if (!isDesktop()) return;
      syncModal();
      if (!activeModal) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault(); callbacks.dismiss(); return;
      }
      if (event.key !== 'Tab') return;
      var focusable = Array.prototype.filter.call(activeModal.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]'), function (node) {
        return node.tabIndex >= 0 && node.getClientRects().length;
      });
      if (!focusable.length) { event.preventDefault(); activeModal.focus(); return; }
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (!activeModal.contains(doc.activeElement) || doc.activeElement === activeModal || (event.shiftKey && doc.activeElement === first) || (!event.shiftKey && doc.activeElement === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    });
    sidebar.querySelector('[data-desktop-collapse]').setAttribute('aria-expanded',String(!collapsed));
    root.addEventListener('resize', schedule);
    if (sdk && sdk.onEvent) {
      ['viewportChanged','safeAreaChanged','contentSafeAreaChanged'].forEach(function (event) { sdk.onEvent(event,schedule); });
      sdk.onEvent('fullscreenChanged', function () { finish(false); });
      sdk.onEvent('fullscreenFailed', function (error) { if (error && error.error === 'UNSUPPORTED') unavailable = true; finish(!sdk.isFullscreen); });
    }
    route(current, signedIn, entryOpen ? 'add' : current);
  }
  root.Desktop = {resolveMode:resolveMode, isDesktop:isDesktop, normalize:normalize, init:init, route:route, settings:settings, refresh:refresh, setMode:setMode};
})(typeof window !== 'undefined' ? window : globalThis);
