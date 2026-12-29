import { store } from './storage.js';
import { user, ROLES, saveUser, audit } from './auth.js';
import { modules } from '../modules/registry.js';
import { dashboard, settings, auditLogs } from '../modules/pages.js';

const $ = s => document.querySelector(s), cache = {};
const pages = { '#/dashboard': ['Dashboard', dashboard], '#/settings': ['Settings', settings], '#/audit-logs': ['Audit logs', auditLogs] };
const links = [['#/dashboard', 'Dashboard'], ...modules.map(m => [`#/modules/${m.id}`, m.title]), ['#/audit-logs', 'Audit logs'], ['#/settings', 'Settings']];
$('nav').innerHTML = links.map(([h, t]) => `<a href="${h}">${t}</a>`).join('');

async function route() {
  const hash = links.some(l => l[0] === location.hash) ? location.hash : '#/dashboard';
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.hash === hash));
  $('#title').textContent = links.find(l => l[0] === hash)[1];
  $('#search').value = '';
  // Module views are kept so an uploaded file survives moving between pages
  if (!cache[hash]) {
    const view = cache[hash] = document.createElement('div'); view.className = 'view'; $('main').append(view);
    const m = modules.find(x => hash === `#/modules/${x.id}`);
    if (m) {
      try { await (await m.load()).render(view); }
      catch (e) { view.textContent = `Could not load this module: ${e.message}`; delete cache[hash]; }
    }
  }
  Object.values(cache).forEach(v => v.hidden = v !== cache[hash]);
  [...$('main').children].forEach(v => v.hidden = v !== cache[hash]);
  await pages[hash]?.[1](cache[hash]);
}
$('#search').oninput = e => {
  const q = e.target.value.trim().toLowerCase();
  if (location.hash === '#/audit-logs') auditLogs(cache['#/audit-logs'], q);
  else document.dispatchEvent(new CustomEvent('app:search', { detail: q }));
};
const theme = t => document.documentElement.dataset.theme = t;
theme(await store.get('bgh.theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#theme').onclick = () => store.set('bgh.theme', theme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('#role').innerHTML = Object.keys(ROLES).map(r => `<option ${r === user.role ? 'selected' : ''}>${r}</option>`).join('');
$('#role').onchange = async e => { await saveUser({ role: e.target.value }); await audit('Profile switch'); location.reload(); };
addEventListener('beforeprint', () => document.querySelectorAll('details.store').forEach(d => d.open = true));
addEventListener('hashchange', route);
route();
