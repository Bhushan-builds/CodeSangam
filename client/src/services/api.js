const API_BASE = import.meta.env.VITE_API_URL || '';
let cachedCsrfToken = null;

async function ensureCsrfToken() {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch(`${API_BASE}/api/csrf-token`, {
    credentials: 'include'
  });
  if (!res.ok) {
    throw new Error('Failed to initialize security token.');
  }
  const data = await res.json();
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken;
}

async function request(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    headers['X-CSRF-Token'] = await ensureCsrfToken();
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status === 403 && data.error?.toLowerCase().includes('csrf')) {
      cachedCsrfToken = null;
    }
    throw new Error(data.error || 'Request failed.');
  }

  return data;
}

export const authApi = {
  me: () => request('/api/auth/me'),
  signup: (payload) => request('/api/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
  logout: () => request('/api/auth/logout', { method: 'POST' })
};

export const roomsApi = {
  list: () => request('/api/rooms'),
  create: (payload) => request('/api/rooms', { method: 'POST', body: payload }),
  join: (inviteToken) =>
    request('/api/rooms/join', { method: 'POST', body: { inviteToken } }),
  getOne: (roomId) => request(`/api/rooms/${roomId}`),
  removeMember: (roomId, userId) =>
    request(`/api/rooms/${roomId}/members/${userId}`, { method: 'DELETE' }),
  resetInvite: (roomId) =>
    request(`/api/rooms/${roomId}/invite/reset`, { method: 'POST' }),
  execute: (roomId, payload) =>
    request(`/api/rooms/${roomId}/execute`, { method: 'POST', body: payload }),
  aiAssist: (roomId, payload) =>
    request(`/api/rooms/${roomId}/ai`, { method: 'POST', body: payload }),
  listFiles: (roomId) => request(`/api/rooms/${roomId}/files`),
  createFile: (roomId, name, isFolder = false) =>
    request(`/api/rooms/${roomId}/files`, { method: 'POST', body: { name, isFolder } }),
  renameFile: (roomId, fileId, name) =>
    request(`/api/rooms/${roomId}/files/${fileId}`, { method: 'PATCH', body: { name } }),
  deleteFile: (roomId, fileId) =>
    request(`/api/rooms/${roomId}/files/${fileId}`, { method: 'DELETE' }),
  saveFile: (roomId, fileId) =>
    request(`/api/rooms/${roomId}/files/${fileId}/save`, { method: 'POST' }),
  complete: (roomId) =>
    request(`/api/rooms/${roomId}/complete`, { method: 'POST' }),
  reopen: (roomId) =>
    request(`/api/rooms/${roomId}/reopen`, { method: 'POST' }),
  leave: (roomId) =>
    request(`/api/rooms/${roomId}/leave`, { method: 'POST' }),
  deleteRoom: (roomId, confirmTitle) =>
    request(`/api/rooms/${roomId}`, { method: 'DELETE', body: { confirmTitle } }),
  exportZipUrl: (roomId) => `${API_BASE}/api/rooms/${roomId}/export`
};
