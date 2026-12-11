(() => {
  'use strict';
  const enc = encodeURIComponent;
  const manager = ['OWNER', 'ADMIN'];
  const ROLE_LABELS = {
    ADMIN: 'Quản trị viên',
    OWNER: 'Chủ cơ sở',
    STAFF: 'Nhân viên',
    CUSTOMER: 'Khách hàng'
  };
  const TAB_ICONS = {
    facilities: 'building-2',
    courts: 'layout-grid',
    prices: 'tag',
    policy: 'shield-check',
    customers: 'users',
    bookings: 'receipt',
    users: 'user-cog',
    categories: 'layers',
    audit: 'scroll-text'
  };
  const roleLabel = role => ROLE_LABELS[role] || role || '';
  const tabs = [
    ['facilities', 'Cơ sở', manager], ['courts', 'Sân con', manager], ['prices', 'Bảng giá', manager],
    ['policy', 'Chính sách', manager], ['customers', 'Khách hàng', ['STAFF', ...manager]],
    ['bookings', 'Tra cứu đơn', ['STAFF', ...manager]], ['users', 'Tài khoản', ['ADMIN']],
    ['categories', 'Danh mục', ['ADMIN']], ['audit', 'Nhật ký', ['ADMIN']]
  ];
  const state = { tab: '', facility: '', generation: 0, controller: null };
  let content;
  const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
  const iconEl = (name, cls = 'h-4 w-4') => {
    const wrap = document.createElement('span');
    wrap.className = 'inline-flex items-center justify-center shrink-0';
    wrap.setAttribute('aria-hidden', 'true');
    const ic = document.createElement('i');
    ic.setAttribute('data-lucide', name);
    ic.className = cls;
    wrap.append(ic);
    return wrap;
  };
  const refreshIcons = () => { if (window.lucide && typeof window.lucide.createIcons === 'function') window.lucide.createIcons(); };
  const button = (label, action, primary = false) => { const node = el('button', label, `b-button${primary ? ' primary' : ''}`); node.type = 'button'; node.addEventListener('click', action); return node; };
  const status = (message, error = false) => { const node = document.getElementById('b-status'); if (node) { node.textContent = message; node.className = `b-status${error ? ' error' : ''}`; } };
  const get = (row, key) => key.split('.').reduce((value, part) => value?.[part], row);
  function display(value) {
    if (value === null || value === undefined) return '—';
    if (Array.isArray(value)) return value.map(display).join(', ');
    if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${display(item)}`).join('\n');
    if (typeof value === 'boolean') return value ? 'Có' : 'Không';
    return String(value);
  }
  function field(parent, name, label, value = '', { type = 'text', options, required = false, readOnly = false, min, max, step } = {}) {
    const wrap = el('label', label, 'b-field');
    const input = el(options ? 'select' : type === 'textarea' ? 'textarea' : 'input');
    if (options) options.forEach(option => { const [v, text] = Array.isArray(option) ? option : [option, option]; const item = el('option', text); item.value = v; input.append(item); });
    else if (type !== 'textarea') input.type = type;
    input.name = name; input.value = value ?? ''; input.required = required;
    if (readOnly) { input.readOnly = true; if (options) input.disabled = true; }
    if (min !== undefined) input.min = min;
    if (max !== undefined) input.max = max;
    if (step !== undefined) input.step = step;
    wrap.append(input); parent.append(wrap); return input;
  }
  const values = form => Object.fromEntries(new FormData(form));
  const csv = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);
  const integer = value => {
    if (!/^[0-9]+$/.test(String(value)) || !Number.isSafeInteger(Number(value))) throw new Error('Cần nhập số nguyên không âm trong phạm vi cho phép.');
    return Number(value);
  };
  const instant = value => value ? new Date(value).toISOString() : null;
  const datetimeLocal = value => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 23) : '';
  async function read(path) { return (await SB.request(path, { signal: state.controller.signal })).data; }
  async function attempt(action) {
    const generation = state.generation;
    try { await action(); }
    catch (error) { if (generation === state.generation && error.name !== 'AbortError') status(error.message, true); }
  }
  function table(rows, columns, actions = []) {
    const wrap = el('div', undefined, 'b-table-wrap'), node = el('table', undefined, 'b-table');
    const header = el('tr'); columns.forEach(([, label]) => header.append(el('th', label)));
    if (actions.length) header.append(el('th', 'Thao tác'));
    const head = el('thead'); head.append(header); node.append(head);
    const body = el('tbody');
    rows.forEach(row => {
      const tr = el('tr'); columns.forEach(([key]) => { const cell = el('td', display(get(row, key))); cell.style.whiteSpace = 'pre-wrap'; tr.append(cell); });
      if (actions.length) { const cell = el('td'); actions.forEach(([label, action]) => cell.append(button(label, () => attempt(() => action(row))))); tr.append(cell); }
      body.append(tr);
    });
    node.append(body); wrap.append(node);
    if (!rows.length) wrap.append(el('p', 'Không có dữ liệu phù hợp.', 'b-note'));
    return wrap;
  }
  function editor(title, descriptors, initial, save) {
    content.querySelector('.b-editor')?.remove();
    const form = el('form', undefined, 'b-editor'); form.append(el('h3', title));
    const fields = el('div', undefined, 'b-fields'); form.append(fields);
    descriptors.forEach(([name, label, options]) => field(fields, name, label, get(initial, name), options || {}));
    const actions = el('div', undefined, 'b-actions');
    const submit = el('button', 'Lưu', 'b-button primary'); submit.type = 'submit';
    actions.append(submit, button('Đóng', () => form.remove())); form.append(actions);
    const localStatus = el('p', '', 'b-status'); localStatus.setAttribute('role', 'status'); localStatus.setAttribute('aria-live', 'polite'); form.append(localStatus);
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!form.reportValidity()) return;
      submit.disabled = true; localStatus.textContent = 'Đang lưu…';
      try { await save(values(form), form); }
      catch (error) { localStatus.textContent = error.message; localStatus.className = 'b-status error'; }
      finally { submit.disabled = false; }
    });
    content.append(form); fields.querySelector('input:not([readonly]),select:not([disabled]),textarea')?.focus();
    return { form, fields, localStatus };
  }
  const required = { required: true };
  const select = options => ({ options, required: true });
  const number = (min = 0, max) => ({ type: 'number', min, max, step: 1, required: true });
  const statuses = select(['ACTIVE', 'INACTIVE']);
  function scoped() {
    if (!state.facility) throw new Error('Chọn hoặc nhập mã cơ sở trước.');
    return `/owner/facilities/${enc(state.facility)}`;
  }
  function config() {
    const active = { options: [['true', 'Đang áp dụng'], ['false', 'Ngừng áp dụng']] };
    const configs = {
      categories: { base: '/admin/categories', columns: [['id', 'ID'], ['type', 'Loại'], ['code', 'Mã'], ['name', 'Tên'], ['active', 'Áp dụng'], ['meta', 'Quy định']],
        fields: [['type', 'Loại', select(['SPORT', 'SURFACE', 'AMENITY', 'HOLIDAY', 'SLOT_TEMPLATE'])], ['code', 'Mã', required], ['name', 'Tên', required], ['active', 'Trạng thái', active],
          ['meta.date', 'Ngày lễ', { type: 'date' }], ['meta.defaultMaxPlayers', 'Số người mặc định (môn)', { type: 'number', min: 1, step: 1 }],
          ['meta.open', 'Giờ mở (khung giờ)', { type: 'time' }], ['meta.close', 'Giờ đóng (khung giờ)', { type: 'time' }], ['meta.slotMinutes', 'Phút/khung', { type: 'number', min: 1, step: 1 }]],
        defaults: { type: 'AMENITY', active: true, meta: {} },
        build: (v, old) => {
          const meta = { ...(old.meta || {}) };
          if (v.type === 'HOLIDAY') meta.date = v['meta.date'];
          if (v.type === 'SPORT' && v['meta.defaultMaxPlayers']) meta.defaultMaxPlayers = integer(v['meta.defaultMaxPlayers']);
          if (v.type === 'SLOT_TEMPLATE') { meta.open = v['meta.open']; meta.close = v['meta.close']; meta.slotMinutes = integer(v['meta.slotMinutes']); }
          return { type: v.type, code: v.code, name: v.name, active: v.active === 'true', meta };
        } },
      facilities: { base: '/owner/facilities', columns: [['id', 'Mã'], ['name', 'Tên'], ['address', 'Địa chỉ'], ['sports', 'Môn'], ['status', 'Trạng thái']],
        fields: [['name', 'Tên cơ sở', required], ['address.street', 'Đường/số nhà', required], ['address.district', 'Quận/huyện', required], ['address.city', 'Tỉnh/thành', required],
          ['longitude', 'Kinh độ', { type: 'number', step: 'any', required: true }], ['latitude', 'Vĩ độ', { type: 'number', step: 'any', required: true }],
          ['hours.open', 'Mở cửa', { type: 'time', required: true }], ['hours.close', 'Đóng cửa', { type: 'time', required: true }],
          ['sports', 'Mã môn (cách nhau dấu phẩy)', required], ['status', 'Trạng thái', statuses], ...(SB.me.role === 'ADMIN' ? [['ownerId', 'ID chủ cơ sở', required]] : [])],
        defaults: { status: 'ACTIVE', hours: { open: '05:00', close: '22:00' } },
        build: v => ({ name: v.name, address: { street: v['address.street'], district: v['address.district'], city: v['address.city'] }, longitude: Number(v.longitude), latitude: Number(v.latitude),
          hours: { open: v['hours.open'], close: v['hours.close'], slotMinutes: 60 }, sports: csv(v.sports), status: v.status, ...(v.ownerId ? { ownerId: v.ownerId } : {}) }) },
      courts: { base: `/owner/facilities/${enc(state.facility)}/courts`, columns: [['id', 'Mã sân'], ['name', 'Tên'], ['sportCode', 'Môn'], ['maxPlayers', 'Số người'], ['attributes', 'Đặc điểm'], ['amenities', 'Tiện ích'], ['status', 'Trạng thái']],
        fields: [['name', 'Tên sân', required], ['sportCode', 'Mã môn', required], ['status', 'Trạng thái', statuses], ['maxPlayers', 'Số người tối đa', number(1, 100)],
          ['attributes.surface', 'Mã mặt sân (SURFACE)', required], ['amenities', 'Mã tiện ích (cách nhau dấu phẩy)', {}]],
        defaults: { status: 'ACTIVE', maxPlayers: 4, attributes: {}, amenities: [] },
        build: (v, old) => ({ name: v.name, sportCode: v.sportCode, status: v.status, maxPlayers: integer(v.maxPlayers),
          attributes: { ...(old.attributes || {}), ...(old.attributes?.floor && !old.attributes?.surface ? { floor: v['attributes.surface'] } : { surface: v['attributes.surface'] }) }, amenities: csv(v.amenities) }) },
      prices: { base: `/owner/facilities/${enc(state.facility)}/price-rules`, columns: [['id', 'Mã'], ['sportCode', 'Môn'], ['courtId', 'Sân riêng'], ['dayType', 'Loại ngày'], ['fromTime', 'Từ'], ['toTime', 'Đến'], ['priceVnd', 'Giá VND'], ['validFrom', 'Hiệu lực từ'], ['validTo', 'Đến']],
        fields: [['sportCode', 'Mã môn', required], ['courtId', 'Mã sân riêng (bỏ trống = giá chung)', {}], ['dayType', 'Loại ngày', select(['WEEKDAY', 'WEEKEND', 'HOLIDAY'])],
          ['band', 'Khung giá', select(['OFFPEAK', 'PEAK'])], ['fromTime', 'Từ giờ', { type: 'time', required: true }], ['toTime', 'Đến giờ', { type: 'time', required: true }],
          ['priceVnd', 'Giá VND/khung', number(1)], ['validFrom', 'Hiệu lực từ (giờ máy)', { type: 'datetime-local', required: true, step: '0.001' }], ['validTo', 'Hết hiệu lực (giờ máy)', { type: 'datetime-local', step: '0.001' }]],
        defaults: { dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', validFrom: new Date().toISOString() },
        build: v => ({ sportCode: v.sportCode, courtId: v.courtId || null, dayType: v.dayType, band: v.band, fromTime: v.fromTime, toTime: v.toTime, priceVnd: integer(v.priceVnd), validFrom: instant(v.validFrom), validTo: instant(v.validTo) }) }
    };
    return configs[state.tab];
  }
  async function catalog() {
    const cfg = config(), generation = state.generation;
    let page = 0, keyword = '', filterType = '', requestNumber = 0, selectedFilters = {};
    const tools = el('form', undefined, 'b-fields');
    if (state.tab !== 'prices') field(tools, 'keyword', 'Tìm tên hoặc mã', '').maxLength = 100;
    if (state.tab === 'categories') field(tools, 'active', 'Áp dụng', '', { options: [['', 'Tất cả'], ['true', 'Đang áp dụng'], ['false', 'Ngừng áp dụng']] });
    if (['courts', 'prices'].includes(state.tab)) field(tools, 'sportCode', 'Mã môn', '');
    if (['facilities', 'courts'].includes(state.tab)) field(tools, 'status', 'Trạng thái', '', { options: ['', 'ACTIVE', 'INACTIVE'] });
    if (state.tab === 'prices') {
      field(tools, 'dayType', 'Loại ngày', '', { options: ['', 'WEEKDAY', 'WEEKEND', 'HOLIDAY'] });
      field(tools, 'band', 'Khung giá', '', { options: ['', 'OFFPEAK', 'PEAK'] });
      field(tools, 'scope', 'Phạm vi giá', 'ALL', { options: ['ALL', 'GENERAL', 'COURT'] });
      field(tools, 'courtId', 'Mã sân riêng', '');
    }
    if (state.tab === 'categories') field(tools, 'type', 'Loại', '', { options: ['', 'SPORT', 'SURFACE', 'AMENITY', 'HOLIDAY', 'SLOT_TEMPLATE'] });
    const search = el('button', 'Tìm', 'b-button'); search.type = 'submit'; tools.append(search); content.append(tools);
    const results = el('div'); content.append(results);
    const open = async old => {
      const openedAt = state.generation;
      // Read again before edit; never replace fields using a stale table snapshot.
      const row = old ? state.tab === 'categories' ? old : await read(`${cfg.base}/${enc(old.id)}`) : cfg.defaults;
      if (openedAt !== state.generation) return;
      const initial = { ...row };
      if (row.sports) initial.sports = row.sports.join(', ');
      if (row.amenities) initial.amenities = row.amenities.join(', ');
      if (state.tab === 'courts') initial.attributes = { ...row.attributes, surface: row.attributes?.surface || row.attributes?.floor };
      if (state.tab === 'prices') { initial.validFrom = datetimeLocal(row.validFrom); initial.validTo = datetimeLocal(row.validTo); }
      if (state.tab === 'categories') initial.active = String(row.active);
      const fields = cfg.fields.map(([key, label, opts]) => [key, label, { ...opts, readOnly: !!old && (state.tab === 'categories' && ['type', 'code'].includes(key)
        || state.tab === 'courts' && key === 'sportCode' || state.tab === 'prices' && ['sportCode', 'courtId'].includes(key) || state.tab === 'facilities' && key === 'ownerId') }]);
      editor(old ? 'Chỉnh sửa' : 'Thêm mới', fields, initial, async (v, form) => {
        if (state.tab === 'categories' && old) v.type = old.type;
        const result = await SB.request(old ? `${cfg.base}/${enc(old.id)}` : cfg.base, { method: old ? 'PUT' : 'POST', body: cfg.build(v, row) });
        form.remove(); await load(); status(result.message);
      });
    };
    const actions = el('div', undefined, 'b-actions'); actions.append(button('Thêm mới', () => attempt(() => open(null)), true)); content.append(actions);
    async function load() {
      const requestId = ++requestNumber;
      status('Đang tải…');
      const data = await read(cfg.base + SB.query(state.tab === 'categories' ? { ...selectedFilters, type: filterType } : { ...selectedFilters, keyword: ['facilities', 'courts'].includes(state.tab) ? keyword : null, page, size: 20 }));
      if (generation !== state.generation || requestId !== requestNumber) return;
      let rows = Array.isArray(data) ? data : data.items;
      if (keyword && (state.tab === 'categories' || state.tab === 'prices')) rows = rows.filter(row => [row.id, row.name, row.sportCode, row.code].some(value => String(value || '').toLowerCase().includes(keyword.toLowerCase())));
      results.replaceChildren(table(rows, cfg.columns, [['Sửa', open]]));
      if (!Array.isArray(data)) {
        const pager = el('div', undefined, 'b-actions');
        const prev = button('Trang trước', () => attempt(async () => { page--; await load(); })); prev.disabled = page === 0;
        const next = button('Trang sau', () => attempt(async () => { page++; await load(); })); next.disabled = page + 1 >= data.totalPages;
        pager.append(prev, el('span', `Trang ${page + 1} · ${data.totalElements} bản ghi`), next); results.append(pager);
      }
      status(state.tab === 'prices' && keyword ? 'Đang lọc từ khóa trong trang giá hiện tại.' : 'Đã tải dữ liệu.');
    }
    tools.addEventListener('submit', event => { event.preventDefault(); const v = values(tools); keyword = v.keyword || ''; filterType = v.type; selectedFilters = { ...v }; delete selectedFilters.keyword; page = 0; attempt(load); });
    await load();
  }
  async function policy() {
    const base = scoped() + '/policy'; let current;
    try { current = await read(base); }
    catch (error) { if (error.status !== 404) throw error; current = { version: 0, depositPercent: 30, holdMinutes: 5, graceMinutes: 15, noShowThreshold: 3, cancelTiers: [{ beforeHours: 0, refundPercent: 0 }] }; }
    content.append(el('p', current.version ? `Phiên bản hiện hành: ${current.version}` : 'Chưa có chính sách. Nhập và lưu để tạo phiên bản đầu.', 'b-note'));
    const history = el('form', undefined, 'b-actions'); const version = field(history, 'version', 'Xem phiên bản cũ', '', number(1));
    const historyBtn = el('button', 'Xem lịch sử', 'b-button'); historyBtn.type = 'submit'; history.append(historyBtn); content.append(history);
    history.addEventListener('submit', event => { event.preventDefault(); attempt(async () => {
      const data = await read(base + SB.query({ version: integer(version.value) }));
      content.querySelector('#b-history')?.remove(); const detail = el('div', undefined, 'b-editor'); detail.id = 'b-history'; detail.append(el('h3', `Lịch sử phiên bản ${data.version}`), table([data], [['version', 'Phiên bản'], ['depositPercent', 'Cọc (%)'], ['holdMinutes', 'Giữ chỗ (phút)'], ['graceMinutes', 'Ân hạn (phút)'], ['noShowThreshold', 'Ngưỡng không đến'], ['effectiveFrom', 'Hiệu lực từ (UTC)']]), table(data.cancelTiers, [['beforeHours', 'Hủy trước (giờ)'], ['refundPercent', 'Hoàn cọc (%)']])); content.append(detail);
    }); });
    const fields = [['depositPercent', 'Tỷ lệ cọc (%)', number(0, 100)], ['holdMinutes', 'Giữ chỗ (phút)', number(1, 30)], ['graceMinutes', 'Ân hạn (phút)', number(0, 60)], ['noShowThreshold', 'Ngưỡng không đến', number(1)]];
    const edit = editor('Chính sách mới (giữ lịch sử cũ)', fields, current, async (v, form) => {
      const cancelTiers = [...form.querySelectorAll('[data-tier]')].map(row => ({ beforeHours: integer(row.querySelector('[name=beforeHours]').value), refundPercent: integer(row.querySelector('[name=refundPercent]').value) }));
      const body = { expectedVersion: current.version, depositPercent: integer(v.depositPercent), holdMinutes: integer(v.holdMinutes), graceMinutes: integer(v.graceMinutes), noShowThreshold: integer(v.noShowThreshold), cancelTiers };
      const result = await SB.request(base, { method: 'PUT', body }); await mount('policy'); status(result.message);
    });
    const tiers = el('div', undefined, 'b-panel'); edit.form.insertBefore(tiers, edit.form.querySelector('.b-actions'));
    function addTier(tier = {}) { const row = el('div', undefined, 'b-fields'); row.dataset.tier = ''; field(row, 'beforeHours', 'Hủy trước (giờ)', tier.beforeHours, number(0)); field(row, 'refundPercent', 'Hoàn cọc (%)', tier.refundPercent, number(0, 100)); row.append(button('Bỏ bậc', () => row.remove())); tiers.append(row); }
    current.cancelTiers.forEach(addTier); tiers.append(button('Thêm bậc hoàn tiền', () => addTier()));
    status('Các bậc hoàn tiền phải giảm dần theo giờ; cần có bậc 0 giờ.');
  }
  async function users() {
    await paged('/admin/users', [['id', 'ID'], ['fullName', 'Tên'], ['phone', 'SĐT'], ['role', 'Vai trò'], ['status', 'Trạng thái']],
      [['keyword', 'Tên/email/SĐT', {}], ['role', 'Vai trò', { options: ['', 'CUSTOMER', 'STAFF', 'OWNER', 'ADMIN'] }], ['status', 'Trạng thái', { options: ['', 'ACTIVE', 'LOCKED'] }]],
      [['Quản lý', async row => {
        editor(`Tài khoản ${row.id}`, [['role', 'Vai trò', select(['CUSTOMER', 'STAFF', 'OWNER', 'ADMIN'])], ['status', 'Trạng thái', select(['ACTIVE', 'LOCKED'])]], row, async (v, form) => {
          // Separate endpoints: report partial success and refresh even if the second write fails.
          let saved = false;
          try {
            if (v.role !== row.role) { await SB.request(`/admin/users/${enc(row.id)}/role`, { method: 'PATCH', body: { role: v.role } }); saved = true; }
            if (v.status !== row.status) { await SB.request(`/admin/users/${enc(row.id)}/status`, { method: 'PATCH', body: { status: v.status } }); saved = true; }
          } catch (error) { if (saved) { form.remove(); await mount('users'); status(`Đã lưu một phần. ${error.message} Tải lại tài khoản trước khi sửa tiếp.`, true); return; } throw error; }
          form.remove(); await mount('users'); status(saved ? 'Đã cập nhật tài khoản; phiên cũ bị thu hồi.' : 'Không có thay đổi.');
        });
      }]]);
  }
  async function paged(base, columns, filters, actions, scope = {}) {
    const generation = state.generation; let page = 0, selected = {}, requestNumber = 0;
    const form = el('form', undefined, 'b-fields'); filters.forEach(([key, label, opts]) => field(form, key, label, '', opts));
    const submit = el('button', 'Tra cứu', 'b-button primary'); submit.type = 'submit'; form.append(submit); content.append(form);
    const results = el('div'); content.append(results);
    async function load() {
      const requestId = ++requestNumber;
      status('Đang tải…');
      const data = await read(base + SB.query({ ...scope, ...selected, page, size: 20 })); if (generation !== state.generation || requestId !== requestNumber) return;
      results.replaceChildren(table(data.items, columns, actions));
      const pager = el('div', undefined, 'b-actions');
      const prev = button('Trang trước', () => attempt(async () => { page--; await load(); })); prev.disabled = page === 0;
      const next = button('Trang sau', () => attempt(async () => { page++; await load(); })); next.disabled = page + 1 >= data.totalPages;
      pager.append(prev, el('span', `Trang ${page + 1} · ${data.totalElements} bản ghi`), next); results.append(pager); status('Đã tải dữ liệu.');
    }
    form.addEventListener('submit', event => { event.preventDefault(); selected = values(form); page = 0; content.querySelector('.b-editor')?.remove(); attempt(load); });
    await load();
  }
  async function customers() {
    if (!state.facility) throw new Error('Chọn hoặc nhập mã cơ sở trước.');
    const scope = { facilityId: state.facility };
    await paged('/staff/customers', [['id', 'ID'], ['fullName', 'Tên'], ['phone', 'SĐT'], ['noShowCount', 'Không đến (toàn tài khoản)'], ['restriction.mode', 'Hạn chế']], [['keyword', 'Tên hoặc SĐT', {}]],
      [['Chi tiết', async row => {
        const openedAt = state.generation;
        const base = `/staff/customers/${enc(row.id)}`, q = SB.query(scope);
        const [customer, notes] = await Promise.all([read(base + q), read(base + '/notes' + q)]);
        if (openedAt !== state.generation) return;
        const detail = editor(`Khách ${customer.fullName}`, [['mode', 'Hạn chế TOÀN TÀI KHOẢN', select(['NONE', 'BLOCK_ONLINE', 'FULL_PREPAY'])]], { mode: customer.restriction.mode }, async (v, form) => {
          const result = await SB.request(base + '/restriction' + q, { method: 'PATCH', body: { mode: v.mode, expectedVersion: customer.restriction.version } });
          form.remove(); await mount('customers'); status(result.message);
        });
        detail.form.prepend(el('p', 'Lưu ý: hạn chế áp dụng cho tài khoản này ở mọi cơ sở. Ghi chú chỉ thuộc cơ sở đang chọn.', 'b-note'));
        detail.form.append(table(notes.items, [['at', 'Thời gian'], ['by', 'Người ghi'], ['text', 'Ghi chú']]));
        detail.form.append(el('p', `Hiện ${notes.items.length}/${notes.totalElements} ghi chú gần nhất.`, 'b-note'));
        const note = field(detail.form, 'note', 'Ghi chú mới', '', { type: 'textarea' }); note.maxLength = 1000;
        const add = button('Thêm ghi chú', async () => {
          add.disabled = true;
          try { const result = await SB.request(base + '/notes' + q, { method: 'POST', body: { text: note.value } }); await mount('customers'); status(result.message); }
          catch (error) { detail.localStatus.textContent = error.message; detail.localStatus.className = 'b-status error'; }
          finally { add.disabled = false; }
        }); detail.form.append(add);
      }]], scope);
  }
  async function bookings() {
    if (!state.facility) throw new Error('Chọn hoặc nhập mã cơ sở trước.');
    await paged('/staff/bookings', [['code', 'Mã đơn'], ['customerName', 'Khách'], ['customerPhone', 'SĐT'], ['courtId', 'Sân'], ['bookingDate', 'Ngày'], ['slotStarts', 'Giờ'], ['status', 'Trạng thái'], ['pricing', 'Tiền đã lưu (VND)']],
      [['keyword', 'Mã đơn/tên/SĐT', {}], ['day', 'Ngày sân', { type: 'date' }], ['status', 'Trạng thái', { options: ['', 'HELD', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELED', 'NO_SHOW', 'EXPIRED'] }]],
      [['Xem đơn', async row => {
        const data = await read(`/staff/bookings/${enc(row.id)}` + SB.query({ facilityId: state.facility }));
        content.querySelector('.b-editor')?.remove(); const detail = el('div', undefined, 'b-editor');
        detail.append(el('h3', 'Chi tiết đơn'), table([data], [['code', 'Mã đơn'], ['facilityId', 'Cơ sở'], ['courtId', 'Sân'], ['customerName', 'Khách'], ['customerPhone', 'SĐT'], ['bookingDate', 'Ngày'], ['slotStarts', 'Giờ'], ['status', 'Trạng thái'], ['pricing.totalVnd', 'Tổng VND'], ['pricing.depositVnd', 'Cọc VND'], ['pricing.paidVnd', 'Đã trả VND']]), button('Đóng', () => detail.remove())); content.append(detail);
      }]], { facilityId: state.facility });
  }
  async function audit() {
    let cursor = null, requestNumber = 0; const generation = state.generation;
    const form = el('form', undefined, 'b-fields');
    const mode = field(form, 'mode', 'Tra cứu theo', 'day', { options: [['day', 'Ngày và loại'], ['user', 'Người thực hiện và tháng']] });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const day = field(form, 'day', 'Ngày ghi nhận (Việt Nam)', today, { type: 'date' });
    const type = field(form, 'type', 'Loại sự kiện', 'DATA_CHANGE', { options: ['DATA_CHANGE', 'LOGIN', 'LOGOUT', 'BOOKING_CREATE', 'BOOKING_CANCEL', 'PAYMENT'] });
    const user = field(form, 'userId', 'ID người thực hiện', ''); const month = field(form, 'month', 'Tháng', today.slice(0, 7), { type: 'month' });
    function changeMode() { const byDay = mode.value === 'day'; [day, type].forEach(node => { node.parentElement.hidden = !byDay; node.required = byDay; }); [user, month].forEach(node => { node.parentElement.hidden = byDay; node.required = !byDay; }); }
    mode.addEventListener('change', changeMode); changeMode();
    const submit = el('button', 'Tra cứu', 'b-button primary'); submit.type = 'submit'; form.append(submit); content.append(form);
    const results = el('div'); content.append(results); let filters, accumulated = [];
    const more = button('Tải thêm', () => attempt(() => load(false))); more.hidden = true; content.append(more);
    async function load(reset) {
      const requestId = ++requestNumber;
      if (reset) { const v = values(form); filters = v.mode === 'day' ? { day: v.day, type: v.type } : { userId: v.userId, month: v.month }; cursor = null; accumulated = []; results.replaceChildren(); }
      status('Đang tải nhật ký…'); submit.disabled = true; more.disabled = true;
      try {
        const data = await read('/admin/audit' + SB.query({ ...filters, size: 20, cursor })); if (generation !== state.generation || requestId !== requestNumber) return;
        accumulated.push(...data.items); cursor = data.nextCursor; more.hidden = !data.hasMore;
        results.replaceChildren(table(accumulated, [['occurredAt', 'Thời gian UTC'], ['type', 'Loại'], ['userId', 'Người thực hiện'], ['role', 'Vai trò lịch sử'], ['entityId', 'Đối tượng'], ['detail', 'Chi tiết'], ['ip', 'IP']])); status(`Đã tải ${accumulated.length} sự kiện.`);
      } finally { submit.disabled = false; more.disabled = false; }
    }
    form.addEventListener('submit', event => { event.preventDefault(); attempt(() => load(true)); });
    form.addEventListener('change', () => { requestNumber++; cursor = null; more.hidden = true; accumulated = []; results.replaceChildren(); status('Bộ lọc đã đổi. Bấm Tra cứu để tải lại.'); });
    status('Chọn bộ lọc rồi bấm Tra cứu.');
  }
  const SIDEBAR_GROUPS = [
    { id: 'facility-group', label: 'Cơ sở & Sân con', icon: 'building-2', items: ['facilities', 'courts'] },
    { id: 'pricing-group', label: 'Bảng giá & Chính sách', icon: 'tag', items: ['prices', 'policy'] },
    { id: 'customer-group', label: 'Khách hàng & Đơn đặt', icon: 'receipt', items: ['customers', 'bookings'] },
    { id: 'users', label: 'Tài khoản', icon: 'user-cog', items: ['users'] },
    { id: 'categories', label: 'Danh mục hệ thống', icon: 'layers', items: ['categories'] },
    { id: 'audit', label: 'Nhật ký hoạt động', icon: 'scroll-text', items: ['audit'] }
  ];
  let allowedTabsCache = [];
  function renderGroupSubTabs(activeTab) {
    const tabsEl = document.getElementById('b-tabs');
    if (!tabsEl) return;
    const allowedIds = new Set(allowedTabsCache.map(([id]) => id));
    const group = SIDEBAR_GROUPS.find(g => g.items.includes(activeTab));
    const groupItems = (group ? group.items : [activeTab]).filter(id => allowedIds.has(id));
    const groupSet = new Set(groupItems);
    tabsEl.classList.toggle('hidden', groupItems.length <= 1);
    tabsEl.querySelectorAll('button[data-tab]').forEach(node => {
      const id = node.dataset.tab;
      node.setAttribute('aria-selected', String(id === activeTab));
      node.classList.toggle('hidden', !groupSet.has(id));
    });
  }
  async function mount(tab) {
    state.controller?.abort(); state.controller = new AbortController(); state.generation++; state.tab = tab;
    window.sbActiveAdminTab = tab;
    renderGroupSubTabs(tab);
    if (typeof window.routeAdmin === 'function') window.routeAdmin();
    content.replaceChildren();
    document.querySelectorAll('#b-tabs button').forEach(node => node.setAttribute('aria-selected', String(node.dataset.tab === tab)));
    const info = el('p', '', 'b-status'); info.id = 'b-status'; info.setAttribute('role', 'status'); info.setAttribute('aria-live', 'polite'); content.append(info);
    content.append(button('Tải lại dữ liệu', () => attempt(() => mount(tab))));
    if ((tab === 'bookings' && !window.SBBookings?.mount) || (tab === 'customers' && !window.SBCustomers?.mount) || (tab === 'policy' && !window.SBPolicy?.mount) || (tab === 'courts' && !window.SBCourts?.mount) || (tab === 'prices' && !window.SBPrices?.mount)) {
      const scope = el('form', undefined, 'b-fields'); const input = field(scope, 'facility', 'Mã cơ sở', state.facility, required);
      input.placeholder = 'Ví dụ: FAC01';
      const choose = el('button', 'Chọn cơ sở', 'b-button'); choose.type = 'submit'; scope.append(choose); content.append(scope);
      scope.addEventListener('submit', event => { event.preventDefault(); state.facility = input.value.trim(); attempt(() => mount(tab)); });
      if (!state.facility) { status('Nhập mã cơ sở bạn được phân công hoặc sở hữu.'); return; }
    }
    await attempt(async () => {
      if (tab === 'categories' && window.SBCategories?.mount) {
        await window.SBCategories.mount({ content, state, SB });
      } else if (tab === 'users' && window.SBAdminUsers?.mount) {
        await window.SBAdminUsers.mount({ content, state, SB });
      } else if (tab === 'facilities' && window.SBFacilities?.mount) {
        await window.SBFacilities.mount({ content, state, SB });
      } else if (tab === 'courts' && window.SBCourts?.mount) {
        await window.SBCourts.mount({ content, state, SB });
      } else if (tab === 'prices' && window.SBPrices?.mount) {
        await window.SBPrices.mount({ content, state, SB });
      } else if (tab === 'policy' && window.SBPolicy?.mount) {
        await window.SBPolicy.mount({ content, state, SB });
      } else if (tab === 'customers' && window.SBCustomers?.mount) {
        await window.SBCustomers.mount({ content, state, SB });
      } else if (tab === 'bookings' && window.SBBookings?.mount) {
        await window.SBBookings.mount({ content, state, SB });
      } else if (tab === 'audit' && window.SBAudit?.mount) {
        await window.SBAudit.mount({ content, state, SB });
      } else if (['categories', 'facilities', 'courts', 'prices'].includes(tab)) {
        await catalog();
      } else {
        await ({ policy, customers, bookings, users, audit }[tab])();
      }
    });
  }
  function syncSidebarAuthState(me, expired = false) {
    const userNameEl = document.getElementById('adminUserName');
    const roleTagEl = document.getElementById('adminRoleTag');
    const avatarEl = document.getElementById('adminAvatarChar');
    const roleSelect = document.getElementById('adminRoleSelect');
    const indicator = document.getElementById('adminSessionIndicator');
    indicator?.classList.toggle('bg-emerald-500', Boolean(me));
    indicator?.classList.toggle('bg-slate-300', !me);
    const accountLink = document.getElementById('adminAccountLink');
    if (accountLink) {
      accountLink.setAttribute('aria-label', me ? 'Xem hồ sơ cá nhân' : 'Đăng nhập');
      accountLink.setAttribute('title', me ? 'Xem hồ sơ cá nhân' : 'Đăng nhập');
      accountLink.setAttribute('href', me ? '/profile' : '/login');
    }
    avatarEl?.toggleAttribute('hidden', !me);
    document.getElementById('adminAvatarIcon')?.toggleAttribute('hidden', Boolean(me));
    document.querySelector('[data-b-logout]')?.toggleAttribute('hidden', !me);
    if (me) {
      SB.text(userNameEl, me.fullName);
      SB.text(roleTagEl, roleLabel(me.role));
      SB.text(avatarEl, (me.fullName || '?').trim().charAt(0).toUpperCase());
      if (roleSelect) {
        if (['ADMIN', 'OWNER', 'STAFF'].includes(me.role)) roleSelect.value = me.role;
        else if (roleSelect.options[0]) { roleSelect.options[0].textContent = roleLabel(me.role) || 'Không có quyền'; roleSelect.value = ''; }
        roleSelect.disabled = true;
      }
      return;
    }
    SB.text(userNameEl, expired ? 'Phiên đã hết hạn' : 'Chưa đăng nhập');
    SB.text(roleTagEl, 'Cần đăng nhập quản lý');
    SB.text(avatarEl, '');
    if (roleSelect && roleSelect.options[0]) {
      roleSelect.options[0].textContent = expired ? 'Phiên đã hết hạn' : 'Chưa đăng nhập';
      roleSelect.value = '';
      roleSelect.disabled = true;
    }
  }
  window.addEventListener('DOMContentLoaded', async () => {
    content = document.getElementById('b-content'); if (!content) return;
    try {
      const me = await SB.identify();
      if (!me || !['ADMIN', 'OWNER', 'STAFF'].includes(me.role)) throw new Error('Đăng nhập bằng tài khoản quản lý để tiếp tục.');
      currentAdminRole = me.role;
      syncSidebarAuthState(me);
      const sidebar = document.getElementById('sidebarFacSelect'); if (sidebar) sidebar.parentElement.hidden = true;
      const session = document.getElementById('b-session');
      if (session) {
        session.classList.remove('error');
        session.classList.add('hidden');
        session.replaceChildren();
      }
      const userCard = document.getElementById('adminAccountCard');
      if (userCard && !userCard.querySelector('[data-b-logout]')) {
        const logoutBtn = el('button', undefined, 'h-9 w-9 grid place-items-center rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer');
        logoutBtn.setAttribute('aria-label', 'Đăng xuất');
        logoutBtn.setAttribute('title', 'Đăng xuất');
        logoutBtn.append(iconEl('log-out'));
        logoutBtn.type = 'button';
        logoutBtn.setAttribute('data-b-logout', '1');
        logoutBtn.addEventListener('click', () => SB.logout().catch(error => status(error.message, true)));
        const accountActions = userCard.querySelector('[data-admin-account-actions]') || userCard;
        accountActions.append(logoutBtn); refreshIcons();
      }
      const tabsEl = document.getElementById('b-tabs');
      const allowed = tabs.filter(([, , roles]) => roles.includes(me.role));
      allowedTabsCache = allowed;
      if (tabsEl) {
        tabsEl.replaceChildren();
        allowed.forEach(([id, label]) => {
          const node = el('button', undefined, '');
          node.type = 'button';
          node.dataset.tab = id;
          node.setAttribute('role', 'tab');
          node.setAttribute('aria-selected', 'false');
          if (TAB_ICONS[id]) node.append(iconEl(TAB_ICONS[id], 'h-4 w-4'));
          node.append(el('span', label));
          node.addEventListener('click', () => attempt(() => mount(id)));
          tabsEl.append(node);
        });
        refreshIcons();
      }
      const allowedIds = new Set(allowed.map(([id]) => id));
      window.sbAdminSidebarTabs = SIDEBAR_GROUPS
        .map(g => ({ ...g, items: g.items.filter(id => allowedIds.has(id)) }))
        .filter(g => g.items.length > 0);
      let initialTabId = allowed[0][0];
      try {
        const requested = sessionStorage.getItem('sb_admin_initial_tab');
        sessionStorage.removeItem('sb_admin_initial_tab');
        if (requested && allowed.some(([id]) => id === requested)) initialTabId = requested;
      } catch { /* ignore storage errors */ }
      window.sbActiveAdminTab = initialTabId;
      renderAdminNav();
      window.sbOpenAdminTab = tabId => {
        if (allowed.some(([id]) => id === tabId)) attempt(() => mount(tabId));
      };
      await mount(initialTabId);
    } catch (error) {
      window.sbAdminSidebarTabs = [];
      window.sbActiveAdminTab = '';
      if (typeof window.renderAdminNav === 'function') window.renderAdminNav();
      syncSidebarAuthState(SB.me);
      const session = document.getElementById('b-session');
      if (session) {
        session.classList.remove('hidden');
        session.classList.add('error');
        const link = el('a', undefined, 'b-session-cta');
        link.href = '/login';
        link.append(iconEl('log-in', 'h-3.5 w-3.5'), el('span', 'Đăng nhập'));
        session.replaceChildren(el('span', error.message), link);
        refreshIcons();
      }
    }
  });
  window.addEventListener('sb-session-expired', () => {
    currentAdminRole = '';
    state.controller?.abort(); state.generation++; content?.replaceChildren();
    window.sbOpenAdminTab = null;
    window.sbAdminSidebarTabs = [];
    window.sbActiveAdminTab = '';
    if (typeof window.renderAdminNav === 'function') window.renderAdminNav();
    syncSidebarAuthState(null, true);
    document.getElementById('b-tabs')?.replaceChildren();
    const session = document.getElementById('b-session');
    if (session) {
      session.classList.remove('hidden');
      session.classList.add('error');
      const link = el('a', undefined, 'b-session-cta');
      link.href = '/login';
      link.append(iconEl('log-in', 'h-3.5 w-3.5'), el('span', 'Đăng nhập lại'));
      session.replaceChildren(el('span', 'Phiên đã hết hạn.'), link);
      refreshIcons();
    }
  });
})();
