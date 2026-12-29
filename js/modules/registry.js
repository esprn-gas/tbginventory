// Add a tool: create its JS file exporting render(root), then add one entry here.
export const modules = [
  { id: 'transfer-order-checker', title: 'Transfer Order Checker', text: 'Find overdue transfer orders and send store follow-ups.', load: () => import('./transferOrderChecker.js') }
];
