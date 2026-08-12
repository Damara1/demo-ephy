const API = {
  async request(path, options = {}) {
    const opts = {
      credentials: 'include',
      headers: { ...(options.headers || {}) },
      ...options,
    };

    if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }

    const token = localStorage.getItem('election_token');
    if (token) opts.headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`/api${path}`, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || 'Request failed');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  },
  get(path) { return this.request(path); },
  post(path, body) { return this.request(path, { method: 'POST', body }); },
  put(path, body) { return this.request(path, { method: 'PUT', body }); },
};

const Auth = {
  async me() {
    try {
      const data = await API.get('/auth/me');
      return data;
    } catch {
      return null;
    }
  },
  async requireRole(roles) {
    const data = await this.me();
    if (!data?.user) {
      window.location.href = '/login.html';
      return null;
    }
    if (roles && !roles.includes(data.user.role)) {
      window.location.href = this.homeForRole(data.user.role);
      return null;
    }
    return data;
  },
  homeForRole(role) {
    if (role === 'super_admin') return '/admin/';
    if (role === 'supervisor') return '/supervisor/';
    if (role === 'agent') return '/agent/';
    return '/viewer/';
  },
  async logout() {
    try { await API.post('/auth/logout', {}); } catch (_) { /* ignore */ }
    localStorage.removeItem('election_token');
    window.location.href = '/login.html';
  },
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, v);
  });
  (Array.isArray(children) ? children : [children]).forEach((c) => {
    if (c === null || c === undefined) return;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  });
  return node;
}

function statusBadge(status) {
  const map = {
    approved: 'ok',
    verified: 'ok',
    pending: 'info',
    submitted: 'info',
    rejected: 'danger',
    correction_requested: 'warn',
    flagged: 'warn',
    missing: 'danger',
    not_captured: 'warn',
  };
  const cls = map[status] || 'info';
  const label = String(status || 'unknown').replaceAll('_', ' ');
  return `<span class="badge ${cls}">${label}</span>`;
}

function locationBadge(status) {
  if (status === 'verified') return '<span class="badge ok">🟢 Verified</span>';
  if (status === 'flagged') return '<span class="badge warn">⚠️ Flagged</span>';
  if (status === 'missing' || status === 'not_captured') return '<span class="badge danger">🔴 Missing</span>';
  return statusBadge(status);
}

function showAlert(container, message, type = 'info') {
  if (!container) return;
  container.innerHTML = `<div class="alert ${type}">${message}</div>`;
}

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString();
}

function documentLinks(documents) {
  if (!documents || !documents.length) return '<span class="muted">—</span>';
  return documents
    .map((d) => {
      const url = `/uploads/${d.filename}`;
      const name = d.originalName || 'Result sheet';
      const isImage = (d.mimeType || '').startsWith('image/');
      if (isImage) {
        return `<a href="${url}" target="_blank" rel="noopener" title="${name}" class="doc-link"><img src="${url}" alt="${name}" class="doc-thumb" /></a>`;
      }
      return `<a href="${url}" target="_blank" rel="noopener" class="doc-link doc-file" title="${name}">📄 ${name}</a>`;
    })
    .join('');
}

async function captureGps() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported on this device'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => reject(new Error(err.message || 'Unable to capture GPS')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  });
}

window.API = API;
window.Auth = Auth;
window.UI = { el, statusBadge, locationBadge, showAlert, formatDate, captureGps, documentLinks };
