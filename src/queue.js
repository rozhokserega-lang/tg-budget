/**
 * Очередь записи: изменения сразу появляются в интерфейсе и уходят на сервер.
 * Если связи нет — операция остаётся в localStorage и уходит позже.
 * Ошибка данных (неверная сумма, нет доступа) откатывает локальное изменение.
 */

(function (root) {
  var KEY = 'tt.queue.v1';
  var listeners = [];
  var busy = false;
  var lastError = null;
  // Просроченный initData — не повод терять запись. Держим очередь и ждём,
  // пока приложение откроют заново: тогда Telegram выдаст свежую подпись.
  var blocked = false;
  var retryAt = 0;
  var retryDelay = 0;
  var TERMINAL = ['bad_amount', 'bad_category', 'bad_name', 'bad_goal', 'bad_day', 'no_category',
    'subscription_expired', 'not_found', 'forbidden', 'bad_reminder_days',
    'duplicate_receipt', 'bad_receipt', 'unknown_action'];
  // Просроченную подпись можно переждать, неверную — нет.
  var AUTH_RETRY = ['expired', 'future'];

  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '[]');
    } catch (e) {
      return [];
    }
  }

  function save(list) {
    try {
      localStorage.setItem(KEY, JSON.stringify(list));
    } catch (e) {}
    listeners.forEach(function (fn) { try { fn(list); } catch (e) {} });
  }

  // Отправка стартует после текущего тика: push не должен ловить busy посреди других обработчиков.
  function enqueue(action, payload) {
    var list = load();
    var op = { id: 'op-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), action: action, payload: payload, at: Date.now() };
    list.push(op);
    save(list);
    setTimeout(flush, 0);
    return op;
  }

  function remove(id) {
    save(load().filter(function (x) { return x.id !== id; }));
  }

  function resetRetry() {
    retryAt = 0;
    retryDelay = 0;
  }

  function scheduleRetry() {
    // Свежий initData появляется только после перезапуска Mini App, поэтому
    // не долбим сервер каждые 15 секунд: 30 с, минута, две… до 10 минут.
    retryDelay = retryDelay ? Math.min(retryDelay * 2, 10 * 60 * 1000) : 30 * 1000;
    retryAt = Date.now() + retryDelay;
  }

  function dispatch(name, detail) {
    root.dispatchEvent(new CustomEvent(name, { detail: detail }));
  }

  // Старый сервер не присылает причину — считаем такую ошибку временной.
  function retryableAuth(err) {
    var reason = err && err.reason;
    if (!reason) return true;
    return AUTH_RETRY.indexOf(reason) !== -1;
  }

  // Отправляем строго по порядку: «удалить» не должно обогнать «создать».
  function flush(options) {
    if (busy) return Promise.resolve();
    if (retryAt && Date.now() < retryAt && !(options && options.force)) return Promise.resolve();
    var list = load();
    if (!list.length) return Promise.resolve();
    busy = true;
    var op = list[0];

    var promise;
    try {
      promise = root.Api.call(op.action, op.payload);
      if (promise && typeof promise.then !== 'function') promise = Promise.resolve(promise);
    } catch (e) {
      promise = Promise.reject(e);
    }
    return promise.then(function (result) {
      remove(op.id);
      lastError = null;
      blocked = false;
      resetRetry();
      busy = false;
      dispatch('queue-sent', { id: op.id, action: op.action, op: op, result: result });
      if (load().length) return flush(options);
    }).catch(function (err) {
      busy = false;
      lastError = err;
      var code = (err && err.code) || 'network';
      if (code === 'unauthorized') {
        if (!retryableAuth(err)) {
          // Неверная подпись/пустой initData: ретраи не помогут, откатываем.
          blocked = false;
          remove(op.id);
          dispatch('queue-failed', { op: op, error: err });
          return;
        }
        // Запись сохранена. Повторим, когда появится шанс получить свежую подпись.
        blocked = true;
        scheduleRetry();
        dispatch('queue-blocked', { op: op, error: err });
        return;
      }
      if (TERMINAL.indexOf(code) !== -1) {
        // Повторять бессмысленно — снимаем операцию и просим интерфейс откатиться.
        remove(op.id);
        dispatch('queue-failed', { op: op, error: err });
        return;
      }
      dispatch('queue-pending', { op: op, error: err });
    });
  }

  // Принудительная попытка: сеть вернулась или окно снова активно.
  function retry() {
    if (!load().length) return Promise.resolve();
    resetRetry();
    return flush({ force: true });
  }

  root.addEventListener('online', retry);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') retry();
    });
  }
  root.addEventListener('pageshow', retry);
  root.addEventListener('focus', retry);
  setInterval(function () { if (load().length) flush(); }, 15000);

  root.Queue = {
    push: function (action, payload) { return enqueue(action, payload); },
    remove: remove,
    flush: flush,
    retry: retry,
    size: function () { return load().length; },
    ops: function () { return load(); },
    blocked: function () { return blocked; },
    onChange: function (fn) { listeners.push(fn); },
    lastError: function () { return lastError; },
  };
})(window);
