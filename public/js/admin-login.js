import { $, api, mountHeader } from './common.js';

mountHeader();

const form = $('#form');
const error = $('#error');
const next = new URLSearchParams(location.search).get('next') || '/admin';

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  error.classList.add('hidden');
  try {
    await api('/api/auth/login', { method: 'POST', body: { password: $('#password').value } });
    location.href = next.startsWith('/') && !next.startsWith('//') ? next : '/admin';
  } catch (err) {
    error.textContent =
      err.code === 'too_many_attempts'
        ? `Zu viele Versuche. Bitte ${err.body.retryAfter}s warten.`
        : 'Passwort stimmt nicht.';
    error.classList.remove('hidden');
  }
});
