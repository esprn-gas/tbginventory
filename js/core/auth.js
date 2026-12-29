import { store } from './storage.js';
// Screen-level permissions only. Real access control needs server sign-in.
export const ROLES = {
  'Admin': ['rules', 'exceptions', 'audit', 'profile'],
  'Inventory Controller': ['rules'],
  'Store User': [],
  'Auditor': ['audit']
};
export const user = { name: 'Local user', role: 'Admin', store: '', ...await store.get('bgh.user', {}) };
export const can = p => ROLES[user.role]?.includes(p);
export const saveUser = changes => store.set('bgh.user', Object.assign(user, changes));
export const audit = (action, detail = {}) => store.append({ time: new Date().toISOString(), user: user.name, role: user.role, action, file: '', rows: '', filters: '', ...detail })
  .catch(() => console.warn('Audit entry could not be saved'));
