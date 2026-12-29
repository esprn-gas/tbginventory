import { store } from '../core/storage.js';
import { user, can, saveUser, audit } from '../core/auth.js';
import { modules } from './registry.js';
import { esc, toast } from '../utils/dom.js';
import { table, reset } from '../utils/table.js';
import { csv } from '../utils/export.js';

const HEAD = ['Time (UTC)', 'User', 'Role', 'Action', 'File', 'Rows', 'Filters'];
const line = e => [e.time, e.user, e.role, e.action, e.file, e.rows, e.filters];

export function dashboard(root) {
  root.innerHTML = modules.map(m => `<div class="card"><h3><a href="#/modules/${m.id}">${m.title}</a></h3><p>${m.text}</p></div>`).join('');
}
export async function auditLogs(root, q = '') {
  if (!can('audit')) { root.innerHTML = '<div class="card">Audit logs are available to Admin and Auditor profiles.</div>'; return; }
  const rows = (await store.list()).map(line).filter(r => r.join(' ').toLowerCase().includes(q));
  reset('audit');
  root.innerHTML = `<div class="card"><button id="exp">Export CSV</button> <button onclick="print()">Print</button>${table('audit', HEAD, rows)}</div>`;
  root.querySelector('#exp').onclick = () => { csv(HEAD, rows, 'audit_log.csv'); audit('Export audit log', { file: 'audit_log.csv', rows: rows.length, filters: q }); };
}
export function settings(root) {
  const off = can('profile') ? '' : 'disabled';
  root.innerHTML = `<div class="card"><h3>Profile</h3><p><label>Your name (shown in audit logs) <input id="name" value="${esc(user.name)}"></label></p>
  <p><label>Store code for the Store User profile <input id="code" value="${esc(user.store)}" ${off}></label></p>
  <button id="save">Save profile</button></div><div class="card">Store master, exception stores and aging rules are under <a href="#/modules/transfer-order-checker">Transfer Order Checker</a>, Settings.</div>`;
  root.querySelector('#save').onclick = async () => {
    await saveUser({ name: root.querySelector('#name').value.trim() || 'Local user', store: root.querySelector('#code').value.trim().toUpperCase() });
    await audit('Profile change', { filters: `store=${user.store}` }); toast('Profile saved.');
  };
}
