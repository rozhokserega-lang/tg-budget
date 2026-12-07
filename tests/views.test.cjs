const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

function setup() {
  const context = { window: {} };
  context.window.localStorage = { getItem: () => null };
  context.window.I18n = { t: (s, args) => s.replace(/\{(\w+)\}/g, (_, k) => args?.[k] ?? k), locale: () => 'ru', plural: (_, n) => String(n), locales: [{ code: 'ru', name: 'Русский' }] };
  context.I18n = context.window.I18n;
  for (const file of ['format', 'state', 'recurring', 'views']) {
    runInNewContext(readFileSync(require.resolve(`../src/${file}.js`), 'utf8'), context);
    Object.assign(context, context.window);
  }
  context.State.get().month = '2025-01';
  return context;
}
const categories = [
  { id: 'zero-a', name: 'Empty A', fact: 0 },
  { id: 'equal-a', name: 'Equal A', fact: 30 },
  { id: 'max', name: 'Maximum', fact: 50 },
  { id: 'equal-b', name: 'Equal B', fact: 30 },
  { id: 'zero-b', name: 'Empty B', fact: 0 },
];
function home(ctx, cats = categories) {
  return ctx.Views.renderSummary({ categories: cats, income: 0, expense: 0, balance: 0 }, null, null, [], 'list');
}
function renderedCategoryIds(html) { return [...html.matchAll(/data-cat-id="([^"]+)"/g)].map(m => m[1]); }
function tx(id, date, created, extra = {}) {
  return { id, occurred_on: date, created_at: created, category_id: 'food', categories: { name: 'Food', kind: 'expense' }, amount: 10, note: `note-${id}`, ...extra };
}

test('home default keeps original category order including zeroes', () => {
  const ctx = setup();
  const before = JSON.stringify(categories);
  assert.deepEqual(renderedCategoryIds(home(ctx)), categories.map(c => c.id));
  assert.equal(JSON.stringify(categories), before);
});
test('amount sorting hides zeroes, ties preserve source order; reveal adds zeroes last', () => {
  const ctx = setup();
  ctx.State.get().homeCategorySort = 'amount';
  const before = JSON.stringify(categories);
  let html = home(ctx);
  assert.deepEqual(renderedCategoryIds(html), ['max', 'equal-a', 'equal-b']);
  assert.match(html, /Показать пустые категории \(2\)/);
  ctx.State.get().homeShowEmpty = true;
  html = home(ctx);
  assert.deepEqual(renderedCategoryIds(html), ['max', 'equal-a', 'equal-b', 'zero-a', 'zero-b']);
  assert.match(html, /Скрыть пустые категории \(2\)/);
  assert.equal(JSON.stringify(categories), before);
});
test('all-zero month has empty state and reveal; month sums determine new order', () => {
  const ctx = setup();
  ctx.State.get().homeCategorySort = 'amount';
  assert.match(home(ctx, categories.filter(c => c.fact === 0)), /Расходов за этот месяц нет/);
  assert.deepEqual(renderedCategoryIds(home(ctx, [{ id: 'equal-b', fact: 90 }, { id: 'max', fact: 5 }])), ['equal-b', 'max']);
  assert.doesNotMatch(home(ctx, [{ id: 'only', fact: 10 }]), /data-action="home-empty-toggle"/);
});
test('home shows the upcoming payment banner for a due recurring payment', () => {
  const ctx = setup();
  const plans = {
    recurring: [{
      id: 'rent', name: 'Аренда', amount: 1234,
      day_of_month: new Date().getDate(), reminder_days: 1, active: true,
    }],
  };
  const html = ctx.Views.renderSummary({ categories: [], income: 0, expense: 0, balance: 0 }, plans, null, [], 'list');
  assert.match(html, /<div class="due">/);
  assert.match(html, /Аренда/);
  assert.match(html, /data-action="pay-due" data-id="rent"/);
  assert.match(html, /data-action="dismiss-due"/);
});
test('home shows the upcoming payment banner for a REST module occurrence', () => {
  const ctx = setup();
  const today = ctx.Fmt.todayIso();
  const plans = {
    recurring: [],
    restPayments: {
      payments: [{ id: 'internet', name: 'Интернет', amount: 500, category_id: 'net', reminders: [1] }],
      occurrences: [{ id: 'occurrence-1', payment_id: 'internet', due_on: today, amount: 500, name: 'Интернет', category_id: 'net' }],
    },
  };
  const html = ctx.Views.renderSummary({ categories: [], income: 0, expense: 0, balance: 0 }, plans, null, [], 'list');
  assert.match(html, /<div class="due">/);
  assert.match(html, /Интернет/);
  assert.match(html, /data-action="pay-due" data-id="occurrence-1" data-source="rest"/);
});

test('home REST banner prefers the newer occurrence and skips paused payments', () => {
  const ctx = setup();
  const today = ctx.Fmt.todayIso();
  const plans = {
    recurring: [{ id: 'old', name: 'Интернет', amount: 500, day_of_month: new Date().getDate(), reminder_days: 1, active: true }],
    restPayments: {
      payments: [
        { id: 'internet', name: 'Интернет', amount: 500, category_id: 'net', reminders: [1] },
        { id: 'paused', name: 'Пауза', amount: 100, category_id: 'net', reminders: [1], paused: true },
      ],
      occurrences: [
        { id: 'occurrence-1', payment_id: 'internet', due_on: today, amount: 500, name: 'Интернет', category_id: 'net' },
        { id: 'occurrence-2', payment_id: 'paused', due_on: today, amount: 100, name: 'Пауза', category_id: 'net' },
      ],
    },
  };
  const html = ctx.Views.renderSummary({ categories: [], income: 0, expense: 0, balance: 0 }, plans, null, [], 'list');
  assert.match(html, /data-action="pay-due" data-id="occurrence-1" data-source="rest"/);
  assert.doesNotMatch(html, /data-id="old"/);
  assert.doesNotMatch(html, /Пауза/);
});

test('home income and expense cards open the matching add form', () => {
  const ctx = setup();
  const html = home(ctx);
  assert.match(html, /<button type="button" class="hero__item" data-action="go-add-kind" data-kind="income">/);
  assert.match(html, /<button type="button" class="hero__item" data-action="go-add-kind" data-kind="expense">/);
});
test('home has a square receipt scanner next to the category view toggle', () => {
  const ctx = setup();
  const html = home(ctx);
  assert.match(html, /class="categories-title">Категории<\/h2>/);
  assert.match(html, /class="categories-actions"/);
  assert.match(html, /class="home-scan-btn" data-action="scan-receipt-home"/);
  assert.match(html, /Сканировать чек/);
  assert.doesNotMatch(html, /class="scan-btn scan-btn--primary home-scan"/);
  const head = html.slice(html.indexOf('categories-section__head'), html.indexOf('home-category-sort'));
  assert.match(head, /home-scan-btn/);
  assert.match(head, /categories-view-toggle/);
  const quick = ctx.Views.renderQuickActions(0);
  assert.match(quick, /data-quick="receipt-photo"/);
  assert.match(quick, /Фото чека/);
  assert.doesNotMatch(quick, /goal-new|debt-new|wish-new/);
  const pages = quick.split('<div class="quick-actions__page"').slice(1);
  assert.deepEqual(pages.map(page => (page.match(/data-quick=/g) || []).length), [4, 5, 2]);
  assert.match(quick, /data-page="2"/);
  assert.match(quick, /data-quick="settings"/);
  assert.match(quick, /data-quick="repeat-last"/);
  assert.match(quick, /Повторить последнюю/);
});
test('solo expense form hides the shared-expense toggle', () => {
  const ctx = setup();
  ctx.State.get().member = { households: { mode: 'solo' } };
  const solo = ctx.Views.renderForm({ kind: 'expense', is_shared: true });
  assert.doesNotMatch(solo, /name="is_shared"/);
  assert.doesNotMatch(solo, /Общий расход/);
  ctx.State.get().member = { households: { mode: 'pair' } };
  const pair = ctx.Views.renderForm({ kind: 'expense', is_shared: true });
  assert.match(pair, /name="is_shared"/);
  assert.match(pair, /Общий расход/);
});
test('finance groups newest days and creation times first without mutating input', () => {
  const ctx = setup();
  const rows = [tx('old', '2025-01-01', '2025-01-01T03:00:00Z'), tx('a', '2025-01-03', '2025-01-03T02:00:00Z'), tx('b', '2025-01-03', '2025-01-03T06:00:00Z'), tx('tie', '2025-01-03', '2025-01-03T06:00:00Z')];
  const before = JSON.stringify(rows);
  const html = ctx.Views.txResults(rows, {});
  assert.deepEqual([...html.matchAll(/data-tx-id="([^"]+)"/g)].map(m => m[1]), ['b', 'tie', 'a', 'old']);
  assert.equal((html.match(/class="tx-group"/g) || []).length, 2);
  assert.equal(JSON.stringify(rows), before);
});
test('finance history shows three newest days first and reveals the rest in batches', () => {
  const ctx = setup();
  const rows = Array.from({ length: 7 }, (_, i) => tx('d' + i, '2025-01-0' + (i + 1), '2025-01-0' + (i + 1) + 'T10:00:00Z'));
  const first = ctx.Views.txResults(rows, {}, 3);
  assert.equal((first.match(/class="tx-group"/g) || []).length, 3);
  assert.match(first, /data-tx-id="d6"/);
  assert.doesNotMatch(first, /data-tx-id="d3"/);
  assert.match(first, /id="tx-more" data-action="tx-more"/);
  const second = ctx.Views.txResults(rows, {}, 6);
  assert.equal((second.match(/class="tx-group"/g) || []).length, 6);
  assert.match(second, /data-tx-id="d1"/);
  assert.match(second, /id="tx-more"/);
  const all = ctx.Views.txResults(rows, {}, 9);
  assert.equal((all.match(/class="tx-group"/g) || []).length, 7);
  assert.doesNotMatch(all, /id="tx-more"/);
  assert.equal((ctx.Views.renderTxList(rows, {}, 'expense', 3).match(/class="tx-group"/g) || []).length, 3);
});
test('finance category is primary static text, description secondary and edit beside delete', () => {
  const ctx = setup();
  const html = ctx.Views.txResults([tx('id', '2025-01-01', '', { note: '<coffee>' })], {});
  assert.match(html, /finance-operation__name">Food/);
  assert.match(html, /finance-operation__note">&lt;coffee&gt;/);
  assert.doesNotMatch(html, /data-cat-link/);
  assert.match(html, /data-action="edit-tx" data-id="id"/);
  assert.match(html, /data-tx-delete="id"/);
  assert.doesNotMatch(ctx.Views.txResults([tx('local', '2025-01-01', '', { _local: true })], {}), /data-action="edit-tx"/);
});
test('finance keeps filters, empty results and local Today/Yesterday labels', () => {
  const ctx = setup();
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const rows = [tx('today', ctx.Fmt.isoDate(now), '', { note: '' }), tx('yesterday', ctx.Fmt.isoDate(yesterday), '')];
  const html = ctx.Views.txResults(rows, {});
  assert.match(html, /tx-group__title">Сегодня/);
  assert.match(html, /tx-group__title">Вчера/);
  assert.match(html, /finance-operation__note"><\/span>/);
  const filtered = ctx.Views.txResults(rows, { q: 'note-yesterday' });
  assert.doesNotMatch(filtered, /data-tx-id="today"/);
  assert.match(filtered, /data-tx-id="yesterday"/);
  assert.match(ctx.Views.txResults(rows, { q: 'missing' }), /Ничего не найдено/);
  assert.match(ctx.Views.txResults([], {}), /Записей нет/);
});
test('finance filters by operation kind and highlights the matching overview card', () => {
  const ctx = setup();
  const rows = [
    tx('income', '2025-01-02', '', { category_id: 'salary', categories: { name: 'Salary', kind: 'income' }, amount: 100 }),
    tx('expense', '2025-01-01', '', { amount: 20 }),
  ];
  const html = ctx.Views.renderTxList(rows, { kind: 'income' });
  assert.match(html, /data-tx-id="income"/);
  assert.doesNotMatch(html, /data-tx-id="expense"/);
  assert.doesNotMatch(html, /finance-heading|<h1>Финансы/);
  assert.match(html, /Доходы · Найдено: 1/);
  assert.match(html, /<button type="button" data-action="tx-kind" data-kind="income" aria-pressed="true" class="finance-stat finance-stat--income finance-stat--active">/);
  assert.match(html, /<button type="button" data-action="tx-kind" data-kind="expense" aria-pressed="false" class="finance-stat finance-stat--expense">/);
  const expenses = ctx.Views.txResults(rows, { kind: 'expense' });
  assert.match(expenses, /data-tx-id="expense"/);
  assert.doesNotMatch(expenses, /data-tx-id="income"/);
  assert.match(expenses, /Расходы · Найдено: 1/);
});
test('finance chart switches income, expense and balance independently of the list filter', () => {
  const ctx = setup();
  const rows = [
    tx('salary', '2025-01-05', '', { category_id: 'salary', categories: { name: 'Salary', kind: 'income' }, amount: 100 }),
    tx('gift', '2025-01-04', '', { category_id: 'gift', categories: { name: 'Gift', kind: 'income' }, amount: 50 }),
    tx('food', '2025-01-03', '', { category_id: 'food', categories: { name: 'Food', kind: 'expense' }, amount: 20 }),
    tx('taxi', '2025-01-02', '', { category_id: 'taxi', categories: { name: 'Taxi', kind: 'expense' }, amount: 10 }),
  ];
  const income = ctx.Views.renderTxList(rows, { kind: null }, 'income');
  assert.match(income, /data-kind="income" aria-pressed="true"/);
  assert.match(income, /Доходы за месяц/);
  assert.match(income, /\+150/);
  assert.match(income, /Salary/);
  assert.match(income, /Gift/);
  assert.match(income, /Salary<\/span><small>67%<\/small>/);
  assert.match(income, /Gift<\/span><small>33%<\/small>/);
  assert.equal((income.match(/finance-ring__segment/g) || []).length, 2);
  assert.match(income, /stroke="#54ef9c"/);
  assert.match(income, /stroke="#6cb8ff"/);
  assert.doesNotMatch(income, /#7fe3c1/);
  assert.match(income, /--circ:439\.82/);
  assert.match(income, /--segment-delay:0ms/);
  assert.match(income, /--segment-delay:80ms/);

  const balance = ctx.Views.renderTxList(rows, { kind: null }, 'balance');
  assert.match(balance, /data-kind="balance" aria-pressed="true"/);
  assert.match(balance, /data-tx-id="salary"/);
  assert.match(balance, /data-tx-id="food"/);
  assert.match(balance, /Доходы<\/span><small>83%<\/small>/);
  assert.match(balance, /Расходы<\/span><small>17%<\/small>/);
  assert.match(balance, /Остаток/);

  const expense = ctx.Views.renderTxList(rows, { kind: null }, 'expense');
  assert.match(expense, /data-kind="expense" aria-pressed="true"/);
  assert.match(expense, /Траты за месяц/);
  assert.match(expense, /Food/);
  assert.match(expense, /Taxi/);
  assert.match(expense, /Food<\/span><small>67%<\/small>/);

  const empty = ctx.Views.renderTxList([], {}, 'balance');
  assert.match(empty, /Пока нет данных/);
  assert.doesNotMatch(empty, /NaN/);
  assert.doesNotMatch(empty, /finance-ring__segment/);
});
test('plans removes the heading controls and keeps creation in the empty state', () => {
  const ctx = setup();
  const html = ctx.Views.renderPlans({ goals: [], debts: [], wishes: [], recurring: [] }, 'goals');
  assert.doesNotMatch(html, /<h1>Планы<\/h1>/);
  assert.doesNotMatch(html, /class="plans-heading"|class="plans-create"/);
  assert.match(html, /data-action="plan-add"/);
});

test('home shows the latest confirmed expenses first and keeps edit/delete', () => {
  const ctx = setup();
  const rows = [tx('older', '2025-01-01', ''), tx('newer', '2025-01-03', '')];
  const html = ctx.Views.categoryTxList(rows, true, 'food');
  assert.ok(html.indexOf('data-id="newer"') < html.indexOf('data-id="older"'));
  assert.doesNotMatch(html, /tx-group/);
  assert.match(html, /data-action="edit-tx" data-id="older"/);
  assert.match(html, /data-tx-delete="older"/);
  const income = ctx.Views.categoryTxList([tx('i', '2025-01-01', '', { categories: { kind: 'income' } })], true, 'salary');
  assert.doesNotMatch(income, /edit-tx|data-tx-delete/);
  const local = ctx.Views.categoryTxList([tx('local', '2025-01-01', '', { _local: true })], true, 'food');
  assert.doesNotMatch(local, /edit-tx|data-tx-delete/);
});

test('home category shows five latest expenses and view all only when there are more', () => {
  const ctx = setup();
  const rows = Array.from({ length: 7 }, (_, i) => tx('id' + i, '2025-01-0' + (i + 1), '2025-01-0' + (i + 1) + 'T10:00:00Z'));
  const html = ctx.Views.categoryTxList(rows, true, 'food');
  assert.equal((html.match(/class="cat-tx__row"/g) || []).length, 5);
  assert.match(html, /data-action="open-cat-tx" data-id="food"/);
  assert.match(html, /Посмотреть все/);
  assert.ok(html.indexOf('note-id6') < html.indexOf('note-id5'));
  assert.ok(html.indexOf('note-id5') < html.indexOf('note-id4'));
  assert.doesNotMatch(ctx.Views.categoryTxList(rows.slice(0, 5), true, 'food'), /Посмотреть все/);
});
test('shared edit form preserves values, escapes user text and offers explicit save/cancel only', () => {
  const ctx = setup();
  const row = tx('id', '2025-01-01', '', { note: '"><script>' });
  const html = ctx.Views.renderEditForm(row);
  assert.match(html, /data-form="edit-tx"/);
  assert.match(html, /name="category_id" value="food"/);
  assert.match(html, /name="amount"[^>]*value="10"/);
  assert.match(html, /name="occurred_on"[^>]*value="2025-01-01"/);
  assert.match(html, /&quot;&gt;&lt;script&gt;/);
  assert.match(html, /data-action="cancel-edit-tx"/);
  assert.doesNotMatch(html, /\smax=|data-sheet-close|<script>/);
});

test('subscription settings are hidden while subscriptions are disabled', () => {
  const ctx = setup();
  ctx.State.setMember({ id: 'm1', name: 'Тест', households: { name: 'Семья', plan_until: '2000-01-01T00:00:00.000Z' } });
  assert.equal(ctx.State.subscriptionsEnabled(), false);
  assert.equal(ctx.State.isExpired(), false);
  const home = ctx.Views.renderSettings();
  assert.doesNotMatch(home, /Подписка и промокоды/);
  const subscription = ctx.Views.renderSettings('subscription');
  assert.doesNotMatch(subscription, /Продлить за звёзды|Промокод/);
});

test('interface settings persist block order per member and render home in that order', () => {
  const ctx = setup(), stored = new Map();
  ctx.window.localStorage = { getItem: k => stored.get(k), setItem: (k,v) => stored.set(k,v) };
  ctx.State.setMember({id:'a'});
  ctx.State.setHomeOrder(['categories', 'balance', 'forecast', 'plans', 'partners']);
  assert.ok(home(ctx).indexOf('categories-section') < home(ctx).indexOf('class="hero'));
  assert.match(ctx.Views.renderSettings('interface'), /Настройка главной страницы/);
  ctx.State.setMember({id:'b'});
  assert.equal(ctx.State.homeOrder()[0], 'balance');
  ctx.State.setMember({id:'a'});
  assert.equal(ctx.State.homeOrder()[0], 'categories');
  assert.match(home(ctx), /data-action="home-category-sort"/);
});
test('plans removes top create control but keeps creation for empty and populated lists', () => {
  const ctx = setup();
  for (const goals of [[], [{id:'g', name:'Goal', saved:0, target:100}]]) {
    const html = ctx.Views.renderPlans({goals}, 'goals');
    assert.doesNotMatch(html, /class="plans-create"/);
    assert.match(html, /data-action="plan-add"/);
  }
});
test('add form shows photo QR scanning and a removable receipt chip', () => {
  const ctx = setup();
  ctx.State.get().categories = [{ id: 'food', name: 'Food', kind: 'expense' }];
  const html = ctx.Views.renderForm({ kind: 'expense', is_shared: true });
  assert.match(html, /data-action="pick-receipt-photo"/);
  assert.match(html, /Распознать QR с фото/);
  const withReceipt = ctx.Views.renderForm({
    kind: 'expense', is_shared: true,
    receipt: { date: '2026-10-22', sum: 12.5 },
  });
  assert.match(withReceipt, /receipt-chip/);
  assert.match(withReceipt, /22\.10\.2026/);
  assert.match(withReceipt, /data-action="clear-receipt"/);
  assert.doesNotMatch(withReceipt, /data-action="pick-receipt-photo"/);
});

test('profile shows the home screen shortcut only when Telegram reports support', () => {
  const ctx = setup();
  assert.doesNotMatch(ctx.Views.renderSettings(), /data-action="add-home-screen"/);

  ctx.State.get().homeScreenStatus = 'unsupported';
  assert.doesNotMatch(ctx.Views.renderSettings(), /data-action="add-home-screen"/);

  ctx.State.get().homeScreenStatus = 'missed';
  const missed = ctx.Views.renderSettings();
  assert.match(missed, /data-action="add-home-screen"/);
  assert.match(missed, /Добавить на главный экран/);
  assert.match(missed, /Открывайте бюджет в один тап/);
  assert.doesNotMatch(missed, /aria-disabled="true"/);

  ctx.State.get().homeScreenStatus = 'unknown';
  assert.match(ctx.Views.renderSettings(), /data-action="add-home-screen"/);

  ctx.window.Tg = { platform: () => 'android' };
  assert.match(ctx.Views.renderSettings(), /Подтвердите в системном окне Android/);
  ctx.window.Tg = { platform: () => 'ios' };
  assert.match(ctx.Views.renderSettings(), /Открывайте бюджет в один тап/);

  ctx.State.get().homeScreenStatus = 'added';
  const added = ctx.Views.renderSettings();
  assert.match(added, /Приложение на главном экране/);
  assert.match(added, /Ярлык уже добавлен/);
  assert.match(added, /aria-disabled="true"/);
});

test('family settings switches the split from the current month and hides it in solo mode', () => {
  const ctx = setup();
  ctx.State.get().member = {
    id: 'm1', name: 'Аня',
    households: { id: 'h1', name: 'Наша семья', mode: 'pair', split_mode: 'proportional', month_split_mode: 'proportional', invite_code: 'demo1234' },
  };

  const proportional = ctx.Views.renderSettings('family');
  assert.match(proportional, /data-action="split-mode" data-mode="proportional"/);
  assert.match(proportional, /data-action="split-mode" data-mode="equal"/);
  assert.match(proportional, /data-action="split-mode" data-mode="none"/);
  assert.match(proportional, /class="segment segment--active" data-action="split-mode" data-mode="proportional"/);
  assert.match(proportional, /Действует с текущего месяца и на будущие\. Прошлые месяцы не меняются\./);
  assert.match(proportional, /Деление общих трат/);

  ctx.State.get().member.households.month_split_mode = 'equal';
  const equal = ctx.Views.renderSettings('family');
  assert.match(equal, /class="segment segment--active" data-action="split-mode" data-mode="equal"/);

  ctx.State.get().member.households.month_split_mode = 'none';
  const none = ctx.Views.renderSettings('family');
  assert.match(none, /class="segment segment--active" data-action="split-mode" data-mode="none"/);
  assert.match(none, /settings-row__value">Не делить</);

  ctx.State.get().member.households.mode = 'solo';
  assert.doesNotMatch(ctx.Views.renderSettings('family'), /data-action="split-mode"/);
});

test('family settings exposes editable member and household names', () => {
  const ctx = setup();
  ctx.State.get().member = {
    id: 'm1', name: 'Аня',
    households: { id: 'h1', name: 'Наша семья', mode: 'pair', split_mode: 'proportional', month_split_mode: 'proportional' },
  };
  const html = ctx.Views.renderSettings('family');
  assert.match(html, /data-form="profile"/);
  assert.match(html, /name="member_name"[^>]*value="Аня"/);
  assert.match(html, /name="household_name"[^>]*value="Наша семья"/);
  assert.match(html, /Имена/);
});

test('summary split label follows the month payload, not the household default', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', paid_shared: 100, share: 50, balance: 50 }];
  const equal = ctx.Views.renderSummary({ income: 0, expense: 0, balance: 0, split_mode: 'equal', categories: [], members }, null, null, [], 'list');
  assert.match(equal, /Как делим: Поровну/);
  const proportional = ctx.Views.renderSummary({ income: 0, expense: 0, balance: 0, split_mode: 'proportional', categories: [], members }, null, null, [], 'list');
  assert.match(proportional, /Как делим: Пропорционально доходу/);
});

test('none split hides the partner settlement entirely', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', paid_shared: 100, share: 0, balance: 0 }];
  const html = ctx.Views.renderSummary({ income: 200, expense: 100, balance: 100, split_mode: 'none', categories: [], members }, null, null, [], 'list');
  assert.doesNotMatch(html, /Между партнёрами/);
  assert.doesNotMatch(html, /class="partner"/);
  assert.doesNotMatch(html, /Как делим:/);
  assert.match(html, /Остаток за месяц/);
  assert.match(html, /data-action="open-report"/);
});

test('month title opens the overall monthly summary', () => {
  const ctx = setup();
  const html = home(ctx);
  assert.match(html, /class="month-nav__label" data-action="open-months"/);
  assert.match(html, /Выбрать месяц/);
});

test('monthly overview shows period, per-month totals and marks the selected month', () => {
  const ctx = setup();
  ctx.State.get().month = '2026-09';
  const html = ctx.Views.renderMonths(['2026-08', '2026-09', '2026-10'], {
    '2026-08': { income: 100, expense: 40, balance: 60 },
    '2026-09': { income: 0, expense: 0, balance: 0 },
    '2026-10': { income: 300, expense: 120, balance: 180 },
  }, 3);
  assert.match(html, /Общая сводка/);
  assert.match(html, /data-action="months-period" data-period="3" aria-pressed="true"/);
  assert.match(html, /data-action="months-select" data-month="2026-09" aria-pressed="true"/);
  assert.match(html, /data-action="months-back"/);
  assert.match(html, /months-total__grid/);
  assert.match(html, /240/);
  assert.match(html, /180/);
});

test('monthly overview explains loading and offers retry after failures', () => {
  const ctx = setup();
  const loading = ctx.Views.renderMonths(['2026-09', '2026-10'], {}, 3);
  assert.match(loading, /Загружаем сводку…/);
  assert.doesNotMatch(loading, /months-total__grid/);
  assert.match(loading, /data-month="2026-09"/);
  const failed = ctx.Views.renderMonths(['2026-09'], { '2026-09': null }, 3);
  assert.match(failed, /Не удалось загрузить часть месяцев/);
  assert.match(failed, /data-action="months-retry"/);
});

test('home edit mode shows every block with keyboard reorder controls and inert content', () => {
  const ctx = setup();
  const normal = home(ctx);
  assert.doesNotMatch(normal, /data-action="home-edit"/);
  assert.match(ctx.Views.renderSettings('interface'), /data-action="home-edit"/);
  assert.doesNotMatch(normal, /data-action="home-edit-save"/);
  assert.doesNotMatch(normal, /data-home-block=/);

  ctx.State.get().homeEdit = true;
  ctx.State.get().homeDraft = ['categories', 'balance', 'partners', 'forecast'];
  const html = home(ctx);
  const ids = [...html.matchAll(/data-home-block="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(ids, ['categories', 'balance', 'partners', 'forecast']);
  assert.match(html, /data-action="home-edit-save"/);
  assert.match(html, /data-action="home-edit-cancel"/);
  assert.match(html, /data-action="home-edit-reset"/);
  assert.match(html, /data-action="home-move" data-home-edit data-id="categories" data-dir="up"[^>]*disabled/);
  assert.match(html, /data-action="home-move" data-home-edit data-id="forecast" data-dir="down"[^>]*disabled/);
  assert.match(html, /class="home-block__content" inert/);
  assert.match(html, /Переместить «Категории» выше/);
  assert.match(html, /Между партнёрами/);
  assert.match(html, /Нет данных для этого блока/);
});

test('custom cover fills the hero and appearance offers upload, crop and reset', () => {
  const ctx = setup();
  const custom = { id: 'custom', name: 'Своё фото', file: 'blob:local-cover', tone: 'dark', custom: true };
  ctx.window.Covers = {
    list: [{ id: 'default', name: 'Стандартная' }, { id: 'blue', name: 'Синий', file: 'covers/blue.webp', tone: 'dark' }],
    id: () => 'custom',
    current: () => custom,
    custom: () => custom,
    set: () => true,
    clearCustom: () => Promise.resolve(),
  };
  const html = home(ctx);
  assert.match(html, /class="hero hero--cover hero--custom"/);
  assert.match(html, /background-image:url\('blob:local-cover'\)/);

  const appearance = ctx.Views.renderSettings('appearance');
  assert.match(appearance, /data-action="pick-cover-file"/);
  assert.match(appearance, /data-cover-file/);
  assert.match(appearance, /data-cover="custom"/);
  assert.match(appearance, /Убрать своё фото/);
  assert.match(appearance, /Своё фото хранится только на этом устройстве/);

  const editor = ctx.Views.renderCoverEditor();
  assert.match(editor, /data-cover-preview/);
  assert.match(editor, /data-cover-zoom/);
  assert.match(editor, /data-cover-x/);
  assert.match(editor, /data-cover-y/);
  assert.match(editor, /data-action="apply-cover"/);
  assert.match(editor, /data-sheet-close/);
});

test('home sorting stays visible in a styled dropdown and reflects the active mode', () => {
  const ctx = setup();
  let html = home(ctx);
  assert.match(html, /<details class="category-picker home-category-sort__picker">/);
  assert.match(html, /<summary aria-label="Сортировка категорий"/);
  assert.match(html, /data-action="home-category-sort" data-sort="default" aria-pressed="true"/);
  assert.match(html, /data-action="home-category-sort" data-sort="amount" aria-pressed="false"/);
  ctx.State.get().homeCategorySort = 'amount';
  html = home(ctx);
  assert.match(html, /data-sort="amount" aria-pressed="true"/);
  assert.match(html, /category-picker__current">По сумме</);
  assert.deepEqual(renderedCategoryIds(html), ['max', 'equal-a', 'equal-b']);
});

test('interface settings keep their sorting preference', () => {
  const ctx = setup();
  let html = ctx.Views.renderSettings('interface');
  assert.match(html, /home-category-sort__label">Сортировка</);
  assert.match(html, /<select[^>]*data-home-category-sort[^>]*aria-label="Сортировка категорий"/);
  assert.match(html, /<option value="default" selected>По умолчанию<\/option>/);
  assert.doesNotMatch(html, /data-action="home-category-sort"/);

  ctx.State.get().homeCategorySort = 'amount';
  html = ctx.Views.renderSettings('interface');
  assert.match(html, /<option value="amount" selected>По сумме<\/option>/);
});

test('appearance offers system, light and dark theme choices', () => {
  const ctx = setup();
  let html = ctx.Views.renderSettings('appearance');
  assert.match(html, /data-theme-pref/);
  assert.match(html, /<option value="system" selected>Система<\/option>/);
  assert.match(html, /<option value="light">Светлая<\/option>/);
  assert.match(html, /<option value="dark">Тёмная<\/option>/);

  ctx.State.setThemeMode('dark');
  html = ctx.Views.renderSettings('appearance');
  assert.match(html, /<option value="dark" selected>Тёмная<\/option>/);

});

test('monthly report breaks income and spending down by member', () => {
  const ctx = setup();
  ctx.State.get().member = { id: 'm1', name: 'Маша' };
  const members = [
    { id: 'm1', name: 'Маша', income: 48137, paid_shared: 55140.85, personal: 29775, share: 18237.93, balance: 36902.92 },
    { id: 'm2', name: 'Сергей', income: 136992, paid_shared: 15000, personal: 43104.08, share: 51902.92, balance: -36902.92 },
  ];
  const html = ctx.Views.renderReport({
    income: 185129, expense: 143019.93, balance: 42109.07, split_mode: 'proportional', members,
  }, '2026-11');
  assert.match(html, /report-hero/);
  assert.match(html, /report-bar__fill--income/);
  assert.match(html, /report-bar__fill--expense/);
  assert.match(html, /Отчёт за месяц/);
  assert.match(html, /data-action="report-back"/);
  assert.match(html, /Заработано/);
  assert.match(html, /Потрачено/);
  assert.match(html, /Доля общих/);
  assert.match(html, /Взаиморасчёт/);
  assert.match(html, /Маша · вы/);
  assert.match(html, /Сергей/);
  assert.match(html, /48[\s\u00a0]*137/);
  assert.match(html, /84[\s\u00a0]*915/);
  assert.match(html, /вернуть/);
  assert.match(html, /должен/);
});

test('monthly report hides the shared split when expenses are not divided', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', income: 200, paid_shared: 100, personal: 50, share: 0, balance: 0 }];
  const html = ctx.Views.renderReport({ income: 200, expense: 150, balance: 50, split_mode: 'none', members }, '2026-09');
  assert.match(html, /Остаток/);
  assert.doesNotMatch(html, /Доля общих/);
  assert.doesNotMatch(html, /Взаиморасчёт/);
  assert.doesNotMatch(html, /report-donut/);
});

test('finance screen also links to the monthly report', () => {
  const ctx = setup();
  const html = ctx.Views.renderTxList([], {}, 'expense', 3);
  assert.match(html, /data-action="open-report"/);
  assert.match(html, /Отчёт за месяц/);
});

test('monthly report charts expenses by day and marks the peak', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', income: 1000, paid_shared: 0, personal: 1000, share: 0, balance: 0 }];
  const transactions = [
    { occurred_on: '2026-11-02', amount: 100, categories: { kind: 'expense' } },
    { occurred_on: '2026-11-15', amount: 600, categories: { kind: 'expense' } },
    { occurred_on: '2026-11-15', amount: 300, categories: { kind: 'expense' } },
    { occurred_on: '2026-11-20', amount: 50, categories: { kind: 'income' } },
  ];
  const html = ctx.Views.renderReport({
    income: 1000, expense: 1000, balance: 0, split_mode: 'proportional', categories: [], members,
  }, '2026-11', transactions);
  assert.match(html, /report-days/);
  assert.match(html, /report-day-bar--peak/);
  assert.match(html, /Пик:/);
  assert.match(html, /900/);
  assert.match(html, /В среднем/);
  assert.match(html, /data-action="report-day" data-date="2026-11-15"/);
  assert.equal((html.match(/<rect class="report-day-bar/g) || []).length, 2);
});

test('day expenses sheet lists the day records with notes and author', () => {
  const ctx = setup();
  ctx.State.get().member = { id: 'm1', name: 'Аня' };
  const rows = [
    { id: 't1', amount: 300, note: 'кофе', created_at: '2026-11-15T09:00:00Z', member_id: 'm1', categories: { name: 'Кафе', icon: '☕', kind: 'expense' } },
    { id: 't2', amount: 600, note: '', created_at: '2026-11-15T10:00:00Z', member_id: 'm2', members: { name: 'Игорь' }, categories: { name: 'Продукты', icon: '🛒', kind: 'expense' } },
  ];
  const html = ctx.Views.renderDayExpenses('2026-11-15', rows);
  assert.match(html, /sheet__title/);
  assert.match(html, /15 ноября/);
  assert.match(html, /Кафе/);
  assert.match(html, /Продукты/);
  assert.match(html, /кофе/);
  assert.match(html, /Игорь/);
  assert.match(html, /900/);
  assert.match(html, /data-sheet-close/);

  const empty = ctx.Views.renderDayExpenses('2026-11-15', []);
  assert.match(empty, /Записей нет/);
});

test('monthly report draws the expense structure as a donut with the rest grouped', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', income: 1000, paid_shared: 600, personal: 0, share: 0, balance: 0 }];
  const categories = [
    { name: 'Жильё', fact: 60 },
    { name: 'Продукты', fact: 50 },
    { name: 'Транспорт', fact: 40 },
    { name: 'Кафе', fact: 30 },
    { name: 'Здоровье', fact: 20 },
    { name: 'Одежда', fact: 15 },
    { name: 'Коты', fact: 5 },
  ];
  const html = ctx.Views.renderReport({ income: 1000, expense: 220, balance: 780, split_mode: 'proportional', categories, members }, '2026-11');
  assert.match(html, /report-donut/);
  assert.match(html, /report-legend__row/);
  assert.match(html, /Жильё/);
  assert.match(html, /Другое/);
  assert.match(html, /Структура расходов/);
  assert.equal((html.match(/stroke-dasharray/g) || []).length, 6);
});

test('summary links couples to the monthly report', () => {
  const ctx = setup();
  const members = [{ id: 'm1', name: 'Аня', paid_shared: 100, share: 50, balance: 50 }];
  const html = ctx.Views.renderSummary({ income: 100, expense: 100, balance: 0, split_mode: 'proportional', categories: [], members }, null, null, [], 'list');
  assert.match(html, /data-action="open-report"/);
  assert.match(html, /Отчёт за месяц/);
});

test('desktop dashboard uses existing transaction and payment data, skips paid or paused occurrences', () => {
  const ctx = setup();
  ctx.window.Desktop = {};
  const today = ctx.Fmt.todayIso();
  const rows = [tx('old', '2025-01-01', '2025-01-01'), tx('new', '2025-01-02', '2025-01-02', {note:'<recent>'})];
  const plans = {restPayments:{payments:[{id:'p'},{id:'paused',paused:true}],occurrences:[
    {payment_id:'p',due_on:today,name:'Upcoming real',amount:100},
    {payment_id:'p',due_on:today,name:'Already paid',amount:100,status:'paid'},
    {payment_id:'paused',due_on:today,name:'Paused payment',amount:100}
  ]}};
  const html = ctx.Views.renderSummary({categories:[],income:0,expense:0,balance:0},plans,null,rows,'list');
  assert.match(html,/Последние операции/);
  assert.match(html,/&lt;recent&gt;/);
  assert.ok(html.indexOf('&lt;recent&gt;') < html.indexOf('note-old'));
  assert.match(html,/Upcoming real/);
  assert.doesNotMatch(html,/Already paid|Paused payment/);
  assert.match(html,/data-desktop-reminders/);
});
