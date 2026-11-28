'use strict';
const API = (window.NESTOPS_API || '').replace(/\/$/, '');
const EXP_CATS = ['utilities', 'maintenance', 'housekeeping', 'staff_purchases', 'supplies', 'other'];
const TASK_CATS = ['cleaning', 'electrical', 'plumbing', 'general_maintenance', 'inspection', 'other'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const STATUSES = ['pending', 'in_progress', 'completed', 'cancelled'];
const RECURRENCE = ['once', 'monthly', 'quarterly', 'yearly'];

const S = {
  token: localStorage.getItem('nestops_token'),
  user: JSON.parse(localStorage.getItem('nestops_user') || 'null'),
  props: [], employees: [], cache: {},
  f: { expenses: { property_id: '', category: '', from: '', to: '', month: '' }, bills: { status: '', property_id: '' }, tasks: { status: '', property_id: '', assignee_id: '' } },
  cal: { mode: 'month', date: new Date(), property: '' },
};

/* ---------- helpers ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const fdate = (d) => (d ? new Date(d.slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const qs = (o) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)); return p.size ? '?' + p : ''; };
const badge = (text, cls = '') => `<span class="badge ${cls}">${esc(text)}</span>`;
const STATUS_CLS = { pending: 'b-amber', in_progress: 'b-blue', completed: 'b-green', cancelled: '', upcoming: 'b-blue', overdue: 'b-red', paid: 'b-green' };
const PRIO_CLS = { urgent: 'b-red', high: 'b-amber', medium: 'b-blue', low: '' };
const stBadge = (s) => badge(label(s), STATUS_CLS[s]);
const propOpts = () => S.props.filter((p) => p.status === 'active').map((p) => [p.id, p.name]);
const empOpts = () => S.employees.map((u) => [u.id, u.name]);
const opts = (list, cur, blank) => (blank !== undefined ? `<option value="">${blank}</option>` : '') +
  list.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(cur ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
const catOpts = (cats) => cats.map((c) => [c, label(c)]);

function toast(msg, err) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}

async function api(path, { method = 'GET', body } = {}) {
  let r;
  try {
    r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Cannot reach the server. Check NESTOPS_API in config.js.'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { logout(); throw new Error('Please sign in again'); }
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}

/* ---------- modal + forms ---------- */
function modal(title, html, mount) {
  const o = document.createElement('div');
  o.className = 'overlay';
  o.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}"><h2>${esc(title)}</h2>${html}</div>`;
  o.addEventListener('mousedown', (e) => { if (e.target === o) o.remove(); });
  document.body.appendChild(o);
  mount?.(o.firstElementChild, () => o.remove());
  return o;
}

function fieldHTML(f, v) {
  const val = v?.[f.n] ?? f.d ?? '';
  let input;
  if (f.t === 'select') input = `<select name="${f.n}" ${f.req ? 'required' : ''}>${opts(f.o, val, f.blank)}</select>`;
  else if (f.t === 'textarea') input = `<textarea name="${f.n}">${esc(val)}</textarea>`;
  else input = `<input name="${f.n}" type="${f.t || 'text'}" value="${esc(val)}" ${f.req ? 'required' : ''} ${f.t === 'number' ? 'step="0.01" min="0"' : ''} ${f.ph ? `placeholder="${esc(f.ph)}"` : ''}>`;
  return `<label class="field">${esc(f.l)}${input}</label>`;
}

function formModal(title, fields, values, submitText, onSubmit) {
  let html = '', i = 0;
  while (i < fields.length) {
    if (fields[i].half && fields[i + 1]?.half) { html += `<div class="two">${fieldHTML(fields[i], values)}${fieldHTML(fields[i + 1], values)}</div>`; i += 2; }
    else html += fieldHTML(fields[i++], values);
  }
  modal(title, `<form class="form">${html}<div class="error" role="alert"></div><div class="actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${esc(submitText)}</button></div></form>`, (el, close) => {
    $('[data-close]', el).onclick = close;
    $('input, select, textarea', el)?.focus();
    $('form', el).onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('.btn:not(.ghost)', el); btn.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(e.target))); close(); render(); }
      catch (err) { $('.error', el).textContent = err.message; btn.disabled = false; }
    };
  });
}

