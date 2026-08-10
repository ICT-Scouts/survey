import { el, api, mountHeader } from './common.js';

export function adminHeader(active) {
  const link = (href, label) =>
    el('a', { href, class: active === label ? 'active' : '' }, label);
  mountHeader({
    nav: [
      link('/admin', 'Umfragen'),
      link('/admin/participants', 'Teilnehmende'),
      el(
        'button',
        {
          type: 'button',
          onclick: async () => {
            await api('/api/auth/logout', { method: 'POST' });
            location.href = '/admin/login';
          },
        },
        'Abmelden'
      ),
    ],
  });
}

export const STATUS_LABEL = { live: 'läuft', closed: 'abgeschlossen' };

export function statusBadge(status) {
  return el('span', { class: `badge ${status === 'live' ? 'live' : 'closed'}` }, STATUS_LABEL[status] || status);
}
