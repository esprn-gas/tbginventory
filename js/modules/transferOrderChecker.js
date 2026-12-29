// Transfer Order Management Checker. Route: #/modules/transfer-order-checker
// Usage: render(containerElement, { isAdmin: true })
import { store } from '../core/storage.js';
import { user, can, audit } from '../core/auth.js';
import { toast } from '../utils/dom.js';
import { table, reset } from '../utils/table.js';
import { csv, download } from '../utils/export.js';

const VENDOR = { XLSX: 'vendor/xlsx.full.min.js', JSZip: 'vendor/jszip.min.js' };
const KEY = 'bgh.toc.settings', PRESETS = 'bgh.toc.presets';
const FIELDS = [ // key, label, required, header pattern
  ['to', 'Transfer order number', 1, /transfer.*(no|num|order)|^to ?(no|num|#)/i],
  ['date', 'Order / created date', 1, /(order|creat).*date/i],
  ['shipDate', 'Ship date', 0, /ship.*date/i],
  ['from', 'From warehouse / store', 1, /from/i],
  ['dest', 'To warehouse / store', 1, /^to.*(ware|store|site|loc|wh)|dest|receiving/i],
  ['item', 'Item / article code', 0, /(item|article|sku).*(code|no|num)?/i],
  ['desc', 'Description', 0, /desc|name/i],
  ['status', 'Transfer status', 0, /status/i],
  ['creator', 'Created by', 0, /created by/i],
  ['qty', 'Quantity to transfer', 1, /(transfer|order|request).*(qty|quant)|(qty|quant).*transfer|^qty$|^quantity$/i],
  ['shipped', 'Shipped quantity', 1, /ship.*(qty|quant|ped)|(qty|quant).*ship/i],
  ['received', 'Received quantity', 1, /rece?i?v.*(qty|quant|ed)|(qty|quant).*rec/i]
];
const DEFAULTS = { master: {}, exceptions: ['SCECMO01', 'SCECMO02'], shipDays: 3, recvDays: 2, business: false, weekend: [5, 6] };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const norm = s => String(s ?? '').trim().toUpperCase();
const uniq = a => [...new Set(a)];
const sum = a => a.reduce((n, x) => n + x.pending, 0);
const today = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const stamp = () => new Date(today()).toISOString().slice(0, 10);
const fmt = t => t == null ? '' : new Date(t).toISOString().slice(0, 10);

function lib(name) {
  if (window[name]) return Promise.resolve(window[name]);
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = VENDOR[name];
    s.onload = () => ok(window[name]);
    s.onerror = () => { s.remove(); no(new Error(`Could not load ${VENDOR[name]}. Check the file is there.`)); };
    document.head.append(s);
  });
}

function parseDate(v, order) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{5}(\.\d+)?$/.test(s)) return Date.UTC(1899, 11, 30) + Math.floor(+s) * 864e5; // Excel serial
  let y, m, d, x;
  if ((x = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) [, y, m, d] = x;
  else if ((x = s.match(/^(\d{1,2})[-/. ](\d{1,2}|[A-Za-z]{3,})[-/. ](\d{2,4})/))) {
    [, d, m, y] = x;
    if (isNaN(m)) m = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m.slice(0, 3).toLowerCase()) / 3 + 1;
    else if (order === 'MDY') [d, m] = [m, d];
  } else return null;
  y = +y < 100 ? 2000 + +y : +y;
  const t = Date.UTC(y, m - 1, +d), c = new Date(t);
  return c.getUTCMonth() === m - 1 && c.getUTCDate() === +d ? t : null;
}

function age(from, cfg) {
  if (!cfg.business) return Math.round((today() - from) / 864e5);
  let n = 0;
  for (let t = from + 864e5; t <= today(); t += 864e5) if (!cfg.weekend.includes(new Date(t).getUTCDay())) n++;
  return n;
}

