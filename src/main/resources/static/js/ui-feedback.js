/**
 * ui-feedback.js
 * Hệ thống thông báo Toast & hộp thoại xác nhận/nhập liệu trong ứng dụng (thay thế alert/confirm/prompt của trình duyệt).
 * Dùng chung cho cả Cổng Khách hàng (/) và Cổng Quản trị (/admin).
 */
(() => {
  'use strict';

  const TOAST_STYLES = {
    success: {
      accent: 'border-l-emerald-600',
      iconWrap: 'bg-emerald-50 text-emerald-600',
      icon: 'check-circle-2',
      title: 'Thành công',
      role: 'status'
    },
    error: {
      accent: 'border-l-rose-600',
      iconWrap: 'bg-rose-50 text-rose-600',
      icon: 'x-circle',
      title: 'Có lỗi xảy ra',
      role: 'alert'
    },
    warning: {
      accent: 'border-l-amber-500',
      iconWrap: 'bg-amber-50 text-amber-600',
      icon: 'alert-triangle',
      title: 'Lưu ý',
      role: 'alert'
    },
    info: {
      accent: 'border-l-sky-600',
      iconWrap: 'bg-sky-50 text-sky-600',
      icon: 'bell',
      title: 'Thông báo',
      role: 'status'
    }
  };

  function el(tag, className = '', text = '') {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function makeIcon(name, className = 'h-5 w-5') {
    const i = document.createElement('i');
    i.setAttribute('data-lucide', name);
    i.className = className;
    return i;
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  function ensureToastContainer() {
    let container = document.getElementById('sbToastContainer');
    if (container) return container;
    container = el(
      'div',
      'fixed bottom-5 right-5 z-[90] flex flex-col gap-2.5 w-[calc(100vw-2.5rem)] max-w-sm pointer-events-none'
    );
    container.id = 'sbToastContainer';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(container);
    return container;
  }

  /**
   * Hiển thị thông báo góc dưới phải (không chặn tương tác trình duyệt).
   * @param {string} message Nội dung thông báo
   * @param {{ type?: 'success'|'error'|'warning'|'info', title?: string, duration?: number }} [options]
   */
  function sbToast(message, options = {}) {
    const type = TOAST_STYLES[options.type] ? options.type : 'info';
    const meta = TOAST_STYLES[type];
    const duration = typeof options.duration === 'number'
      ? options.duration
      : (type === 'error' ? 6000 : 4500);

    const container = ensureToastContainer();
    while (container.children.length >= 4) {
      container.firstElementChild.remove();
    }

    const toast = el(
      'div',
      `pointer-events-auto flex items-start gap-3 rounded-2xl border border-slate-200 border-l-4 ${meta.accent} bg-white p-3.5 shadow-lg transition-all duration-200 translate-y-2 opacity-0`
    );
    toast.setAttribute('role', meta.role);

    const iconWrap = el('div', `mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl ${meta.iconWrap}`);
    iconWrap.appendChild(makeIcon(meta.icon, 'h-4 w-4'));

    const body = el('div', 'min-w-0 flex-1 space-y-0.5');
    if (options.title) {
      body.appendChild(el('div', 'text-sm font-bold text-slate-900 leading-snug', options.title));
    }
    const textNode = el(
      'div',
      `${options.title ? 'text-xs text-slate-600' : 'text-sm font-medium text-slate-800'} whitespace-pre-line break-words leading-relaxed`,
      String(message ?? '')
    );
    body.appendChild(textNode);

    const closeBtn = el(
      'button',
      'shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer'
    );
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.appendChild(makeIcon('x', 'h-4 w-4'));

    toast.append(iconWrap, body, closeBtn);
    container.appendChild(toast);
    refreshIcons();

    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-2', 'opacity-0');
    });

    let timer = null;
    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timer);
      toast.classList.add('translate-y-2', 'opacity-0');
      setTimeout(() => toast.remove(), 200);
    };

    closeBtn.addEventListener('click', dismiss);
    if (duration > 0) {
      timer = setTimeout(dismiss, duration);
      toast.addEventListener('mouseenter', () => clearTimeout(timer));
      toast.addEventListener('mouseleave', () => {
        if (!dismissed) timer = setTimeout(dismiss, 2200);
      });
    }
    return dismiss;
  }

  /**
   * Hộp thoại xác nhận hoặc nhập liệu tùy chỉnh (trả Promise).
   */
  function openDialog({
    title = 'Xác nhận thao tác',
    message = '',
    details = [],
    note = '',
    fields = [],
    confirmText = 'Xác nhận',
    cancelText = 'Quay lại',
    danger = false
  }) {
    return new Promise(resolve => {
      const overlay = el(
        'div',
        'fixed inset-0 z-[80] grid place-items-center bg-slate-900/50 backdrop-blur-[1px] p-4'
      );
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');

      const card = el(
        'div',
        'card w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto space-y-4 !p-5 shadow-2xl'
      );

      const header = el('div', 'flex items-start justify-between gap-3 border-b border-slate-100 pb-3');
      const titleWrap = el('div', 'flex items-center gap-2.5 min-w-0');
      const badge = el(
        'div',
        `grid h-9 w-9 shrink-0 place-items-center rounded-xl ${danger ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-700'}`
      );
      badge.appendChild(makeIcon(danger ? 'alert-triangle' : 'help-circle', 'h-5 w-5'));
      const heading = el('h3', 'text-base font-bold text-slate-900 leading-snug', title);
      titleWrap.append(badge, heading);

      const closeX = el(
        'button',
        'rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition cursor-pointer'
      );
      closeX.type = 'button';
      closeX.setAttribute('aria-label', 'Đóng');
      closeX.appendChild(makeIcon('x', 'h-4 w-4'));
      header.append(titleWrap, closeX);
      card.appendChild(header);

      if (message) {
        card.appendChild(el('p', 'text-sm text-slate-600 whitespace-pre-line leading-relaxed', message));
      }

      if (Array.isArray(details) && details.length) {
        const box = el('div', 'rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs');
        details.forEach(([label, value]) => {
          const row = el('div', 'flex items-start justify-between gap-3');
          row.append(
            el('span', 'text-slate-500 shrink-0', label),
            el('span', 'font-semibold text-slate-800 text-right', String(value ?? '—'))
          );
          box.appendChild(row);
        });
        card.appendChild(box);
      }

      if (note) {
        card.appendChild(
          el(
            'div',
            `rounded-xl px-3 py-2.5 text-xs leading-relaxed ${danger ? 'bg-amber-50 border border-amber-200 text-amber-900' : 'bg-emerald-50 border border-emerald-200 text-emerald-800'}`,
            note
          )
        );
      }

      const inputs = {};
      let firstInput = null;
      const errorBox = el('p', 'hidden text-xs font-medium text-rose-600');
      errorBox.setAttribute('role', 'alert');

      const form = document.createElement('form');
      form.className = 'space-y-3';
      form.noValidate = true;

      if (Array.isArray(fields) && fields.length) {
        fields.forEach(field => {
          const group = el('div', 'space-y-1');
          const label = el('label', 'block text-xs font-semibold text-slate-700', field.label || field.name);
          let control;
          if (field.type === 'select') {
            control = document.createElement('select');
            control.className = 'in';
            (field.options || []).forEach(opt => {
              const option = document.createElement('option');
              option.value = typeof opt === 'object' ? opt.value : opt;
              option.textContent = typeof opt === 'object' ? opt.label : opt;
              control.appendChild(option);
            });
            if (field.value != null) control.value = field.value;
          } else if (field.type === 'textarea') {
            control = document.createElement('textarea');
            control.className = 'in min-h-[76px] resize-y';
            control.rows = field.rows || 3;
            control.placeholder = field.placeholder || '';
            control.value = field.value ?? '';
          } else {
            control = document.createElement('input');
            control.type = field.type || 'text';
            control.className = 'in';
            control.placeholder = field.placeholder || '';
            control.value = field.value ?? '';
            if (field.min != null) control.min = field.min;
            if (field.max != null) control.max = field.max;
          }
          if (field.required) control.required = true;
          const inputId = `sbDialogField_${field.name}_${Math.random().toString(36).slice(2, 7)}`;
          control.id = inputId;
          label.setAttribute('for', inputId);
          group.append(label, control);
          form.appendChild(group);
          inputs[field.name] = { field, control };
          if (!firstInput) firstInput = control;
        });
        form.appendChild(errorBox);
      }

      const actions = el('div', 'flex items-center justify-end gap-2 pt-2 border-t border-slate-100');
      const cancelBtn = el('button', 'btn2', cancelText);
      cancelBtn.type = 'button';
      const confirmBtn = el(
        'button',
        danger
          ? 'inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition cursor-pointer'
          : 'btn',
        confirmText
      );
      confirmBtn.type = 'submit';
      actions.append(cancelBtn, confirmBtn);
      form.appendChild(actions);
      card.appendChild(form);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
      refreshIcons();

      const prevFocus = document.activeElement;
      const cleanup = result => {
        document.removeEventListener('keydown', onKeyDown);
        overlay.remove();
        if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
        resolve(result);
      };

      const onKeyDown = ev => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          cleanup(null);
        }
      };
      document.addEventListener('keydown', onKeyDown);

      overlay.addEventListener('click', ev => {
        if (ev.target === overlay) cleanup(null);
      });
      closeX.addEventListener('click', () => cleanup(null));
      cancelBtn.addEventListener('click', () => cleanup(null));

      form.addEventListener('submit', ev => {
        ev.preventDefault();
        errorBox.classList.add('hidden');
        errorBox.textContent = '';
        const values = {};
        for (const [name, { field, control }] of Object.entries(inputs)) {
          const val = control.value.trim();
          if (field.required && !val) {
            errorBox.textContent = field.requiredMessage || `Vui lòng nhập ${(field.label || name).toLowerCase()}.`;
            errorBox.classList.remove('hidden');
            control.focus();
            return;
          }
          values[name] = val;
        }
        cleanup(values);
      });

      setTimeout(() => {
        if (firstInput) firstInput.focus();
        else confirmBtn.focus();
      }, 20);
    });
  }

  /**
   * Hộp thoại xác nhận có/không (trả Promise<boolean>).
   */
  async function sbConfirm(options) {
    const opts = typeof options === 'string' ? { message: options } : (options || {});
    const result = await openDialog({ ...opts, fields: [] });
    return result !== null;
  }

  /**
   * Hộp thoại nhập liệu 1 hoặc nhiều trường (trả Promise<Record<string, string> | null>).
   */
  function sbPrompt(options) {
    return openDialog(options || {});
  }

  function copyVietQrMemo(memo) {
    if (!memo) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(memo)
        .then(() => sbToast(`Đã sao chép nội dung chuyển khoản: ${memo}`, { type: 'success' }))
        .catch(() => sbToast(`Nội dung chuyển khoản: ${memo}`, { type: 'info' }));
    } else {
      sbToast(`Nội dung chuyển khoản: ${memo}`, { type: 'info' });
    }
  }

  function renderDynamicVietQr(containerId, amountVnd, memo, subtitle = '') {
    const box = document.getElementById(containerId);
    if (!box) return;
    const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
    const safeMemo = String(memo || 'PLAYCOURT').replace(/[^A-Za-z0-9\-_ ]/g, '').trim() || 'PLAYCOURT';
    const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    if (amt <= 0) {
      box.innerHTML = '<div class="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-center text-xs font-semibold text-emerald-800">Miễn phí (0đ) — Không cần quét mã chuyển khoản.</div>';
      return;
    }
    const bankBin = 'VCB';
    const accountNo = '1028889999';
    const accountName = 'PLAYCOURT SPORTS';
    const qrUrl = `https://img.vietqr.io/image/${bankBin}-${accountNo}-compact2.png?amount=${amt}&addInfo=${encodeURIComponent(safeMemo)}&accountName=${encodeURIComponent(accountName)}`;
    box.innerHTML = `
      <div class="flex flex-col sm:flex-row items-center gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-b from-emerald-50/50 to-white p-3 text-xs">
        <div class="shrink-0 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
          <img src="${esc(qrUrl)}" alt="Mã VietQR thanh toán ${esc(safeMemo)}"
               class="h-32 w-32 object-contain rounded-lg"
               onerror="this.style.display='none'; this.nextElementSibling.classList.remove('hidden');">
          <div class="hidden h-32 w-32 grid place-items-center rounded-lg bg-emerald-50 text-center p-2 text-[11px] font-bold text-emerald-800">
            VietQR<br>${esc(bankBin)}<br>${esc(accountNo)}
          </div>
        </div>
        <div class="flex-1 min-w-0 space-y-1 text-left">
          <div class="font-extrabold text-slate-900">Mã VietQR thanh toán tự động</div>
          ${subtitle ? `<div class="text-[11px] text-slate-500">${esc(subtitle)}</div>` : ''}
          <div>Ngân hàng: <b class="text-slate-900">Vietcombank (VCB)</b></div>
          <div>Số TK: <b class="font-mono text-slate-900">${esc(accountNo)}</b> · <b>${esc(accountName)}</b></div>
          <div>Số tiền: <b class="text-emerald-700 tabular-nums">${amt.toLocaleString('vi-VN')}đ</b></div>
          <div class="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span>Nội dung CK:</span>
            <code class="rounded bg-emerald-100 px-1.5 py-0.5 font-mono font-bold text-emerald-900">${esc(safeMemo)}</code>
            <button type="button" onclick="copyVietQrMemo('${esc(safeMemo)}')"
                    class="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50 cursor-pointer">Sao chép</button>
          </div>
        </div>
      </div>`;
  }

  window.sbToast = sbToast;
  window.sbConfirm = sbConfirm;
  window.sbPrompt = sbPrompt;
  window.renderDynamicVietQr = renderDynamicVietQr;
  window.copyVietQrMemo = copyVietQrMemo;
  window.SBFeedback = { toast: sbToast, confirm: sbConfirm, prompt: sbPrompt };
})();
