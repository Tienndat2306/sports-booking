const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// Test dependency stays in target; production has no npm/runtime dependency.
const { JSDOM } = require(path.resolve('target/fe-test/node_modules/jsdom'));
const source = name => fs.readFileSync(`src/main/resources/static/js/${name}.js`, 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function until(predicate) { for (let i = 0; i < 150; i++) { if (predicate()) return; await tick(); } assert.fail('UI did not reach expected state'); }
async function app(role = 'ADMIN', custom) {
  const dom = new JSDOM('<div id="b-session"></div><div id="b-tabs"></div><div id="b-content"></div>', { url: 'http://localhost/admin#admin', runScripts: 'outside-only' });
  const w = dom.window, calls = [], categories = [];
  w.currentAdminRole = ''; w.renderAdminNav = () => {};
  w.localStorage.setItem('sb_token', 'mock-session-for-unit-test');
  w.fetch = async (url, options) => {
    const parsed = new URL(url, w.location.href), body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path: parsed.pathname, query: parsed.searchParams, method: options.method, body, headers: options.headers });
    const override = custom?.(parsed, options, body);
    if (override) return override;
    let data = { items: [], totalElements: 0, totalPages: 0 };
    if (parsed.pathname === '/api/v1/me') data = { id: 'ADMIN1', fullName: 'Test account', role, status: 'ACTIVE' };
    if (parsed.pathname === '/api/v1/admin/categories') {
      if (body) { const row = { id: `${body.type}:${body.code}`, ...body }; categories.push(row); data = row; } else data = categories;
    }
    if (parsed.pathname.startsWith('/api/v1/admin/categories/')) { const index = categories.findIndex(row => row.id === decodeURIComponent(parsed.pathname.split('/').pop())); categories[index] = { id: categories[index].id, ...body }; data = categories[index]; }
    if (parsed.pathname === '/api/v1/staff/customers') data = { items: [{ id: 'C1', fullName: 'Customer', restriction: { mode: 'NONE' } }], totalElements: 1, totalPages: 1 };
    if (parsed.pathname === '/api/v1/staff/customers/C1') data = { id: 'C1', fullName: 'Customer', restriction: { mode: 'NONE', version: 7 } };
    if (parsed.pathname.endsWith('/notes')) data = options.method === 'POST' ? { text: body.text } : { items: [{ text: '<script>bad()</script>', by: 'S1' }], totalElements: 1 };
    if (parsed.pathname.endsWith('/policy')) data = { version: 3, depositPercent: 30, holdMinutes: 5, graceMinutes: 15, noShowThreshold: 3, cancelTiers: [{ beforeHours: 0, refundPercent: 0 }] };
    if (parsed.pathname === '/api/v1/admin/audit') data = { items: [{ eventId: 'E1', detail: '<img src=x onerror=alert(1)>' }], hasMore: !parsed.searchParams.has('cursor'), nextCursor: parsed.searchParams.has('cursor') ? null : 'opaque-cursor' };
    return { ok: true, status: 200, json: async () => ({ success: true, data, message: 'Saved by API' }) };
  };
  w.eval(source('member-b-api')); w.eval(source('module1-categories')); w.eval(source('module1-admin-users')); w.eval(source('module1-facilities')); w.eval(source('module1-courts')); w.eval(source('module1-prices')); w.eval(source('module1-policy')); w.eval(source('module1-customers')); w.eval(source('module1-bookings')); w.eval(source('module1-audit')); w.eval(source('member-b-admin'));
  await until(() => w.document.querySelectorAll('#b-tabs button').length > 0);
  await tick();
  const clickTab = async name => { w.document.querySelector(`[data-tab="${name}"]`).click(); await tick(); await tick(); };
  const clickText = text => { const button = [...w.document.querySelectorAll('#b-content button')].find(node => node.textContent.trim() === text); assert.ok(button, `Missing ${text}`); button.click(); };
  const submit = form => form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  return { dom, w, calls, categories, clickTab, clickText, submit };
}

test('category create/edit/toggle uses API, renders text safely and preserves unknown metadata', async () => {
  const a = await app();
  try {
    await a.clickTab('categories');
    a.clickText('Thêm danh mục');
    const modal = a.w.document.querySelector('[aria-labelledby="uc21-modal-title"]');
    assert.equal(modal.classList.contains('hidden'), false);
    const form = modal.querySelector('form');
    form.elements.type.value = 'SPORT';
    form.elements.type.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    form.elements.code.value = 'test_sport';
    form.elements.name.value = '<img src=x onerror=alert(1)>';
    form.elements.defaultMaxPlayers.value = '10';
    a.submit(form);
    await until(() => a.categories.length === 1 && modal.classList.contains('hidden'));
    assert.equal(a.w.document.querySelector('#b-content img'), null);
    assert.equal(a.categories[0].code, 'TEST_SPORT');
    assert.equal(a.categories[0].meta.defaultMaxPlayers, 10);

    a.categories[0].meta.unknown = 'keep-me';
    a.clickText('Sửa');
    await tick();
    assert.equal(modal.classList.contains('hidden'), false);
    assert.equal(form.elements.type.disabled, true);
    assert.equal(form.elements.code.readOnly, true);
    form.elements.name.value = 'Renamed';
    a.submit(form);
    await until(() => a.calls.some(call => call.method === 'PUT'));
    const saved = a.calls.find(call => call.method === 'PUT');
    assert.equal(saved.body.type, 'SPORT');
    assert.equal(saved.body.code, 'TEST_SPORT');
    assert.equal(saved.body.meta.unknown, 'keep-me');
    assert.equal(saved.headers.Authorization, 'Bearer mock-session-for-unit-test');

    // Toggle active via confirmation dialog (PUT active=false, no DELETE)
    a.clickText('Ngừng áp dụng');
    await tick();
    const toggleDlg = a.w.document.querySelector('[aria-labelledby="uc21-toggle-title"]');
    assert.equal(toggleDlg.classList.contains('hidden'), false);
    toggleDlg.querySelectorAll('button')[1].click();
    await until(() => a.calls.filter(call => call.method === 'PUT').length === 2);
    const toggled = a.calls.filter(call => call.method === 'PUT')[1];
    assert.equal(toggled.body.active, false);
    assert.equal(toggled.body.meta.unknown, 'keep-me');
    assert.equal(a.calls.some(call => call.method === 'DELETE'), false);
  } finally { a.dom.window.close(); }
});

test('category filters call BE with type/active only, search filters locally, and failed save retains form', async () => {
  let failNextPost = true;
  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/admin/categories' && options.method === 'POST' && failNextPost) {
      failNextPost = false;
      return { ok: false, status: 409, json: async () => ({ success: false, code: 'CATEGORY_ALREADY_EXISTS', message: 'Mã danh mục đã tồn tại' }) };
    }
    if (url.pathname === '/api/v1/admin/categories' && options.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: [
            { id: 'SPORT:FOOTBALL5', type: 'SPORT', code: 'FOOTBALL5', name: 'Bóng đá 5 người', active: true, meta: { defaultMaxPlayers: 10 } },
            { id: 'HOLIDAY:TET', type: 'HOLIDAY', code: 'TET', name: 'Tết Nguyên Đán', active: true, meta: { date: '2027-02-06' } }
          ]
        })
      };
    }
  });
  try {
    await a.clickTab('categories');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 2);

    const searchInput = a.w.document.querySelector('#uc21-search');
    searchInput.value = 'TET';
    searchInput.dispatchEvent(new a.w.Event('input', { bubbles: true }));
    assert.equal(a.w.document.querySelectorAll('#b-content tbody tr').length, 1);

    const typeFilter = a.w.document.querySelector('#uc21-type-filter');
    typeFilter.value = 'HOLIDAY';
    typeFilter.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => a.calls.some(call => call.path === '/api/v1/admin/categories' && call.query.get('type') === 'HOLIDAY'));
    const filterCall = a.calls.find(call => call.query.get('type') === 'HOLIDAY');
    assert.equal(filterCall.query.has('keyword'), false);
    assert.equal(filterCall.query.has('page'), false);

    a.clickText('Thêm danh mục');
    const modal = a.w.document.querySelector('[aria-labelledby="uc21-modal-title"]');
    const form = modal.querySelector('form');
    form.elements.type.value = 'HOLIDAY';
    form.elements.type.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    form.elements.code.value = 'TET';
    form.elements.name.value = 'Tết';
    form.elements.holidayDate.value = '2027-02-06';
    a.submit(form);
    await until(() => !modal.querySelector('[role="alert"]').classList.contains('hidden'));
    assert.equal(modal.classList.contains('hidden'), false);
    assert.equal(form.elements.code.value, 'TET');
    assert.equal(form.elements.name.value, 'Tết');
    assert.equal(modal.querySelector('[role="alert"]').textContent, 'Mã danh mục đã tồn tại');

    a.w.document.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(modal.classList.contains('hidden'), true);
  } finally { a.dom.window.close(); }
});

