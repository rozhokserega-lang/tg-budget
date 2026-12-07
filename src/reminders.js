/** Personal module state; backend owns occurrence expansion in production. */
(function (root) {
  root.Reminders = { create: function (host) {
    var C = root.PaymentsCalendar, V = root.RemindersViews;
    var s = {
      month: root.Fmt.todayIso().slice(0, 7), selected: root.Fmt.todayIso(), filter: 'today', expanded: false,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      data: null, loading: false, error: null
    };
    var scope = null, generation = 0, busy = false, formScope = null, formSnapshot = null, formKey = null;

    function reset() {
      var next = host.scope();
      if (next !== scope) {
        scope = next; generation++; s.data = null; s.selected = root.Fmt.todayIso(); s.filter = 'today'; s.expanded = false;
        s.month = root.Fmt.todayIso().slice(0, 7); formScope = null; formSnapshot = null; formKey = null;
      }
    }
    function paint() {
      if (host.active()) host.render(V.page(s), true);
      if (host.paintHome) host.paintHome();
    }
    var homeRequest, homeAt = 0, homeScope = null;
    function loadHome(force) {
      reset();
      if (homeRequest && homeScope === scope) return homeRequest;
      if (!force && homeScope === scope && homeAt && Date.now() - homeAt < 300000) return Promise.resolve();
      if (homeScope !== scope) homeAt = 0;
      homeScope = scope;
      var owner = scope;
      var request = load().then(function () { if (owner === scope && s.data && !s.error) homeAt = Date.now(); })
        .finally(function () { if (homeRequest === request) homeRequest = null; });
      homeRequest = request;
      return request;
    }
    function homeHtml() {
      if (scope !== host.scope() || !s.data) return '<p class="muted">' + (s.error ? 'Не удалось загрузить напоминания' : s.loading ? 'Загрузка напоминаний…' : 'Нет данных о напоминаниях') + '</p>';
      var defs = s.data.reminders;
      var rows = s.data.occurrences.filter(function (o) {
        return Date.parse(o.due_at) >= Date.now() && defs.some(function (p) { return p.id === o.reminder_id && !p.paused; });
      }).sort(function (a,b) { return a.due_at.localeCompare(b.due_at); }).slice(0,5);
      return rows.map(function (o) {
        var def = defs.find(function (p) { return p.id === o.reminder_id; });
        return '<div class="desktop-home-row"><span>' + root.Fmt.escapeHtml(def.title) + '<small>' + root.Fmt.escapeHtml(o.date || '') + '</small></span></div>';
      }).join('') || '<p class="muted">Нет предстоящих напоминаний</p>';
    }
    function load() {
      reset();
      var gen = ++generation, owner = scope;
      s.loading = true; s.error = null; paint();
      if (!root.RemindersApi.available()) { s.loading = false; paint(); return Promise.resolve(); }
      // Include the visible month and a year ahead. Backend also returns every overdue event.
      var until = C.end(C.shift(root.Fmt.todayIso().slice(0, 7), 12));
      if (C.end(s.month) > until) until = C.end(s.month);
      return root.RemindersApi.invoke('list', {
        scope: owner, from: C.shift(s.month, -1) + '-01', until: until, timezone: s.timezone
      }).then(function (data) {
        if (gen !== generation || owner !== host.scope()) return;
        s.data = data; s.loading = false; paint();
      }).catch(function (err) {
        if (gen !== generation || owner !== host.scope()) return;
        s.loading = false; s.error = err.message || 'Не удалось загрузить'; paint();
      });
    }
    function mutate(method, payload, form) {
      if (busy) return Promise.resolve();
      if (host.expired()) { host.toast('Срок доступа закончился'); return Promise.resolve(); }
      busy = true; host.lock(true);
      var owner = host.scope();
      payload.scope = owner;
      if (form) {
        form.querySelector('[type="submit"]').disabled = true;
        form.querySelector('.payment-form-error').textContent = '';
      }
      return root.RemindersApi.invoke(method, payload).then(function () {
        if (owner !== host.scope()) return;
        generation++; s.data = null;
        if (form || method === 'pause' || method === 'remove') host.close();
        host.toast(method === 'complete' ? 'Выполнено' : 'Сохранено');
        if (method === 'complete' && host.animateComplete) return host.animateComplete(payload.occurrence_id).then(function () { if (owner === host.scope()) return load(); });
        return load();
      }).catch(function (err) {
        if (owner !== host.scope()) return;
        if (form && form.isConnected) form.querySelector('.payment-form-error').textContent = err.message;
        else host.toast(err.message || 'Не удалось сохранить');
      }).finally(function () {
        busy = false; host.lock(false);
        if (form) form.querySelector('[type="submit"]').disabled = false;
      });
    }
    function action(action, node) {
      if (busy) return;
      reset();
      var id = node.getAttribute('data-id');
      var p = s.data && s.data.reminders.find(function (x) { return x.id === id; });
      if (action === 'reminder-cancel') return host.close();
      if (action === 'reminder-retry') return load();
      if (action === 'reminder-day') { s.selected = node.getAttribute('data-date'); s.filter = 'date'; s.month = s.selected.slice(0, 7); return paint(); }
      if (action === 'reminder-expand') { s.expanded = !s.expanded; return paint(); }
      if (action === 'reminder-filter' || action === 'reminder-upcoming') {
        s.filter = action === 'reminder-upcoming' ? 'upcoming' : node.getAttribute('data-filter');
        if (!['today', 'upcoming', 'overdue'].includes(s.filter)) return;
        if (s.filter === 'today' || s.filter === 'upcoming') {
          s.selected = root.Fmt.todayIso();
          if (s.month !== s.selected.slice(0, 7)) { s.month = s.selected.slice(0, 7); return load(); }
        }
        return paint();
      }
      if (action === 'reminder-week' || action === 'reminder-month') {
        var delta = Number(node.getAttribute('data-delta')), day = new Date(s.selected + 'T12:00:00Z');
        if (action === 'reminder-week') day.setUTCDate(day.getUTCDate() + delta * 7);
        else {
          var month = C.shift(s.month, delta), anchor = day.getUTCDate();
          day = new Date(month + '-01T12:00:00Z');
          day.setUTCDate(Math.min(anchor, Number(C.end(month).slice(-2))));
        }
        var selected = day.toISOString().slice(0, 10), nextMonth = selected.slice(0, 7);
        if (nextMonth < '2000-01' || nextMonth > '2100-12') return;
        var changed = s.month !== nextMonth;
        s.month = nextMonth; s.selected = selected; s.filter = 'date';
        return changed ? load() : paint();
      }
      if (action === 'reminder-new' || action === 'reminder-edit') {
        if (host.expired()) return host.toast('Срок доступа закончился');
        if (id && !p) return;
        formScope = scope;
        formSnapshot = p ? JSON.parse(JSON.stringify(p)) : null;
        formKey = root.crypto && root.crypto.randomUUID ? root.crypto.randomUUID() : 'reminder-' + Date.now() + '-' + Math.random();
        return host.sheet(V.form(p, s.selected || root.Fmt.todayIso(), s.timezone));
      }
      if (action === 'reminder-complete') {
        var o = s.data && s.data.occurrences.find(function (x) { return x.id === id; });
        if (o) return mutate('complete', {
          occurrence_id: o.id, date: o.date, timezone: s.timezone, idempotency_key: o.id
        });
        return;
      }
      if (!p) return;
      if (action === 'reminder-pause') return mutate('pause', { id: id, paused: !p.paused });
      if (action === 'reminder-delete') {
        var owner = scope;
        return host.confirm('Удалить напоминание «' + p.title + '» и его будущие события?').then(function (ok) {
          if (ok && owner === host.scope()) return mutate('remove', { id: id });
        });
      }
    }
    function submit(form) {
      if (busy) return;
      if (formScope !== host.scope()) {
        host.close(); return host.toast('Пользователь изменился. Откройте форму заново');
      }
      var v = form.elements, p;
      try {
        var unit = v.repeat.value;
        var weekdays = Array.from(form.querySelectorAll('[name="weekday"]:checked')).map(function (n) { return Number(n.value); });
        p = root.RemindersApi.validate({
          id: form.getAttribute('data-id') || undefined,
          title: v.title.value.trim(), description: v.description.value.trim(),
          date: v.date.value, time: v.time.value, timezone: v.timezone.value.trim(),
          priority: v.priority.value,
          repeat: unit === 'once' ? null : {
            unit: unit, interval: Number(v.interval.value), weekdays: unit === 'week' ? weekdays : []
          },
          notifications: v.notifications.value.trim() ? Array.from(new Set(v.notifications.value.split(',').map(function (n) {
            return n.trim() === '' ? NaN : Number(n.trim());
          }))) : []
        });
      } catch (err) { form.querySelector('.payment-form-error').textContent = err.message; return; }
      if (formSnapshot && formSnapshot.server) p.server = formSnapshot.server;
      return mutate('save', { reminder: p, idempotency_key: formKey }, form);
    }
    return { homeHtml:homeHtml, loadHome:loadHome, open: function () { host.enter(); reset(); return load(); }, refresh: load, action: action, submit: submit };
  } };
})(window);
