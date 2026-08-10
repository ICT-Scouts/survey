/** Absolute Beitritts-URL, wie sie im QR-Code landet. */
export function joinUrl(req, code) {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (configured) return `${configured}/j/${code}`;
  const proto =
    process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto']
      ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
      : req.protocol;
  return `${proto}://${req.get('host')}/j/${code}`;
}