test('category 403 error shows error state with retry instead of empty state', async () => {
  const a = await app('ADMIN', url => {
    if (url.pathname === '/api/v1/admin/categories') {
      return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Chỉ quản trị viên được quản lý danh mục' }) };
    }
  });
  try {
    await a.clickTab('categories');
    await until(() => !a.w.document.querySelector('#b-content [role="alert"]').classList.contains('hidden'));
    const errBox = a.w.document.querySelector('#b-content [role="alert"]');
    assert.match(errBox.textContent, /Chỉ quản trị viên được quản lý danh mục/);
  } finally { a.dom.window.close(); }
});
test('UC22 STAFF customers avoids owner/public facility APIs, handles facility entry, search, paging, XSS, separate notes/restriction, timeout, 409 and 401 wipe', async () => {
  let expire = false;
  let noteMode = 'timeout';
  let notesReloadFail = true;
  let patchAttempt = 0;
  let restrictVersion = 7;
  let notesList = [
    { at: '2026-11-26T08:00:00Z', by: 'STAFF1', facilityId: 'FAC01', text: '<script>bad()</script>' }
  ];

  const a = await app('STAFF', (url, options) => {
    if (url.pathname === '/api/v1/staff/customers' && options.method === 'GET') {
      if (expire) return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Expired' }) };
      const p = Number(url.searchParams.get('page') || '0');
      const kw = url.searchParams.get('keyword') || '';
      const row = {
        id: 'C1',
        fullName: kw ? 'Nguyễn Tìm Kiếm' : '<b>Khách Một</b>',
        phone: '0909123456',
        status: 'ACTIVE',
        noShowCount: 4,
        walkIn: true,
        restriction: { mode: 'NONE', active: false, requirePrepay: false, since: null, version: restrictVersion }
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { items: [row], page: p, size: 20, totalElements: 25, totalPages: 2 } })
      };
    }
    if (url.pathname === '/api/v1/staff/customers/C1' && options.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            id: 'C1',
            fullName: '<b>Khách Một</b>',
            phone: '0909123456',
            status: 'ACTIVE',
            noShowCount: 4,
            walkIn: true,
            restriction: { mode: 'NONE', active: false, requirePrepay: false, since: null, version: restrictVersion }
          }
        })
      };
    }
    if (url.pathname === '/api/v1/staff/customers/C1/notes' && options.method === 'GET') {
      if (notesReloadFail && notesList.length > 1) {
        return { ok: false, status: 503, json: async () => ({ success: false, message: 'Không tải lại được ghi chú' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { items: notesList, totalElements: 25, limit: Number(url.searchParams.get('limit') || '20') } })
      };
    }
    if (url.pathname === '/api/v1/staff/customers/C1/notes' && options.method === 'POST') {
      if (noteMode === 'timeout') {
        return new Promise((_, reject) => {
          options.signal?.addEventListener('abort', () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          }, { once: true });
        });
      }
      const reqBody = JSON.parse(options.body);
      const added = { at: '2026-11-27T15:00:00Z', by: 'STAFF1', facilityId: 'FAC01', text: reqBody.text };
      notesList = [added, ...notesList];
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: added, message: 'Đã thêm ghi chú; chưa ghi đủ nhật ký Cassandra' })
      };
    }
    if (url.pathname === '/api/v1/staff/customers/C1/restriction' && options.method === 'PATCH') {
      patchAttempt++;
      if (patchAttempt === 1) {
        restrictVersion = 8;
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'CUSTOMER_CHANGED', message: 'Khách hoặc hạn chế vừa thay đổi; tải lại trước khi lưu' }) };
      }
      const reqBody = JSON.parse(options.body);
      const nextRes = { mode: reqBody.mode, active: true, requirePrepay: true, since: '2026-11-27T15:05:00Z', version: 9 };
      return { ok: true, status: 200, json: async () => ({ success: true, data: nextRes, message: 'Hạn chế đặt sân không thay đổi' }) };
    }
  });
  try {
    a.w.SB_CUSTOMER_WRITE_TIMEOUT_MS = 35;
    assert.deepEqual([...a.w.document.querySelectorAll('#b-tabs button')].map(node => node.dataset.tab), ['customers', 'bookings']);
    const doc = a.w.document;

    // 1. STAFF before facility input: NEVER calls /owner/facilities, /facilities, or /staff/customers
    assert.equal(a.calls.some(c => c.path.includes('/owner/facilities') || c.path === '/api/v1/facilities' || c.path.includes('/staff/customers')), false);
    assert.ok(doc.getElementById('uc22-staff-facility-input'));

    // 2. Enter FAC01 -> fetches page 0 with facilityId, renders text safely without XSS
    doc.getElementById('uc22-staff-facility-input').value = 'FAC01';
    a.submit(doc.getElementById('uc22-staff-facility-input').closest('form'));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 1);
    assert.equal(doc.querySelector('#b-content script'), null);
    assert.equal(doc.querySelector('#b-content b'), null);
    assert.ok(doc.getElementById('b-content').textContent.includes('<b>Khách Một</b>'));
    assert.ok(doc.getElementById('b-content').textContent.includes('toàn tài khoản'));
    assert.ok(doc.getElementById('b-content').textContent.includes('Khách tại quầy'));

    // 3. Paging & search pass exact API parameters and reset page on keyword search
    a.clickText('Trang sau');
    await until(() => a.calls.some(c => c.path === '/api/v1/staff/customers' && c.query.get('page') === '1' && c.query.get('facilityId') === 'FAC01'));
    doc.getElementById('uc22-keyword').value = '0909';
    a.submit(doc.getElementById('uc22-keyword').closest('form'));
    await until(() => a.calls.some(c => c.path === '/api/v1/staff/customers' && c.query.get('keyword') === '0909' && c.query.get('page') === '0'));

    // 4. Open detail -> loads fresh detail & notes (limit=20, no page/cursor)
    a.clickText('Xem chi tiết');
    const detailDlg = doc.querySelector('[aria-labelledby="uc22-detail-title"]');
    await until(() => !detailDlg.classList.contains('hidden') && doc.getElementById('uc22-notes-list').textContent.includes('<script>bad()</script>'));
    assert.equal(doc.querySelector('#uc22-notes-list script'), null);
    const notesGet1 = a.calls.find(c => c.path === '/api/v1/staff/customers/C1/notes' && c.method === 'GET');
    assert.equal(notesGet1.query.get('facilityId'), 'FAC01');
    assert.equal(notesGet1.query.get('limit'), '20');
    assert.equal(notesGet1.query.has('page'), false);
    assert.equal(notesGet1.query.has('cursor'), false);

    // 5. Note POST timeout keeps typed draft, shows uncertain warning, no auto-retry
    const noteInput = doc.getElementById('uc22-note-input');
    noteInput.value = '  Khách cần đổi giờ  ';
    a.submit(doc.getElementById('uc22-note-form'));
    await until(() => doc.getElementById('uc22-note-form').textContent.includes('Kết quả lưu hiện chưa rõ'));
    assert.equal(noteInput.value, '  Khách cần đổi giờ  ');
    assert.equal(a.calls.filter(c => c.path.endsWith('/notes') && c.method === 'POST').length, 1);

    // 6. Successful note POST clears input, shows Cassandra warning + distinguishes note reload error cleanly
    noteMode = 'ok';
    a.submit(doc.getElementById('uc22-note-form'));
    a.submit(doc.getElementById('uc22-note-form')); // double submit guard
    await until(() => noteInput.value === '' && doc.getElementById('uc22-notes-list').textContent.includes('Thử lại tải ghi chú'));
    const postNotes = a.calls.filter(c => c.path.endsWith('/notes') && c.method === 'POST');
    assert.equal(postNotes.length, 2);
    assert.equal(postNotes[1].query.get('facilityId'), 'FAC01');
    assert.deepEqual(postNotes[1].body, { text: 'Khách cần đổi giờ' });
    assert.equal('by' in postNotes[1].body, false);
    assert.equal('facilityId' in postNotes[1].body, false);
    assert.ok(doc.getElementById('uc22-note-form').textContent.includes('chưa ghi đủ nhật ký Cassandra'));
    assert.ok(doc.getElementById('uc22-note-form').textContent.includes('chưa tải lại được danh sách ghi chú mới nhất'));
    assert.equal(doc.getElementById('uc22-notes-list').textContent.includes('Chưa có ghi chú nào'), false);

    // Recover notes reload & switch limit to 100
    notesReloadFail = false;
    doc.querySelector('#uc22-notes-list button').click();
    await until(() => doc.getElementById('uc22-notes-list').textContent.includes('Khách cần đổi giờ'));
    a.clickText('Xem tối đa 100 ghi chú');
    await until(() => a.calls.some(c => c.path.endsWith('/notes') && c.query.get('limit') === '100'));

    // 7. Restriction requires confirmation, sends only mode+expectedVersion, retains radio on 409 CUSTOMER_CHANGED, reloads version 8
    const prepayRadio = doc.querySelector('#uc22-restriction-form input[value="FULL_PREPAY"]');
    prepayRadio.checked = true;
    a.submit(doc.getElementById('uc22-restriction-form'));
    const confirmDlg = doc.querySelector('[aria-labelledby="uc22-confirm-title"]');
    assert.equal(confirmDlg.classList.contains('hidden'), false);
    assert.ok(confirmDlg.textContent.includes('mọi cơ sở trong hệ thống'));
    a.clickText('Đồng ý áp dụng mọi cơ sở');
    await until(() => patchAttempt === 1 && doc.getElementById('uc22-restriction-form').textContent.includes('Khách hoặc hạn chế vừa thay đổi'));
    assert.equal(prepayRadio.checked, true);
    const patch1 = a.calls.find(c => c.method === 'PATCH');
    assert.equal(patch1.query.get('facilityId'), 'FAC01');
    assert.deepEqual(patch1.body, { mode: 'FULL_PREPAY', expectedVersion: 7 });

    // Reload fresh customer -> waits for fresh GET (resets checked radio back to server NONE) with expectedVersion 8, second PATCH succeeds
    const callsBeforeReload = a.calls.filter(c => c.path === '/api/v1/staff/customers/C1' && c.method === 'GET').length;
    a.clickText('Tải lại thông tin khách mới nhất');
    await until(() => a.calls.filter(c => c.path === '/api/v1/staff/customers/C1' && c.method === 'GET').length === callsBeforeReload + 1
      && !doc.querySelector('#uc22-restriction-form [role="alert"]').classList.contains('hidden') === false
      && !doc.getElementById('uc22-restrict-submit-btn').disabled
      && doc.querySelector('#uc22-restriction-form input[value="NONE"]').checked);
    prepayRadio.checked = true;
    a.submit(doc.getElementById('uc22-restriction-form'));
    a.clickText('Đồng ý áp dụng mọi cơ sở');
    await until(() => patchAttempt === 2 && confirmDlg.classList.contains('hidden'));
    const patches = a.calls.filter(c => c.method === 'PATCH');
    assert.deepEqual(patches[1].body, { mode: 'FULL_PREPAY', expectedVersion: 8 });
    assert.ok(doc.getElementById('uc22-restriction-form').textContent.includes('Hạn chế đặt sân không thay đổi'));

    // 8. Close detail modal and trigger 401 -> wipes token & workspace
    doc.querySelector('[aria-label="Đóng chi tiết khách hàng"]').click();
    expire = true;
    await a.clickTab('customers');
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
test('UC22 ADMIN/OWNER customers paginate facilities, allow INACTIVE facility, label ADMIN null-facility notes, drop stale responses, guard missing restriction version and wipe on 403/404', async () => {
  let resolveSlowFacA;
  const slowFacAPromise = new Promise(r => { resolveSlowFacA = r; });
  let mode = 'normal';
  const facA = { id: 'FAC_A', name: 'Cơ sở A', status: 'ACTIVE', ownerId: 'O1' };
  const facOff = { id: 'FAC_OFF', name: 'Cơ sở ngừng', status: 'INACTIVE', ownerId: 'O2' };
  const facBan = { id: 'FAC_BAN', name: 'Cơ sở cấm', status: 'ACTIVE', ownerId: 'O3' };
  const cA = { id: 'CA1', fullName: 'Khách A', phone: '0901000001', status: 'ACTIVE', noShowCount: 0, walkIn: false, restriction: { mode: 'NONE', active: false, requirePrepay: false, since: null, version: 0 } };
  const cOff = { id: 'CO1', fullName: 'Khách Ngừng', phone: '0902000002', status: 'LOCKED', noShowCount: 3, walkIn: false, restriction: { mode: 'BLOCK_ONLINE', active: true, requirePrepay: false, since: '2026-11-01T00:00:00Z', version: null } };

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      const p = Number(url.searchParams.get('page') || '0');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { items: p === 0 ? [facA] : [facOff, facBan], page: p, size: 100, totalElements: 3, totalPages: 2 }
        })
      };
    }
    if (url.pathname === '/api/v1/staff/customers' && options.method === 'GET') {
      const facId = url.searchParams.get('facilityId');
      if (facId === 'FAC_A') return slowFacAPromise;
      if (facId === 'FAC_BAN') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền cơ sở cấm' }) };
      if (facId === 'FAC_OFF') return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [cOff], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/staff/customers/CO1' && options.method === 'GET') {
      if (mode === '404') return { ok: false, status: 404, json: async () => ({ success: false, code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy khách có đơn tại cơ sở này' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: cOff }) };
    }
    if (url.pathname === '/api/v1/staff/customers/CO1/notes' && options.method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            items: [
              { at: '2026-11-10T02:00:00Z', by: 'ADMIN1', facilityId: 'FAC_OFF', text: 'Ghi chú tại cơ sở' },
              { at: '2026-10-01T00:00:00Z', by: 'ADMIN0', facilityId: null, text: 'Ghi chú cũ trước khi có cơ sở' }
            ],
            totalElements: 2,
            limit: 20
          }
        })
      };
    }
  });
  try {
    await a.clickTab('customers');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc22-facility-select option').length === 4);
    assert.ok(a.calls.some(c => c.path === '/api/v1/owner/facilities' && c.query.get('page') === '1'));

    // Rapid switch FAC_A (slow) -> FAC_OFF (INACTIVE, fast): late FAC_A response dropped
    const facSel = doc.getElementById('uc22-facility-select');
    facSel.value = 'FAC_A';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('CO1'));
    resolveSlowFacA({ ok: true, status: 200, json: async () => ({ success: true, data: { items: [cA], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('CA1'), false);
    assert.ok(doc.getElementById('b-content').textContent.includes('vẫn có thể tra cứu khách cũ'));

    // Open detail on INACTIVE facility: ADMIN null-facility note preserved as distinct & missing restriction.version disables save (never defaults 0)
    a.clickText('Xem chi tiết');
    await until(() => doc.getElementById('uc22-notes-list').textContent.includes('Ghi chú cũ chưa gắn cơ sở'));
    assert.ok(doc.getElementById('uc22-notes-list').textContent.includes('Cơ sở FAC_OFF'));
    assert.equal(doc.getElementById('uc22-restrict-submit-btn').disabled, true);

    // Dirty note warning when switching facility & cancel keeps facility FAC_OFF and draft
    doc.getElementById('uc22-note-input').value = 'Ghi chú nháp';
    facSel.value = 'FAC_BAN';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    const discardDlg = doc.querySelector('[aria-labelledby="uc22-discard-title"]');
    assert.equal(discardDlg.classList.contains('hidden'), false);
    assert.equal(facSel.value, 'FAC_OFF');
    a.clickText('Giữ lại');
    assert.equal(doc.getElementById('uc22-note-input').value, 'Ghi chú nháp');

    // Clear draft & close modal; clicking detail when BE returns 404 wipes detail & shows out-of-scope banner
    doc.getElementById('uc22-note-input').value = '';
    doc.querySelector('[aria-label="Đóng chi tiết khách hàng"]').click();
    assert.equal(doc.querySelector('[aria-labelledby="uc22-detail-title"]').classList.contains('hidden'), true);
    mode = '404';
    a.clickText('Xem chi tiết');
    await until(() => doc.getElementById('b-content').textContent.includes('Không tìm thấy khách có đơn tại cơ sở này'));

    // 403 wipes previous CO1 table rows
    facSel.value = 'FAC_BAN';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('b-content').textContent.includes('Không có quyền cơ sở cấm'));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);
  } finally { a.dom.window.close(); }
});
test('UC25 OWNER policy paginates facilities, guards 404/500 distinction, enforces integer & tier validation, confirms save, blocks duplicate PUT and displays partial warnings', async () => {
  let facCalls = 0;
  let putAttempt = 0;
  const facNew = { id: 'FAC_NEW', name: 'Cơ sở chưa cấu hình', status: 'ACTIVE', ownerId: 'OWNER_1' };
  const facErr = { id: 'FAC_ERR', name: 'Cơ sở lỗi', status: 'ACTIVE', ownerId: 'OWNER_1' };

  const a = await app('OWNER', (url, options) => {
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      facCalls++;
      const p = Number(url.searchParams.get('page') || '0');
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: p === 0 ? [facNew] : [facErr], page: p, size: 100, totalElements: 2, totalPages: 2 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_ERR' && options.method === 'GET') {
      return { ok: false, status: 500, json: async () => ({ success: false, code: 'INTERNAL_ERROR', message: 'Lỗi đọc cơ sở' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_NEW' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: facNew }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_NEW/policy' && options.method === 'GET') {
      return { ok: false, status: 404, json: async () => ({ success: false, code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy phiên bản chính sách' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_NEW/policy' && options.method === 'PUT') {
      putAttempt++;
      const reqBody = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          message: 'Đã tạo phiên bản chính sách mới; chưa xóa được cache chính sách Redis; chưa ghi đủ nhật ký Cassandra',
          data: {
            id: 'POL-FAC_NEW-v1',
            facilityId: 'FAC_NEW',
            version: 1,
            current: true,
            ...reqBody,
            effectiveFrom: '2026-11-27T14:00:00Z',
            createdBy: 'OWNER_1'
          }
        })
      };
    }
  });
  try {
    await a.clickTab('policy');
    const doc = a.w.document;
    // 1. Before selecting facility -> paginated facilities fetched, /policy NOT called
    await until(() => doc.querySelectorAll('#uc25-facility-select option').length === 3);
    assert.ok(facCalls >= 2);
    assert.ok(a.calls.some(c => c.path === '/api/v1/owner/facilities' && c.query.get('page') === '1'));
    assert.equal(a.calls.some(c => c.path.includes('/policy')), false);
    assert.ok(doc.getElementById('b-content').textContent.includes('Chọn cơ sở trước khi xem chính sách'));

    // 2. Facility error (500) must NOT be treated as unconfigured 404
    const facSel = doc.getElementById('uc25-facility-select');
    facSel.value = 'FAC_ERR';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => [...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Lỗi đọc cơ sở')));
    assert.equal(a.calls.some(c => c.path === '/api/v1/owner/facilities/FAC_ERR/policy'), false);

    // 3. Verified facility + 404 policy -> unconfigured draft, no automatic PUT
    facSel.value = 'FAC_NEW';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('b-content').textContent.includes('Chưa có phiên bản nào được lưu'));
    assert.ok(doc.getElementById('b-content').textContent.includes('Bản nháp gợi ý (chưa lưu)'));
    assert.equal(a.calls.some(c => c.method === 'PUT'), false);

    // 4. Empty deposit must NOT turn into 0
    const form = doc.querySelector('#b-content form');
    doc.getElementById('uc25-deposit').value = '';
    a.submit(form);
    assert.equal(doc.getElementById('uc25-deposit').value, '');
    assert.equal(a.calls.some(c => c.method === 'PUT'), false);
    assert.ok(doc.getElementById('b-content').textContent.includes('không được để trống'));

    // 5. Tier ordering violation keeps user inputs untouched & flags exact row
    doc.getElementById('uc25-deposit').value = '35';
    const rowsBefore = () => doc.querySelectorAll('[data-tier-index]');
    rowsBefore()[0].querySelector('[name="beforeHours"]').value = '6';
    rowsBefore()[0].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[1].querySelector('[name="beforeHours"]').value = '24';
    rowsBefore()[1].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    a.submit(form);
    assert.equal(rowsBefore()[0].querySelector('[name="beforeHours"]').value, '6');
    assert.equal(rowsBefore()[1].querySelector('[name="beforeHours"]').value, '24');
    assert.ok(doc.querySelector('[data-tier-index="1"]').parentElement.textContent.includes('Mốc báo hủy (24 giờ) phải nhỏ hơn bậc phía trên (6 giờ)'));

    // 6. Tier refund increasing closer to start time flagged on tier 2
    rowsBefore()[0].querySelector('[name="beforeHours"]').value = '24';
    rowsBefore()[0].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[0].querySelector('[name="refundPercent"]').value = '40';
    rowsBefore()[0].querySelector('[name="refundPercent"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[1].querySelector('[name="beforeHours"]').value = '6';
    rowsBefore()[1].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[1].querySelector('[name="refundPercent"]').value = '80';
    rowsBefore()[1].querySelector('[name="refundPercent"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    a.submit(form);
    assert.ok(doc.querySelector('[data-tier-index="1"]').parentElement.textContent.includes('không được cao hơn bậc phía trên (40%)'));

    // 7. Missing 0h on last tier flagged
    rowsBefore()[0].querySelector('[name="refundPercent"]').value = '100';
    rowsBefore()[0].querySelector('[name="refundPercent"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[1].querySelector('[name="refundPercent"]').value = '50';
    rowsBefore()[1].querySelector('[name="refundPercent"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    rowsBefore()[2].querySelector('[name="beforeHours"]').value = '2';
    rowsBefore()[2].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    a.submit(form);
    assert.ok(doc.querySelector('[data-tier-index="2"]').parentElement.textContent.includes('Bậc cuối cùng bắt buộc phải có mốc báo hủy bằng 0 giờ'));

    // 8. Valid submit opens confirm dialog -> double-click only triggers ONE PUT -> strict integer JSON + BE warning message shown
    rowsBefore()[2].querySelector('[name="beforeHours"]').value = '0';
    rowsBefore()[2].querySelector('[name="beforeHours"]').dispatchEvent(new a.w.Event('input', { bubbles: true }));
    a.submit(form);
    const confirmDlg = doc.querySelector('[aria-labelledby="uc25-confirm-title"]');
    assert.equal(confirmDlg.classList.contains('hidden'), false);
    assert.ok(confirmDlg.textContent.includes('Chính sách mới áp dụng ngay; phiên bản cũ được giữ lại'));
    const acceptBtn = [...confirmDlg.querySelectorAll('button')].find(b => b.textContent.includes('Đồng ý lưu'));
    acceptBtn.click();
    acceptBtn.click();
    await until(() => putAttempt === 1 && confirmDlg.classList.contains('hidden'));
    assert.equal(putAttempt, 1);

    const putCall = a.calls.find(c => c.method === 'PUT' && c.path.endsWith('/FAC_NEW/policy'));
    assert.deepEqual(Object.keys(putCall.body).sort(), ['cancelTiers', 'depositPercent', 'expectedVersion', 'graceMinutes', 'holdMinutes', 'noShowThreshold']);
    assert.strictEqual(putCall.body.expectedVersion, 0);
    assert.strictEqual(putCall.body.depositPercent, 35);
    assert.strictEqual(putCall.body.holdMinutes, 5);
    assert.strictEqual(putCall.body.graceMinutes, 15);
    assert.strictEqual(putCall.body.noShowThreshold, 3);
    assert.deepEqual(putCall.body.cancelTiers, [
      { beforeHours: 24, refundPercent: 100 },
      { beforeHours: 6, refundPercent: 50 },
      { beforeHours: 0, refundPercent: 0 }
    ]);
    assert.equal('id' in putCall.body, false);
    assert.equal('facilityId' in putCall.body, false);
    assert.equal('version' in putCall.body, false);
    assert.equal('current' in putCall.body, false);
    assert.equal('effectiveFrom' in putCall.body, false);
    assert.equal('createdBy' in putCall.body, false);

    const noticeTxt = [...doc.querySelectorAll('#b-content [role="status"]')].find(n => n.textContent.includes('chưa xóa được cache chính sách Redis'))?.textContent || '';
    assert.ok(noticeTxt.includes('chưa ghi đủ nhật ký Cassandra'));
    assert.ok(doc.getElementById('b-content').textContent.includes('Phiên bản 1 (Hiện hành)'));
  } finally { a.dom.window.close(); }
});
test('UC25 ADMIN policy guards stale switches, dirty discard warnings, readonly history, 404 history, 409 conflict, timeout/network uncertainty, INACTIVE, 403 and 401', async () => {
  let resolveSlowFacA;
  const slowFacAPromise = new Promise(r => { resolveSlowFacA = r; });
  let mode = 'normal';
  const facA = { id: 'FAC_A', name: 'Cơ sở A', status: 'ACTIVE', ownerId: 'O1' };
  const facB = { id: 'FAC_B', name: 'Cơ sở B', status: 'ACTIVE', ownerId: 'O2' };
  const facOff = { id: 'FAC_OFF', name: 'Cơ sở ngừng', status: 'INACTIVE', ownerId: 'O2' };
  const polA = { id: 'POL-FAC_A-v1', facilityId: 'FAC_A', version: 1, current: true, depositPercent: 20, holdMinutes: 5, graceMinutes: 10, noShowThreshold: 2, cancelTiers: [{ beforeHours: 0, refundPercent: 0 }], effectiveFrom: '2026-10-01T00:00:00Z', createdBy: 'O1' };
  const polBv1 = { id: 'POL-FAC_B-v1', facilityId: 'FAC_B', version: 1, current: false, depositPercent: 25, holdMinutes: 5, graceMinutes: 10, noShowThreshold: 3, cancelTiers: [{ beforeHours: 24, refundPercent: 100 }, { beforeHours: 0, refundPercent: 0 }], effectiveFrom: '2026-10-01T00:00:00Z', createdBy: 'O2' };
  const polBv2 = { id: 'POL-FAC_B-v2', facilityId: 'FAC_B', version: 2, current: true, depositPercent: 30, holdMinutes: 10, graceMinutes: 15, noShowThreshold: 3, cancelTiers: [{ beforeHours: 24, refundPercent: 100 }, { beforeHours: 6, refundPercent: 50 }, { beforeHours: 0, refundPercent: 0 }], effectiveFrom: '2026-11-01T01:00:00Z', createdBy: 'ADMIN1' };
  const polBv3 = { id: 'POL-FAC_B-v3', facilityId: 'FAC_B', version: 3, current: true, depositPercent: 35, holdMinutes: 10, graceMinutes: 15, noShowThreshold: 3, cancelTiers: [{ beforeHours: 24, refundPercent: 100 }, { beforeHours: 0, refundPercent: 0 }], effectiveFrom: '2026-11-27T12:00:00Z', createdBy: 'O2' };
  const polOff = { id: 'POL-FAC_OFF-v1', facilityId: 'FAC_OFF', version: 1, current: true, depositPercent: 50, holdMinutes: 10, graceMinutes: 15, noShowThreshold: 2, cancelTiers: [{ beforeHours: 0, refundPercent: 0 }], effectiveFrom: '2026-09-01T00:00:00Z', createdBy: 'O2' };

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [facA, facB, facOff], page: 0, size: 100, totalElements: 3, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_A' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: facA }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_A/policy' && options.method === 'GET') {
      return slowFacAPromise;
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B' && options.method === 'GET') {
      if (mode === '403') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền truy cập cơ sở B' }) };
      if (mode === '401') return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Phiên hết hạn' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: facB }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/policy' && options.method === 'GET') {
      const ver = url.searchParams.get('version');
      if (ver === '99') return { ok: false, status: 404, json: async () => ({ success: false, code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy phiên bản chính sách' }) };
      if (ver === '1') return { ok: true, status: 200, json: async () => ({ success: true, data: polBv1 }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: mode === 'after409' || mode === 'timeout' || mode === 'neterr' || mode === 'inactive409' ? polBv3 : polBv2 }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/policy' && options.method === 'PUT') {
      if (mode === 'conflict409') {
        mode = 'after409';
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'POLICY_CHANGED', message: 'Phiên bản hiện hành đã thay đổi; tải lại trước khi lưu' }) };
      }
      if (mode === 'timeout') {
        return new Promise((_, reject) => {
          options.signal?.addEventListener('abort', () => {
            const e = new Error('Aborted');
            e.name = 'AbortError';
            reject(e);
          }, { once: true });
        });
      }
      if (mode === 'neterr') {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      if (mode === 'inactive409') {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'FACILITY_INACTIVE', message: 'Cơ sở đã ngừng hoạt động' }) };
      }
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: facOff }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF/policy' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: polOff }) };
    }
  });
  try {
    a.w.SB_POLICY_PUT_TIMEOUT_MS = 35;
    await a.clickTab('policy');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc25-facility-select option').length === 4);
    assert.ok(doc.getElementById('b-content').textContent.includes('Phạm vi: Toàn hệ thống'));

    // 1. Rapid switch FAC_A (slow) -> FAC_B (fast) drops late FAC_A response
    const facSel = doc.getElementById('uc25-facility-select');
    facSel.value = 'FAC_A';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('uc25-deposit')?.value === '30' && doc.getElementById('b-content').textContent.includes('Phiên bản 2 (Hiện hành)'));
    resolveSlowFacA({ ok: true, status: 200, json: async () => ({ success: true, data: polA }) });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(doc.getElementById('uc25-deposit').value, '30');
    assert.ok(doc.getElementById('b-content').textContent.includes('Phiên bản 2 (Hiện hành)'));

    // 2. Dirty guard on facility switch & cancel restores selected facility & draft
    doc.getElementById('uc25-deposit').value = '42';
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    const discardDlg = doc.querySelector('[aria-labelledby="uc25-discard-title"]');
    assert.equal(discardDlg.classList.contains('hidden'), false);
    assert.equal(facSel.value, 'FAC_B');
    a.clickText('Giữ lại sửa tiếp');
    assert.equal(discardDlg.classList.contains('hidden'), true);
    assert.equal(doc.getElementById('uc25-deposit').value, '42');

    // 3. History 404 stays in current mode (when draft cancelled or clean) & never switches to create expectedVersion=0
    doc.getElementById('uc25-deposit').value = '30';
    doc.getElementById('uc25-history-version').value = '99';
    a.submit(doc.getElementById('uc25-history-version').closest('form'));
    await until(() => doc.getElementById('b-content').textContent.includes('Không tìm thấy phiên bản chính sách'));
    assert.equal(doc.getElementById('b-content').textContent.includes('Chưa có phiên bản nào được lưu'), false);

    // 4. Historic version ?version=1 opens strictly readonly, then Quay lại phiên bản hiện hành restores v2
    doc.getElementById('uc25-history-version').value = '1';
    a.submit(doc.getElementById('uc25-history-version').closest('form'));
    await until(() => doc.getElementById('b-content').textContent.includes('Đang xem phiên bản lịch sử v1 (chỉ đọc)'));
    assert.equal(doc.getElementById('uc25-deposit').disabled, true);
    assert.equal(doc.getElementById('uc25-deposit').value, '25');
    assert.equal(doc.getElementById('uc25-save-btn').closest('.hidden') !== null || doc.getElementById('uc25-save-btn').parentElement.classList.contains('hidden'), true);
    a.clickText('Quay lại phiên bản hiện hành');
    await until(() => doc.getElementById('uc25-deposit').disabled === false && doc.getElementById('uc25-deposit').value === '30');

    // 5. 409 POLICY_CHANGED preserves draft, never auto-updates expectedVersion/resubmits, and warns on reload over dirty draft
    mode = 'conflict409';
    doc.getElementById('uc25-deposit').value = '45';
    a.submit(doc.getElementById('uc25-deposit').closest('form'));
    a.clickText('Đồng ý lưu phiên bản mới');
    await until(() => doc.getElementById('b-content').textContent.includes('Phiên bản hiện hành đã thay đổi'));
    assert.equal(doc.getElementById('uc25-deposit').value, '45');
    assert.equal(a.calls.filter(c => c.method === 'PUT').length, 1);

    a.clickText('Tải lại phiên bản mới nhất để đối chiếu');
    assert.equal(discardDlg.classList.contains('hidden'), false);
    a.clickText('Tiếp tục và bỏ thay đổi');
    await until(() => doc.getElementById('b-content').textContent.includes('Phiên bản 3 (Hiện hành)') && doc.getElementById('uc25-deposit').value === '35');

    // 6. PUT timeout shows uncertain outcome warning without claiming failure or auto-retrying
    mode = 'timeout';
    doc.getElementById('uc25-deposit').value = '48';
    a.submit(doc.getElementById('uc25-deposit').closest('form'));
    a.clickText('Đồng ý lưu phiên bản mới');
    await until(() => doc.getElementById('b-content').textContent.includes('Chưa xác định được kết quả lưu chính sách'));
    assert.ok(doc.getElementById('b-content').textContent.includes('Đọc bản hiện hành để kiểm tra'));
    assert.equal(doc.getElementById('uc25-deposit').value, '48');
    assert.equal(a.calls.filter(c => c.method === 'PUT').length, 2);

    // 7. PUT network error shows uncertain outcome warning cleanly too
    mode = 'neterr';
    a.submit(doc.getElementById('uc25-deposit').closest('form'));
    a.clickText('Đồng ý lưu phiên bản mới');
    await until(() => a.calls.filter(c => c.method === 'PUT').length === 3 && doc.getElementById('b-content').textContent.includes('Kết quả lưu hiện chưa rõ'));
    assert.equal(doc.getElementById('uc25-deposit').value, '48');

    // 8. 409 FACILITY_INACTIVE locks form & keeps typed draft
    mode = 'inactive409';
    a.submit(doc.getElementById('uc25-deposit').closest('form'));
    a.clickText('Đồng ý lưu phiên bản mới');
    await until(() => doc.getElementById('uc25-deposit').disabled === true && doc.getElementById('b-content').textContent.includes('Cơ sở đã ngừng hoạt động'));
    assert.equal(doc.getElementById('uc25-deposit').value, '48');

    // 9. Switch to INACTIVE facility FAC_OFF -> readable, no save button
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('uc25-deposit').value === '50');
    assert.equal(doc.getElementById('uc25-deposit').disabled, true);
    assert.equal(doc.getElementById('uc25-save-btn').parentElement.classList.contains('hidden'), true);

    // 10. 403 wipes previous FAC_OFF values cleanly
    mode = '403';
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('b-content').textContent.includes('Không có quyền truy cập cơ sở B'));
    assert.equal(doc.getElementById('uc25-deposit').value, '');

    // 11. 401 wipes token and workspace
    await a.clickTab('categories');
    mode = '401';
    a.w.document.querySelector('[data-tab="policy"]').click();
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
test('audit passes opaque cursor and clears results when filters change', async () => {
  const a = await app();
  try {
    await a.clickTab('audit'); a.clickText('Tra cứu'); await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length > 0);
    assert.equal(a.w.document.querySelector('#b-content img'), null);
    assert.ok(a.w.document.querySelector('#b-content tbody').textContent.includes('<img src=x onerror=alert(1)>'));
    a.clickText('Tải thêm'); await until(() => a.calls.filter(call => call.path.endsWith('/audit')).length === 2);
    assert.equal(a.calls.filter(call => call.path.endsWith('/audit'))[1].query.get('cursor'), 'opaque-cursor');
    const type = a.w.document.querySelector('[name=type]'); type.value = 'LOGIN'; type.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    assert.equal(a.w.document.querySelectorAll('#b-content tbody tr').length, 0);
    assert.equal([...a.w.document.querySelectorAll('button')].find(node => node.textContent.trim() === 'Tải thêm').closest('.hidden') !== null, true);
  } finally { a.dom.window.close(); }
});
test('profile uses GET/PUT me, readonly identity and numeric sport levels', async () => {
  const dom = new JSDOM('<div id="b-profile-status"></div><div id="b-account-status"></div><button id="b-logout"></button><form id="b-profile-form"><input name="fullName"><input name="phone"><input name="email" readonly><input name="userId" readonly><div id="b-profile-sports"></div><button type="submit">Save</button></form>', { url: 'http://localhost/profile', runScripts: 'outside-only' });
  const w = dom.window, calls = [];
  w.localStorage.setItem('sb_token', 'mock-session');
  w.fetch = async (url, options) => {
    calls.push({ url, options });
    const me = { id: 'C1', fullName: 'Customer', email: 'c@example.test', role: 'CUSTOMER', favoriteSports: ['SPORT1'], skillLevels: { SPORT1: 2 } };
    return { ok: true, status: 200, json: async () => ({ success: true, data: url.includes('/categories') ? [{ code: 'SPORT1', name: 'Sport' }] : me, message: 'Profile saved' }) };
  };
  try {
    w.eval(source('member-b-api')); w.eval(source('member-b-profile'));
    await until(() => !w.document.querySelector('form').hidden && w.document.querySelector('[name=favorite]'));
    const form = w.document.querySelector('form'); form.elements.fullName.value = 'New name'; form.elements.phone.value = '0901234567';
    form.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await until(() => calls.some(call => call.options.method === 'PUT'));
    const body = JSON.parse(calls.find(call => call.options.method === 'PUT').options.body);
    assert.equal(body.fullName, 'New name'); assert.deepEqual(body.favoriteSports, ['SPORT1']); assert.equal(body.skillLevels.SPORT1, 2);
    assert.equal('email' in body, false); assert.equal('role' in body, false);
  } finally { dom.window.close(); }
});
test('UC03 profile handles discontinued sports, partial sync warning, save error retention, dirty discard and logout error', async () => {
  const profileFragment = fs.readFileSync('src/main/resources/templates/auth/profile.html', 'utf8').match(/<div th:fragment="profileCard"[\s\S]*<\/div>\s*<\/body>/)[0].replace(/<\/body>$/, '');
  const loginRegFragment = fs.readFileSync('src/main/resources/templates/auth/login-register.html', 'utf8').match(/<div th:fragment="loginRegisterCard"[\s\S]*<\/div>\s*<\/body>/)[0].replace(/<\/body>$/, '');
  const dom = new JSDOM(`<!DOCTYPE html><body><div id="userAvatarChar"></div><div id="currentUserLabel"></div><div id="currentUserRoleTag"></div>${loginRegFragment}${profileFragment}</body>`, { url: 'http://localhost/profile', runScripts: 'outside-only' });
  const w = dom.window, calls = [];
  let mode = 'normal';
  let serverMe = {
    id: '01JU0001',
    fullName: 'Nguyễn Văn An',
    phone: '0901000001',
    email: 'an@example.com',
    role: 'CUSTOMER',
    status: 'ACTIVE',
    favoriteSports: ['FOOTBALL5', 'OLD_SPORT'],
    skillLevels: { FOOTBALL5: 3, OLD_SPORT: 2 }
  };
  w.localStorage.setItem('sb_token', 'mock-session');
  w.fetch = async (url, options = {}) => {
    const parsed = new URL(url, w.location.href);
    const body = options.body ? JSON.parse(options.body) : null;
    calls.push({ path: parsed.pathname, method: options.method || 'GET', body });
    if (parsed.pathname === '/api/v1/categories') {
      return {
        ok: true, status: 200,
        json: async () => ({
          success: true,
          data: [
            { code: 'FOOTBALL5', name: 'Bóng đá 5 người' },
            { code: 'BADMINTON', name: 'Cầu lông' }
          ]
        })
      };
    }
    if (parsed.pathname === '/api/v1/me' && (options.method || 'GET') === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: serverMe }) };
    }
    if (parsed.pathname === '/api/v1/me' && options.method === 'PUT') {
      if (mode === 'dupPhone') {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'PHONE_ALREADY_EXISTS', message: 'Số điện thoại đã được sử dụng' }) };
      }
      serverMe = { ...serverMe, ...body };
      return { ok: true, status: 200, json: async () => ({ success: true, data: serverMe, message: 'Đã lưu hồ sơ vào MongoDB; chưa gửi được sự kiện đồng bộ Neo4j' }) };
    }
    if (parsed.pathname === '/api/v1/auth/logout') {
      return { ok: false, status: 503, json: async () => ({ success: false, code: 'AUTH_SERVICE_UNAVAILABLE', message: 'Không kết nối được phiên đăng nhập' }) };
    }
    return { ok: false, status: 404, json: async () => ({ success: false, message: 'Not found' }) };
  };
  try {
    w.eval(source('member-b-api')); w.eval(source('member-b-profile'));
    await until(() => !w.document.getElementById('b-profile-form').hidden && w.document.querySelectorAll('[name=favorite]').length === 3);

    // 1. Discontinued sport remains checked with warning; cannot silently remove
    const oldBox = w.document.querySelector('[name=favorite][value="OLD_SPORT"]');
    assert.equal(oldBox.checked, true);
    assert.match(w.document.getElementById('b-profile-sports').textContent, /Ngừng áp dụng/);

    // Trying to submit while discontinued sport is checked blocks and retains form
    const form = w.document.getElementById('b-profile-form');
    form.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await tick();
    assert.equal(calls.some(c => c.method === 'PUT'), false);
    assert.match(w.document.getElementById('b-profile-status').textContent, /OLD_SPORT/);

    // 2. Uncheck discontinued sport, test dirty revert confirmation
    oldBox.checked = false;
    oldBox.dispatchEvent(new w.Event('change', { bubbles: true }));
    form.elements.fullName.value = '<b>Tên mới</b>';
    form.elements.fullName.dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.equal(w.document.getElementById('b-profile-revert').disabled, false);

    // Click reload while dirty -> opens discard confirm modal; cancel keeps draft
    w.document.getElementById('b-profile-reload').click();
    const modal = w.document.getElementById('b-profile-discard-modal');
    assert.equal(modal.classList.contains('hidden'), false);
    w.document.getElementById('b-profile-discard-cancel').click();
    assert.equal(modal.classList.contains('hidden'), true);
    assert.equal(form.elements.fullName.value, '<b>Tên mới</b>');

    // 3. Submit fails with 409 duplicate phone -> retains edited inputs
    mode = 'dupPhone';
    form.elements.phone.value = '0901000002';
    form.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await until(() => w.document.getElementById('b-profile-status').textContent.includes('Số điện thoại đã được sử dụng'));
    assert.equal(form.elements.fullName.value, '<b>Tên mới</b>');
    assert.equal(form.elements.phone.value, '0901000002');
    assert.equal(w.document.getElementById('b-profile-submit').disabled, false);

    // 4. Submit succeeds -> shows BE partial-sync message verbatim, updates display name safely
    mode = 'ok';
    form.elements.phone.value = '';
    form.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true }));
    await until(() => w.document.getElementById('b-profile-status').textContent.includes('chưa gửi được sự kiện đồng bộ Neo4j'));
    const putCall = calls.filter(c => c.method === 'PUT').pop();
    assert.equal(putCall.body.phone, null);
    assert.deepEqual(putCall.body.favoriteSports, ['FOOTBALL5']);
    assert.equal(putCall.body.skillLevels.OLD_SPORT, undefined);
    assert.equal('role' in putCall.body, false);
    assert.equal('status' in putCall.body, false);
    assert.equal(w.document.getElementById('currentUserLabel').textContent, '<b>Tên mới</b>');
    assert.equal(w.document.querySelector('#currentUserLabel b'), null);

    // 5. Logout failure keeps token and reports error
    await w.handleGoogleLogout();
    assert.equal(w.localStorage.getItem('sb_token'), 'mock-session');
    assert.match(w.document.getElementById('b-profile-status').textContent, /Không kết nối được phiên đăng nhập/);

    // 6. Revert confirms discard when dirty and restores last saved profile
    form.elements.fullName.value = 'Chưa lưu';
    form.elements.fullName.dispatchEvent(new w.Event('input', { bubbles: true }));
    w.document.getElementById('b-profile-revert').click();
    assert.equal(modal.classList.contains('hidden'), false);
    w.document.getElementById('b-profile-discard-confirm').click();
    assert.equal(modal.classList.contains('hidden'), true);
    assert.equal(form.elements.fullName.value, '<b>Tên mới</b>');
  } finally { dom.window.close(); }
});

