// One fetch wrapper for the PlaythingAI API (docs/product/API.md).
// The base URL comes from VITE_BE_URL. The session token lives in localStorage under `playthingai.token`
// and goes out as `Authorization: Bearer <token>`. Any 401 drops the token and logs the user out.
export const TOKEN_KEY = 'playthingai.token';

const BASE_URL = (import.meta.env.VITE_BE_URL || '').replace(/\/+$/, '');

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage is blocked (some private modes): the session just won't survive a reload
  }
}

// The auth provider subscribes here, so a 401 from any request clears the logged-in user everywhere.
const unauthorizedListeners = new Set();

export function onUnauthorized(listener) {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function fallbackMessage(status) {
  if (status === 401) return 'Please log in again.';
  if (status === 429) return 'Too many requests. Please wait a bit and try again.';
  if (status >= 500) return 'Something went wrong on our side. Please try again.';
  return 'The request failed. Please try again.';
}

// api('/api/auth/me')
// api('/api/auth/login', { method: 'POST', body: { email, password } })
// api('/api/resume/analyze', { method: 'POST', formData })
// Resolves to the parsed JSON body (null for a 204). Throws an ApiError with the server's readable
// message, the HTTP status (0 when the server can't be reached) and the machine `code`.
export async function api(path, { method = 'GET', body, formData, signal } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (formData) {
    payload = formData; // the browser sets the multipart Content-Type with its boundary
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${BASE_URL}${path}`, { method, headers, body: payload, signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError("Can't reach PlaythingAI. Check your connection and try again.", 0, 'network_error');
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401) {
      setToken(null);
      unauthorizedListeners.forEach((listener) => listener());
    }
    throw new ApiError(data?.error || fallbackMessage(res.status), res.status, data?.code || 'http_error');
  }
  if (data === null) {
    throw new ApiError('Unexpected response from the server. Please try again.', res.status, 'bad_response');
  }
  return data;
}
