/* UC01 — Đăng nhập Google bằng Google Identity Services và phiên máy chủ. */
(() => {
  'use strict';

  const SDK_URL = 'https://accounts.google.com/gsi/client';
  const SDK_TIMEOUT_MS = 8000;
  const AUTH_TIMEOUT_MS = 15000;
  const ADMIN_ROLES = ['ADMIN', 'OWNER', 'STAFF'];

  const configNode = document.getElementById('login-config');
  const googleButtonNode = document.getElementById('google-button');
  const loadingNode = document.getElementById('login-loading');
  const verifyingNode = document.getElementById('login-verifying');
  const statusBoxNode = document.getElementById('login-status-box');
  const statusIconNode = document.getElementById('login-status-icon');
  const statusNode = document.getElementById('login-status');
  const retryWrapNode = document.getElementById('login-retry-wrap');
  const retryBtn = document.getElementById('login-retry');

  let busy = false;
  let initialized = false;
  let sdkFailed = false;
  let waitTimer = null;
  let pollTimer = null;

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function setStatus(text, tone = 'info') {
    if (statusNode) {
      statusNode.textContent = text;
      statusNode.setAttribute('role', tone === 'error' || tone === 'warning' ? 'alert' : 'status');
      if (!statusBoxNode) statusNode.className = `b-status${tone === 'error' ? ' error' : ''}`;
    }
    if (!statusBoxNode) return;

    const styles = {
      ready: {
        cls: 'rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-[#047857]',
        icon: 'info',
        spin: false
      },
      loading: {
        cls: 'rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-slate-700',
        icon: 'loader-2',
        spin: true
      },
      verifying: {
        cls: 'rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-[#047857]',
        icon: 'shield-check',
        spin: false
      },
      warning: {
        cls: 'rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-amber-900',
        icon: 'wifi-off',
        spin: false
      },
      error: {
        cls: 'rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-rose-700',
        icon: 'alert-circle',
        spin: false
      }
    };
    const cfg = styles[tone] || styles.loading;
    if (tone === 'ready') {
      statusBoxNode.className = 'hidden';
      return;
    }
    statusBoxNode.className = cfg.cls;
    if (statusIconNode) {
      const icon = document.createElement('i');
      icon.setAttribute('data-lucide', cfg.icon);
      icon.className = cfg.spin ? 'h-4 w-4 animate-spin text-[#059669]' : 'h-4 w-4';
      statusIconNode.replaceChildren(icon);
    }
    refreshIcons();
  }

  function showPhase(phase) {
    loadingNode?.classList.toggle('hidden', phase !== 'loading');
    googleButtonNode?.classList.toggle('hidden', phase !== 'ready' && phase !== 'loginFailed');
    verifyingNode?.classList.toggle('hidden', phase !== 'verifying');
    retryWrapNode?.classList.toggle('hidden', phase !== 'sdkError');
    refreshIcons();
  }

  function clearWaitTimers() {
    if (waitTimer) { clearTimeout(waitTimer); waitTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function formatAuthError(error) {
    if (error.name === 'AbortError') {
      return 'Quá thời gian chờ xác thực. Vui lòng kiểm tra kết nối rồi thử lại.';
    }
    if (error.status >= 500) {
      return 'Hệ thống đăng nhập đang tạm gián đoạn. Vui lòng thử lại sau.';
    }
    if (error.status === 429) {
      return error.message || 'Bạn thao tác quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
    }
    if (error.status === 403) {
      return error.message || 'Tài khoản của bạn hiện không thể đăng nhập. Vui lòng liên hệ quản trị viên.';
    }
    return error.message || 'Đăng nhập chưa thành công. Vui lòng thử lại hoặc chọn tài khoản Google khác.';
  }

  function completeAuth(auth) {
    if (!auth?.token) throw new Error('Phản hồi đăng nhập không hợp lệ.');
    localStorage.setItem('sb_token', auth.token);
    localStorage.setItem('sb_user_id', auth.userId ?? '');
    localStorage.setItem('sb_name', auth.fullName ?? '');
    localStorage.setItem('sb_role', auth.role ?? '');
    const target = ADMIN_ROLES.includes(auth.role) ? '/admin#admin' : '/profile';
    if (typeof window.SB?.navigate === 'function') window.SB.navigate(target);
    else location.assign(target);
  }

  async function credential(response) {
    if (busy) return;
    if (!response?.credential) {
      showPhase(initialized ? 'loginFailed' : 'sdkError');
      setStatus('Không nhận được xác thực từ Google. Vui lòng thử lại.', 'error');
      return;
    }

    busy = true;
    showPhase('verifying');
    setStatus('Đang kiểm tra thông tin đăng nhập của bạn, vui lòng chờ trong giây lát…', 'verifying');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

    try {
      const result = await SB.request('/auth/google', {
        method: 'POST',
        anonymous: true,
        body: { idToken: response.credential },
        signal: controller.signal
      });
      completeAuth(result?.data);
    } catch (error) {
      showPhase(initialized ? 'loginFailed' : 'sdkError');
      setStatus(formatAuthError(error), 'error');
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }

  function tryInitializeSdk() {
    if (initialized) return true;
    const clientId = configNode?.dataset?.clientId?.trim();
    if (!clientId) {
      clearWaitTimers();
      showPhase('sdkError');
      setStatus('Chức năng đăng nhập Google hiện chưa sẵn sàng. Vui lòng thử lại sau hoặc liên hệ quản trị viên.', 'warning');
      return true;
    }
    if (!window.google?.accounts?.id) return false;

    try {
      if (googleButtonNode) googleButtonNode.replaceChildren();
      window.google.accounts.id.initialize({ client_id: clientId, callback: credential });
      window.google.accounts.id.renderButton(googleButtonNode, {
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        width: 300
      });
      initialized = true;
      clearWaitTimers();
      showPhase('ready');
      setStatus('Chọn tài khoản Google để đăng nhập hoặc đăng ký tài khoản mới.', 'ready');
      return true;
    } catch {
      clearWaitTimers();
      showPhase('sdkError');
      setStatus('Không tải được khung đăng nhập Google. Vui lòng kiểm tra kết nối mạng rồi bấm Thử lại.', 'warning');
      return true;
    }
  }

  function failSdkLoad() {
    if (initialized) return;
    sdkFailed = true;
    clearWaitTimers();
    showPhase('sdkError');
    setStatus('Không tải được khung đăng nhập Google. Vui lòng kiểm tra kết nối mạng rồi bấm Thử lại.', 'warning');
  }

  function startSdkLoad({ reloadScript = false } = {}) {
    if (initialized || busy) return;
    sdkFailed = false;
    clearWaitTimers();

    if (tryInitializeSdk()) return;

    showPhase('loading');
    setStatus('Đang tải khung đăng nhập Google…', 'loading');

    const existing = document.getElementById('google-gsi-sdk');
    if (reloadScript) {
      existing?.remove();
      const script = document.createElement('script');
      script.id = 'google-gsi-sdk';
      script.src = SDK_URL;
      script.async = true;
      script.defer = true;
      script.addEventListener('load', () => { if (!tryInitializeSdk()) failSdkLoad(); });
      script.addEventListener('error', failSdkLoad);
      document.head.append(script);
    } else if (existing && !existing.dataset.bound) {
      existing.dataset.bound = '1';
      existing.addEventListener('load', () => { if (!tryInitializeSdk()) failSdkLoad(); });
      existing.addEventListener('error', failSdkLoad);
    }

    pollTimer = setInterval(() => { tryInitializeSdk(); }, 150);
    waitTimer = setTimeout(failSdkLoad, SDK_TIMEOUT_MS);
  }

  retryBtn?.addEventListener('click', () => {
    if (initialized || busy) return;
    startSdkLoad({ reloadScript: !window.google?.accounts?.id });
  });

  window.addEventListener('load', () => {
    if (!initialized && !sdkFailed) tryInitializeSdk();
  });
  startSdkLoad({ reloadScript: false });

  // Email / Username + Password login & modal registration
  const pwLoginForm = document.getElementById('password-login-form');
  const pwRegForm = document.getElementById('password-register-form');
  const pwStatus = document.getElementById('pw-status');
  const regStatus = document.getElementById('reg-status');
  const regModal = document.getElementById('register-modal');
  const openRegBtn = document.getElementById('open-register-modal');
  const closeRegBtn = document.getElementById('close-register-modal');
  const toggleLoginPw = document.getElementById('toggle-login-pw');
  const loginPwInput = document.getElementById('login-password');

  function setBoxStatus(box, msg, isError = true) {
    if (!box) return;
    if (!msg) { box.classList.add('hidden'); box.textContent = ''; return; }
    box.textContent = msg;
    box.className = isError
      ? 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-rose-700'
      : 'rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-[#047857]';
  }

  function openRegModal() {
    setBoxStatus(regStatus, '');
    regModal?.classList.remove('hidden');
    document.getElementById('reg-username')?.focus();
  }
  function closeRegModal() {
    if (busy) return;
    regModal?.classList.add('hidden');
  }

  openRegBtn?.addEventListener('click', openRegModal);
  closeRegBtn?.addEventListener('click', closeRegModal);
  regModal?.addEventListener('click', e => { if (e.target === regModal) closeRegModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && regModal && !regModal.classList.contains('hidden')) closeRegModal(); });

  toggleLoginPw?.addEventListener('click', () => {
    if (!loginPwInput) return;
    loginPwInput.type = loginPwInput.type === 'password' ? 'text' : 'password';
  });

  pwLoginForm?.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const identifier = document.getElementById('login-identifier')?.value?.trim() || '';
    const password = loginPwInput?.value || '';
    if (!identifier || !password) {
      setBoxStatus(pwStatus, 'Vui lòng nhập email/tên đăng nhập và mật khẩu.');
      return;
    }
    const submitBtn = document.getElementById('pw-login-submit');
    busy = true;
    if (submitBtn) submitBtn.disabled = true;
    setBoxStatus(pwStatus, 'Đang kiểm tra tài khoản…', false);
    try {
      const res = await SB.request('/auth/login', {
        method: 'POST',
        anonymous: true,
        body: { identifier, password }
      });
      completeAuth(res?.data);
    } catch (err) {
      setBoxStatus(pwStatus, formatAuthError(err), true);
    } finally {
      busy = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  pwRegForm?.addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const username = document.getElementById('reg-username')?.value?.trim() || '';
    const email = document.getElementById('reg-email')?.value?.trim() || '';
    const fullName = document.getElementById('reg-fullname')?.value?.trim() || '';
    const password = document.getElementById('reg-password')?.value || '';
    if (!username || !email || !fullName || password.length < 6) {
      setBoxStatus(regStatus, 'Vui lòng điền đủ thông tin và mật khẩu tối thiểu 6 ký tự.');
      return;
    }
    const submitBtn = document.getElementById('pw-reg-submit');
    busy = true;
    if (submitBtn) submitBtn.disabled = true;
    setBoxStatus(regStatus, 'Đang tạo tài khoản…', false);
    try {
      const res = await SB.request('/auth/register', {
        method: 'POST',
        anonymous: true,
        body: { username, email, fullName, password }
      });
      completeAuth(res?.data);
    } catch (err) {
      setBoxStatus(regStatus, formatAuthError(err), true);
    } finally {
      busy = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });
})();