test('UC03 profile shows unauthenticated state without token and clears form on 401', async () => {
  const profileFragment = fs.readFileSync('src/main/resources/templates/auth/profile.html', 'utf8').match(/<div th:fragment="profileCard"[\s\S]*<\/div>\s*<\/body>/)[0].replace(/<\/body>$/, '');
  const dom = new JSDOM(`<!DOCTYPE html><body>${profileFragment}</body>`, { url: 'http://localhost/profile', runScripts: 'outside-only' });
  const w = dom.window;
  w.fetch = async () => ({ ok: false, status: 500, json: async () => ({ success: false }) });
  try {
    w.eval(source('member-b-api')); w.eval(source('member-b-profile'));
    await until(() => !w.document.getElementById('b-profile-unauth').classList.contains('hidden'));
    assert.equal(w.document.getElementById('b-profile-form').hidden, true);
  } finally { dom.window.close(); }
});
test('Google login submits only the GIS idToken and never an email or selected role', async () => {
  const dom = new JSDOM('<div id="login-config" data-client-id="test-client"></div><div id="google-button"></div><div id="login-status"></div><button id="login-retry"></button>', { url: 'http://localhost/login', runScripts: 'outside-only' });
  const w = dom.window, calls = []; let callback;
  w.google = { accounts: { id: { initialize: options => { callback = options.callback; }, renderButton() {} } } };
  w.fetch = async (url, options) => { calls.push({ url, options }); return { ok: false, status: 401, json: async () => ({ success: false, message: 'Invalid test credential' }) }; };
  try {
    w.eval(source('member-b-api')); w.eval(source('member-b-login'));
    await until(() => callback); await callback({ credential: 'mock-gis-credential' });
    assert.deepEqual(JSON.parse(calls[0].options.body), { idToken: 'mock-gis-credential' });
    assert.equal(w.document.querySelector('#login-status').textContent, 'Invalid test credential');
    assert.equal(w.localStorage.getItem('sb_token'), null);
  } finally { dom.window.close(); }
});

