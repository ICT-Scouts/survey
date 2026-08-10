/* Shared helpers: tiny DOM builder, API client, websocket with auto-reconnect. */

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'html') node.innerHTML = value;
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/** Like node.append(), but skips null/undefined/false instead of writing "null". */
export function mount(parent, ...children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return parent;
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

/* --------------------------------------------------------------- API client */

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || body?.error || `HTTP ${status}`);
    this.status = status;
    this.body = body;
    this.code = body?.error;
  }
}

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  if (res.status === 401 && location.pathname.startsWith('/admin') && !location.pathname.endsWith('/login')) {
    location.href = `/admin/login?next=${encodeURIComponent(location.pathname)}`;
    throw new ApiError(401, { error: 'not_authenticated' });
  }
  if (raw) return res;
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

/* -------------------------------------------------------------------- toast */

let toastHost;
export function toast(message, { type = 'info', ms = 3000 } = {}) {
  if (!toastHost) {
    toastHost = el('div', { class: 'toast-host' });
    document.body.append(toastHost);
  }
  const node = el('div', { class: `toast ${type === 'error' ? 'error' : ''}` }, message);
  toastHost.append(node);
  setTimeout(() => node.remove(), ms);
}

/* ---------------------------------------------------------------- websocket */

/**
 * Subscribes to a run. Reconnects with backoff, so a beamer left running
 * overnight recovers on its own.
 */
export function connectRun(code, role, onState, { onStatus } = {}) {
  let socket = null;
  let attempt = 0;
  let closed = false;
  let timer = null;

  const open = () => {
    if (closed) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    socket = new WebSocket(`${proto}//${location.host}/ws?code=${encodeURIComponent(code)}&role=${role}`);

    socket.addEventListener('open', () => {
      attempt = 0;
      onStatus?.('online');
    });
    socket.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === 'state') onState(msg);
      else if (msg.type === 'error') onStatus?.('error', msg.error);
    });
    socket.addEventListener('close', () => {
      if (closed) return;
      onStatus?.('offline');
      attempt += 1;
      timer = setTimeout(open, Math.min(15000, 500 * 2 ** Math.min(attempt, 5)));
    });
    socket.addEventListener('error', () => socket?.close());
  };

  open();

  return {
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}

/* ------------------------------------------------------------------ format */

export const dateFormat = new Intl.DateTimeFormat('de-CH', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
export const timeFormat = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit' });

export function formatDateTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return `${dateFormat.format(date)}, ${timeFormat.format(date)}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  return dateFormat.format(new Date(iso));
}

export function percent(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

/* -------------------------------------------------------------------- misc */

export function download(filename, content, mime = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Kopiert');
  } catch {
    toast('Kopieren nicht möglich', { type: 'error' });
  }
}

/* Dialogs live in ui.js (askText / confirmDialog) to keep this module free of
   circular imports — import them from there directly. */

/** Header used on every page — keeps the ICT Scouts bar consistent. */
export function mountHeader({ nav = [], stage = false } = {}) {
  const host = $('#header');
  if (!host) return;
  const header = el(
    'header',
    { class: 'site-header' },
    el(
      'a',
      { class: 'brand', href: stage ? '#' : '/' },
      el('img', { src: '/assets/logo.svg', alt: 'ICT Scouts' }),
      el('span', { class: 'brand-claim' }, 'Feedback & Quiz')
    ),
    nav.length ? el('nav', {}, nav) : null
  );
  host.replaceWith(header);
}