function analyse(rows, map, order, cfg) {
  const excluded = new Set(cfg.exceptions.map(norm)), issues = [], anomalies = [];
  const seen = new Set();
  rows.forEach((r, i) => {
    const val = k => String(r[map[k]] ?? '').trim();
    const why = [];
    const num = k => {
      const s = val(k).replace(/,/g, '');
      if (!s) return 0;
      const n = Number(s);
      if (!Number.isFinite(n)) { why.push(`${k} is not a number`); return 0; }
      if (n < 0) why.push(`Negative ${k}`);
      return n;
    };
    const o = {
      row: i + 2, to: val('to'), from: norm(val('from')), dest: norm(val('dest')), item: val('item'), desc: val('desc'), status: val('status'), creator: val('creator'),
      date: parseDate(val('date'), order), shipDate: parseDate(val('shipDate'), order),
      qty: num('qty'), shipped: num('shipped'), received: num('received')
    };
    const sig = JSON.stringify(r), dup = seen.has(sig);
    seen.add(sig);
    if (dup) why.push('Duplicate row, counted once');
    if (!o.to) why.push('Missing TO number');
    if (o.date == null) why.push('Missing or unreadable order date');
    else if (o.date > today()) why.push('Order date is in the future');
    if (o.shipped > o.qty) why.push('Shipped exceeds transfer quantity');
    if (o.received > o.shipped) why.push('Received exceeds shipped');
    o.age = o.date == null ? null : age(o.date, cfg);
    if (why.length) anomalies.push({ ...o, why: why.join('; ') });
    if (o.age == null || dup) return;
    const add = (type, store, pending, limit) => {
      if (store && pending > 0 && o.age > limit)
        issues.push({ ...o, type, store, pending: +pending.toFixed(3), overdue: o.age - limit, exception: excluded.has(store) });
    };
    add('ship', o.from, o.qty - o.shipped, cfg.shipDays);
    add('recv', o.dest, o.shipped - o.received, cfg.recvDays);
  });
  return { issues, anomalies };
}

const LABEL = { ship: 'Pending to Ship', recv: 'Pending to Receive' };
const HEAD = ['TO Number', 'Issue', 'Order Date', 'Ship Date', 'Age (days)', 'Days Overdue', 'From', 'To', 'Item Code', 'Description', 'Transfer Qty', 'Shipped', 'Received', 'Pending Qty', 'Status', 'Created By'];
const line = x => [x.to, LABEL[x.type], fmt(x.date), fmt(x.shipDate), x.age, x.overdue, x.from, x.dest, x.item, x.desc, x.qty, x.shipped, x.received, x.pending, x.status, x.creator];

const CSS = `.toc{--bg:#f3f6fb;--card:#fff;--ink:#14233b;--mute:#5b6b85;--line:#dde4ef;--accent:#1f5eff;--ship:#c26a00;--recv:#0b8a7a;background:var(--bg);color:var(--ink);font:14px/1.5 "Segoe UI Variable","Segoe UI",system-ui,sans-serif;padding:24px;min-height:100vh;box-sizing:border-box}
[data-theme=dark] .toc{--bg:#0e1726;--card:#172338;--ink:#e8eefa;--mute:#9aabc6;--line:#2a3a56;--accent:#4d7fff;--ship:#ffad4d;--recv:#3fd0bc;color-scheme:dark}
.toc h2{margin:0;font-size:22px;letter-spacing:-.01em}.toc h3{margin:0 0 8px;font-size:16px}
.toc header{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:center;background:linear-gradient(120deg,#0b1f4d,#1b47b5);color:#fff;border-radius:16px;padding:20px 24px}.toc header p{margin:2px 0 0;opacity:.8}.toc header button{background:#ffffff1f;border-color:#ffffff55;color:#fff}
.toc .bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0}
.toc button,.toc input,.toc select,.toc textarea,.toc #stores>summary{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:7px 12px}
.toc button,.toc summary{cursor:pointer}.toc button:hover{border-color:var(--accent)}.toc button.main{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
.toc :focus-visible{outline:2px solid var(--accent);outline-offset:2px}.toc input[type=checkbox]{accent-color:var(--accent)}
.toc .drop{display:block;margin-top:16px;background:var(--card);border:2px dashed var(--line);border-radius:14px;padding:28px;text-align:center;cursor:pointer}.toc .drop b{display:block;font-size:16px}.toc .drop span{color:var(--mute)}.toc .drop:hover,.toc .drop.over{border-color:var(--accent)}
.toc .filters,.toc .panel,.toc .store{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0}
.toc .filters [type=search]{flex:1;min-width:180px}.toc .filters button.main{margin-left:auto}
.toc #stores{position:relative}.toc #stores .scroll{position:absolute;z-index:5;min-width:260px;max-height:280px;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px;box-shadow:0 12px 28px #0003}
.toc .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.toc .kpis div{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--accent);border-radius:12px;padding:14px 16px;color:var(--mute)}
.toc .kpis .ship{border-top-color:var(--ship)}.toc .kpis .recv{border-top-color:var(--recv)}.toc .kpis b{display:block;font-size:30px;line-height:1.2;color:var(--ink);font-variant-numeric:tabular-nums}
.toc .store>summary b{font-size:15px;margin-right:6px}.toc .store[open]>summary{margin-bottom:10px}
.toc .scroll{overflow:auto;max-height:420px}.toc table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.toc th{position:sticky;top:0;background:var(--card);color:var(--mute);font-weight:600}
.toc th,.toc td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;white-space:nowrap}.toc tr:hover td{background:var(--bg)}
.toc textarea{width:100%;box-sizing:border-box;min-height:100px;margin-top:4px}.toc .badge{background:var(--ship);color:var(--card);border-radius:99px;padding:2px 10px;font-size:12px;font-weight:600}`;