test('Login page handles SDK load error, retry without duplicate buttons, busy lock, and role redirect', async () => {
  const loginHtml = fs.readFileSync('src/main/resources/templates/auth/login.html', 'utf8')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<link[^>]*>/g, '');
  const dom = new JSDOM(loginHtml, { url: 'http://localhost/login', runScripts: 'outside-only' });
  const w = dom.window;
  let initCalls = 0, renderCalls = 0, callback, assignedUrl = null;
  let authCount = 0;
  let nextRole = 'ADMIN';
  // Stub SB.navigate after member-b-api loads below (jsdom locks window.location)

  // Inject script tag stub and clientId so SDK error -> retry works deterministically
  w.document.getElementById('login-config').dataset.clientId = 'test-client';
  const sdk = w.document.createElement('script');
  sdk.id = 'google-gsi-sdk';
  w.document.head.append(sdk);

  let failAuth = false;
  w.fetch = async (url, options) => {
    authCount++;
    await new Promise(r => setTimeout(r, 15));
    if (failAuth) {
      return { ok: false, status: 503, json: async () => ({ success: false, message: 'Service down' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        data: { token: 'mock-session-token', userId: 'U1', fullName: 'Quản trị', role: nextRole, expiresIn: 28800 }
      })
    };
  };

  try {
    w.eval(source('member-b-api'));
    w.SB.navigate = url => { assignedUrl = url; };
    w.eval(source('member-b-login'));

    // 1. Trigger SDK load failure -> retry wrapper becomes visible
    sdk.dispatchEvent(new w.Event('error'));
    await tick();
    assert.equal(w.document.getElementById('login-retry-wrap').classList.contains('hidden'), false);
    assert.equal(w.document.getElementById('google-button').classList.contains('hidden'), true);

    // 2. Now make GIS available and click Retry twice -> initializes & renders only once
    w.google = {
      accounts: {
        id: {
          initialize: opts => { initCalls++; callback = opts.callback; },
          renderButton: node => { renderCalls++; node.append(w.document.createElement('div')); }
        }
      }
    };
    w.document.getElementById('login-retry').click();
    w.document.getElementById('login-retry').click();
    await until(() => initCalls === 1);
    assert.equal(initCalls, 1);
    assert.equal(renderCalls, 1);
    assert.equal(w.document.getElementById('google-button').children.length, 1);
    assert.equal(w.document.getElementById('login-retry-wrap').classList.contains('hidden'), true);
    assert.equal(w.document.getElementById('google-button').classList.contains('hidden'), false);

    // 3. BE failure does not save token or redirect, and re-enables retry with Google button
    failAuth = true;
    await callback({ credential: 'gis-cred-err' });
    assert.equal(w.localStorage.getItem('sb_token'), null);
    assert.equal(assignedUrl, null);
    assert.equal(w.document.getElementById('google-button').classList.contains('hidden'), false);
    assert.match(w.document.getElementById('login-status').textContent, /tạm gián đoạn/);

    // 4. Double callback trigger while busy sends only 1 request and redirects ADMIN -> /admin#admin
    failAuth = false;
    authCount = 0;
    const p1 = callback({ credential: 'gis-cred-1' });
    const p2 = callback({ credential: 'gis-cred-1' });
    await Promise.all([p1, p2]);
    assert.equal(authCount, 1);
    assert.equal(w.localStorage.getItem('sb_token'), 'mock-session-token');
    assert.equal(w.localStorage.getItem('sb_role'), 'ADMIN');
    assert.equal(assignedUrl, '/admin#admin');

    // 5. CUSTOMER redirects to /profile
    nextRole = 'CUSTOMER';
    await callback({ credential: 'gis-cred-2' });
    assert.equal(assignedUrl, '/profile');
  } finally { dom.window.close(); }
});

test('UC04 admin users enforces /me role, query params, self-guard, separate PATCHes, partial audit message and page adjust', async () => {
  let usersDb = [
    { id: 'ADMIN1', fullName: 'Quản trị', email: 'admin@test.local', phone: '0909000000', role: 'ADMIN', status: 'ACTIVE' },
    { id: 'U1', fullName: '<script>x()</script>An', email: 'an@test.local', phone: '0901000001', role: 'CUSTOMER', status: 'ACTIVE' }
  ];
  let failReloadOnce = false;
  let force409 = false;
  let force403 = false;
  let slowFirstGet = false;

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/admin/users' && (options.method || 'GET') === 'GET') {
      if (force403) {
        return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền quản trị' }) };
      }
      if (failReloadOnce) {
        failReloadOnce = false;
        return { ok: false, status: 503, json: async () => ({ success: false, code: 'UNAVAILABLE', message: 'Tạm mất kết nối' }) };
      }
      const p = Number(url.searchParams.get('page') || 0);
      if (slowFirstGet && p === 0 && !url.searchParams.get('role')) {
        slowFirstGet = false;
        return new Promise(resolve => setTimeout(() => resolve({
          ok: true, status: 200,
          json: async () => ({ success: true, data: { items: [{ id: 'STALE', fullName: 'Stale row', role: 'CUSTOMER', status: 'ACTIVE' }], page: 0, size: 20, totalElements: 1, totalPages: 1 } })
        }), 35));
      }
      const roleF = url.searchParams.get('role');
      const kw = (url.searchParams.get('keyword') || '').toLowerCase();
      const filtered = usersDb.filter(u => (!roleF || u.role === roleF) && (!kw || u.fullName.toLowerCase().includes(kw)));
      // Simulate page 1 becoming empty when U1 moves out or test page adjust
      const items = p === 1 ? [] : filtered;
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items, page: p, size: 20, totalElements: filtered.length, totalPages: 1 } }) };
    }
    if (url.pathname.endsWith('/role') && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      assert.deepEqual(Object.keys(body), ['role']);
      if (force409) {
        force409 = false;
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'ACCOUNT_CHANGED', message: 'Tài khoản vừa được thay đổi; vui lòng tải lại' }) };
      }
      usersDb[1].role = body.role;
      return { ok: true, status: 200, json: async () => ({ success: true, data: usersDb[1], message: 'Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ; chưa ghi đủ nhật ký Cassandra' }) };
    }
    if (url.pathname.endsWith('/status') && options.method === 'PATCH') {
      const body = JSON.parse(options.body);
      assert.deepEqual(Object.keys(body), ['status']);
      usersDb[1].status = body.status;
      return { ok: true, status: 200, json: async () => ({ success: true, data: usersDb[1], message: 'Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ' }) };
    }
  });

  try {
    // Even if localStorage role was tampered to CUSTOMER, /me decides tabs; here /me is ADMIN.
    a.w.localStorage.setItem('sb_role', 'CUSTOMER');
    await a.clickTab('users');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 2);

    // 1. Safe text rendering & Vietnamese labels (no raw CUSTOMER/ADMIN tags in cells)
    assert.equal(a.w.document.querySelector('#b-content script'), null);
    const rows = a.w.document.querySelectorAll('#b-content tbody tr');
    assert.match(rows[0].textContent, /Quản trị viên/);
    assert.match(rows[0].textContent, /Tài khoản đang sử dụng/);
    const selfLockBtn = [...rows[0].querySelectorAll('button')].find(b => b.textContent.trim() === 'Khóa');
    assert.equal(selfLockBtn.disabled, true);

    // Self role modal locks role select & save button
    [...rows[0].querySelectorAll('button')].find(b => b.textContent.trim() === 'Đổi vai trò').click();
    const roleModal = a.w.document.querySelector('[aria-labelledby="uc04-role-modal-title"]');
    assert.equal(roleModal.classList.contains('hidden'), false);
    assert.equal(roleModal.querySelector('select').disabled, true);
    assert.equal(roleModal.querySelector('[type=submit]').disabled, true);
    a.w.document.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(roleModal.classList.contains('hidden'), true);

    // 2. Role modal on U1 -> 409 conflict retains selection & does not auto-retry
    const u1RoleBtn = [...rows[1].querySelectorAll('button')].find(b => b.textContent.trim() === 'Đổi vai trò');
    u1RoleBtn.click();
    roleModal.querySelector('select').value = 'STAFF';
    force409 = true;
    const patchBefore = a.calls.filter(c => c.method === 'PATCH').length;
    a.submit(roleModal.querySelector('form'));
    await until(() => !roleModal.querySelector('[role="alert"]').classList.contains('hidden'));
    assert.equal(a.calls.filter(c => c.method === 'PATCH').length, patchBefore + 1);
    assert.equal(roleModal.classList.contains('hidden'), false);
    assert.equal(roleModal.querySelector('select').value, 'STAFF');
    assert.match(roleModal.querySelector('[role="alert"]').textContent, /vui lòng tải lại/);

    // 3. Retry submit succeeds, displays partial audit warning, and if reload fails distinguishes outcomes
    failReloadOnce = true;
    a.submit(roleModal.querySelector('form'));
    await until(() => roleModal.classList.contains('hidden') && [...a.w.document.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden')));
    const statusBar = a.w.document.querySelector('#b-content [role="status"]');
    assert.match(statusBar.textContent, /chưa ghi đủ nhật ký Cassandra/);
    assert.match(statusBar.textContent, /chưa tải lại được danh sách/);

    // Retry reload recovers
    a.clickText('Thử lại');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 2);

    // 4. Filter + keyword sends exact query params and ignores stale responses
    const roleFilter = a.w.document.getElementById('uc04-role-filter');
    slowFirstGet = true;
    a.w.document.getElementById('uc04-search').value = '  An  ';
    roleFilter.value = 'STAFF';
    roleFilter.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 1 && a.calls.some(c => c.path === '/api/v1/admin/users' && c.query.get('role') === 'STAFF' && c.query.get('keyword') === 'An'));
    const filterCall = a.calls.find(c => c.path === '/api/v1/admin/users' && c.query.get('role') === 'STAFF');
    assert.equal(filterCall.query.get('page'), '0');
    assert.equal(filterCall.query.get('size'), '20');
    assert.equal(filterCall.query.has('status'), false);

    // 5. Lock confirmation sends only { status: 'LOCKED' }
    a.clickText('Khóa');
    const statusModal = a.w.document.querySelector('[aria-labelledby="uc04-status-modal-title"]');
    assert.equal(statusModal.classList.contains('hidden'), false);
    [...statusModal.querySelectorAll('button')].find(b => b.textContent.includes('Xác nhận')).click();
    await until(() => a.calls.some(c => c.path.endsWith('/status') && c.method === 'PATCH'));
    assert.equal(usersDb[1].status, 'LOCKED');

    // 6. 403 wipes previous rows so stale data is not left visible
    force403 = true;
    a.clickText('Tải lại');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 0 && [...a.w.document.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden')));
    assert.match([...a.w.document.querySelectorAll('#b-content [role="alert"]')].find(n => !n.classList.contains('hidden')).textContent, /Không có quyền/);
  } finally { a.dom.window.close(); }
});

