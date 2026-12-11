/* UC03 — Hồ sơ cá nhân & Trình độ chơi thể thao. */
(() => {
  'use strict';

  const SKILL_OPTIONS = [
    ['', 'Chưa khai báo trình độ'],
    ['1', '1 — Mới chơi'],
    ['2', '2 — Trung bình'],
    ['3', '3 — Khá'],
    ['4', '4 — Tốt'],
    ['5', '5 — Bán chuyên']
  ];

  const form = document.getElementById('b-profile-form');
  const statusNode = document.getElementById('b-profile-status');
  const loadingNode = document.getElementById('b-profile-loading');
  const unauthNode = document.getElementById('b-profile-unauth');
  const loadErrorNode = document.getElementById('b-profile-load-error');
  const loadErrorMsgNode = document.getElementById('b-profile-load-error-msg');
  const sportsGrid = document.getElementById('b-profile-sports');
  const sportsCountNode = document.getElementById('b-profile-sports-count');
  const avatarNode = document.getElementById('b-profile-avatar-char');
  const reloadBtn = document.getElementById('b-profile-reload');
  const retryBtn = document.getElementById('b-profile-retry');
  const revertBtn = document.getElementById('b-profile-revert');
  const submitBtn = form?.querySelector('[type=submit]');
  const fullNameErrNode = document.getElementById('b-profile-fullname-err');
  const phoneErrNode = document.getElementById('b-profile-phone-err');
  const discardModal = document.getElementById('b-profile-discard-modal');
  const discardDesc = document.getElementById('b-profile-discard-desc');
  const discardCancelBtn = document.getElementById('b-profile-discard-cancel');
  const discardConfirmBtn = document.getElementById('b-profile-discard-confirm');

  let lastProfile = null;
  let activeSports = [];
  let loadGeneration = 0;
  let loadController = null;
  let saving = false;
  let loggingOut = false;
  let pendingDiscardAction = null;

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function cloneProfile(data) {
    return {
      id: data.id ?? '',
      email: data.email ?? '',
      fullName: data.fullName ?? '',
      phone: data.phone ?? '',
      role: data.role ?? '',
      status: data.status ?? '',
      favoriteSports: Array.isArray(data.favoriteSports) ? [...data.favoriteSports] : [],
      skillLevels: data.skillLevels && typeof data.skillLevels === 'object' ? { ...data.skillLevels } : {}
    };
  }

  function message(text, tone = 'info') {
    if (!statusNode) return;
    // Support legacy boolean callers if any: true => error, false => success
    const resolved = tone === true ? 'error' : tone === false ? 'success' : tone;
    statusNode.textContent = text || '';
    if (!text) {
      statusNode.classList.add('hidden');
      return;
    }
    const styles = {
      success: 'rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm font-medium text-[#047857]',
      warning: 'rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm font-medium text-amber-900',
      error: 'rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-medium text-rose-700',
      info: 'rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs sm:text-sm font-medium text-slate-700'
    };
    statusNode.className = styles[resolved] || styles.info;
    statusNode.classList.remove('hidden');
  }

  function clearFieldErrors() {
    if (fullNameErrNode) { fullNameErrNode.textContent = ''; fullNameErrNode.classList.add('hidden'); }
    if (phoneErrNode) { phoneErrNode.textContent = ''; phoneErrNode.classList.add('hidden'); }
    form?.elements.fullName?.classList.remove('border-rose-500', 'bg-rose-50/40');
    form?.elements.phone?.classList.remove('border-rose-500', 'bg-rose-50/40');
  }

  function setFieldError(fieldName, text) {
    const input = form?.elements[fieldName];
    const errEl = fieldName === 'fullName' ? fullNameErrNode : phoneErrNode;
    if (input) input.classList.add('border-rose-500', 'bg-rose-50/40');
    if (errEl) {
      errEl.textContent = text;
      errEl.classList.remove('hidden');
    }
  }

  const ROLE_LABELS = {
    CUSTOMER: 'Khách hàng',
    STAFF: 'Nhân viên',
    OWNER: 'Chủ cơ sở',
    ADMIN: 'Quản trị viên'
  };
  const roleLabel = role => ROLE_LABELS[role] || role || 'Khách';

  function identity(me) {
    const name = me?.fullName || '';
    const initial = name ? name.trim().charAt(0).toUpperCase() : '?';
    const roleText = me ? roleLabel(me.role) : 'Khách';
    SB.text(document.getElementById('currentUserLabel'), me ? (name || 'Tài khoản') : 'Khách');
    SB.text(document.getElementById('currentUserRoleTag'), me ? roleText : 'Đăng nhập để đặt sân');
    SB.text(document.getElementById('userAvatarChar'), me ? initial : '');
    document.getElementById('userAvatarChar')?.toggleAttribute('hidden', !me);
    document.getElementById('userAvatarIcon')?.toggleAttribute('hidden', Boolean(me));
    const accountLink = document.getElementById('sidebarAccountLink');
    if (accountLink) {
      accountLink.setAttribute('aria-label', me ? 'Xem hồ sơ cá nhân' : 'Đăng nhập');
      accountLink.setAttribute('title', me ? 'Xem hồ sơ cá nhân' : 'Đăng nhập');
      accountLink.setAttribute('href', me ? '#auth' : '/login');
    }
    const canManage = Boolean(me && ['ADMIN', 'OWNER', 'STAFF'].includes(me.role));
    document.getElementById('sidebarAdminLink')?.toggleAttribute('hidden', !canManage);
    SB.text(avatarNode, me ? initial : '');
    avatarNode?.toggleAttribute('hidden', !me);
    document.getElementById('b-profile-avatar-icon')?.toggleAttribute('hidden', Boolean(me));
    SB.text(document.getElementById('b-account-status'), me ? `${me.fullName} · ${roleText}` : 'Đăng nhập để xem hồ sơ của bạn.');
    document.getElementById('b-account-bar')?.toggleAttribute('hidden', !me);
    document.getElementById('b-logout')?.toggleAttribute('hidden', !me);
    document.getElementById('b-login-link')?.toggleAttribute('hidden', Boolean(me));
  }

  function showViewState(stateName) {
    loadingNode?.classList.toggle('hidden', stateName !== 'loading');
    unauthNode?.classList.toggle('hidden', stateName !== 'unauth');
    loadErrorNode?.classList.toggle('hidden', stateName !== 'error');
    if (form) form.hidden = stateName !== 'ready';
    refreshIcons();
  }

  function readDraft() {
    if (!form) return { fullName: '', phone: '', favoriteSports: [], skillLevels: {} };
    const favorites = [...form.querySelectorAll('[name=favorite]:checked')].map(input => input.value);
    const skillLevels = {};
    favorites.forEach(code => {
      const sel = form.elements.namedItem(`skill-${code}`);
      if (sel && sel.value !== '') skillLevels[code] = Number(sel.value);
    });
    return {
      fullName: form.elements.fullName?.value ?? '',
      phone: form.elements.phone?.value ?? '',
      favoriteSports: favorites,
      skillLevels
    };
  }

  function isDirty() {
    if (!lastProfile || !form || form.hidden) return false;
    const draft = readDraft();
    if (draft.fullName !== (lastProfile.fullName ?? '')) return true;
    if (draft.phone !== (lastProfile.phone ?? '')) return true;
    const prevFavs = [...lastProfile.favoriteSports].sort();
    const curFavs = [...draft.favoriteSports].sort();
    if (prevFavs.length !== curFavs.length || prevFavs.some((c, i) => c !== curFavs[i])) return true;
    for (const code of curFavs) {
      const prevLevel = lastProfile.skillLevels[code] ?? null;
      const curLevel = draft.skillLevels[code] ?? null;
      if (prevLevel !== curLevel) return true;
    }
    return false;
  }

  function syncDirtyControls() {
    const dirty = isDirty();
    if (revertBtn) revertBtn.disabled = !dirty || saving;
  }

  function updateSportsCount() {
    if (!sportsCountNode || !sportsGrid) return;
    const count = sportsGrid.querySelectorAll('[name=favorite]:checked').length;
    sportsCountNode.textContent = `Đã chọn ${count} môn`;
  }

  function renderSports(me, sports) {
    if (!sportsGrid) return;
    sportsGrid.replaceChildren();

    const activeCodes = new Set(sports.map(s => s.code));
    const list = sports.map(s => ({ code: s.code, name: s.name, discontinued: false }));
    me.favoriteSports
      .filter(code => !activeCodes.has(code))
      .forEach(code => list.push({ code, name: code, discontinued: true }));

    if (!list.length) {
      sportsGrid.append(el('p', 'Hiện chưa có môn thể thao nào đang áp dụng.', 'text-xs text-slate-500 col-span-full'));
      updateSportsCount();
      return;
    }

    list.forEach(sport => {
      const isChecked = me.favoriteSports.includes(sport.code);
      const card = el('div', undefined, `rounded-2xl border p-3.5 space-y-2.5 transition ${
        sport.discontinued
          ? 'border-amber-300 bg-amber-50/50'
          : isChecked ? 'border-[#059669] bg-emerald-50/40' : 'border-[#e2e8f0] bg-white'
      }`);

      const top = el('label', undefined, 'flex items-start justify-between gap-2.5 cursor-pointer');
      const left = el('div', undefined, 'flex items-start gap-2.5 min-w-0');
      const favorite = el('input');
      favorite.type = 'checkbox';
      favorite.name = 'favorite';
      favorite.value = sport.code;
      favorite.checked = isChecked;
      favorite.className = 'mt-0.5 h-4 w-4 rounded accent-[#059669] shrink-0 cursor-pointer';

      const nameWrap = el('div', undefined, 'min-w-0');
      nameWrap.append(el('div', sport.name, 'text-sm font-semibold text-[#0f172a] break-words'));
      if (sport.discontinued) {
        nameWrap.append(el('div', 'Ngừng áp dụng — hãy bỏ chọn trước khi lưu.', 'text-[11px] font-medium text-amber-800 mt-0.5'));
      }
      left.append(favorite, nameWrap);
      top.append(left);

      const levelWrap = el('div', undefined, 'space-y-1');
      const levelLbl = el('label', 'Trình độ hiện tại', 'block text-[11px] font-semibold text-slate-600');
      const selectId = `b-skill-${sport.code}`;
      levelLbl.htmlFor = selectId;

      const level = el('select', undefined, 'w-full rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 text-xs text-[#0f172a] outline-none focus:border-[#059669] disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed');
      level.id = selectId;
      level.name = `skill-${sport.code}`;
      level.setAttribute('aria-label', `Trình độ ${sport.name}`);
      SKILL_OPTIONS.forEach(([value, text]) => {
        const option = el('option', text);
        option.value = value;
        level.append(option);
      });
      const existingLevel = me.skillLevels?.[sport.code];
      level.value = existingLevel !== undefined && existingLevel !== null ? String(existingLevel) : '';
      level.disabled = !favorite.checked;

      favorite.addEventListener('change', () => {
        const checked = favorite.checked;
        level.disabled = !checked;
        card.className = `rounded-2xl border p-3.5 space-y-2.5 transition ${
          sport.discontinued
            ? 'border-amber-300 bg-amber-50/50'
            : checked ? 'border-[#059669] bg-emerald-50/40' : 'border-[#e2e8f0] bg-white'
        }`;
        updateSportsCount();
        syncDirtyControls();
      });

      level.addEventListener('change', syncDirtyControls);

      levelWrap.append(levelLbl, level);
      card.append(top, levelWrap);
      sportsGrid.append(card);
    });

    updateSportsCount();
  }

  function applyProfileToForm(me, sports) {
    if (!form) return;
    clearFieldErrors();
    form.elements.userId.value = me.id ?? '';
    form.elements.email.value = me.email ?? '';
    form.elements.fullName.value = me.fullName ?? '';
    form.elements.phone.value = me.phone ?? '';
    renderSports(me, sports);
    syncDirtyControls();
  }

  function openDiscardModal(descText, onConfirm) {
    if (!discardModal) {
      onConfirm();
      return;
    }
    pendingDiscardAction = onConfirm;
    if (discardDesc) discardDesc.textContent = descText;
    discardModal.classList.remove('hidden');
    refreshIcons();
    discardCancelBtn?.focus();
  }

  function closeDiscardModal() {
    discardModal?.classList.add('hidden');
    pendingDiscardAction = null;
  }

  window.handleGoogleLogout = async () => {
    if (loggingOut) return;
    loggingOut = true;
    const logoutBtn = document.getElementById('b-logout');
    if (logoutBtn) logoutBtn.disabled = true;
    try {
      await SB.logout();
    } catch (error) {
      message(error.message || 'Chưa xác nhận được đăng xuất. Vui lòng thử lại.', 'error');
    } finally {
      loggingOut = false;
      if (logoutBtn) logoutBtn.disabled = false;
    }
  };

  async function load() {
    if (!form) return;
    loadController?.abort();
    loadController = new AbortController();
    const { signal } = loadController;
    const reqId = ++loadGeneration;

    showViewState('loading');
    message('Đang tải hồ sơ…', 'info');
    if (reloadBtn) reloadBtn.disabled = true;

    try {
      const me = await SB.identify({ signal });
      if (reqId !== loadGeneration) return;
      identity(me);
      if (!me) {
        lastProfile = null;
        showViewState('unauth');
        message('');
        return;
      }

      const sportsRes = await SB.request('/categories?type=SPORT', { anonymous: true, signal });
      if (reqId !== loadGeneration) return;

      activeSports = Array.isArray(sportsRes.data) ? sportsRes.data : [];
      lastProfile = cloneProfile(me);
      applyProfileToForm(lastProfile, activeSports);
      showViewState('ready');
      message('');
    } catch (error) {
      if (error.name === 'AbortError' || reqId !== loadGeneration) return;
      if (error.status === 401) return; // handled by sb-session-expired listener
      showViewState('error');
      if (loadErrorMsgNode) loadErrorMsgNode.textContent = error.message || 'Không tải được hồ sơ. Vui lòng thử lại.';
      message(error.message || 'Không tải được hồ sơ.', 'error');
    } finally {
      if (reqId === loadGeneration && reloadBtn) reloadBtn.disabled = false;
    }
  }

  function buildValidatedBody() {
    clearFieldErrors();
    const fullName = (form.elements.fullName.value || '').trim();
    if (!fullName || fullName.length > 150) {
      setFieldError('fullName', 'Họ và tên cần từ 1 đến 150 ký tự.');
      message('Họ tên cần từ 1 đến 150 ký tự.', 'error');
      form.elements.fullName.focus();
      return null;
    }

    const rawPhone = form.elements.phone.value || '';
    const trimmedPhone = rawPhone.trim();
    if (trimmedPhone !== '' && !/^(0[0-9]{9}|\+84[0-9]{9})$/.test(trimmedPhone)) {
      setFieldError('phone', 'Số điện thoại cần 10 chữ số bắt đầu bằng 0 hoặc +84 theo sau 9 chữ số.');
      message('Số điện thoại cần 10 chữ số bắt đầu bằng 0 hoặc dạng +84 tương ứng.', 'error');
      form.elements.phone.focus();
      return null;
    }

    const favorites = [...form.querySelectorAll('[name=favorite]:checked')].map(input => input.value);
    const activeCodes = new Set(activeSports.map(s => s.code));
    const discontinuedSelected = favorites.filter(code => !activeCodes.has(code));
    if (discontinuedSelected.length) {
      message(`Môn ${discontinuedSelected.join(', ')} đã ngừng áp dụng; hãy bỏ chọn trước khi lưu.`, 'error');
      return null;
    }

    const skillLevels = {};
    favorites.forEach(code => {
      const sel = form.elements.namedItem(`skill-${code}`);
      if (!sel || sel.value === '') return;
      const numeric = Number(sel.value);
      if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 5) {
        skillLevels[code] = numeric;
      }
    });

    return {
      fullName,
      phone: trimmedPhone === '' ? null : trimmedPhone,
      favoriteSports: favorites,
      skillLevels
    };
  }

  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || loggingOut) return;

    const body = buildValidatedBody();
    if (!body) return;

    saving = true;
    if (submitBtn) submitBtn.disabled = true;
    if (reloadBtn) reloadBtn.disabled = true;
    if (revertBtn) revertBtn.disabled = true;
    message('Đang lưu thay đổi…', 'info');

    try {
      const result = await SB.request('/me', { method: 'PUT', body });
      const saved = result.data;
      SB.me = saved;
      localStorage.setItem('sb_name', saved.fullName);
      identity(saved);

      lastProfile = cloneProfile(saved);
      applyProfileToForm(lastProfile, activeSports);

      const text = result.message || 'Đã cập nhật hồ sơ.';
      const partialSync = /chưa gửi được|chưa đồng bộ/i.test(text);
      message(text, partialSync ? 'warning' : 'success');
    } catch (error) {
      if (error.status === 401) return; // handled by sb-session-expired
      if (error.code === 'PHONE_ALREADY_EXISTS') {
        setFieldError('phone', error.message || 'Số điện thoại đã được sử dụng.');
        form.elements.phone.focus();
      }
      message(error.message || 'Không lưu được hồ sơ. Vui lòng thử lại.', 'error');
    } finally {
      saving = false;
      if (submitBtn) submitBtn.disabled = false;
      if (reloadBtn) reloadBtn.disabled = false;
      syncDirtyControls();
    }
  });

  form?.elements.fullName?.addEventListener('input', syncDirtyControls);
  form?.elements.phone?.addEventListener('input', syncDirtyControls);

  reloadBtn?.addEventListener('click', () => {
    if (saving) return;
    if (isDirty()) {
      openDiscardModal('Bạn có thay đổi chưa lưu. Nếu tải lại hồ sơ từ máy chủ, các chỉnh sửa vừa nhập sẽ bị hủy.', () => {
        closeDiscardModal();
        load();
      });
    } else {
      load();
    }
  });

  retryBtn?.addEventListener('click', () => {
    if (!saving) load();
  });

  revertBtn?.addEventListener('click', () => {
    if (saving || !lastProfile || !isDirty()) return;
    openDiscardModal('Khôi phục lại dữ liệu hồ sơ đã tải gần nhất và bỏ các chỉnh sửa chưa lưu?', () => {
      closeDiscardModal();
      applyProfileToForm(lastProfile, activeSports);
      message('Đã hoàn tác về dữ liệu hồ sơ gần nhất.', 'info');
    });
  });

  discardCancelBtn?.addEventListener('click', closeDiscardModal);
  discardConfirmBtn?.addEventListener('click', () => {
    if (typeof pendingDiscardAction === 'function') pendingDiscardAction();
  });
  discardModal?.addEventListener('click', event => {
    if (event.target === discardModal) closeDiscardModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && discardModal && !discardModal.classList.contains('hidden')) {
      closeDiscardModal();
    }
  });

  window.addEventListener('sb-session-expired', () => {
    loadController?.abort();
    loadGeneration++;
    lastProfile = null;
    identity(null);
    showViewState('unauth');
    message('Phiên đã hết hạn. Vui lòng đăng nhập lại.', 'error');
  });

  window.addEventListener('DOMContentLoaded', load);

  const pwOpenBtn = document.getElementById('b-profile-pw-open');
  const pwModal = document.getElementById('b-pw-modal');
  const pwForm = document.getElementById('b-pw-form');
  const pwCloseBtn = document.getElementById('b-pw-close');
  const pwCancelBtn = document.getElementById('b-pw-cancel');
  const pwStatusNode = document.getElementById('b-pw-status');
  const pwSubmitBtn = document.getElementById('b-pw-submit');
  let savingPw = false;

  function setPwMsg(text, isError = true) {
    if (!pwStatusNode) return;
    if (!text) { pwStatusNode.classList.add('hidden'); pwStatusNode.textContent = ''; return; }
    pwStatusNode.textContent = text;
    pwStatusNode.className = isError
      ? 'rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-rose-700'
      : 'rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#047857]';
  }
  function openPwModal() {
    pwForm?.reset();
    setPwMsg('');
    pwModal?.classList.remove('hidden');
    document.getElementById('b-pw-current')?.focus();
  }
  function closePwModal() {
    if (savingPw) return;
    pwModal?.classList.add('hidden');
  }

  const origShowView = typeof showViewState === 'function' ? showViewState : null;
  if (pwOpenBtn) {
    const obs = new MutationObserver(() => {
      if (form) pwOpenBtn.classList.toggle('hidden', form.hidden);
    });
    if (form) obs.observe(form, { attributes: true, attributeFilter: ['hidden'] });
  }

  pwOpenBtn?.addEventListener('click', openPwModal);
  pwCloseBtn?.addEventListener('click', closePwModal);
  pwCancelBtn?.addEventListener('click', closePwModal);
  pwModal?.addEventListener('click', e => { if (e.target === pwModal) closePwModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && pwModal && !pwModal.classList.contains('hidden')) closePwModal(); });

  pwForm?.addEventListener('submit', async e => {
    e.preventDefault();
    if (savingPw) return;
    const currentPassword = document.getElementById('b-pw-current')?.value || '';
    const newPassword = document.getElementById('b-pw-new')?.value || '';
    const confirmPassword = document.getElementById('b-pw-confirm')?.value || '';
    if (newPassword.length < 6) {
      setPwMsg('Mật khẩu mới phải có ít nhất 6 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwMsg('Mật khẩu nhập lại không khớp.');
      return;
    }
    savingPw = true;
    if (pwSubmitBtn) pwSubmitBtn.disabled = true;
    setPwMsg('Đang lưu mật khẩu…', false);
    try {
      const res = await SB.request('/me/password', {
        method: 'POST',
        body: { currentPassword, newPassword }
      });
      savingPw = false;
      closePwModal();
      message(res?.message || 'Đã cập nhật mật khẩu thành công.', 'success');
    } catch (err) {
      setPwMsg(err?.message || 'Không đổi được mật khẩu.', true);
    } finally {
      savingPw = false;
      if (pwSubmitBtn) pwSubmitBtn.disabled = false;
    }
  });
})();