export async function render(root) {
  const isAdmin = can('exceptions'), mine = x => user.role !== 'Store User' || x === user.store;
  let presets = await store.get(PRESETS, {}), fileName = '';
  let cfg = { ...DEFAULTS, ...await store.get(KEY, {}) }, rows = [], headers = [], map = {}, data = null;
  const f = { stores: new Set(), type: 'all', min: 0, q: '', audit: false };

  root.innerHTML = `<style>${CSS}</style><section class="toc">
  <header><div><h2>Transfer Order Management Checker</h2><p>The Blue Group Holdings, Inventory Management</p></div><button data-a="settings">Settings</button></header>
  <div class="panel" id="set" hidden></div>
  <label class="drop"><b>Drop your D365 transfer order export here</b><span>CSV or XLSX, or click to choose a file</span><input type="file" accept=".csv,.xlsx,.xls" hidden></label>
  <p id="msg" role="status"></p><div id="map"></div><div id="work" hidden>
  <div class="bar filters"><details id="stores"><summary>Stores</summary><div class="scroll"></div></details>
  <select data-f="type" aria-label="Issue type"><option value="all">All issues</option><option value="ship">Pending to Ship</option><option value="recv">Pending to Receive</option></select>
  <label>Min. days overdue <input data-f="min" type="number" min="0" value="0" size="4"></label>
  <label><input data-f="audit" type="checkbox"> Show Exception Stores</label>
  <input data-f="q" type="search" placeholder="Search TO, item, store">
  <button data-a="csv">Export CSV</button><button data-a="print">Print</button><button class="main" data-a="zip">Download all as ZIP</button></div>
  <div id="out"></div></div></section>`;
  const $ = s => root.querySelector(s);
  const say = t => { $('#msg').textContent = t; toast(t); };
  const info = c => cfg.master[c] || {};
  const title = c => info(c).name ? `${c} - ${info(c).name}` : c;

  function settings() {
    $('#set').innerHTML = `<h3>Settings</h3>
    <label>Store master, one per line: code, name, region, email or contact
    <textarea id="master">${esc(Object.entries(cfg.master).map(([c, s]) => [c, s.name, s.region, s.contact].join('\t')).join('\n'))}</textarea></label>
    <label>Exception stores, one code per line ${isAdmin ? '' : '(Admin only)'}
    <textarea id="exc" ${isAdmin ? '' : 'readonly'}>${esc(cfg.exceptions.join('\n'))}</textarea></label>
    <div class="bar"><label>Ship: flag when older than <input id="sd" type="number" min="0" value="${cfg.shipDays}"> days</label>
    <label>Receive: flag when older than <input id="rd" type="number" min="0" value="${cfg.recvDays}"> days</label>
    <label><input id="bd" type="checkbox" ${cfg.business ? 'checked' : ''}> Business days (Friday and Saturday off)</label>
    ${can('rules') ? '<button class="main" data-a="saveSet">Save settings</button>' : 'Your profile can view these rules but not change them.'}</div>`;
  }

  function mapping() {
    $('#map').innerHTML = `<div class="panel"><h3>Column mapping</h3><div class="bar">
    <select id="preset"><option value="">Saved presets</option>${Object.keys(presets).map(n => `<option>${esc(n)}</option>`).join('')}</select>
    <input id="pname" placeholder="Preset name"><button data-a="savePreset">Save preset</button></div>
    <div class="bar">${FIELDS.map(([k, l, req]) => `<label>${l}${req ? ' *' : ''}<br><select data-m="${k}"><option value="">Not mapped</option>${headers.map((h, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`).join('')}
    <label>Text date order<br><select id="order"><option value="DMY">Day first</option><option value="MDY">Month first</option></select></label></div>
    <button class="main" data-a="run">Check transfer orders</button></div>`;
  }

  async function read(file) {
    try {
      say('Reading file…');
      const XLSX = await lib('XLSX'), csv = /\.csv$/i.test(file.name);
      const wb = csv ? XLSX.read(await file.text(), { type: 'string', raw: true })
        : XLSX.read(await file.arrayBuffer(), { type: 'array', cellNF: true });
      const ws = wb.Sheets[wb.SheetNames[0]], ref = XLSX.utils.decode_range(ws['!ref'] || 'A1'), all = [];
      for (let r = ref.s.r; r <= ref.e.r; r++) {
        const out = [];
        for (let c = ref.s.c; c <= ref.e.c; c++) {
          const x = ws[XLSX.utils.encode_cell({ r, c })];
          if (!x) out.push('');
          else if (x.t === 'n' && (!x.z || x.z === 'General' || /[ymd]/i.test(x.z))) out.push(String(x.v));
          else out.push(String(x.w ?? x.v ?? '')); // keeps leading zeros from cell formats
        }
        all.push(out);
      }
      const filled = all.filter(r => r.some(v => v.trim()));
      if (filled.length < 2) throw new Error('The first sheet has no data rows.');
      [headers, ...rows] = filled;
      map = {};
      FIELDS.forEach(([k, , , re]) => {
        const i = headers.findIndex((h, n) => re.test(h.trim()) && !Object.values(map).includes(n));
        if (i >= 0) map[k] = i;
      });
      fileName = file.name; audit('File upload', { file: fileName, rows: rows.length });
      data = null; $('#work').hidden = true; mapping();
      // A second number above 12 in any text date means the file is month first
      if (rows.some(r => +String(r[map.date] ?? '').match(/^\d{1,2}[/.-](\d{1,2})[/.-]/)?.[1] > 12)) $('#order').value = 'MDY';
      say(`${file.name}: ${rows.length} rows. Confirm the column mapping.`);
    } catch (e) { say(e.message); }
  }

  const readMap = () => {
    map = {};
    root.querySelectorAll('[data-m]').forEach(s => { if (s.value !== '') map[s.dataset.m] = +s.value; });
  };

  function run() {
    readMap();
    const missing = FIELDS.filter(([k, , req]) => req && map[k] == null).map(x => x[1]);
    if (missing.length) return say(`Map these columns first: ${missing.join(', ')}.`);
    data = analyse(rows, map, $('#order').value, cfg);
    f.stores.clear();
    $('#work').hidden = false;
    $('#stores .scroll').innerHTML = uniq(data.issues.map(x => x.store).filter(mine)).sort()
      .map(c => `<label><input type="checkbox" data-store="${esc(c)}"> ${esc(title(c))}</label><br>`).join('');
    say('Check complete.'); update();
  }

  const matches = x => !f.q || [x.to, x.item, x.desc, x.from, x.dest, info(x.from).name, info(x.dest).name].join(' ').toLowerCase().includes(f.q);
  const visible = () => data.issues.filter(x => mine(x.store) && (f.audit || !x.exception) && (!f.stores.size || f.stores.has(x.store))
    && (f.type === 'all' || x.type === f.type) && x.overdue >= f.min && matches(x));
  const anomaliesShown = () => data.anomalies.filter(x => (mine(x.from) || mine(x.dest)) && (!f.stores.size || f.stores.has(x.from) || f.stores.has(x.dest)) && matches(x));
  const byStore = list => list.reduce((m, x) => m.set(x.store, [...(m.get(x.store) || []), x]), new Map());

  function update() {
    reset('toc');
    const v = visible(), bad = anomaliesShown(), std = v.filter(x => !x.exception);
    const ship = std.filter(x => x.type === 'ship'), recv = std.filter(x => x.type === 'recv');
    const count = a => uniq(a.map(x => x.to)).length;
    const kpi = (l, n, sub = '', tone = '') => `<div class="${tone}">${l}<b>${n}</b>${sub}</div>`;
    $('#out').innerHTML = `<div class="kpis">
    ${kpi('Total flagged TOs', count(std))}
    ${kpi('Pending to Ship (orders)', count(ship), `${sum(ship).toLocaleString()} units`, 'ship')}
    ${kpi('Pending to Receive (orders)', count(recv), `${sum(recv).toLocaleString()} units`, 'recv')}
    ${kpi('Stores to follow up', byStore(std).size)}
    ${kpi('Excluded exception rows', new Set(data.issues.filter(x => x.exception && mine(x.store)).map(x => x.row)).size)}</div>
    ${[...byStore(v)].sort().map(([c, list]) => `<details class="store"><summary><b>${esc(title(c))}</b>, ${count(list)} TOs, ${sum(list).toLocaleString()} units ${list[0].exception ? '<span class="badge">Exception store, audit only</span>' : ''}</summary>
    <p>${esc([info(c).region, info(c).contact].filter(Boolean).join(', '))}</p>
    ${list[0].exception ? '' : `<button data-a="copy" data-code="${esc(c)}">Copy Follow-Up Message</button> <button data-a="one" data-code="${esc(c)}">Download Excel</button>`}
    ${table('toc', HEAD, list.map(line))}</details>`).join('') || '<p>No overdue orders match these filters.</p>'}
    ${bad.length ? `<details class="store"><summary><span class="badge">Data Anomaly</span> ${bad.length} rows to verify</summary>
    ${table('toc', ['File row', 'TO Number', 'From', 'To', 'Item', 'Transfer', 'Shipped', 'Received', 'Problem'], bad.map(x => [x.row, x.to, x.from, x.dest, x.item, x.qty, x.shipped, x.received, x.why]))}</details>` : ''}`;
  }

  async function copy(code) {
    const list = visible().filter(x => x.store === code).sort((a, b) => b.overdue - a.overdue);
    const hello = `Follow-up: overdue transfer orders for ${title(code)} as of ${stamp()}`;
    const ask = 'Please action these and confirm the status today. Thank you.';
    const text = [hello, '', ...list.map(x => `• ${x.to} | ${LABEL[x.type]}: ${x.pending} | ${x.item ? `Item ${x.item} ${x.desc} | ` : ''}${x.status ? `${x.status} | ` : ''}${x.from} to ${x.dest} | ${x.age} days old`), '', ask].join('\n');
    const html = `<p>${esc(hello)}</p><table border="1" cellpadding="4" style="border-collapse:collapse"><tr>${['TO', 'Issue', 'Status', 'From', 'To', 'Pending', 'Age', ...(map.item == null ? [] : ['Item', 'Description'])].map(h => `<th>${h}</th>`).join('')}</tr>${list.map(x => `<tr>${[x.to, LABEL[x.type], x.status, x.from, x.dest, x.pending, x.age, ...(map.item == null ? [] : [x.item, x.desc])].map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table><p>${ask}</p>`;
    try {
      const blob = (s, type) => new Blob([s], { type });
      if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob(text, 'text/plain'), 'text/html': blob(html, 'text/html') })]);
      else if (navigator.clipboard) await navigator.clipboard.writeText(text);
      else {
        const t = document.createElement('textarea'); t.value = text; document.body.append(t); t.select();
        const ok = document.execCommand('copy'); t.remove(); if (!ok) throw new Error('copy failed');
      }
      log('Copy follow-up', code, list.length);
      say(`Copied the follow-up for ${title(code)}.`);
    } catch { say('The browser blocked copying. Allow clipboard access over HTTPS and try again.'); }
  }

  const log = (action, file, n) => audit(action, { file, rows: n, filters: `source=${fileName}; type=${f.type}; min=${f.min}; search=${f.q}; stores=${[...f.stores].join('|')}; exceptions=${f.audit}` });

  async function zip(only) {
    try {
      const stores = byStore(visible().filter(x => !x.exception && (!only || x.store === only)));
      if (!stores.size) return say('No stores to report with these filters.');
      say('Building reports…');
      const XLSX = await lib('XLSX'), z = only ? null : new (await lib('JSZip'))();
      for (const [code, list] of stores) {
        const wb = XLSX.utils.book_new(), s = info(code);
        const ws = XLSX.utils.aoa_to_sheet([['Transfer Order Follow-Up'], ['Store', title(code)], ['Region', s.region || ''], ['Contact', s.contact || ''], ['Report date', stamp()], [], HEAD, ...list.map(line)]);
        ws['!cols'] = HEAD.map((h, i) => ({ wch: i === 9 ? 36 : Math.max(14, h.length + 2) }));
        ws['!autofilter'] = { ref: `A7:P${list.length + 7}` };
        XLSX.utils.book_append_sheet(wb, ws, 'Follow-Up');
        const bad = data.anomalies.filter(x => x.from === code || x.dest === code);
        if (bad.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['File Row', 'TO Number', 'Item Code', 'Transfer', 'Shipped', 'Received', 'Problem'], ...bad.map(x => [x.row, x.to, x.item, x.qty, x.shipped, x.received, x.why])]), 'Data Anomaly');
        const name = `TO_FollowUp_${code.replace(/[^\w-]+/g, '_')}_${stamp()}.xlsx`, bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
        if (z) z.file(name, bytes);
        else { download(new Blob([bytes]), name); log('Export Excel', name, list.length); }
      }
      if (z) {
        download(await z.generateAsync({ type: 'blob' }), `TO_FollowUp_${stamp()}.zip`);
        log('Export ZIP', `TO_FollowUp_${stamp()}.zip`, [...stores.values()].flat().length);
      }
      say(`Downloaded ${stores.size} store report(s).`);
    } catch (e) { say(e.message); }
  }

  const actions = {
    settings: () => { $('#set').hidden = !$('#set').hidden; settings(); },
    saveSet: async () => {
      const lines = id => $(id).value.split('\n').map(s => s.trim()).filter(Boolean);
      const master = Object.fromEntries(lines('#master').map(l => {
        const [c, name = '', region = '', ...contact] = l.split(l.includes('\t') ? '\t' : ',').map(s => s.trim());
        return [norm(c), { name, region, contact: contact.join(', ') }];
      }));
      cfg = { ...cfg, master, shipDays: Math.max(0, +$('#sd').value), recvDays: Math.max(0, +$('#rd').value), business: $('#bd').checked };
      if (isAdmin) cfg.exceptions = lines('#exc').map(norm);
      const ok = await store.set(KEY, cfg);
      audit('Rule change', { filters: JSON.stringify({ shipDays: cfg.shipDays, recvDays: cfg.recvDays, business: cfg.business, exceptions: cfg.exceptions }) });
      if (data) run();
      say(ok ? 'Settings saved.' : 'Settings apply now but could not be stored in this browser.');
    },
    savePreset: async () => {
      const name = $('#pname').value.trim();
      if (!name) return say('Enter a preset name.');
      readMap();
      const columns = Object.fromEntries(Object.entries(map).map(([k, i]) => [k, headers[i]]));
      presets = { ...presets, [name]: { columns, order: $('#order').value } };
      await store.set(PRESETS, presets); audit('Rule change', { filters: `mapping preset ${name}` });
      say(`Saved preset ${name}.`);
    },
    run, zip: () => zip(), one: b => zip(b.dataset.code), copy: b => copy(b.dataset.code), print: () => print(),
    csv: () => { const v = visible().filter(x => !x.exception); csv(HEAD, v.map(line), `TO_FollowUp_${stamp()}.csv`); log('Export CSV', `TO_FollowUp_${stamp()}.csv`, v.length); }
  };

  root.classList.add('host');
  document.addEventListener('app:search', e => { f.q = e.detail; if (data && !root.hidden) update(); });
  const section = $('.toc'), drop = $('.drop');
  section.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) actions[b.dataset.a](b); });
  section.addEventListener('input', e => {
    const t = e.target, k = t.dataset.f;
    if (k) f[k] = k === 'audit' ? t.checked : k === 'min' ? +t.value : k === 'q' ? t.value.trim().toLowerCase() : t.value;
    else if (t.dataset.store) f.stores[t.checked ? 'add' : 'delete'](t.dataset.store);
    else return;
    if (data) update();
  });
  section.addEventListener('change', e => {
    const t = e.target;
    if (t.type === 'file' && t.files[0]) { read(t.files[0]); t.value = ''; }
    if (t.id === 'preset' && t.value) {
      const p = presets[t.value];
      map = {};
      Object.entries(p.columns).forEach(([k, h]) => { const i = headers.indexOf(h); if (i >= 0) map[k] = i; });
      mapping(); $('#order').value = p.order;
    }
  });
  ['dragover', 'dragleave', 'drop'].forEach(n => drop.addEventListener(n, e => {
    e.preventDefault();
    drop.classList.toggle('over', n === 'dragover');
    if (n === 'drop' && e.dataTransfer.files[0]) read(e.dataTransfer.files[0]);
  }));
}