test('UC04 admin users adjusts page back when current page becomes empty after PATCH and wipes on 401', async () => {
  let activeFilterCount = 2;
  let expireNow = false;
  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/admin/users' && (options.method || 'GET') === 'GET') {
      if (expireNow) return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Expired' }) };
      const p = Number(url.searchParams.get('page') || 0);
      if (p === 1 && activeFilterCount <= 1) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [], page: 1, size: 20, totalElements: 1, totalPages: 1 } }) };
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          success: true,
          data: {
            items: [{ id: `U_P${p}`, fullName: `User Page ${p}`, email: `p${p}@test.local`, role: 'CUSTOMER', status: 'ACTIVE' }],
            page: p, size: 20, totalElements: activeFilterCount === 2 ? 21 : 1, totalPages: activeFilterCount === 2 ? 2 : 1
          }
        })
      };
    }
    if (url.pathname.endsWith('/status') && options.method === 'PATCH') {
      activeFilterCount = 1;
      return { ok: true, status: 200, json: async () => ({ success: true, data: { id: 'U_P1', role: 'CUSTOMER', status: 'LOCKED' }, message: 'Đã cập nhật tài khoản và vô hiệu hóa các phiên cũ' }) };
    }
  });
  try {
    await a.clickTab('users');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 1);
    a.clickText('Trang sau');
    await until(() => a.w.document.querySelector('#b-content tbody tr')?.textContent.includes('U_P1'));

    // Lock U_P1 on page 1 -> page 1 returns empty while totalElements=1 -> steps back to page 0
    a.clickText('Khóa');
    const statusModal = a.w.document.querySelector('[aria-labelledby="uc04-status-modal-title"]');
    [...statusModal.querySelectorAll('button')].find(b => b.textContent.includes('Xác nhận')).click();
    await until(() => a.w.document.querySelector('#b-content tbody tr')?.textContent.includes('U_P0'));

    // 401 wipes private workspace
    expireNow = true;
    a.clickText('Tải lại');
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(a.w.document.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
test('editing price preserves precise effective instants and immutable scope', async () => {
  const fac = { id: 'FAC01', name: 'Cơ sở 1', status: 'ACTIVE', hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['SPORT1'], ownerId: 'OWNER_1' };
  const row = { id: 'R1', facilityId: 'FAC01', sportCode: 'SPORT1', courtId: null, dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', priceVnd: 123000, validFrom: '2026-11-26T08:12:34.567Z', validTo: null };
  const a = await app('OWNER', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [{ code: 'SPORT1', name: 'Môn 1' }] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [fac], page: 0, size: 100, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: fac }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [], page: 0, size: 100, totalElements: 0, totalPages: 0 } }) };
    }
    if (options.method === 'GET' && url.pathname.includes('/price-rules')) {
      return { ok: true, status: 200, json: async () => ({ success: true, data: url.pathname.endsWith('/R1') ? row : { items: [row], totalElements: 1, totalPages: 1 } }) };
    }
  });
  try {
    await a.clickTab('prices');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc07-facility-select option').length === 2);
    const facSel = doc.getElementById('uc07-facility-select');
    facSel.value = 'FAC01';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 1);
    doc.querySelector('#b-content tbody tr button').click();
    const modal = doc.querySelector('[aria-labelledby="uc07-modal-title"]');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    const form = modal.querySelector('form');
    assert.equal(form.elements.sportCode.disabled, true);
    assert.equal(form.elements.courtId.disabled, true);
    assert.equal(doc.getElementById('uc07-f-scope-general').disabled, true);
    form.elements.priceVnd.value = '124000';
    a.submit(form);
    await until(() => a.calls.some(call => call.method === 'PUT' && call.path.includes('/price-rules/R1')));
    const saved = a.calls.find(call => call.method === 'PUT' && call.path.includes('/price-rules/R1'));
    assert.equal(saved.body.validFrom, row.validFrom);
    assert.equal(saved.body.validTo, null);
    assert.equal(saved.body.courtId, null);
    assert.equal(saved.body.sportCode, 'SPORT1');
    assert.strictEqual(saved.body.priceVnd, 124000);
    assert.equal('id' in saved.body, false);
    assert.equal('facilityId' in saved.body, false);
    assert.equal('catalogVersion' in saved.body, false);
  } finally { a.dom.window.close(); }
});
test('UC05 OWNER facilities flow handles detail fetch, legacy nulls, validation, 409 conflicts and partial warnings', async () => {
  const activeSports = [
    { code: 'PICKLEBALL', name: 'Pickleball', type: 'SPORT', status: 'ACTIVE' },
    { code: 'BADMINTON', name: 'Cầu lông', type: 'SPORT', status: 'ACTIVE' }
  ];
  const summaryRow = {
    id: 'FAC01',
    name: 'Sân tóm tắt',
    address: { street: '140 Lê Trọng Tấn', district: 'Tân Phú', city: 'TP.HCM' },
    longitude: null,
    latitude: null,
    hours: { open: '06:00', close: '22:00', slotMinutes: 60 },
    sports: ['PICKLEBALL', 'OLD_SPORT'],
    status: 'ACTIVE',
    ownerId: 'OWNER_1'
  };
  const freshDetail = {
    ...summaryRow,
    name: 'Sân mới nhất',
    ownerId: null
  };
  let detailCalls = 0;
  let putAttempt = 0;
  let reloadFails = false;
  let postCount = 0;
  const a = await app('OWNER', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: activeSports }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01' && options.method === 'GET') {
      detailCalls++;
      return { ok: true, status: 200, json: async () => ({ success: true, data: freshDetail }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      if (reloadFails) {
        return { ok: false, status: 503, json: async () => ({ success: false, code: 'FACILITY_DIRECTORY_UNAVAILABLE', message: 'Cổng tra cứu tạm gián đoạn' }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [summaryRow], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01' && options.method === 'PUT') {
      putAttempt++;
      if (putAttempt === 1) {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'FACILITY_HAS_ACTIVE_COURTS', message: 'Không thể bỏ môn còn sân đang hoạt động' }) };
      }
      if (putAttempt === 2) {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'FACILITY_CHANGED', message: 'Cơ sở đã được thay đổi ở phiên khác' }) };
      }
      reloadFails = true;
      return { ok: true, status: 200, json: async () => ({ success: true, data: freshDetail, message: 'Đã lưu cơ sở; chưa xóa được cache Redis' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'POST') {
      postCount++;
      return { ok: true, status: 201, json: async () => ({ success: true, data: { ...summaryRow, id: 'FAC_NEW' }, message: 'Đã lưu cơ sở' }) };
    }
  });
  try {
    await a.clickTab('facilities');
    await until(() => a.w.document.querySelectorAll('#b-content tbody tr').length === 1);
    const rowText = a.w.document.querySelector('#b-content tbody tr').textContent;
    assert.ok(rowText.includes('Pickleball'));
    assert.ok(rowText.includes('OLD_SPORT'));
    assert.ok(rowText.includes('Đang hoạt động'));
    assert.ok(a.w.document.getElementById('b-content').textContent.includes('Phạm vi: Cơ sở của bạn'));

    const editBtn = a.w.document.querySelector('#b-content tbody tr button');
    editBtn.click();
    await until(() => {
      const m = a.w.document.querySelector('[aria-labelledby="uc05-modal-title"]');
      const f = m?.querySelector('form');
      return m && !m.classList.contains('hidden') && f && !f.classList.contains('hidden');
    });
    assert.equal(detailCalls, 1);
    const doc = a.w.document;
    const modal = doc.querySelector('[aria-labelledby="uc05-modal-title"]');
    const form = modal.querySelector('form');
    assert.equal(doc.getElementById('uc05-f-name').value, 'Sân mới nhất');
    assert.equal(doc.getElementById('uc05-f-lng').value, '');
    assert.equal(doc.getElementById('uc05-f-lat').value, '');
    assert.equal(doc.getElementById('uc05-f-owner').readOnly, true);
    const oldSportCb = form.querySelector('input[name="sports"][value="OLD_SPORT"]');
    assert.equal(oldSportCb.checked, true);
    assert.ok(oldSportCb.closest('label').textContent.includes('Đã ngừng áp dụng'));

    // Missing coordinates must fail validation cleanly without coercing empty to 0
    a.submit(form);
    const visibleAlert = () => [...doc.querySelectorAll('#b-content [role="alert"]')].find(n => !n.classList.contains('hidden'));
    assert.ok(visibleAlert()?.textContent.includes('Kinh độ và vĩ độ không được để trống'));

    // Invalid same-day hours
    doc.getElementById('uc05-f-lng').value = '106.6286';
    doc.getElementById('uc05-f-lat').value = '10.8069';
    doc.getElementById('uc05-f-open').value = '22:00';
    doc.getElementById('uc05-f-close').value = '06:00';
    a.submit(form);
    assert.ok(visibleAlert()?.textContent.includes('Giờ mở cửa phải trước giờ đóng cửa'));

    // Escape opens dirty-form confirmation without discarding entered edits
    doc.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const discardModal = doc.querySelector('[aria-labelledby="uc05-discard-title"]');
    assert.equal(discardModal.classList.contains('hidden'), false);
    a.clickText('Giữ lại sửa tiếp');
    assert.equal(discardModal.classList.contains('hidden'), true);
    assert.equal(doc.getElementById('uc05-f-lng').value, '106.6286');

    // Fix hours and trigger 409 FACILITY_HAS_ACTIVE_COURTS -> form values preserved
    doc.getElementById('uc05-f-open').value = '06:00';
    doc.getElementById('uc05-f-close').value = '23:00';
    oldSportCb.checked = false;
    a.submit(form);
    await until(() => putAttempt === 1 && visibleAlert()?.textContent.includes('Không thể bỏ môn còn sân đang hoạt động'));
    assert.equal(modal.classList.contains('hidden'), false);
    assert.equal(doc.getElementById('uc05-f-lng').value, '106.6286');

    const putCall1 = a.calls.find(c => c.method === 'PUT');
    assert.equal('id' in putCall1.body, false);
    assert.equal('catalogVersion' in putCall1.body, false);
    assert.equal('ownerId' in putCall1.body, false);
    assert.equal(putCall1.body.hours.slotMinutes, 60);

    // Trigger 409 FACILITY_CHANGED -> shows conflict reload button without auto-retry
    a.submit(form);
    await until(() => putAttempt === 2 && ![...doc.querySelectorAll('#b-content button')].find(b => b.textContent.trim() === 'Tải lại chi tiết cơ sở')?.classList.contains('hidden'));
    assert.equal(putAttempt, 2);

    // Reload detail then save with partial Redis warning + subsequent reload 503
    a.clickText('Tải lại chi tiết cơ sở');
    await until(() => detailCalls === 2 && doc.getElementById('uc05-f-lng').value === '');
    doc.getElementById('uc05-f-lng').value = '106.6286';
    doc.getElementById('uc05-f-lat').value = '10.8069';
    a.submit(form);
    await until(() => putAttempt === 3 && modal.classList.contains('hidden'));
    const statusText = doc.querySelector('#b-content [role="status"]').textContent;
    assert.ok(statusText.includes('Đã lưu cơ sở; chưa xóa được cache Redis'));
    assert.ok(statusText.includes('chưa tải lại được danh sách mới nhất'));

    // Recover list reload and verify OWNER POST omits ownerId
    reloadFails = false;
    a.clickText('Thử lại');
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 1);
    a.clickText('Thêm cơ sở');
    await until(() => !modal.classList.contains('hidden'));
    assert.equal(doc.getElementById('uc05-f-owner').closest('.hidden') !== null, true);
    doc.getElementById('uc05-f-name').value = 'Cơ sở mới';
    doc.getElementById('uc05-f-street').value = '10 Tân Kỳ';
    doc.getElementById('uc05-f-district').value = 'Tân Phú';
    doc.getElementById('uc05-f-city').value = 'TP.HCM';
    doc.getElementById('uc05-f-lng').value = '106.62';
    doc.getElementById('uc05-f-lat').value = '10.80';
    form.querySelector('input[name="sports"][value="PICKLEBALL"]').checked = true;
    a.submit(form);
    await until(() => postCount === 1);
    const postCall = a.calls.find(c => c.method === 'POST');
    assert.equal('ownerId' in postCall.body, false);
  } finally { a.dom.window.close(); }
});
test('UC05 ADMIN facilities flow enforces ownerId rules, filter/pagination params, stale-response guard and 403/401', async () => {
  let resolveSlowList;
  const slowListPromise = new Promise(r => { resolveSlowList = r; });
  let listMode = 'normal';
  const rows = [
    { id: 'FAC02', name: 'Sân Admin 2', address: { street: '2 Lê Lợi', district: 'Q1', city: 'TP.HCM' }, longitude: 106.7, latitude: 10.77, hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['PICKLEBALL'], status: 'INACTIVE', ownerId: 'OWNER_88' }
  ];
  let postCount = 0;
  let putCount = 0;
  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [{ code: 'PICKLEBALL', name: 'Pickleball', type: 'SPORT', status: 'ACTIVE' }] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC02' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: rows[0] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      if (listMode === '403') {
        return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Tài khoản không còn quyền quản lý cơ sở' }) };
      }
      if (listMode === '401') {
        return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Hết phiên' }) };
      }
      if (url.searchParams.get('keyword') === 'Chậm') {
        return slowListPromise;
      }
      const list = url.searchParams.get('keyword') === 'Nhanh'
        ? [{ ...rows[0], id: 'FAC_FAST', name: 'Sân phản hồi nhanh' }]
        : rows;
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: list, page: 0, size: 20, totalElements: list.length, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'POST') {
      postCount++;
      return { ok: true, status: 201, json: async () => ({ success: true, data: { ...rows[0], id: 'FAC03' }, message: 'Đã lưu cơ sở' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC02' && options.method === 'PUT') {
      putCount++;
      return { ok: true, status: 200, json: async () => ({ success: true, data: rows[0], message: 'Đã lưu cơ sở' }) };
    }
  });
  try {
    await a.clickTab('facilities');
    await until(() => a.w.document.querySelector('#b-content tbody tr')?.textContent.includes('OWNER_88'));
    const doc = a.w.document;
    assert.ok(doc.getElementById('b-content').textContent.includes('Phạm vi: Toàn hệ thống'));

    // ADMIN POST requires ownerId
    a.clickText('Thêm cơ sở');
    await until(() => !doc.querySelector('[aria-labelledby="uc05-modal-title"]').classList.contains('hidden'));
    const modal = doc.querySelector('[aria-labelledby="uc05-modal-title"]');
    const form = modal.querySelector('form');
    const ownerInp = doc.getElementById('uc05-f-owner');
    assert.equal(ownerInp.readOnly, false);
    doc.getElementById('uc05-f-name').value = 'Sân Admin 3';
    a.submit(form);
    assert.ok([...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('nhập mã tài khoản Chủ cơ sở')));

    ownerInp.value = 'OWNER_88';
    doc.getElementById('uc05-f-street').value = '99 Nguyễn Huệ';
    doc.getElementById('uc05-f-district').value = 'Q1';
    doc.getElementById('uc05-f-city').value = 'TP.HCM';
    doc.getElementById('uc05-f-lng').value = '106.70';
    doc.getElementById('uc05-f-lat').value = '10.77';
    form.querySelector('input[name="sports"][value="PICKLEBALL"]').checked = true;
    a.submit(form);
    await until(() => postCount === 1 && modal.classList.contains('hidden'));
    assert.equal(a.calls.find(c => c.method === 'POST').body.ownerId, 'OWNER_88');

    // ADMIN PUT keeps ownerId readonly and omits ownerId on update
    doc.querySelector('#b-content tbody tr button').click();
    await until(() => !modal.classList.contains('hidden') && !form.classList.contains('hidden'));
    assert.equal(ownerInp.readOnly, true);
    doc.getElementById('uc05-f-name').value = 'Sân Admin 2 sửa';
    a.submit(form);
    await until(() => putCount === 1 && modal.classList.contains('hidden'));
    assert.equal('ownerId' in a.calls.find(c => c.method === 'PUT').body, false);

    // Filter + stale-response guard
    const searchInp = doc.getElementById('uc05-search');
    const statusSel = doc.getElementById('uc05-status-filter');
    searchInp.value = 'Chậm';
    statusSel.value = 'INACTIVE';
    a.submit(searchInp.closest('form'));
    searchInp.value = 'Nhanh';
    statusSel.value = 'ACTIVE';
    a.submit(searchInp.closest('form'));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('FAC_FAST'));

    // Late arrival of the slow query must NOT overwrite newer fast rows
    resolveSlowList({ ok: true, status: 200, json: async () => ({ success: true, data: { items: [{ ...rows[0], id: 'FAC_STALE', name: 'Dữ liệu cũ' }], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('FAC_STALE'), false);
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('FAC_FAST'), true);

    const fastReq = [...a.calls].reverse().find(c => c.path === '/api/v1/owner/facilities' && c.query.get('keyword') === 'Nhanh');
    assert.equal(fastReq.query.get('status'), 'ACTIVE');
    assert.equal(fastReq.query.get('page'), '0');
    assert.equal(fastReq.query.get('size'), '20');

    // Verify status filter omitted when empty ("Tất cả trạng thái")
    searchInp.value = '';
    statusSel.value = '';
    a.submit(searchInp.closest('form'));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('FAC02'));
    const allReq = [...a.calls].reverse().find(c => c.path === '/api/v1/owner/facilities');
    assert.equal(allReq.query.has('status'), false);
    assert.equal(allReq.query.has('keyword'), false);

    // 403 wipes previous rows
    listMode = '403';
    a.clickText('Tải lại');
    await until(() => [...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Không có quyền quản lý cơ sở')));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);

    // Switching back while session is 401 wipes token and private workspace
    await a.clickTab('categories');
    listMode = '401';
    a.w.document.querySelector('[data-tab="facilities"]').click();
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
test('UC06 courts paginates facilities, guards no-facility state, fetches fresh detail, preserves floor/surface/extended attrs and handles 409/categories retry', async () => {
  let categoryFail = true;
  let putAttempt = 0;
  let reloadFails = false;
  let createAttempt = 0;
  let facilityCalls = 0;
  const facPage0 = { id: 'FAC01', name: 'Cơ sở 1', status: 'ACTIVE', sports: ['BADMINTON', 'FOOTBALL5'], ownerId: 'OWNER_1' };
  const facPage1 = { id: 'FAC02', name: 'Cơ sở 2 Ngừng', status: 'INACTIVE', sports: ['FOOTBALL5'], ownerId: 'OWNER_1' };
  const listCourtFloor = {
    id: 'C_FLOOR', facilityId: 'FAC01', sportCode: 'BADMINTON', name: '<img src=x onerror=alert(1)> Sân tóm tắt',
    status: 'ACTIVE', maxPlayers: 4, attributes: { floor: 'OLD_FLOOR', airConditioned: true, size: '6x13' }, amenities: ['WC', 'OLD_AMEN']
  };
  const freshCourtFloor = { ...listCourtFloor, name: 'Sân cầu lông mới nhất' };
  const maintCourt = {
    id: 'C_MAINT', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân đang bảo trì',
    status: 'MAINTENANCE', maxPlayers: 10, attributes: { surface: 'CO_NHAN_TAO' }, amenities: []
  };
  const bothCourt = {
    id: 'C_BOTH', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân cả hai khóa',
    status: 'ACTIVE', maxPlayers: null, attributes: { surface: 'CO_NHAN_TAO', floor: 'CO_NHAN_TAO' }, amenities: ['WC']
  };
  const a = await app('OWNER', (url, options) => {
    if (url.pathname === '/api/v1/categories') {
      if (categoryFail) {
        return { ok: false, status: 503, json: async () => ({ success: false, message: 'Danh mục tạm gián đoạn' }) };
      }
      const t = url.searchParams.get('type');
      const map = {
        SPORT: [{ code: 'BADMINTON', name: 'Cầu lông', meta: { defaultMaxPlayers: 4 } }, { code: 'FOOTBALL5', name: 'Bóng đá 5 người', meta: { defaultMaxPlayers: 10 } }],
        SURFACE: [{ code: 'THAM_PVC', name: 'Thảm PVC' }, { code: 'CO_NHAN_TAO', name: 'Cỏ nhân tạo' }],
        AMENITY: [{ code: 'WC', name: 'Nhà vệ sinh' }, { code: 'PARKING', name: 'Bãi giữ xe' }]
      };
      return { ok: true, status: 200, json: async () => ({ success: true, data: map[t] || [] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      facilityCalls++;
      const p = Number(url.searchParams.get('page') || '0');
      const items = p === 0 ? [facPage0] : [facPage1];
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items, page: p, size: 100, totalElements: 2, totalPages: 2 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: facPage0 }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC02' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: facPage1 }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts' && options.method === 'GET') {
      if (reloadFails) {
        return { ok: false, status: 503, json: async () => ({ success: false, message: 'Lỗi tải lại sân' }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [listCourtFloor, maintCourt, bothCourt], page: 0, size: 20, totalElements: 3, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts/C_FLOOR' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: freshCourtFloor }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts/C_MAINT' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: maintCourt }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts/C_BOTH' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: bothCourt }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts/C_FLOOR' && options.method === 'PUT') {
      putAttempt++;
      if (putAttempt === 1) {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'COURT_CHANGED', message: 'Sân vừa được thay đổi; vui lòng tải lại' }) };
      }
      reloadFails = true;
      return { ok: true, status: 200, json: async () => ({ success: true, data: freshCourtFloor, message: 'Đã lưu sân; chưa xóa được cache Redis' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts' && options.method === 'POST') {
      createAttempt++;
      return { ok: true, status: 200, json: async () => ({ success: true, data: { id: 'COURT_NEW', facilityId: 'FAC01', sportCode: 'BADMINTON', name: 'Sân mới', status: 'ACTIVE', maxPlayers: 4, attributes: { surface: 'THAM_PVC' }, amenities: [] }, message: 'Đã lưu sân' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts/C_BOTH' && options.method === 'PUT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: bothCourt, message: 'Đã lưu sân' }) };
    }
  });
  try {
    await a.clickTab('courts');
    const doc = a.w.document;
    // Wait until paginated facility selector loaded BOTH page 0 and page 1 facilities, while /courts was NEVER called
    await until(() => doc.querySelectorAll('#uc06-facility-select option').length === 3);
    assert.equal(a.calls.some(c => c.path.includes('/courts')), false);
    assert.ok(facilityCalls >= 2);
    assert.ok(doc.getElementById('b-content').textContent.includes('Chọn cơ sở trước khi quản lý sân'));
    assert.ok([...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Danh mục tạm gián đoạn')));

    // Retry loading categories successfully
    categoryFail = false;
    a.clickText('Tải lại danh mục');
    await until(() => ![...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Danh mục tạm gián đoạn')));

    // Select FAC01 -> renders courts safely without raw HTML/XSS
    const facSel = doc.getElementById('uc06-facility-select');
    facSel.value = 'FAC01';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 3);
    assert.equal(doc.querySelector('#b-content img'), null);

    // Maintenance court opens readonly and cannot submit
    const rows = doc.querySelectorAll('#b-content tbody tr');
    assert.equal(rows[1].querySelector('button').textContent.trim(), 'Xem chi tiết');
    rows[1].querySelector('button').click();
    const modal = doc.querySelector('[aria-labelledby="uc06-modal-title"]');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    assert.equal(doc.getElementById('uc06-f-name').disabled, true);
    assert.equal(modal.querySelector('button[type="submit"]').classList.contains('hidden'), true);
    assert.ok(modal.textContent.includes('Bảo trì sân'));
    a.clickText('Đóng');

    // Open C_FLOOR -> reads fresh detail, shows floor hint, warns on discontinued floor/amenity without deleting
    rows[0].querySelector('button').click();
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    assert.equal(doc.getElementById('uc06-f-name').value, 'Sân cầu lông mới nhất');
    assert.equal(doc.getElementById('uc06-f-sport').disabled, true);
    assert.equal(doc.getElementById('uc06-f-surface').value, 'OLD_FLOOR');
    assert.ok(modal.textContent.includes('Thuộc tính mở rộng được giữ nguyên khi cập nhật: Có điều hòa · Kích thước: 6x13'));
    assert.equal(modal.querySelector('input[name="amenities"][value="OLD_AMEN"]').checked, true);

    // Dirty check on Escape preserves edited input when keeping
    doc.getElementById('uc06-f-name').value = 'Sân cầu lông sửa';
    doc.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const discardDlg = doc.querySelector('[aria-labelledby="uc06-discard-title"]');
    assert.equal(discardDlg.classList.contains('hidden'), false);
    a.clickText('Giữ lại sửa tiếp');
    assert.equal(doc.getElementById('uc06-f-name').value, 'Sân cầu lông sửa');

    // Selecting active surface & removing discontinued OLD_AMEN -> 409 COURT_CHANGED retains form & does not auto-retry
    doc.getElementById('uc06-f-surface').value = 'THAM_PVC';
    modal.querySelector('input[name="amenities"][value="OLD_AMEN"]').checked = false;
    doc.getElementById('uc06-f-max').value = '4';
    a.submit(modal.querySelector('form'));
    await until(() => putAttempt === 1 && ![...doc.querySelectorAll('#b-content button')].find(b => b.textContent.trim() === 'Tải lại thông tin mới nhất')?.classList.contains('hidden'));
    assert.equal(putAttempt, 1);
    assert.equal(doc.getElementById('uc06-f-name').value, 'Sân cầu lông sửa');

    const put1 = a.calls.find(c => c.method === 'PUT' && c.path.endsWith('/C_FLOOR'));
    assert.equal('id' in put1.body, false);
    assert.equal('facilityId' in put1.body, false);
    assert.equal('ownerId' in put1.body, false);
    assert.equal('catalogVersion' in put1.body, false);
    assert.strictEqual(put1.body.maxPlayers, 4);
    assert.equal(put1.body.attributes.floor, 'THAM_PVC');
    assert.equal('surface' in put1.body.attributes, false);
    assert.equal(put1.body.attributes.airConditioned, true);
    assert.equal(put1.body.attributes.size, '6x13');
    // Missing boolean flags MUST NOT be turned into false on save
    assert.equal('indoor' in put1.body.attributes, false);
    assert.equal('covered' in put1.body.attributes, false);
    assert.equal('lighting' in put1.body.attributes, false);

    // Second save succeeds with Redis warning + list reload 503 distinguished cleanly
    a.submit(modal.querySelector('form'));
    await until(() => putAttempt === 2 && modal.classList.contains('hidden'));
    const statusBanner = [...doc.querySelectorAll('#b-content [role="status"]')].find(n => !n.classList.contains('hidden'))?.textContent || '';
    assert.ok(statusBanner.includes('Đã lưu sân; chưa xóa được cache Redis'));
    assert.ok(statusBanner.includes('chưa tải lại được danh sách sân mới nhất'));

    // Recover list reload & verify C_BOTH keeps both surface and floor consistent and maxPlayers missing is empty (no dummy)
    reloadFails = false;
    a.clickText('Thử lại');
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 3);
    doc.querySelectorAll('#b-content tbody tr')[2].querySelector('button').click();
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    assert.equal(doc.getElementById('uc06-f-max').value, '');
    doc.getElementById('uc06-f-max').value = '10';
    a.submit(modal.querySelector('form'));
    await until(() => modal.classList.contains('hidden'));
    const putBoth = a.calls.find(c => c.method === 'PUT' && c.path.endsWith('/C_BOTH'));
    assert.equal(putBoth.body.attributes.surface, 'CO_NHAN_TAO');
    assert.equal(putBoth.body.attributes.floor, 'CO_NHAN_TAO');

    // Create new court sends JSON integer maxPlayers and empty amenities [] and blocks duplicate submits
    a.clickText('Thêm sân');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    doc.getElementById('uc06-f-name').value = 'Sân tạo mới';
    doc.getElementById('uc06-f-sport').value = 'BADMINTON';
    doc.getElementById('uc06-f-max').value = '4';
    doc.getElementById('uc06-f-surface').value = 'THAM_PVC';
    doc.getElementById('uc06-f-indoor').checked = true;
    a.submit(modal.querySelector('form'));
    a.submit(modal.querySelector('form'));
    await until(() => createAttempt === 1 && modal.classList.contains('hidden'));
    assert.equal(createAttempt, 1);
    const postCall = a.calls.find(c => c.method === 'POST' && c.path.endsWith('/courts'));
    assert.strictEqual(postCall.body.maxPlayers, 4);
    assert.deepEqual(postCall.body.amenities, []);
    assert.equal(postCall.body.attributes.indoor, true);
    assert.equal('covered' in postCall.body.attributes, false);
  } finally { a.dom.window.close(); }
});
test('UC06 ADMIN courts handles facility switching, stale-response guard, inactive facility lock, 409 server state switches, 403 and 401', async () => {
  let resolveSlowSwitch;
  const slowSwitchPromise = new Promise(r => { resolveSlowSwitch = r; });
  let mode = 'normal';
  const facA = { id: 'FAC_A', name: 'Cơ sở A', status: 'ACTIVE', sports: ['FOOTBALL5'], ownerId: 'O1' };
  const facB = { id: 'FAC_B', name: 'Cơ sở B', status: 'ACTIVE', sports: ['BADMINTON'], ownerId: 'O2' };
  const facInactive = { id: 'FAC_OFF', name: 'Cơ sở ngừng', status: 'INACTIVE', sports: ['FOOTBALL5'], ownerId: 'O2' };
  const cA = { id: 'CA1', facilityId: 'FAC_A', sportCode: 'FOOTBALL5', name: 'Sân A1', status: 'ACTIVE', maxPlayers: 10, attributes: { surface: 'CO_NHAN_TAO' }, amenities: [] };
  const cB = { id: 'CB1', facilityId: 'FAC_B', sportCode: 'BADMINTON', name: 'Sân B1', status: 'ACTIVE', maxPlayers: 4, attributes: { floor: 'THAM_PVC' }, amenities: ['WC'] };
  const cOff = { id: 'COFF1', facilityId: 'FAC_OFF', sportCode: 'FOOTBALL5', name: 'Sân ngừng 1', status: 'ACTIVE', maxPlayers: 10, attributes: { surface: 'CO_NHAN_TAO' }, amenities: [] };
  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/categories') {
      const t = url.searchParams.get('type');
      const data = t === 'SPORT'
        ? [{ code: 'FOOTBALL5', name: 'Bóng đá 5 người' }, { code: 'BADMINTON', name: 'Cầu lông' }]
        : t === 'SURFACE' ? [{ code: 'CO_NHAN_TAO', name: 'Cỏ nhân tạo' }, { code: 'THAM_PVC', name: 'Thảm PVC' }]
          : [{ code: 'WC', name: 'Nhà vệ sinh' }];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [facA, facB, facInactive], page: 0, size: 100, totalElements: 3, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_A') return { ok: true, status: 200, json: async () => ({ success: true, data: facA }) };
    if (url.pathname === '/api/v1/owner/facilities/FAC_B') return { ok: true, status: 200, json: async () => ({ success: true, data: facB }) };
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF') return { ok: true, status: 200, json: async () => ({ success: true, data: facInactive }) };
    if (url.pathname === '/api/v1/owner/facilities/FAC_A/courts' && options.method === 'GET') {
      return slowSwitchPromise;
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/courts' && options.method === 'GET') {
      if (mode === '403') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền cơ sở B' }) };
      if (mode === '401') return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Hết phiên' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [cB], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/courts/CB1' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: cB }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/courts/CB1' && options.method === 'PUT') {
      if (mode === 'maint409') {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'COURT_UNDER_MAINTENANCE', message: 'Sân đang bảo trì qua UC24' }) };
      }
      if (mode === 'facInactive409') {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'FACILITY_INACTIVE', message: 'Cơ sở đã ngừng hoạt động' }) };
      }
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF/courts' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [cOff], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF/courts/COFF1' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: cOff }) };
    }
  });
  try {
    await a.clickTab('courts');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc06-facility-select option').length === 4);

    // Switch rapidly from FAC_A (slow) to FAC_B (fast) -> slow response must NOT overwrite FAC_B
    const facSel = doc.getElementById('uc06-facility-select');
    facSel.value = 'FAC_A';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('CB1'));
    resolveSlowSwitch({ ok: true, status: 200, json: async () => ({ success: true, data: { items: [cA], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('CA1'), false);
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('CB1'), true);

    // Filter with status=MAINTENANCE, then clear filters ("Tất cả") omits query params
    doc.getElementById('uc06-status-filter').value = 'MAINTENANCE';
    doc.getElementById('uc06-status-filter').dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => a.calls.some(c => c.path.endsWith('/FAC_B/courts') && c.query.get('status') === 'MAINTENANCE'));
    doc.getElementById('uc06-status-filter').value = '';
    doc.getElementById('uc06-status-filter').dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => {
      const last = [...a.calls].reverse().find(c => c.path.endsWith('/FAC_B/courts'));
      return last && !last.query.has('status') && !last.query.has('sportCode');
    });

    // Save hitting 409 COURT_UNDER_MAINTENANCE locks modal and hides Save button immediately
    doc.querySelector('#b-content tbody tr button').click();
    const modal = doc.querySelector('[aria-labelledby="uc06-modal-title"]');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    mode = 'maint409';
    a.submit(modal.querySelector('form'));
    await until(() => modal.querySelector('button[type="submit"]').classList.contains('hidden'));
    assert.equal(doc.getElementById('uc06-f-name').disabled, true);
    assert.ok(modal.textContent.includes('Sân đang bảo trì qua UC24'));
    a.clickText('Đóng');

    // Switch to INACTIVE facility -> still displays court list & readonly detail, blocks Add Court button
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('COFF1'));
    assert.equal([...doc.querySelectorAll('#b-content button')].find(b => b.textContent.includes('Thêm sân')).disabled, true);
    assert.equal(doc.querySelector('#b-content tbody tr button').textContent.trim(), 'Xem chi tiết');
    doc.querySelector('#b-content tbody tr button').click();
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    assert.equal(modal.querySelector('button[type="submit"]').classList.contains('hidden'), true);
    a.clickText('Đóng');

    // 403 on facility B wipes previous table rows
    mode = '403';
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => [...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Không có quyền')));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);

    // 401 wipes token and workspace
    await a.clickTab('categories');
    mode = '401';
    a.w.document.querySelector('[data-tab="courts"]').click();
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
test('UC07 OWNER pricing paginates facilities and courts, guards no-facility, enforces VN ISO instants, preserves legacy refs and handles 409 overlap/retry', async () => {
  let auxFail = true;
  let postAttempt = 0;
  let putAttempt = 0;
  let reloadFails = false;
  let facCalls = 0;
  let courtCalls = 0;
  const fac01 = { id: 'FAC01', name: 'Cơ sở 1', status: 'ACTIVE', hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['FOOTBALL5', 'BADMINTON'], ownerId: 'OWNER_1' };
  const fac02 = { id: 'FAC02', name: 'Cơ sở 2 Ngừng', status: 'INACTIVE', hours: { open: '06:00', close: '21:00', slotMinutes: 60 }, sports: ['FOOTBALL5'], ownerId: 'OWNER_1' };
  const cFbActive = { id: 'FB1', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân bóng 1', status: 'ACTIVE' };
  const cFbMaint = { id: 'FB_M', facilityId: 'FAC01', sportCode: 'FOOTBALL5', name: 'Sân bóng bảo trì', status: 'MAINTENANCE' };
  const cBmActive = { id: 'BM1', facilityId: 'FAC01', sportCode: 'BADMINTON', name: 'Sân cầu lông 1', status: 'ACTIVE' };
  const ruleExpired = { id: 'PR_OLD', facilityId: 'FAC01', sportCode: 'OLD_SPORT', courtId: 'OLD_COURT', dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', priceVnd: 150000, validFrom: '2025-01-01T01:02:03.456Z', validTo: '2025-12-31T23:59:59.789Z' };
  const ruleFuture = { id: 'PR_FUT', facilityId: 'FAC01', sportCode: 'FOOTBALL5', courtId: null, dayType: 'HOLIDAY', band: 'PEAK', fromTime: '05:00', toTime: '22:00', priceVnd: 450000, validFrom: '2028-02-01T00:00:00Z', validTo: null };
  const ruleCurrent = { id: 'PR_NOW', facilityId: 'FAC01', sportCode: 'BADMINTON', courtId: null, dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', priceVnd: 80000, validFrom: '2026-01-01T00:00:00Z', validTo: null };

  const a = await app('OWNER', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      if (auxFail) return { ok: false, status: 503, json: async () => ({ success: false, message: 'Danh mục môn tạm gián đoạn' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: [{ code: 'FOOTBALL5', name: 'Bóng đá 5 người' }, { code: 'BADMINTON', name: 'Cầu lông' }] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      facCalls++;
      const p = Number(url.searchParams.get('page') || '0');
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: p === 0 ? [fac01] : [fac02], page: p, size: 100, totalElements: 2, totalPages: 2 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: fac01 }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/courts' && options.method === 'GET') {
      courtCalls++;
      if (auxFail) return { ok: false, status: 503, json: async () => ({ success: false, message: 'Lỗi tải danh sách sân' }) };
      const p = Number(url.searchParams.get('page') || '0');
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: p === 0 ? [cFbActive, cFbMaint] : [cBmActive], page: p, size: 100, totalElements: 3, totalPages: 2 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/price-rules' && options.method === 'GET') {
      if (reloadFails) return { ok: false, status: 503, json: async () => ({ success: false, message: 'Lỗi tải lại bảng giá' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [ruleExpired, ruleFuture, ruleCurrent], page: 0, size: 20, totalElements: 3, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/price-rules/PR_OLD' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: ruleExpired }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/price-rules/PR_OLD' && options.method === 'PUT') {
      putAttempt++;
      reloadFails = true;
      return { ok: true, status: 200, json: async () => ({ success: true, data: ruleExpired, message: 'Đã lưu quy tắc giá; chưa xóa được cache Redis' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC01/price-rules' && options.method === 'POST') {
      postAttempt++;
      if (postAttempt === 1) {
        return { ok: false, status: 409, json: async () => ({ success: false, code: 'PRICE_RULE_OVERLAP', message: 'Giá cùng phạm vi/ngày bị chồng giờ và thời gian hiệu lực' }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: { id: 'PR_NEW', facilityId: 'FAC01', ...JSON.parse(options.body) }, message: 'Đã lưu quy tắc giá' }) };
    }
  });
  try {
    await a.clickTab('prices');
    const doc = a.w.document;
    // Before selecting facility -> paginated facilities fetched, /price-rules NOT called, guidance & retry banner visible
    await until(() => doc.querySelectorAll('#uc07-facility-select option').length === 3);
    assert.ok(facCalls >= 2);
    assert.ok(a.calls.some(c => c.path === '/api/v1/owner/facilities' && c.query.get('page') === '1'));
    assert.equal(a.calls.some(c => c.path.includes('/price-rules')), false);
    assert.ok(doc.getElementById('b-content').textContent.includes('Chọn cơ sở trước khi quản lý bảng giá'));

    // Select FAC01 -> shows expired, future and current labels + auxiliary retry banner
    const facSel = doc.getElementById('uc07-facility-select');
    facSel.value = 'FAC01';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 3);
    const tableTxt = doc.querySelector('#b-content tbody').textContent;
    assert.ok(tableTxt.includes('Đã hết hạn'));
    assert.ok(tableTxt.includes('Sắp có hiệu lực'));
    assert.ok(tableTxt.includes('Đang hiệu lực'));
    assert.ok(tableTxt.includes('Đến khi chỉnh lại'));
    assert.ok(tableTxt.includes('OLD_SPORT'));
    assert.ok(tableTxt.includes('OLD_COURT'));

    // Retry loading categories & paginated courts
    auxFail = false;
    a.clickText('Tải lại môn / sân');
    await until(() => courtCalls >= 2 && doc.querySelectorAll('#uc07-court-filter option').length === 4);

    // Edit legacy rule with discontinued sport & missing court -> preserves milliseconds on BOTH validFrom and validTo!
    doc.querySelectorAll('#b-content tbody tr')[0].querySelector('button').click();
    const modal = doc.querySelector('[aria-labelledby="uc07-modal-title"]');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    const form = modal.querySelector('form');
    doc.getElementById('uc07-f-price').value = '155000';
    // Escape when dirty opens confirm dialog
    doc.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(doc.querySelector('[aria-labelledby="uc07-discard-title"]').classList.contains('hidden'), false);
    a.clickText('Giữ lại sửa tiếp');

    // Submit legacy rule -> preserves exact .456Z & .789Z, courtId OLD_COURT, sportCode OLD_SPORT, shows Redis + reload error
    a.submit(form);
    await until(() => putAttempt === 1 && modal.classList.contains('hidden'));
    const putOld = a.calls.find(c => c.method === 'PUT' && c.path.endsWith('/PR_OLD'));
    assert.equal(putOld.body.validFrom, ruleExpired.validFrom);
    assert.equal(putOld.body.validTo, ruleExpired.validTo);
    assert.equal(putOld.body.sportCode, 'OLD_SPORT');
    assert.equal(putOld.body.courtId, 'OLD_COURT');
    const banner = [...doc.querySelectorAll('#b-content [role="status"]')].find(n => !n.classList.contains('hidden'))?.textContent || '';
    assert.ok(banner.includes('Đã lưu quy tắc giá; chưa xóa được cache Redis'));
    assert.ok(banner.includes('chưa tải lại được bảng giá mới nhất'));

    // Recover list reload, open Create modal, check validation, court filtering by active+sport, and VN timezone conversion
    reloadFails = false;
    a.clickText('Thử lại');
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 3);
    a.clickText('Thêm mức giá');
    await until(() => !modal.classList.contains('hidden') && !form.classList.contains('hidden'));

    // Empty price must NOT become 0
    doc.getElementById('uc07-f-price').value = '';
    a.submit(form);
    assert.ok([...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('1 đến 1.000.000.000')));

    // Choose Court scope for FOOTBALL5 -> ONLY active FB1 appears (not FB_M MAINTENANCE or BM1 BADMINTON)
    doc.getElementById('uc07-f-scope-court').checked = true;
    doc.getElementById('uc07-f-scope-court').dispatchEvent(new a.w.Event('change', { bubbles: true }));
    const courtOpts = [...doc.getElementById('uc07-f-court').options].map(o => o.value);
    assert.deepEqual(courtOpts, ['', 'FB1']);
    doc.getElementById('uc07-f-court').value = 'FB1';

    // Switching sport to BADMINTON clears selected court FB1 and shows BM1
    doc.getElementById('uc07-f-sport').value = 'BADMINTON';
    doc.getElementById('uc07-f-sport').dispatchEvent(new a.w.Event('change', { bubbles: true }));
    assert.equal(doc.getElementById('uc07-f-court').value, '');
    assert.deepEqual([...doc.getElementById('uc07-f-court').options].map(o => o.value), ['', 'BM1']);

    // Create General rule at 2027-01-01T00:00:00 VN time -> 2026-12-31T17:00:00.000Z; hit 409 overlap first (retains inputs) then succeed without duplicate submit
    doc.getElementById('uc07-f-scope-general').checked = true;
    doc.getElementById('uc07-f-scope-general').dispatchEvent(new a.w.Event('change', { bubbles: true }));
    doc.getElementById('uc07-f-from').value = '17:00';
    doc.getElementById('uc07-f-to').value = '22:00';
    doc.getElementById('uc07-f-price').value = '130000';
    doc.getElementById('uc07-f-valid-from').value = '2027-01-01T00:00:00';
    doc.getElementById('uc07-f-valid-to').value = '';
    a.submit(form);
    await until(() => postAttempt === 1 && [...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('chồng giờ')));
    assert.equal(doc.getElementById('uc07-f-price').value, '130000');

    // Submit twice cleanly -> only 1 extra POST fires
    a.submit(form);
    a.submit(form);
    await until(() => postAttempt === 2 && modal.classList.contains('hidden'));
    assert.equal(postAttempt, 2);
    const post2 = a.calls.filter(c => c.method === 'POST' && c.path.endsWith('/price-rules')).pop();
    assert.equal(post2.body.courtId, null);
    assert.strictEqual(post2.body.priceVnd, 130000);
    assert.equal(post2.body.validFrom, '2026-12-31T17:00:00.000Z');
    assert.equal(post2.body.validTo, null);
  } finally { a.dom.window.close(); }
});
test('UC07 ADMIN pricing enforces filter/scope rules, stale-response guard, INACTIVE lock, 409 FACILITY_INACTIVE, 403 and 401', async () => {
  let resolveSlowFacA;
  const slowFacAPromise = new Promise(r => { resolveSlowFacA = r; });
  let mode = 'normal';
  const facA = { id: 'FAC_A', name: 'Cơ sở A', status: 'ACTIVE', hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['FOOTBALL5'] };
  const facB = { id: 'FAC_B', name: 'Cơ sở B', status: 'ACTIVE', hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['BADMINTON'] };
  const facOff = { id: 'FAC_OFF', name: 'Cơ sở ngừng', status: 'INACTIVE', hours: { open: '05:00', close: '22:00', slotMinutes: 60 }, sports: ['FOOTBALL5'] };
  const rA = { id: 'RA1', facilityId: 'FAC_A', sportCode: 'FOOTBALL5', courtId: null, dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', priceVnd: 200000, validFrom: '2026-01-01T00:00:00Z', validTo: null };
  const rB = { id: 'RB1', facilityId: 'FAC_B', sportCode: 'BADMINTON', courtId: 'CB1', dayType: 'WEEKDAY', band: 'PEAK', fromTime: '17:00', toTime: '22:00', priceVnd: 140000, validFrom: '2026-01-01T00:00:00Z', validTo: null };
  const rOff = { id: 'RO1', facilityId: 'FAC_OFF', sportCode: 'FOOTBALL5', courtId: null, dayType: 'WEEKDAY', band: 'OFFPEAK', fromTime: '05:00', toTime: '17:00', priceVnd: 180000, validFrom: '2026-01-01T00:00:00Z', validTo: null };
  const cB1 = { id: 'CB1', facilityId: 'FAC_B', sportCode: 'BADMINTON', name: 'Sân B1', status: 'ACTIVE' };

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [{ code: 'FOOTBALL5', name: 'Bóng đá 5 người' }, { code: 'BADMINTON', name: 'Cầu lông' }] }) };
    }
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [facA, facB, facOff], page: 0, size: 100, totalElements: 3, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_A') return { ok: true, status: 200, json: async () => ({ success: true, data: facA }) };
    if (url.pathname === '/api/v1/owner/facilities/FAC_B') return { ok: true, status: 200, json: async () => ({ success: true, data: facB }) };
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF') return { ok: true, status: 200, json: async () => ({ success: true, data: facOff }) };
    if (url.pathname.endsWith('/courts') && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: url.pathname.includes('FAC_B') ? [cB1] : [], page: 0, size: 100, totalElements: url.pathname.includes('FAC_B') ? 1 : 0, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_A/price-rules' && options.method === 'GET') return slowFacAPromise;
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/price-rules' && options.method === 'GET') {
      if (mode === '403') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền cơ sở B' }) };
      if (mode === '401') return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Hết phiên' }) };
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [rB], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/price-rules/RB1' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: rB }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_B/price-rules/RB1' && options.method === 'PUT') {
      return { ok: false, status: 409, json: async () => ({ success: false, code: 'FACILITY_INACTIVE', message: 'Cơ sở đã ngừng hoạt động' }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF/price-rules' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [rOff], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/owner/facilities/FAC_OFF/price-rules/RO1' && options.method === 'GET') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: rOff }) };
    }
  });
  try {
    await a.clickTab('prices');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc07-facility-select option').length === 4);
    assert.ok(doc.getElementById('b-content').textContent.includes('Phạm vi: Toàn hệ thống'));

    // Rapid facility switch drops slow FAC_A response
    const facSel = doc.getElementById('uc07-facility-select');
    facSel.value = 'FAC_A';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('CB1'));
    resolveSlowFacA({ ok: true, status: 200, json: async () => ({ success: true, data: { items: [rA], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('Bóng đá 5 người'), false);
    assert.equal(doc.querySelector('#b-content tbody tr').textContent.includes('Cầu lông'), true);

    // Filter court CB1 + scope ALL, then switch scope to GENERAL -> courtId disabled and omitted from API call
    const courtFilter = doc.getElementById('uc07-court-filter');
    const scopeFilter = doc.getElementById('uc07-scope-filter');
    courtFilter.value = 'CB1';
    courtFilter.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => a.calls.some(c => c.path.endsWith('/FAC_B/price-rules') && c.query.get('courtId') === 'CB1'));

    scopeFilter.value = 'GENERAL';
    scopeFilter.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => a.calls.some(c => c.path.endsWith('/FAC_B/price-rules') && c.query.get('scope') === 'GENERAL'));
    const genReq = [...a.calls].reverse().find(c => c.path.endsWith('/FAC_B/price-rules') && c.query.get('scope') === 'GENERAL');
    assert.equal(genReq.query.has('courtId'), false);
    assert.equal(courtFilter.disabled, true);
    assert.equal(courtFilter.value, '');

    // Save hitting 409 FACILITY_INACTIVE locks modal and background immediately
    doc.querySelector('#b-content tbody tr button').click();
    const modal = doc.querySelector('[aria-labelledby="uc07-modal-title"]');
    await until(() => !modal.classList.contains('hidden') && !modal.querySelector('form').classList.contains('hidden'));
    a.submit(modal.querySelector('form'));
    await until(() => modal.querySelector('button[type="submit"]').classList.contains('hidden'));
    assert.equal([...doc.querySelectorAll('#b-content button')].find(b => b.textContent.includes('Thêm mức giá')).disabled, true);
    a.clickText('Đóng');

    // INACTIVE facility opens readonly detail & disables Add
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('180.000'));
    assert.equal(doc.querySelector('#b-content tbody tr button').textContent.trim(), 'Xem chi tiết');

    // 403 wipes rows, 401 clears token and workspace
    mode = '403';
    facSel.value = 'FAC_B';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => [...doc.querySelectorAll('#b-content [role="alert"]')].some(n => !n.classList.contains('hidden') && n.textContent.includes('Không có quyền')));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);

    await a.clickTab('categories');
    mode = '401';
    a.w.document.querySelector('[data-tab="prices"]').click();
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});

test('UC23 STAFF bookings stays strictly read-only, avoids owner/public facility APIs, handles filters/paging, VN times, 0 vs null pricing/customer, XSS and 401 wipe', async () => {
  let expire = false;
  let lastDetailId = '';
  const listRowFull = {
    id: 'BK_1',
    code: '<b>BK-261127-01</b>',
    facilityId: 'FAC01',
    courtId: 'CRT-01',
    sportCode: 'BADMINTON',
    userId: 'U_1',
    customerName: '<script>xss()</script>Minh Khoa',
    customerPhone: '0909123456',
    bookingDate: '2026-11-27',
    slotStarts: ['18:00', '19:00'],
    status: 'HELD',
    players: 4,
    source: 'ONLINE',
    startAt: '2026-11-27T11:00:00Z',
    endAt: '2026-11-27T13:00:00Z',
    pricing: { totalVnd: 180000, depositVnd: 90000, paidVnd: 0 }
  };
  const listRowMissing = {
    id: 'BK_2',
    code: 'BK-261126-99',
    facilityId: 'FAC01',
    courtId: 'CRT-02',
    sportCode: 'UNKNOWN_SPORT',
    userId: 'U_MISSING',
    customerName: null,
    customerPhone: null,
    bookingDate: '2026-11-26',
    slotStarts: ['22:00'],
    status: 'COMPLETED',
    players: null,
    source: null,
    startAt: '2026-11-26T15:00:00Z',
    endAt: '2026-11-26T16:00:00Z',
    pricing: null
  };
  const detailFresh = {
    ...listRowFull,
    players: 0,
    pricing: { totalVnd: 0, depositVnd: 0, paidVnd: 0 }
  };

  const a = await app('STAFF', (url, options) => {
    if (url.pathname === '/api/v1/categories' && url.searchParams.get('type') === 'SPORT') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [{ code: 'BADMINTON', name: 'Cầu lông' }] }) };
    }
    if (url.pathname === '/api/v1/staff/bookings' && options.method === 'GET') {
      if (expire) return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Phiên hết hạn' }) };
      const p = Number(url.searchParams.get('page') || '0');
      const kw = url.searchParams.get('keyword') || '';
      const items = kw ? [listRowFull] : [listRowFull, listRowMissing];
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { items, page: p, size: Number(url.searchParams.get('size') || '20'), totalElements: kw ? 1 : 25, totalPages: kw ? 1 : 2 } })
      };
    }
    if (url.pathname === '/api/v1/staff/bookings/BK_1' && options.method === 'GET') {
      lastDetailId = 'BK_1';
      return { ok: true, status: 200, json: async () => ({ success: true, data: detailFresh }) };
    }
    if (url.pathname === '/api/v1/staff/bookings/BK_2' && options.method === 'GET') {
      lastDetailId = 'BK_2';
      return { ok: true, status: 200, json: async () => ({ success: true, data: listRowMissing }) };
    }
  });
  try {
    await a.clickTab('bookings');
    const doc = a.w.document;

    // 1. STAFF before facility input: NEVER calls /owner/facilities, /facilities, or /staff/bookings, and never guesses facility name/status
    assert.equal(a.calls.some(c => c.path.includes('/owner/facilities') || c.path === '/api/v1/facilities' || c.path.includes('/staff/bookings')), false);
    assert.ok(doc.getElementById('uc23-staff-facility-input'));

    // 2. Enter FAC01 -> calls /staff/bookings with facilityId & omits optional filters, renders XSS safely & preserves 0 đ vs missing null
    doc.getElementById('uc23-staff-facility-input').value = 'FAC01';
    a.submit(doc.getElementById('uc23-staff-facility-input').closest('form'));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 2);

    const listReq = a.calls.find(c => c.path === '/api/v1/staff/bookings');
    assert.equal(listReq.query.get('facilityId'), 'FAC01');
    assert.equal(listReq.query.has('day'), false);
    assert.equal(listReq.query.has('status'), false);
    assert.equal(listReq.query.has('keyword'), false);
    assert.equal(listReq.query.get('page'), '0');
    assert.equal(listReq.query.get('size'), '20');

    assert.equal(doc.querySelector('#b-content script'), null);
    assert.equal(doc.querySelector('#b-content b'), null);
    const bodyTxt = doc.querySelector('#b-content tbody').textContent;
    assert.ok(bodyTxt.includes('<script>xss()</script>Minh Khoa'));
    assert.ok(bodyTxt.includes('27/11/2026'));
    assert.ok(bodyTxt.includes('26/11/2026'));
    assert.ok(bodyTxt.includes('Cầu lông'));
    assert.ok(bodyTxt.includes('UNKNOWN_SPORT'));
    assert.ok(bodyTxt.includes('Đã trả: 0 đ'));
    assert.ok(bodyTxt.includes('Chưa có thông tin'));
    assert.equal(bodyTxt.includes('Đã thanh toán đủ'), false);
    assert.equal(bodyTxt.includes('đã bị xóa'), false);

    // 3. Invalid filter day & oversized keyword (>100 chars) blocked cleanly without hitting API
    const bookingsCallsBefore = a.calls.filter(c => c.path === '/api/v1/staff/bookings').length;
    const dayInp = doc.getElementById('uc23-day');
    dayInp.type = 'text';
    dayInp.value = '2026-02-31';
    a.submit(doc.getElementById('uc23-filter-form'));
    assert.equal(a.calls.filter(c => c.path === '/api/v1/staff/bookings').length, bookingsCallsBefore);
    assert.ok(doc.getElementById('uc23-filter-form').textContent.includes('Ngày đặt sân không hợp lệ'));

    dayInp.type = 'date';
    dayInp.value = '';
    doc.getElementById('uc23-keyword').value = 'a'.repeat(101);
    a.submit(doc.getElementById('uc23-filter-form'));
    assert.equal(a.calls.filter(c => c.path === '/api/v1/staff/bookings').length, bookingsCallsBefore);
    assert.ok(doc.getElementById('uc23-filter-form').textContent.includes('tối đa 100 ký tự'));
    doc.getElementById('uc23-keyword').value = '';

    // 4. Paginate to page 1, then filter resets to page 0 keeping FAC01; clearing omits day/status/keyword
    a.clickText('Trang sau');
    await until(() => a.calls.some(c => c.path === '/api/v1/staff/bookings' && c.query.get('page') === '1'));
    doc.getElementById('uc23-day').value = '2026-11-27';
    doc.getElementById('uc23-status').value = 'NO_SHOW';
    doc.getElementById('uc23-keyword').value = 'Minh Khoa';
    a.submit(doc.getElementById('uc23-filter-form'));
    await until(() => !doc.getElementById('uc23-data-region').classList.contains('hidden') && doc.querySelectorAll('#b-content tbody tr').length === 1);
    const filtCall = a.calls.find(c => c.query.get('status') === 'NO_SHOW');
    assert.equal(filtCall.query.get('facilityId'), 'FAC01');
    assert.equal(filtCall.query.get('day'), '2026-11-27');
    assert.equal(filtCall.query.get('keyword'), 'Minh Khoa');

    a.clickText('Xóa bộ lọc');
    await until(() => !doc.getElementById('uc23-data-region').classList.contains('hidden') && doc.querySelectorAll('#b-content tbody tr').length === 2);
    const clearedCall = [...a.calls].reverse().find(c => c.path === '/api/v1/staff/bookings');
    assert.equal(clearedCall.query.has('day'), false);
    assert.equal(clearedCall.query.has('status'), false);
    assert.equal(clearedCall.query.has('keyword'), false);
    assert.equal(clearedCall.query.get('facilityId'), 'FAC01');

    // 5. Detail ALWAYS fetches GET /staff/bookings/{id}?facilityId=FAC01 and renders fresh 0 đ / 0 người / VN time cleanly
    const rowBtns = [...doc.querySelectorAll('#b-content tbody tr button')];
    rowBtns[0].focus();
    rowBtns[0].click();
    const dlg = doc.querySelector('[aria-labelledby="uc23-detail-title"]');
    await until(() => !dlg.classList.contains('hidden') && lastDetailId === 'BK_1' && dlg.textContent.includes('18:00 · 27/11/2026'));
    assert.ok(dlg.textContent.includes('20:00 · 27/11/2026'));
    assert.ok(dlg.textContent.includes('0 người'));
    assert.ok(dlg.textContent.includes('0 đ'));
    assert.equal(a.calls.some(c => c.path === '/api/v1/staff/bookings/BK_1' && c.query.get('facilityId') === 'FAC01'), true);

    // Escape closes modal and restores focus, then check BK_2 missing pricing & customer info
    doc.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(dlg.classList.contains('hidden'), true);
    assert.equal(doc.activeElement, rowBtns[0]);

    rowBtns[1].click();
    await until(() => !dlg.classList.contains('hidden') && lastDetailId === 'BK_2' && dlg.textContent.includes('Chưa có thông tin thanh toán được lưu trên đơn này.'));
    assert.equal(dlg.textContent.includes('0 đ'), false);
    assert.equal(dlg.textContent.includes('Đã thanh toán đủ'), false);
    a.clickText('Đóng');

    // 6. Strictly ZERO mutating HTTP requests throughout UC23
    assert.equal(a.calls.some(c => !['GET'].includes(c.method) && !c.path.endsWith('/login')), false);

    // 7. 401 wipes token and workspace
    expire = true;
    await a.clickTab('bookings');
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});