/* ---------- filters ---------- */
const selF = (page, name, lbl, list, blank) => `<label>${lbl}<select data-f data-p="${page}" name="${name}">${opts(list, S.f[page][name], blank)}</select></label>`;
const inpF = (page, name, lbl, type) => `<label>${lbl}<input data-f data-p="${page}" name="${name}" type="${type}" value="${esc(S.f[page][name])}"></label>`;

const main = (html) => { $('#main').innerHTML = html; };
const head = (title, sub, action = '') => `<div class="head"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${action}</div>`;
const tbl = (cols, rows, empty) => rows.length
  ? `<div class="tablewrap"><table><thead><tr>${cols.map(([c, cls]) => `<th class="${cls || ''}">${c}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
  : `<p class="empty">${empty}</p>`;
const bars = (rows) => {
  const max = Math.max(1, ...rows.map((r) => r.total));
  return rows.length ? `<div class="bars">${rows.map((r) => `<div class="row"><span>${esc(r.name)}</span><div class="bar"><i style="width:${(r.total / max) * 100}%"></i></div><span class="num">${inr(r.total)}</span></div>`).join('')}</div>` : '<p class="empty">Nothing to show yet.</p>';
};

/* ---------- pages ---------- */
const PAGES = {};

PAGES.dashboard = async () => {
  const d = await api('/api/dashboard');
  const monthName = new Date(d.month + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  main(`${head('Overview', monthName)}
  <div class="grid g4">
    <div class="card stat"><b>${d.properties_total}</b><span>Active properties</span></div>
    <div class="card stat"><b>${inr(d.month_expenses_total)}</b><span>Spent this month</span></div>
    <div class="card stat ${d.overdue_bills_count ? 'warn' : ''}"><b>${inr(d.bills_due_30_days.amount)}</b><span>${d.bills_due_30_days.count} bills due within 30 days${d.overdue_bills_count ? `, ${d.overdue_bills_count} overdue` : ''}</span></div>
    <div class="card stat"><b>${d.pending_tasks_count}</b><span>Open tasks</span></div>
    <div class="card stat ${d.overdue_tasks_count ? 'warn' : ''}"><b>${d.overdue_tasks_count}</b><span>Overdue tasks</span></div>
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><h2>Spending by property</h2>${bars(d.property_spending)}</div>
    <div class="card"><h2>Spending by category</h2>${bars(d.category_spending.map((c) => ({ name: label(c.category), total: c.total })))}</div>
    <div class="card"><h2>Upcoming bills</h2>${d.upcoming_bills.length ? `<ul class="list">${d.upcoming_bills.map((b) => `<li><span>${esc(b.name)}<br><span class="sub">${esc(b.property_name)} · due ${fdate(b.due_date)}</span></span><span style="text-align:right">${inr(b.amount)}<br>${stBadge(b.state)}</span></li>`).join('')}</ul>` : '<p class="empty">No bills waiting.</p>'}</div>
    <div class="card"><h2>Overdue tasks</h2>${d.overdue_tasks.length ? `<ul class="list">${d.overdue_tasks.map((t) => `<li><a href="#" data-act="task" data-id="${t.id}">${esc(t.title)}<br><span class="sub">${esc(t.property_name)} · ${esc(t.assignee_name || 'Unassigned')}</span></a><span>${badge('Due ' + fdate(t.due_date), 'b-red')}</span></li>`).join('')}</ul>` : '<p class="empty">Nothing overdue.</p>'}</div>
    <div class="card"><h2>Recent expenses</h2>${d.recent_expenses.length ? `<ul class="list">${d.recent_expenses.map((e) => `<li><span>${esc(e.vendor || label(e.category))}<br><span class="sub">${esc(e.property_name)} · ${fdate(e.expense_date)}</span></span><b>${inr(e.amount)}</b></li>`).join('')}</ul>` : '<p class="empty">No expenses yet.</p>'}</div>
    <div class="card"><h2>Recent activity</h2>${d.recent_activity.length ? `<ul class="list">${d.recent_activity.map((a) => `<li><span>${esc(a.summary)}<br><span class="sub">${esc(a.user_name || 'System')} · ${fdate(a.created_at)}</span></span>${a.via === 'claude' ? badge('Claude', 'b-blue') : ''}</li>`).join('')}</ul>` : '<p class="empty">No activity yet.</p>'}</div>
  </div>`);
};

/* expenses */
function expenseFields() {
  const props = S.user.role === 'staff' && S.user.property_id ? propOpts().filter(([id]) => id === S.user.property_id) : propOpts();
  return [
    { n: 'property_id', l: 'Property', t: 'select', o: props, req: 1, half: 1 },
    { n: 'category', l: 'Category', t: 'select', o: catOpts(EXP_CATS), req: 1, half: 1 },
    { n: 'amount', l: 'Amount (₹)', t: 'number', req: 1, half: 1 },
    { n: 'expense_date', l: 'Date', t: 'date', d: ymd(new Date()), req: 1, half: 1 },
    { n: 'vendor', l: 'Vendor' },
    { n: 'description', l: 'Description', t: 'textarea' },
    { n: 'receipt_url', l: 'Receipt link (optional)', ph: 'https://…' },
  ];
}

PAGES.expenses = async () => {
  const f = S.f.expenses, mgr = S.user.role === 'manager';
  if (!f.month) f.month = ymd(new Date()).slice(0, 7);
  const [list, sum] = await Promise.all([
    api('/api/expenses' + qs({ property_id: f.property_id, category: f.category, from: f.from, to: f.to })),
    mgr ? api('/api/expenses/summary' + qs({ month: f.month })) : null,
  ]);
  S.cache.expenses = list.expenses;
  const canEdit = (e) => mgr || e.created_by === S.user.id;
  main(`${head('Expenses', mgr ? 'Everything spent across your properties' : 'Expenses you have recorded', '<button class="btn" data-act="addExpense">Add expense</button>')}
  ${mgr ? `<div class="card" style="margin-bottom:16px"><div class="head" style="margin-bottom:8px"><h2>Monthly spending: ${inr(sum.total)}</h2><div class="filters" style="margin:0">${inpF('expenses', 'month', 'Month', 'month')}</div></div>${bars(sum.by_property)}</div>` : ''}
  <div class="card"><div class="filters">${selF('expenses', 'property_id', 'Property', propOpts(), 'All properties')}${selF('expenses', 'category', 'Category', catOpts(EXP_CATS), 'All categories')}${inpF('expenses', 'from', 'From', 'date')}${inpF('expenses', 'to', 'To', 'date')}</div>
  <p class="sub">${list.expenses.length} expenses, ${inr(list.total)} in total</p>
  ${tbl([['Date'], ['Property'], ['Category'], ['Vendor and notes'], ['Amount', 'num'], ['Added by'], ['']], list.expenses.map((e) => `<tr><td>${fdate(e.expense_date)}</td><td>${esc(e.property_name)}</td><td>${esc(label(e.category))}</td><td>${esc(e.vendor || '')}${e.bill_id ? ' ' + badge('Bill', 'b-blue') : ''}<br><span class="sub">${esc(e.description || '')}${e.receipt_url ? ` <a href="${esc(e.receipt_url)}" target="_blank" rel="noopener">Receipt</a>` : ''}</span></td><td class="num">${inr(e.amount)}</td><td>${esc(e.created_by_name || '')}</td><td class="acts">${canEdit(e) ? `<button class="btn ghost sm" data-act="editExpense" data-id="${e.id}">Edit</button> <button class="btn danger sm" data-act="archiveExpense" data-id="${e.id}">Archive</button>` : ''}</td></tr>`), 'No expenses match these filters.')}</div>`);
};

/* bills */
function billFields() {
  return [
    { n: 'name', l: 'Bill name', req: 1, ph: 'Electricity' },
    { n: 'property_id', l: 'Property', t: 'select', o: propOpts(), req: 1, half: 1 },
    { n: 'amount', l: 'Amount (₹)', t: 'number', req: 1, half: 1 },
    { n: 'due_date', l: 'Due date', t: 'date', req: 1, half: 1 },
    { n: 'recurrence', l: 'Repeats', t: 'select', o: catOpts(RECURRENCE), d: 'once', half: 1 },
    { n: 'category', l: 'Expense category', t: 'select', o: catOpts(EXP_CATS), d: 'utilities', half: 1 },
    { n: 'vendor', l: 'Vendor', half: 1 },
  ];
}

PAGES.bills = async () => {
  const f = S.f.bills;
  const bills = await api('/api/bills' + qs(f));
  S.cache.bills = bills;
  main(`${head('Bills', 'Recurring and one-time bills. Paying a bill records the expense and schedules the next one.', '<button class="btn" data-act="addBill">Add bill</button>')}
  <div class="card"><div class="filters">${selF('bills', 'status', 'Status', [['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['paid', 'Paid']], 'All')}${selF('bills', 'property_id', 'Property', propOpts(), 'All properties')}</div>
  ${tbl([['Bill'], ['Property'], ['Due'], ['Repeats'], ['Amount', 'num'], ['Status'], ['']], bills.map((b) => `<tr><td>${esc(b.name)}<br><span class="sub">${esc(b.vendor || '')}</span></td><td>${esc(b.property_name)}</td><td>${fdate(b.due_date)}</td><td>${esc(label(b.recurrence))}</td><td class="num">${inr(b.amount)}</td><td>${stBadge(b.state)}${b.paid_at ? `<br><span class="sub">on ${fdate(b.paid_at)}</span>` : ''}</td><td class="acts">${b.state !== 'paid' ? `<button class="btn sm" data-act="payBill" data-id="${b.id}">Mark paid</button> <button class="btn ghost sm" data-act="editBill" data-id="${b.id}">Edit</button>` : ''}</td></tr>`), 'No bills match these filters.')}</div>`);
};

/* tasks */
function taskFields() {
  return [
    { n: 'title', l: 'Task', req: 1 },
    { n: 'property_id', l: 'Property', t: 'select', o: propOpts(), req: 1, half: 1 },
    { n: 'assignee_id', l: 'Assign to', t: 'select', o: empOpts(), blank: 'Unassigned', half: 1 },
    { n: 'category', l: 'Category', t: 'select', o: catOpts(TASK_CATS), d: 'general_maintenance', half: 1 },
    { n: 'priority', l: 'Priority', t: 'select', o: catOpts(PRIORITIES), d: 'medium', half: 1 },
    { n: 'due_date', l: 'Due date', t: 'date' },
    { n: 'description', l: 'Description', t: 'textarea' },
  ];
}

const taskRow = (t) => `<tr class="click" data-act="task" data-id="${t.id}"><td><b>${esc(t.title)}</b>${t.source === 'request' ? ' ' + badge('Resident request', 'b-blue') : ''}<br><span class="sub">${esc(label(t.category))}</span></td><td>${esc(t.property_name)}</td><td>${badge(label(t.priority), PRIO_CLS[t.priority])}</td><td>${esc(t.assignee_name || 'Unassigned')}</td><td>${fdate(t.due_date)}${t.overdue ? '<br>' + badge('Overdue', 'b-red') : ''}</td><td>${stBadge(t.status)}</td></tr>`;

PAGES.tasks = async () => {
  const f = S.f.tasks, mgr = S.user.role === 'manager';
  const tasks = await api('/api/tasks' + qs(f));
  main(`${head(mgr ? 'Tasks and maintenance' : 'My tasks', mgr ? 'Assign work, track progress and follow up on resident requests' : 'Work assigned to you and your property', mgr ? '<button class="btn" data-act="addTask">Add task</button>' : '')}
  <div class="card"><div class="filters">${selF('tasks', 'status', 'Status', catOpts(STATUSES), 'All statuses')}${selF('tasks', 'property_id', 'Property', propOpts(), 'All properties')}${mgr ? selF('tasks', 'assignee_id', 'Assigned to', empOpts(), 'Anyone') : ''}</div>
  ${tbl([['Task'], ['Property'], ['Priority'], ['Assigned to'], ['Due'], ['Status']], tasks.map(taskRow), 'No tasks match these filters.')}</div>`);
};

async function openTask(id) {
  const t = await api('/api/tasks/' + id);
  const mgr = S.user.role === 'manager';
  const canUpdate = mgr || (S.user.role === 'staff' && t.assignee_id === S.user.id);
  const html = `<p>${badge(label(t.priority), PRIO_CLS[t.priority])} ${stBadge(t.status)} ${t.overdue ? badge('Overdue', 'b-red') : ''}</p>
    <p class="sub">${esc(t.property_name)} · ${esc(label(t.category))} · Assigned to ${esc(t.assignee_name || 'nobody yet')}${t.due_date ? ' · Due ' + fdate(t.due_date) : ''}${t.requester_name ? ' · Reported by ' + esc(t.requester_name) : ''}</p>
    <p>${esc(t.description || 'No description.')}</p>
    ${canUpdate ? `<div class="filters"><label>Status<select data-status>${opts(catOpts(STATUSES), t.status)}</select></label></div>` : ''}
    <h3>Updates</h3>
    ${t.comments.length ? t.comments.map((c) => `<div class="comment"><b>${esc(c.user_name)}</b> <span class="sub">${fdate(c.created_at)}</span><br>${esc(c.body)}</div>`).join('') : '<p class="empty">No updates yet.</p>'}
    <form class="form" style="margin-top:10px"><textarea name="body" placeholder="Add an update" required></textarea><div class="actions">${mgr ? '<button type="button" class="btn ghost" data-edit>Edit task</button>' : ''}<button type="button" class="btn ghost" data-close>Close</button><button class="btn">Post update</button></div></form>`;
  modal(t.title, html, (el, close) => {
    $('[data-close]', el).onclick = close;
    const st = $('[data-status]', el);
    if (st) st.onchange = async () => { try { await api('/api/tasks/' + id, { method: 'PUT', body: { status: st.value } }); toast('Status updated'); close(); openTask(id); render(); } catch (e) { toast(e.message, true); } };
    $('form', el).onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/tasks/${id}/comments`, { method: 'POST', body: { body: e.target.body.value } }); close(); openTask(id); } catch (err) { toast(err.message, true); } };
    const ed = $('[data-edit]', el);
    if (ed) ed.onclick = () => { close(); formModal('Edit task', taskFields(), t, 'Save changes', (d) => api('/api/tasks/' + id, { method: 'PUT', body: d })); };
  });
}

/* calendar */
PAGES.calendar = async () => {
  const c = S.cal, d = c.date, mgr = S.user.role === 'manager';
  let start, end;
  if (c.mode === 'month') {
    const first = new Date(d.getFullYear(), d.getMonth(), 1), last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    start = addD(first, -((first.getDay() + 6) % 7)); end = addD(last, 6 - ((last.getDay() + 6) % 7));
  } else { start = addD(d, -((d.getDay() + 6) % 7)); end = addD(start, 6); }
  const data = await api('/api/calendar' + qs({ from: ymd(start), to: ymd(end), property_id: c.property }));
  const by = {};
  data.events.forEach((e) => (by[e.date] ||= []).push(e));
  let cells = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => `<div class="dow">${n}</div>`).join('');
  for (let x = new Date(start); x <= end; x = addD(x, 1)) {
    const key = ymd(x), off = c.mode === 'month' && x.getMonth() !== d.getMonth();
    cells += `<div class="day ${off ? 'off' : ''} ${key === ymd(new Date()) ? 'today' : ''}"><span class="n">${x.getDate()}</span>${(by[key] || []).map((e) => {
      const late = e.overdue || e.status === 'overdue', done = ['completed', 'paid'].includes(e.status);
      return `<button class="ev ${e.type} ${late ? 'late' : ''} ${done ? 'done' : ''}" data-act="${e.type === 'task' ? 'task' : 'gobills'}" data-id="${e.id}" title="${esc(e.property_name)}">${e.type === 'bill' ? inr(e.amount) + ' ' : ''}${esc(e.title)}</button>`;
    }).join('')}</div>`;
  }
  const title = c.mode === 'month' ? d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : `${fdate(ymd(start))} to ${fdate(ymd(end))}`;
  main(`${head('Calendar', 'Task deadlines' + (mgr ? ' and bill due dates' : ''))}
  <div class="filters"><button class="btn ghost" data-act="calPrev">Previous</button><button class="btn ghost" data-act="calToday">Today</button><button class="btn ghost" data-act="calNext">Next</button>
  <button class="btn ${c.mode === 'month' ? '' : 'ghost'}" data-act="calMode" data-id="month">Month</button><button class="btn ${c.mode === 'week' ? '' : 'ghost'}" data-act="calMode" data-id="week">Week</button>
  <label>Property<select id="calprop">${opts(propOpts(), c.property, 'All properties')}</select></label></div>
  <h2 style="margin-bottom:10px">${esc(title)}</h2><div class="cal ${c.mode}">${cells}</div>`);
  $('#calprop').onchange = (e) => { c.property = e.target.value; render(); };
};

/* properties */
const propFields = () => [
  { n: 'name', l: 'Property name', req: 1 }, { n: 'address', l: 'Address' },
  { n: 'city', l: 'City', half: 1 }, { n: 'status', l: 'Status', t: 'select', o: [['active', 'Active'], ['inactive', 'Inactive']], d: 'active', half: 1 },
];
PAGES.properties = async () => {
  S.props = await api('/api/properties');
  main(`${head('Properties', '', '<button class="btn" data-act="addProp">Add property</button>')}<div class="card">${tbl([['Name'], ['Address'], ['Status'], ['']], S.props.map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${esc([p.address, p.city].filter(Boolean).join(', '))}</td><td>${badge(label(p.status), p.status === 'active' ? 'b-green' : '')}</td><td class="acts"><button class="btn ghost sm" data-act="editProp" data-id="${p.id}">Edit</button></td></tr>`), 'No properties yet.')}</div>`);
};

/* employees */
const userFields = (isNew) => [
  { n: 'name', l: 'Full name', req: 1 }, { n: 'email', l: 'Email', t: 'email', req: 1 },
  { n: 'phone', l: 'Phone', half: 1 }, { n: 'role', l: 'Role', t: 'select', o: [['staff', 'Staff'], ['manager', 'Manager'], ['resident', 'Resident']], d: 'staff', half: 1 },
  { n: 'property_id', l: 'Property', t: 'select', o: propOpts(), blank: 'None' },
  { n: 'password', l: isNew ? 'Password (min 6 characters)' : 'New password (leave empty to keep)', t: 'password', req: isNew },
];
PAGES.employees = async () => {
  const users = await api('/api/users');
  S.cache.users = users;
  main(`${head('Employees and residents', '', '<button class="btn" data-act="addUser">Add person</button>')}<div class="card">${tbl([['Name'], ['Email and phone'], ['Role'], ['Property'], ['Status'], ['']], users.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.email)}<br><span class="sub">${esc(u.phone || '')}</span></td><td>${esc(label(u.role))}</td><td>${esc(u.property_name || '')}</td><td>${badge(u.active ? 'Active' : 'Deactivated', u.active ? 'b-green' : '')}</td><td class="acts"><button class="btn ghost sm" data-act="editUser" data-id="${u.id}">Edit</button> ${u.id !== S.user.id ? `<button class="btn ${u.active ? 'danger' : 'ghost'} sm" data-act="toggleUser" data-id="${u.id}">${u.active ? 'Deactivate' : 'Reactivate'}</button>` : ''}</td></tr>`), 'No people yet.')}</div>`);
};

/* resident portal (also used by staff to report an issue) */
PAGES.report = async () => {
  const reqs = await api('/api/requests');
  const resident = S.user.role === 'resident';
  main(`${head(resident ? 'My maintenance requests' : 'Report an issue', 'Tell us what needs fixing and follow its progress here')}
  <div class="grid g2"><div class="card"><h2>New request</h2><form class="form" id="reqform">
    <div class="two">${fieldHTML({ n: 'property_id', l: 'Property', t: 'select', o: propOpts(), req: 1 }, { property_id: S.user.property_id })}${fieldHTML({ n: 'category', l: 'Type of issue', t: 'select', o: catOpts(TASK_CATS), d: 'general_maintenance' })}</div>
    ${fieldHTML({ n: 'description', l: 'What is the problem?', t: 'textarea', req: 1 })}<div class="error" role="alert"></div><div class="actions"><button class="btn">Send request</button></div></form></div>
  <div class="card"><h2>Your requests</h2>${tbl([['Issue'], ['Property'], ['Status']], reqs.map((t) => `<tr class="click" data-act="task" data-id="${t.id}"><td>${esc(t.title)}<br><span class="sub">${fdate(t.created_at)}</span></td><td>${esc(t.property_name)}</td><td>${stBadge(t.status)}</td></tr>`), 'You have not reported anything yet.')}</div></div>`);
  $('#reqform').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/requests', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Request sent'); render(); }
    catch (err) { $('#reqform .error').textContent = err.message; }
  };
};

/* ---------- actions ---------- */
const find = (list, id) => S.cache[list].find((x) => x.id === Number(id));
const put = (path, d) => api(path, { method: 'PUT', body: d });
const post = (path, d) => api(path, { method: 'POST', body: d });
const ACT = {
  task: (d) => openTask(d.id),
  gobills: () => { location.hash = '#/bills'; },
  addExpense: () => formModal('Add expense', expenseFields(), { property_id: S.user.property_id }, 'Save expense', (d) => post('/api/expenses', d)),
  editExpense: (d) => formModal('Edit expense', expenseFields(), find('expenses', d.id), 'Save changes', (x) => put('/api/expenses/' + d.id, x)),
  archiveExpense: async (d) => { if (confirm('Archive this expense? It will no longer count in totals.')) { await api('/api/expenses/' + d.id, { method: 'DELETE' }); toast('Expense archived'); render(); } },
  addBill: () => formModal('Add bill', billFields(), null, 'Save bill', (d) => post('/api/bills', d)),
  editBill: (d) => formModal('Edit bill', billFields(), find('bills', d.id), 'Save changes', (x) => put('/api/bills/' + d.id, x)),
  payBill: async (d) => {
    const b = find('bills', d.id);
    if (!confirm(`Mark "${b.name}" (${inr(b.amount)}) as paid? An expense will be recorded.`)) return;
    const r = await post(`/api/bills/${d.id}/pay`);
    toast(r.next_bill ? `Paid. Next ${b.recurrence} bill is due ${fdate(r.next_bill.due_date)}` : 'Paid and recorded as an expense');
    render();
  },
  addTask: () => formModal('Add task', taskFields(), null, 'Create task', (d) => post('/api/tasks', d)),
  addProp: () => formModal('Add property', propFields(), null, 'Save property', async (d) => { await post('/api/properties', d); S.props = await api('/api/properties'); }),
  editProp: (d) => formModal('Edit property', propFields(), S.props.find((p) => p.id === Number(d.id)), 'Save changes', async (x) => { await put('/api/properties/' + d.id, x); S.props = await api('/api/properties'); }),
  addUser: () => formModal('Add person', userFields(true), null, 'Save', async (d) => { await post('/api/users', d); await loadBase(); }),
  editUser: (d) => formModal('Edit person', userFields(false).filter((f) => f.n !== 'email'), find('users', d.id), 'Save changes', async (x) => { if (!x.password) delete x.password; await put('/api/users/' + d.id, x); await loadBase(); }),
  toggleUser: async (d) => { const u = find('users', d.id); await put('/api/users/' + d.id, { active: !u.active }); await loadBase(); toast(u.active ? 'Deactivated' : 'Reactivated'); render(); },
  calPrev: () => shiftCal(-1), calNext: () => shiftCal(1),
  calToday: () => { S.cal.date = new Date(); render(); },
  calMode: (d) => { S.cal.mode = d.id; render(); },
};
function shiftCal(n) {
  const c = S.cal, d = c.date;
  c.date = c.mode === 'month' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : addD(d, 7 * n);
  render();
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  e.preventDefault();
  try { await ACT[el.dataset.act]?.(el.dataset); } catch (err) { toast(err.message, true); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-f]');
  if (!el) return;
  S.f[el.dataset.p][el.name] = el.value;
  render();
});

/* ---------- shell ---------- */
const NAV = {
  manager: [['dashboard', 'Overview'], ['expenses', 'Expenses'], ['bills', 'Bills'], ['tasks', 'Tasks'], ['calendar', 'Calendar'], ['properties', 'Properties'], ['employees', 'People']],
  staff: [['tasks', 'My tasks'], ['expenses', 'Expenses'], ['calendar', 'Calendar'], ['report', 'Report an issue']],
  resident: [['report', 'My requests']],
};

async function loadBase() {
  S.props = await api('/api/properties');
  if (S.user.role === 'manager') S.employees = (await api('/api/users?active=1')).filter((u) => u.role !== 'resident');
}

function logout() {
  localStorage.removeItem('nestops_token'); localStorage.removeItem('nestops_user');
  S.token = null; S.user = null; showLogin();
}

function showLogin() {
  $('#app').innerHTML = `<div class="login"><form class="login-card form" id="login">
    <div><h1>NestOps</h1><p>Sign in to run your properties.</p></div>
    <label class="field">Email<input name="email" type="email" required autocomplete="username"></label>
    <label class="field">Password<input name="password" type="password" required autocomplete="current-password"></label>
    <div class="error" role="alert"></div><button class="btn">Sign in</button>
    <div class="demo">Try a demo account:<br>
      <button type="button" data-demo="asha@nestops.demo|manager123">Manager</button> ·
      <button type="button" data-demo="ravi@nestops.demo|staff123">Staff</button> ·
      <button type="button" data-demo="meera@nestops.demo|resident123">Resident</button></div></form></div>`;
  const form = $('#login');
  form.querySelectorAll('[data-demo]').forEach((b) => (b.onclick = () => { const [em, pw] = b.dataset.demo.split('|'); form.email.value = em; form.password.value = pw; }));
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/login', { method: 'POST', body: { email: form.email.value, password: form.password.value } });
      S.token = r.token; S.user = r.user;
      localStorage.setItem('nestops_token', r.token); localStorage.setItem('nestops_user', JSON.stringify(r.user));
      location.hash = ''; boot();
    } catch (err) { $('.error', form).textContent = err.message; }
  };
}

async function render() {
  if (!S.user) return;
  const nav = NAV[S.user.role];
  const route = location.hash.replace('#/', '') || nav[0][0];
  const page = nav.some(([k]) => k === route) ? route : nav[0][0];
  document.querySelectorAll('.side a').forEach((a) => a.classList.toggle('on', a.dataset.r === page));
  try { await PAGES[page](); }
  catch (e) { main(`<div class="card"><h2>Something went wrong</h2><p>${esc(e.message)}</p></div>`); }
}

async function boot() {
  if (!S.token || !S.user) return showLogin();
  $('#app').innerHTML = `<div class="shell"><nav class="side" aria-label="Main"><div class="brand">NestOps</div>${NAV[S.user.role].map(([k, l]) => `<a href="#/${k}" data-r="${k}">${l}</a>`).join('')}
    <div class="who">${esc(S.user.name)}<br><span style="opacity:.7">${esc(label(S.user.role))}</span><br><button id="out">Sign out</button></div></nav><main class="main" id="main"></main></div>`;
  $('#out').onclick = logout;
  try { await loadBase(); } catch { return; }
  render();
}

window.addEventListener('hashchange', render);
boot();
