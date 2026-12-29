import { esc } from './dom.js';
const tables = new Map(); let next = 0;
const SIZE = 50;
function body(id, page) {
  const { head, rows } = tables.get(id), pages = Math.max(1, Math.ceil(rows.length / SIZE));
  const tr = rows.slice(page * SIZE, (page + 1) * SIZE).map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<div class="scroll"><table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${tr}</table></div>
  <div class="pager"><button data-pg="${page - 1}" ${page ? '' : 'disabled'}>Previous</button>Page ${page + 1} of ${pages} (${rows.length} rows)<button data-pg="${page + 1}" ${page + 1 < pages ? '' : 'disabled'}>Next</button></div>`;
}
export function table(scope, head, rows) {
  const id = `t${next++}`; tables.set(id, { scope, head, rows });
  return `<div data-table="${id}">${body(id, 0)}</div>`;
}
export const reset = scope => tables.forEach((v, k) => v.scope === scope && tables.delete(k));
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pg]'); if (!b) return;
  const box = b.closest('[data-table]'); box.innerHTML = body(box.dataset.table, +b.dataset.pg);
});
