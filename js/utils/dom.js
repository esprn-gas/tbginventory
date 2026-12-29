export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export function toast(text) {
  const t = document.createElement('div'); t.textContent = text;
  document.getElementById('toasts').append(t); setTimeout(() => t.remove(), 3500);
}
