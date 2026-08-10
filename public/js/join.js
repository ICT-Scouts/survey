import { $, api, mountHeader } from './common.js';

mountHeader();

const form = $('#join-form');
const input = $('#code');
const error = $('#error');

input.addEventListener('input', () => {
  input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  error.classList.add('hidden');
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = input.value.trim();
  if (!code) return;
  try {
    await api(`/api/runs/by-code/${encodeURIComponent(code)}`);
    location.href = `/j/${code}`;
  } catch (err) {
    error.textContent =
      err.code === 'run_not_found' ? 'Diesen Code kennen wir nicht. Nochmal prüfen?' : 'Da ging etwas schief.';
    error.classList.remove('hidden');
  }
});

// Deep link support: /?code=ABC123 jumps straight in.
const preset = new URLSearchParams(location.search).get('code');
if (preset) {
  input.value = preset.toUpperCase();
  form.requestSubmit();
}
