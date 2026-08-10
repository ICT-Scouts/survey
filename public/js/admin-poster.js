import { $, api, toast } from './common.js';

const runId = location.pathname.split('/')[3];

$('#back-run').href = `/admin/runs/${runId}`;
$('#print').addEventListener('click', () => window.print());

try {
  const data = await api(`/api/runs/${runId}`);
  $('#title').textContent = data.definition.title;
  $('#subtitle').textContent = data.run.title || '';
  $('#code').textContent = data.run.code;
  $('#url').textContent = `${location.origin}/j/${data.run.code}`;
  $('#qr').innerHTML = await fetch(`/api/runs/${runId}/qr.svg`).then((r) => r.text());
} catch (err) {
  toast(err.message, { type: 'error' });
}