test('UC23 ADMIN/OWNER/CUSTOMER enforces role blocks, paginated facilities, INACTIVE read, race cancellation, 404 detail isolation and 403 data wipe', async () => {
  let resolveSlowList;
  let resolveSlowDetail;
  const slowListPromise = new Promise(r => { resolveSlowList = r; });
  const slowDetailPromise = new Promise(r => { resolveSlowDetail = r; });
  let facCalls = 0;

  const facA = { id: 'FAC_A', name: 'Cơ sở A', status: 'ACTIVE' };
  const facOff = { id: 'FAC_OFF', name: 'Cơ sở Ngừng', status: 'INACTIVE' };
  const facBan = { id: 'FAC_BAN', name: 'Cơ sở Cấm', status: 'ACTIVE' };

  const bA = { id: 'BA_1', code: 'BK-A-01', facilityId: 'FAC_A', courtId: 'C1', bookingDate: '2026-11-27', slotStarts: ['08:00'], status: 'CONFIRMED', pricing: { totalVnd: 100000, depositVnd: 50000, paidVnd: 50000 } };
  const bOffSlow = { id: 'BO_SLOW', code: 'BK-OFF-1', facilityId: 'FAC_OFF', courtId: 'C2', bookingDate: '2026-10-15', slotStarts: ['19:00'], status: 'COMPLETED', pricing: { totalVnd: 200000, depositVnd: 100000, paidVnd: 200000 } };
  const bOff404 = { id: 'BO_404', code: 'BK-OFF-404', facilityId: 'FAC_OFF', courtId: 'C3', bookingDate: '2026-10-14', slotStarts: ['20:00'], status: 'CANCELED', pricing: null };

  // Check CUSTOMER direct mount blocked cleanly
  const custApp = await app('ADMIN');
  try {
    custApp.w.SB.me = { id: 'C1', role: 'CUSTOMER', fullName: 'Khách' };
    const mountCallsBefore = custApp.calls.length;
    await custApp.w.SBBookings.mount({
      content: custApp.w.document.getElementById('b-content'),
      state: { facility: 'FAC_A', generation: 99, controller: new custApp.w.AbortController() },
      SB: custApp.w.SB
    });
    assert.ok(custApp.w.document.getElementById('b-content').textContent.includes('Không có quyền tra cứu đơn đặt'));
    assert.equal(custApp.calls.length, mountCallsBefore);
  } finally { custApp.dom.window.close(); }

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/owner/facilities' && options.method === 'GET') {
      facCalls++;
      const p = Number(url.searchParams.get('page') || '0');
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: p === 0 ? [facA] : [facOff, facBan], page: p, size: 100, totalElements: 3, totalPages: 2 } }) };
    }
    if (url.pathname === '/api/v1/staff/bookings' && options.method === 'GET') {
      const fid = url.searchParams.get('facilityId');
      if (fid === 'FAC_A') return slowListPromise;
      if (fid === 'FAC_BAN') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Không có quyền truy cập đơn cơ sở cấm' }) };
      if (fid === 'FAC_OFF') return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [bOffSlow, bOff404], page: 0, size: 20, totalElements: 2, totalPages: 1 } }) };
    }
    if (url.pathname === '/api/v1/staff/bookings/BO_SLOW' && options.method === 'GET') return slowDetailPromise;
    if (url.pathname === '/api/v1/staff/bookings/BO_404' && options.method === 'GET') {
      return { ok: false, status: 404, json: async () => ({ success: false, code: 'RESOURCE_NOT_FOUND', message: 'Không tìm thấy đơn trong cơ sở này' }) };
    }
  });
  try {
    await a.clickTab('bookings');
    const doc = a.w.document;
    await until(() => doc.querySelectorAll('#uc23-facility-select option').length === 4);
    assert.ok(facCalls >= 2);
    assert.equal(a.calls.some(c => c.path === '/api/v1/staff/bookings'), false);

    // Rapid switch FAC_A (slow) -> FAC_OFF (INACTIVE, fast): slow FAC_A response dropped
    const facSel = doc.getElementById('uc23-facility-select');
    facSel.value = 'FAC_A';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    facSel.value = 'FAC_OFF';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.querySelector('#b-content tbody tr')?.textContent.includes('BK-OFF-1'));
    assert.ok(doc.getElementById('uc23-inactive-banner').classList.contains('hidden') === false);

    resolveSlowList({ ok: true, status: 200, json: async () => ({ success: true, data: { items: [bA], page: 0, size: 20, totalElements: 1, totalPages: 1 } }) });
    await new Promise(r => setTimeout(r, 25));
    assert.equal(doc.querySelector('#b-content tbody').textContent.includes('BK-A-01'), false);

    // Detail race + 404: open BO_SLOW (slow) then BO_404 (fast 404) -> late BO_SLOW dropped & list preserved!
    const btns = [...doc.querySelectorAll('#b-content tbody tr button')];
    btns[0].click();
    btns[1].click();
    const dlg = doc.querySelector('[aria-labelledby="uc23-detail-title"]');
    await until(() => !dlg.classList.contains('hidden') && dlg.textContent.includes('Không tìm thấy đơn trong cơ sở này'));
    resolveSlowDetail({ ok: true, status: 200, json: async () => ({ success: true, data: bOffSlow }) });
    await new Promise(r => setTimeout(r, 25));
    assert.equal(dlg.textContent.includes('BK-OFF-1'), false);
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 2);
    a.clickText('Quay lại danh sách');
    assert.equal(dlg.classList.contains('hidden'), true);

    // 403 on FAC_BAN wipes previous FAC_OFF rows while allowing recovery
    facSel.value = 'FAC_BAN';
    facSel.dispatchEvent(new a.w.Event('change', { bubbles: true }));
    await until(() => doc.getElementById('uc23-forbidden').classList.contains('hidden') === false);
    assert.ok(doc.getElementById('uc23-forbidden').textContent.includes('Không có quyền truy cập đơn cơ sở cấm'));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);
    assert.equal(a.calls.some(c => c.method !== 'GET'), false);
  } finally { a.dom.window.close(); }
});

