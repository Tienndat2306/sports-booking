/* Shared API client for member B. Authorization always comes from the server session. */
(() => {
  'use strict';
  const keys = ['sb_token', 'sb_user_id', 'sb_name', 'sb_role', 'sb_email', 'sb_admin_role'];
  const clear = () => { keys.forEach(key => localStorage.removeItem(key)); SB.me = null; };
  async function request(path, { method = 'GET', body, signal, anonymous = false } = {}) {
    const headers = { Accept: 'application/json' };
    const token = localStorage.getItem('sb_token');
    if (token && !anonymous) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try { response = await fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, cache: 'no-store' }); }
    catch (error) { if (error.name === 'AbortError') throw error; throw new Error('Không kết nối được máy chủ. Vui lòng thử lại.'); }
    let result;
    try { result = await response.json(); } catch { throw new Error('Máy chủ trả phản hồi không hợp lệ.'); }
    if (response.status === 401 && !anonymous) { clear(); window.dispatchEvent(new Event('sb-session-expired')); }
    if (!response.ok || !result.success) {
      const error = new Error(result.message || `Lỗi HTTP ${response.status}`);
      error.status = response.status; error.code = result.code; throw error;
    }
    return result;
  }
  async function identify({ signal } = {}) {
    if (!localStorage.getItem('sb_token')) { clear(); return null; }
    SB.me = (await request('/me', { signal })).data;
    localStorage.setItem('sb_role', SB.me.role);
    localStorage.setItem('sb_name', SB.me.fullName);
    localStorage.setItem('sb_user_id', SB.me.id);
    return SB.me;
  }
  async function logout() {
    await request('/auth/logout', { method: 'POST' });
    clear(); location.assign('/login');
  }
  const query = values => {
    const params = new URLSearchParams();
    Object.entries(values).forEach(([key, value]) => { if (value !== '' && value !== null && value !== undefined) params.set(key, String(value)); });
    return params.size ? `?${params}` : '';
  };
  const text = (node, value) => { if (node) node.textContent = value ?? ''; };
  window.SB = { request, identify, logout, clear, query, text, me: null };
})();
