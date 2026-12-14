/**
 * theme-manager.js
 * Quản lý 3 sắc thái giao diện PlayCourt: light (Sáng), dark (Tối), paper (Giấy ấm).
 * Nạp trong <head> để áp dụng ngay trước khi vẽ DOM (tránh nhấp nháy FOUC).
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'sb_theme';
  const THEMES = {
    light: {
      id: 'light',
      label: 'Sáng mặc định',
      desc: 'Tươi sáng, rõ nét với tông trắng & xanh ngọc.'
    },
    dark: {
      id: 'dark',
      label: 'Tối ban đêm',
      desc: 'Nền đêm sâu dịu mắt, tương phản cao.'
    },
    paper: {
      id: 'paper',
      label: 'Giấy ấm tạp chí',
      desc: 'Giấy kem ấm, viền mực tinh tế & sắc xanh matcha.'
    }
  };

  function normalizeTheme(value) {
    return Object.prototype.hasOwnProperty.call(THEMES, value) ? value : 'light';
  }

  function getStoredTheme() {
    try {
      return normalizeTheme(localStorage.getItem(STORAGE_KEY));
    } catch (e) {
      return 'light';
    }
  }

  function applyTheme(theme) {
    const valid = normalizeTheme(theme);
    document.documentElement.setAttribute('data-theme', valid);
    return valid;
  }

  function syncThemeUI() {
    const active = normalizeTheme(document.documentElement.getAttribute('data-theme') || getStoredTheme());
    document.querySelectorAll('[data-theme-choice]').forEach(btn => {
      const isSelected = btn.getAttribute('data-theme-choice') === active;
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.classList.toggle('is-active', isSelected);
      const badge = btn.querySelector('[data-theme-active-badge]');
      if (badge) badge.classList.toggle('hidden', !isSelected);
    });
    const currentLabel = document.getElementById('pc-theme-current-label');
    if (currentLabel && THEMES[active]) {
      currentLabel.textContent = THEMES[active].label;
    }
  }

  function setTheme(theme, options = {}) {
    const valid = applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, valid);
    } catch (e) { /* ignore storage errors */ }
    syncThemeUI();
    if (!options.silent && typeof window.sbToast === 'function') {
      window.sbToast(`Đã chuyển sang giao diện ${THEMES[valid].label}.`, {
        type: 'success',
        title: 'Đã cập nhật giao diện',
        duration: 2800
      });
    }
    return valid;
  }

  // Áp dụng ngay lập tức khi nạp ở <head>
  applyTheme(getStoredTheme());

  document.addEventListener('DOMContentLoaded', () => {
    syncThemeUI();
    document.querySelectorAll('[data-theme-choice]').forEach(btn => {
      btn.addEventListener('click', () => setTheme(btn.getAttribute('data-theme-choice')));
    });
  });

  window.addEventListener('storage', ev => {
    if (ev.key === STORAGE_KEY) {
      applyTheme(ev.newValue);
      syncThemeUI();
    }
  });

  window.PlayCourtTheme = {
    THEMES,
    get: () => normalizeTheme(document.documentElement.getAttribute('data-theme') || getStoredTheme()),
    set: setTheme,
    apply: applyTheme,
    syncUI: syncThemeUI
  };
})();