test('UC26 audit enforces ADMIN role only, mutual-exclusive filter validation, opaque cursor load-more lock, error preservation, race drop, null role honesty and XSS safety', async () => {
  let resolveMore;
  let morePending = false;
  let modeBehavior = 'normal'; // normal | more-500 | inconsistent | slow-switch
  let resolveSlowSearch;

  const batch1 = [
    {
      eventId: 'E_10',
      occurredAt: '2026-11-27T14:15:00Z',
      userId: 'U_ADM_1',
      role: 'ADMIN',
      type: 'DATA_CHANGE',
      entityType: 'POLICY',
      entityId: 'FAC01',
      detail: 'UPDATE_POLICY version=4 <script>alert(1)</script> facilityId=FAC01',
      ip: '14.161.22.104'
    },
    {
      eventId: 'E_09',
      occurredAt: '2026-11-27T12:00:00Z',
      userId: 'U_STF_1',
      role: 'STAFF',
      type: 'DATA_CHANGE',
      entityType: 'USER',
      entityId: 'KH_01',
      detail: 'STAFF_NOTE_ADDED facilityId=FAC01',
      ip: '113.161.88.12'
    }
  ];
  const batch2 = [
    {
      eventId: 'E_08',
      occurredAt: '2026-11-27T01:00:00Z',
      userId: 'U_OWN_1',
      role: 'OWNER',
      type: 'DATA_CHANGE',
      entityType: 'COURT',
      entityId: 'CRT01',
      detail: 'UPDATE_COURT status=MAINTENANCE',
      ip: null
    }
  ];
  const userBatch = [
    {
      eventId: 'UE_1',
      occurredAt: '2026-11-26T03:30:00Z',
      userId: 'DELETED_USR_01',
      role: null,
      type: 'LOGIN',
      entityType: 'USER',
      entityId: 'DELETED_USR_01',
      detail: 'GOOGLE_LOGIN_SUCCESS',
      ip: '127.0.0.1'
    }
  ];

  // 1. Non-ADMIN (even if localStorage.sb_role tampered to ADMIN) is strictly blocked & makes ZERO /admin/audit calls
  const staffApp = await app('OWNER');
  try {
    staffApp.w.localStorage.setItem('sb_role', 'ADMIN');
    const callsBefore = staffApp.calls.length;
    await staffApp.w.SBAudit.mount({
      content: staffApp.w.document.getElementById('b-content'),
      state: { facility: '', generation: 99, controller: new staffApp.w.AbortController() },
      SB: staffApp.w.SB
    });
    assert.ok(staffApp.w.document.getElementById('b-content').textContent.includes('Không có quyền xem nhật ký hoạt động'));
    assert.equal(staffApp.calls.slice(callsBefore).some(c => c.path.includes('/admin/audit')), false);
  } finally { staffApp.dom.window.close(); }

  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/admin/audit' && options.method === 'GET') {
      const cursor = url.searchParams.get('cursor');
      if (!cursor) {
        if (modeBehavior === 'slow-switch') {
          return new Promise(r => { resolveSlowSearch = r; });
        }
        if (url.searchParams.has('userId')) {
          return { ok: true, status: 200, json: async () => ({ success: true, data: { items: userBatch, size: 20, hasMore: false, nextCursor: null } }) };
        }
        if (modeBehavior === 'inconsistent') {
          return { ok: true, status: 200, json: async () => ({ success: true, data: { items: batch1, size: 20, hasMore: true, nextCursor: null } }) };
        }
        return { ok: true, status: 200, json: async () => ({ success: true, data: { items: batch1, size: 20, hasMore: true, nextCursor: 'CUR_V1_PAGE_2' } }) };
      }
      if (modeBehavior === 'more-500') {
        return { ok: false, status: 503, json: async () => ({ success: false, code: 'AUDIT_SERVICE_UNAVAILABLE', message: 'Chưa đọc thêm được nhật ký; vui lòng thử lại' }) };
      }
      if (morePending) {
        return new Promise(r => { resolveMore = r; });
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: { items: batch2, size: 20, hasMore: false, nextCursor: null } }) };
    }
  });
  try {
    await a.clickTab('audit');
    const doc = a.w.document;

    // 2. Idle before query; invalid day/year blocked locally without hitting BE
    assert.equal(a.calls.some(c => c.path === '/api/v1/admin/audit'), false);
    const dayInp = doc.getElementById('uc26-day');
    dayInp.type = 'text';
    dayInp.value = '0000-02-30';
    a.submit(doc.getElementById('uc26-filter-form'));
    assert.equal(a.calls.some(c => c.path === '/api/v1/admin/audit'), false);
    assert.ok(doc.getElementById('uc26-filter-err').textContent.includes('yyyy-MM-dd'));

    // 3. Valid Day + Type query -> omits userId/month/cursor/page/offset; preserves BE order & detail HTML safely
    dayInp.type = 'date';
    dayInp.value = '2026-11-27';
    doc.getElementById('uc26-type').value = 'DATA_CHANGE';
    a.submit(doc.getElementById('uc26-filter-form'));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 2);

    const firstReq = a.calls.find(c => c.path === '/api/v1/admin/audit');
    assert.equal(firstReq.query.get('day'), '2026-11-27');
    assert.equal(firstReq.query.get('type'), 'DATA_CHANGE');
    assert.equal(firstReq.query.has('userId'), false);
    assert.equal(firstReq.query.has('month'), false);
    assert.equal(firstReq.query.has('cursor'), false);
    assert.equal(firstReq.query.has('page'), false);
    assert.equal(firstReq.query.has('offset'), false);

    assert.equal(doc.querySelector('#b-content script'), null);
    assert.ok(doc.querySelector('#b-content tbody').textContent.includes('<script>alert(1)</script>'));
    assert.ok(doc.querySelector('#b-content tbody').textContent.includes('21:15:00 · 27/11/2026'));
    assert.ok(doc.getElementById('uc26-count-summary').textContent.includes('Đã tải 2 sự kiện'));

    // 4. Open read-only detail modal from loaded record (zero extra API calls) & close via Escape
    const countBeforeModal = a.calls.length;
    const firstViewBtn = doc.querySelector('#b-content tbody tr button');
    firstViewBtn.focus();
    firstViewBtn.click();
    const dlg = doc.querySelector('[aria-labelledby="uc26-detail-title"]');
    assert.equal(dlg.classList.contains('hidden'), false);
    assert.ok(dlg.textContent.includes('UPDATE_POLICY version=4 <script>alert(1)</script> facilityId=FAC01'));
    assert.equal(a.calls.length, countBeforeModal);
    doc.dispatchEvent(new a.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(dlg.classList.contains('hidden'), true);
    assert.equal(doc.activeElement, firstViewBtn);

    // 5. Load More failure preserves 2 existing items + cursor, then retry with double-click lock succeeds & hides button on exhausted
    modeBehavior = 'more-500';
    a.clickText('Tải thêm');
    await until(() => !doc.getElementById('uc26-load-more-error').classList.contains('hidden'));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 2);

    modeBehavior = 'normal';
    morePending = true;
    const retryMoreBtn = doc.getElementById('uc26-retry-more-btn');
    retryMoreBtn.click();
    await until(() => doc.getElementById('uc26-load-more-btn').disabled === true);
    doc.getElementById('uc26-load-more-btn').click(); // locked while loading
    doc.getElementById('uc26-load-more-btn').click();
    assert.equal(a.calls.filter(c => c.path === '/api/v1/admin/audit' && c.query.get('cursor') === 'CUR_V1_PAGE_2').length, 2);
    resolveMore({ ok: true, status: 200, json: async () => ({ success: true, data: { items: batch2, size: 20, hasMore: false, nextCursor: null } }) });
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 3);
    assert.ok(doc.getElementById('uc26-footer-info').textContent.includes('Đã tải 3 sự kiện · Đã tải hết'));
    assert.equal(doc.getElementById('uc26-load-more-btn').classList.contains('hidden'), true);

    // 6. Switch to User + Month mode clears rows, hides day fields, allows missing historical role (null -> "Không có thông tin vai trò lịch sử") without user lookup API
    doc.getElementById('uc26-mode-user-btn').click();
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);
    assert.equal(doc.getElementById('uc26-day-fields').classList.contains('hidden'), true);
    assert.equal(doc.getElementById('uc26-user-fields').classList.contains('hidden'), false);

    doc.getElementById('uc26-user-id').value = 'DELETED_USR_01';
    doc.getElementById('uc26-month').value = '2026-11';
    a.submit(doc.getElementById('uc26-filter-form'));
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 1);
    const userReq = [...a.calls].reverse().find(c => c.path === '/api/v1/admin/audit');
    assert.equal(userReq.query.get('userId'), 'DELETED_USR_01');
    assert.equal(userReq.query.get('month'), '2026-11');
    assert.equal(userReq.query.has('day'), false);
    assert.equal(userReq.query.has('type'), false);
    assert.ok(doc.querySelector('#b-content tbody').textContent.includes('Không có thông tin vai trò lịch sử'));
    assert.equal(doc.querySelector('#b-content tbody').textContent.includes('Quản trị viên'), false);
    assert.equal(a.calls.some(c => c.path.includes('/admin/users')), false);

    // 7. Inconsistent response (hasMore=true, nextCursor=null) raises error instead of looping; zero non-GET calls
    modeBehavior = 'inconsistent';
    doc.getElementById('uc26-mode-day-btn').click();
    a.submit(doc.getElementById('uc26-filter-form'));
    await until(() => !doc.getElementById('uc26-error').classList.contains('hidden'));
    assert.ok(doc.getElementById('uc26-error').textContent.includes('không nhất quán'));
    assert.equal(a.calls.some(c => c.method !== 'GET' && !c.path.endsWith('/login')), false);
  } finally { a.dom.window.close(); }
});

