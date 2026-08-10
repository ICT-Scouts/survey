/* Promise-based dialogs. Native prompt()/confirm() are blocked in embedded
   browsers and look out of place, so everything goes through <dialog>. */

import { el } from './common.js';

function open(build) {
  return new Promise((resolve) => {
    const dialog = el('dialog', {
      style: {
        border: '0',
        borderRadius: '18px',
        padding: '0',
        maxWidth: '480px',
        width: '92vw',
        boxShadow: '0 24px 60px rgba(27,26,39,.28)',
      },
    });

    const done = (value) => {
      dialog.close();
      dialog.remove();
      resolve(value);
    };

    dialog.append(el('div', { class: 'card flat stack' }, build(done)));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      done(null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) done(null);
    });

    document.body.append(dialog);
    dialog.showModal();
  });
}

export function askText(title, { label = '', value = '', placeholder = '', confirmLabel = 'OK' } = {}) {
  return open((done) => {
    const input = el('input', { type: 'text', value, placeholder });
    const form = el(
      'form',
      {
        onsubmit: (event) => {
          event.preventDefault();
          done(input.value.trim());
        },
      },
      el('div', { class: 'stack' }, label ? el('label', { class: 'field' }, label) : null, input),
      el(
        'div',
        { class: 'row end', style: { marginTop: '20px' } },
        el('button', { type: 'button', class: 'btn ghost', onclick: () => done(null) }, 'Abbrechen'),
        el('button', { type: 'submit', class: 'btn primary' }, confirmLabel)
      )
    );
    setTimeout(() => {
      input.focus();
      input.select();
    }, 30);
    return [el('h2', { style: { marginBottom: '8px' } }, title), form];
  });
}

export function confirmDialog(message, { title = 'Sicher?', confirmLabel = 'Löschen', danger = true } = {}) {
  return open((done) => [
    el('h2', { style: { marginBottom: '8px' } }, title),
    el('p', { class: 'muted' }, message),
    el(
      'div',
      { class: 'row end', style: { marginTop: '20px' } },
      el('button', { type: 'button', class: 'btn ghost', onclick: () => done(false) }, 'Abbrechen'),
      el(
        'button',
        { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => done(true) },
        confirmLabel
      ),
    ),
  ]);
}
