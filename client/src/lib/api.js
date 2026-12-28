export class ApiError extends Error {
  constructor(status, code, message, details = null, requestId = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details || null;
    this.requestId = requestId || null;
  }
}

async function request(method, path, body, { raw = false, headers = {} } = {}) {
  const init = { method, credentials: 'same-origin', headers: { Accept: 'application/json', ...headers } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'network', 'We could not reach the store. Check your connection and try again.');
  }
  const contentType = res.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else if (raw) {
    data = await res.text();
  }
  if (!res.ok) {
    const e = data?.error || {};
    throw new ApiError(res.status, e.code || 'error', e.message || 'Something went wrong. Please try again.', e.details, e.request_id);
  }
  return data;
}

export const api = {
  get: (path, opts) => request('GET', path, undefined, opts),
  post: (path, body, opts) => request('POST', path, body ?? {}, opts),
  put: (path, body, opts) => request('PUT', path, body ?? {}, opts),
  patch: (path, body, opts) => request('PATCH', path, body ?? {}, opts),
  del: (path, body, opts) => request('DELETE', path, body, opts),
};

export function qs(params) {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null && value !== '') sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export function errorMessage(err) {
  if (!err) return '';
  return err.message || 'Something went wrong.';
}

/** Field errors object from a validation error (empty object when none). */
export function detailsOf(err) {
  return err && err.details && typeof err.details === 'object' ? err.details : {};
}

export async function uploadImage(file) {
  const fd = new FormData();
  fd.append('file', file);
  let res;
  try {
    res = await fetch('/api/admin/uploads', { method: 'POST', body: fd, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'network', 'Upload failed. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error || {};
    throw new ApiError(res.status, e.code || 'upload_failed', e.message || 'Upload failed.');
  }
  return data;
}