test('UC26 audit handles 503 unavailable cleanly (no fake empty), 400 invalid cursor, 403 wipe and 401 session wipe', async () => {
  let errMode = '503';
  const sampleRow = { eventId: 'E1', occurredAt: '2026-11-27T10:00:00Z', userId: 'U1', role: 'ADMIN', type: 'LOGIN', entityType: 'USER', entityId: 'U1', detail: 'OK', ip: '127.0.0.1' };
  const a = await app('ADMIN', (url, options) => {
    if (url.pathname === '/api/v1/admin/audit' && options.method === 'GET') {
      const hasCursor = url.searchParams.has('cursor');
      if (!hasCursor) {
        if (errMode === '503') return { ok: false, status: 503, json: async () => ({ success: false, code: 'AUDIT_SERVICE_UNAVAILABLE', message: 'Chưa đọc được nhật ký; vui lòng thử lại sau' }) };
        if (errMode === '403') return { ok: false, status: 403, json: async () => ({ success: false, code: 'FORBIDDEN', message: 'Chỉ ADMIN được tra cứu audit' }) };
        if (errMode === '401') return { ok: false, status: 401, json: async () => ({ success: false, code: 'UNAUTHORIZED', message: 'Phiên hết hạn' }) };
        return { ok: true, status: 200, json: async () => ({ success: true, data: { items: [sampleRow], size: 20, hasMore: true, nextCursor: 'CUR_BAD' } }) };
      }
      return { ok: false, status: 400, json: async () => ({ success: false, code: 'INVALID_REQUEST', message: 'cursor không thuộc bộ lọc hiện tại' }) };
    }
  });
  try {
    await a.clickTab('audit');
    const doc = a.w.document;

    // 503 shows service unavailable alert, NEVER fakes empty state
    a.submit(doc.getElementById('uc26-filter-form'));
    await until(() => !doc.getElementById('uc26-error').classList.contains('hidden'));
    assert.ok(doc.getElementById('uc26-error').textContent.includes('tạm thời không khả dụng'));
    assert.equal(doc.getElementById('uc26-empty').classList.contains('hidden'), true);

    // Retry succeeds -> Load More hits 400 invalid cursor -> keeps existing row + shows "Tra cứu lại từ đầu"
    errMode = 'ok-then-400';
    doc.getElementById('uc26-retry-initial-btn').click();
    await until(() => doc.querySelectorAll('#b-content tbody tr').length === 1);
    doc.getElementById('uc26-load-more-btn').click();
    await until(() => !doc.getElementById('uc26-load-more-error').classList.contains('hidden'));
    assert.ok(doc.getElementById('uc26-load-more-error').textContent.includes('cursor không thuộc bộ lọc hiện tại'));
    assert.equal(doc.getElementById('uc26-restart-top-btn').classList.contains('hidden'), false);
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 1);

    // 403 on reload wipes existing table rows cleanly
    errMode = '403';
    doc.getElementById('uc26-reload-btn').click();
    await until(() => !doc.getElementById('uc26-forbidden').classList.contains('hidden'));
    assert.equal(doc.querySelectorAll('#b-content tbody tr').length, 0);

    // 401 wipes token and workspace
    errMode = '401';
    await a.clickTab('audit');
    a.submit(doc.getElementById('uc26-filter-form'));
    await until(() => !a.w.localStorage.getItem('sb_token'));
    assert.equal(doc.getElementById('b-content').textContent, '');
  } finally { a.dom.window.close(); }
});
