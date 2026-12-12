// =========================================================
// DC11 MWMS - 공용 테이블 엔진 (mwms_table.js v1.0.0)
// - 전 모듈 공통: 컬럼 헤더 정렬(↑/↓), 엑셀형 다중 체크 필터(검색 포함),
//   컬럼 경계 드래그 너비 조절(더블클릭 기본 복원 · 브라우저 저장)
// - 공용 다중 시트 엑셀(.xlsx) 다운로드 헬퍼 포함
// =========================================================
(function (global) {
  'use strict';

  const WIDTH_STORAGE_PREFIX = 'DC11_MWMS_TBL_W_V1_';
  const MIN_COL_W = 48;
  const MAX_COL_W = 680;

  const esc = (s) => (global.escHtml
    ? global.escHtml(s)
    : String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));

  const toast = (msg, type) => (global.showToast ? global.showToast(msg, type) : null);

  // tableId -> instance state
  const registry = new Map();
  let activePop = null;   // { tableId, colKey, items: [{val, cnt, checked}] }
  let activeResize = null; // { tableId, colKey, startX, startW, curW, startTableW, colEl, tableEl, handleEl }
  let lastResizeAt = 0;

  function ensureStyles() {
    if (document.getElementById('mwms-table-style')) return;
    const st = document.createElement('style');
    st.id = 'mwms-table-style';
    st.textContent = `
      body.mt-resizing, body.mt-resizing * {
        cursor: col-resize !important;
        user-select: none !important;
      }
      .mt-card {
        background: #FFFFFF;
        border: 1px solid var(--border, #D9E1E8);
        border-radius: 5px;
        overflow: hidden;
      }
      .mt-toolbar {
        padding: 8px 12px;
        border-bottom: 1px solid var(--border-light, #E8EEF3);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        background: #FFFFFF;
        font-size: 12px;
        color: var(--text-sub, #5B6F82);
      }
      .mt-toolbar-left, .mt-toolbar-right {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-wrap: wrap;
      }
      .mt-scroll {
        overflow: auto;
      }
      .mt-table {
        table-layout: fixed;
        border-collapse: collapse;
        min-width: 100%;
        font-size: 12.5px;
      }
      .mt-table thead th {
        position: sticky;
        top: 0;
        z-index: 4;
        background: #F4F7FA;
        color: var(--text-sub, #5B6F82);
        font-weight: 700;
        text-align: left;
        padding: 8px 10px;
        border-bottom: 1px solid var(--border, #D9E1E8);
        border-right: 1px solid var(--border-light, #E8EEF3);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-sizing: border-box;
      }
      .mt-table thead th.mt-filterable {
        cursor: pointer;
        user-select: none;
      }
      .mt-table thead th.mt-filterable:hover {
        background: #E7F1F8;
        color: var(--ms-navy, #00243D);
      }
      .mt-table thead th.mt-filtered {
        background: #E0F2FE;
        color: var(--ms-navy, #00243D);
      }
      .mt-th-inner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        padding-right: 4px;
        overflow: hidden;
      }
      .mt-th-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mt-th-icons {
        font-size: 10px;
        opacity: 0.78;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .mt-resizer {
        position: absolute;
        top: 0;
        right: -3px;
        width: 7px;
        height: 100%;
        cursor: col-resize;
        z-index: 9;
        user-select: none;
      }
      .mt-resizer:hover::after, .mt-resizer.active::after {
        content: '';
        position: absolute;
        top: 0;
        bottom: 0;
        left: 3px;
        width: 2px;
        background: var(--ms-topbar, #3196C4);
      }
      .mt-table tbody td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border-light, #E8EEF3);
        border-right: 1px solid #F1F5F9;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        vertical-align: middle;
        box-sizing: border-box;
      }
      .mt-table tbody tr:hover td {
        background: #F5FAFD;
      }
      .mt-table tbody tr.mt-clickable {
        cursor: pointer;
      }
      .mt-pop {
        display: none;
        position: fixed;
        z-index: 800;
        width: 270px;
        background: #FFFFFF;
        border: 1px solid var(--border, #D9E1E8);
        border-top: 2px solid var(--ms-navy, #00243D);
        border-radius: 5px;
        box-shadow: 0 12px 30px rgba(0, 24, 42, 0.22);
        padding: 10px;
      }
      .mt-pop.open {
        display: block;
      }
      .mt-pop-sort {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        margin-bottom: 8px;
      }
      .mt-pop-search {
        width: 100%;
        height: 30px;
        padding: 0 9px;
        border: 1px solid var(--border, #D9E1E8);
        border-radius: 4px;
        font-size: 12px;
        margin-bottom: 7px;
      }
      .mt-pop-ctrl {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: 12px;
      }
      .mt-pop-list {
        max-height: 215px;
        overflow-y: auto;
        border: 1px solid var(--border-light, #E8EEF3);
        border-radius: 4px;
        padding: 4px;
        margin-bottom: 8px;
        background: #FAFBFD;
      }
      .mt-pop-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 4px 6px;
        border-radius: 3px;
        cursor: pointer;
        font-size: 12px;
      }
      .mt-pop-item:hover {
        background: #EDF6FB;
      }
      .mt-pop-item label {
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        flex: 1;
        overflow: hidden;
      }
      .mt-pop-item span.val {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mt-pop-item span.cnt {
        color: var(--text-muted, #8798A8);
        font-size: 11px;
        flex-shrink: 0;
      }
      .mt-pop-ft {
        display: flex;
        justify-content: flex-end;
        gap: 6px;
      }
    `;
    document.head.appendChild(st);
  }

  function ensurePopDom() {
    let pop = document.getElementById('mwms-table-pop');
    if (pop) return pop;
    pop = document.createElement('div');
    pop.id = 'mwms-table-pop';
    pop.className = 'mt-pop';
    pop.innerHTML = `
      <div class="mt-pop-sort">
        <button type="button" class="btn btn-outline btn-sm" id="mt-pop-asc">↑ 오름차순</button>
        <button type="button" class="btn btn-outline btn-sm" id="mt-pop-desc">↓ 내림차순</button>
      </div>
      <input type="text" id="mt-pop-search" class="mt-pop-search" placeholder="항목 검색...">
      <div class="mt-pop-ctrl">
        <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
          <input type="checkbox" id="mt-pop-all"> (전체 선택)
        </label>
        <button type="button" class="btn btn-outline btn-sm" id="mt-pop-clear-col">이 열 해제</button>
      </div>
      <div id="mt-pop-list" class="mt-pop-list"></div>
      <div class="mt-pop-ft">
        <button type="button" class="btn btn-outline btn-sm" id="mt-pop-cancel">취소</button>
        <button type="button" class="btn btn-primary btn-sm" id="mt-pop-apply">적용</button>
      </div>
    `;
    document.body.appendChild(pop);

    document.getElementById('mt-pop-asc').onclick = () => applySort('asc');
    document.getElementById('mt-pop-desc').onclick = () => applySort('desc');
    document.getElementById('mt-pop-search').oninput = (e) => renderPopList(e.target.value);
    document.getElementById('mt-pop-search').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); confirmFilter(); }
    };
    document.getElementById('mt-pop-all').onchange = (e) => togglePopAll(e.target.checked);
    document.getElementById('mt-pop-clear-col').onclick = () => clearCurrentColFilter();
    document.getElementById('mt-pop-cancel').onclick = () => closePop();
    document.getElementById('mt-pop-apply').onclick = () => confirmFilter();

    document.addEventListener('click', (e) => {
      if (pop.classList.contains('open') && !pop.contains(e.target) && !e.target.closest('.mt-filterable')) {
        closePop();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pop.classList.contains('open')) closePop();
    });
    document.addEventListener('mousemove', onResizeMove);
    document.addEventListener('mouseup', onResizeEnd);
    return pop;
  }

  function loadWidths(tableId) {
    try {
      const raw = localStorage.getItem(WIDTH_STORAGE_PREFIX + tableId);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveWidths(tableId, map) {
    try {
      localStorage.setItem(WIDTH_STORAGE_PREFIX + tableId, JSON.stringify(map || {}));
    } catch (e) {}
  }

  function normFilterVal(v) {
    const s = String(v == null ? '' : v).trim();
    return s === '' ? '(빈 셀)' : s;
  }

  function getCellRawValue(col, row) {
    if (typeof col.getValue === 'function') return col.getValue(row);
    const v = row ? row[col.key] : '';
    return v == null ? '' : v;
  }

  function compareValues(a, b, col) {
    if (typeof col.compare === 'function') return col.compare(a, b);
    if (col.sortType === 'num') {
      const na = Number(String(a).replace(/,/g, ''));
      const nb = Number(String(b).replace(/,/g, ''));
      if (!isNaN(na) && !isNaN(nb)) return na - nb;
    }
    return String(a || '').localeCompare(String(b || ''), 'ko', { numeric: true, sensitivity: 'base' });
  }

  function getState(tableId) {
    let st = registry.get(tableId);
    if (!st) {
      st = {
        tableId,
        filters: {},       // colKey -> Set<string>
        sortCol: '',
        sortDir: '',
        widths: loadWidths(tableId),
        containerEl: null,
        cfg: null
      };
      registry.set(tableId, st);
    }
    return st;
  }

  function rowMatches(st, row, skipColKey) {
    const filterKeys = Object.keys(st.filters);
    for (let i = 0; i < filterKeys.length; i++) {
      const k = filterKeys[i];
      if (k === skipColKey) continue;
      const col = st.cfg.columns.find((c) => c.key === k);
      if (!col) continue;
      const val = normFilterVal(getCellRawValue(col, row));
      if (!st.filters[k].has(val)) return false;
    }
    return true;
  }

  function getFilteredAndSortedRows(st) {
    const src = Array.isArray(st.cfg.rows) ? st.cfg.rows : [];
    let rows = src.filter((r) => rowMatches(st, r, null));
    if (st.sortCol) {
      const col = st.cfg.columns.find((c) => c.key === st.sortCol);
      if (col) {
        const dir = st.sortDir === 'desc' ? -1 : 1;
        rows = rows.slice().sort((a, b) => {
          const va = getCellRawValue(col, a);
          const vb = getCellRawValue(col, b);
          const sa = String(va == null ? '' : va).trim();
          const sb = String(vb == null ? '' : vb).trim();
          if (sa === '' && sb === '') return 0;
          if (sa === '') return 1;
          if (sb === '') return -1;
          return compareValues(va, vb, col) * dir;
        });
      }
    }
    return rows;
  }

  function renderTableInner(st) {
    const el = st.containerEl;
    const cfg = st.cfg;
    if (!el || !cfg) return;

    const cols = cfg.columns || [];
    const rows = getFilteredAndSortedRows(st);
    const filterCnt = Object.keys(st.filters).length;
    const hasSort = !!st.sortCol;
    const hasCustomWidth = Object.keys(st.widths).length > 0;

    let totalW = 0;
    const colgroupHtml = cols.map((c) => {
      const w = (st.widths[c.key] && st.widths[c.key] >= MIN_COL_W) ? st.widths[c.key] : (c.width || 110);
      totalW += w;
      return `<col data-mt-col="${esc(c.key)}" style="width:${w}px;">`;
    }).join('');

    const theadHtml = cols.map((c) => {
      const canFilter = c.filterable !== false;
      const isFiltered = !!st.filters[c.key];
      const sortMark = st.sortCol === c.key ? (st.sortDir === 'asc' ? '↑' : '↓') : '';
      const filterMark = canFilter ? (isFiltered ? '▼' : '▽') : '';
      const alignStyle = c.align ? `text-align:${c.align};` : '';
      const cls = canFilter ? (`mt-filterable${isFiltered ? ' mt-filtered' : ''}`) : '';
      return `<th class="${cls}" style="${alignStyle}" data-mt-th="${esc(c.key)}">
        <div class="mt-th-inner">
          <span class="mt-th-label" title="${esc(c.label)}">${esc(c.label)}</span>
          ${canFilter ? `<span class="mt-th-icons">${sortMark} ${filterMark}</span>` : ''}
        </div>
        <span class="mt-resizer" data-mt-resize="${esc(c.key)}" title="드래그: 너비 조절 · 더블클릭: 기본 너비"></span>
      </th>`;
    }).join('');

    const tbodyHtml = rows.length
      ? rows.map((row, rIdx) => {
          const clickCls = typeof cfg.onRowClick === 'function' ? ' mt-clickable' : '';
          const rowStyle = typeof cfg.getRowStyle === 'function' ? (cfg.getRowStyle(row) || '') : '';
          const tds = cols.map((c) => {
            const rawVal = getCellRawValue(c, row);
            const htmlVal = typeof c.renderHtml === 'function' ? c.renderHtml(row, rawVal) : esc(rawVal === '' ? '-' : rawVal);
            const alignStyle = c.align ? `text-align:${c.align};` : '';
            const titleVal = typeof c.getTitle === 'function' ? c.getTitle(row, rawVal) : String(rawVal == null ? '' : rawVal);
            return `<td style="${alignStyle}" title="${esc(titleVal)}">${htmlVal}</td>`;
          }).join('');
          return `<tr class="${clickCls}" data-mt-ridx="${rIdx}"${rowStyle ? ` style="${rowStyle}"` : ''}>${tds}</tr>`;
        }).join('')
      : `<tr><td colspan="${cols.length}" class="empty-row">${esc(cfg.emptyText || '표시할 데이터가 없습니다.')}</td></tr>`;

    const clearLabel = filterCnt > 0
      ? `필터 초기화 (${filterCnt})`
      : (hasSort ? '정렬 초기화' : '필터 초기화');

    const countSummary = rows.length === (cfg.rows || []).length
      ? `총 ${rows.length.toLocaleString()}건`
      : `표시 ${rows.length.toLocaleString()} / ${(cfg.rows || []).length.toLocaleString()}건`;

    const maxHStyle = cfg.maxHeight ? `max-height:${cfg.maxHeight};` : '';

    el.innerHTML = `
      <div class="mt-card">
        <div class="mt-toolbar">
          <div class="mt-toolbar-left">
            ${cfg.toolbarLeftHtml || ''}
            <span style="font-size:11.5px;font-weight:700;color:var(--text-muted);">${countSummary}</span>
          </div>
          <div class="mt-toolbar-right">
            ${cfg.toolbarRightHtml || ''}
            ${(filterCnt > 0 || hasSort) ? `<button type="button" class="btn btn-outline btn-sm" data-mt-clear-filter="1">${clearLabel}</button>` : ''}
            ${hasCustomWidth ? '<button type="button" class="btn btn-outline btn-sm" data-mt-reset-w="1">너비 초기화</button>' : ''}
          </div>
        </div>
        <div class="mt-scroll" style="${maxHStyle}">
          <table class="mt-table" style="width:${totalW}px;">
            <colgroup>${colgroupHtml}</colgroup>
            <thead><tr>${theadHtml}</tr></thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
        </div>
      </div>
    `;

    // Bind header filter click & column resize events
    el.querySelectorAll('th[data-mt-th]').forEach((th) => {
      const colKey = th.getAttribute('data-mt-th');
      if (th.classList.contains('mt-filterable')) {
        th.addEventListener('click', (e) => openPop(e, st.tableId, colKey));
      }
    });

    el.querySelectorAll('.mt-resizer[data-mt-resize]').forEach((handle) => {
      const colKey = handle.getAttribute('data-mt-resize');
      handle.addEventListener('click', (e) => e.stopPropagation());
      handle.addEventListener('mousedown', (e) => startResize(e, st.tableId, colKey, handle));
      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        lastResizeAt = Date.now();
        delete st.widths[colKey];
        saveWidths(st.tableId, st.widths);
        renderTableInner(st);
      });
    });

    const clearBtn = el.querySelector('[data-mt-clear-filter]');
    if (clearBtn) {
      clearBtn.onclick = () => {
        st.filters = {};
        st.sortCol = '';
        st.sortDir = '';
        closePop();
        renderTableInner(st);
      };
    }

    const resetWBtn = el.querySelector('[data-mt-reset-w]');
    if (resetWBtn) {
      resetWBtn.onclick = () => {
        st.widths = {};
        saveWidths(st.tableId, st.widths);
        renderTableInner(st);
        toast('컬럼 너비가 초기화되었습니다.');
      };
    }

    if (typeof cfg.onRowClick === 'function') {
      el.querySelectorAll('tbody tr[data-mt-ridx]').forEach((tr) => {
        tr.addEventListener('click', (e) => {
          if (e.target.closest('button, a, input, select')) return;
          const idx = Number(tr.getAttribute('data-mt-ridx'));
          if (rows[idx]) cfg.onRowClick(rows[idx]);
        });
      });
    }
  }

  function openPop(e, tableId, colKey) {
    e.stopPropagation();
    if (Date.now() - lastResizeAt < 250) return;
    const st = registry.get(tableId);
    if (!st || !st.cfg) return;
    const col = st.cfg.columns.find((c) => c.key === colKey);
    if (!col) return;

    const counts = new Map();
    const src = Array.isArray(st.cfg.rows) ? st.cfg.rows : [];
    for (let i = 0; i < src.length; i++) {
      const r = src[i];
      if (!rowMatches(st, r, colKey)) continue;
      const v = normFilterVal(getCellRawValue(col, r));
      counts.set(v, (counts.get(v) || 0) + 1);
    }

    const keys = Array.from(counts.keys()).sort((a, b) => {
      if (a === '(빈 셀)') return 1;
      if (b === '(빈 셀)') return -1;
      return compareValues(a, b, col);
    });

    const existing = st.filters[colKey];
    activePop = {
      tableId,
      colKey,
      items: keys.map((k) => ({ val: k, cnt: counts.get(k), checked: !existing || existing.has(k) }))
    };

    const pop = ensurePopDom();
    const searchInp = document.getElementById('mt-pop-search');
    searchInp.value = '';
    renderPopList('');

    const rect = e.currentTarget.getBoundingClientRect();
    pop.classList.add('open');
    const popW = pop.offsetWidth || 270;
    const popH = pop.offsetHeight || 340;
    let left = rect.left;
    let top = rect.bottom + 2;
    if (left + popW > window.innerWidth - 12) left = window.innerWidth - popW - 12;
    if (left < 10) left = 10;
    if (top + popH > window.innerHeight - 12) top = Math.max(10, window.innerHeight - popH - 12);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    searchInp.focus();
  }

  function renderPopList(query) {
    if (!activePop) return;
    const q = String(query || '').trim().toLowerCase();
    const box = document.getElementById('mt-pop-list');
    let shown = 0, checked = 0;
    const html = [];
    activePop.items.forEach((it, idx) => {
      if (q && !it.val.toLowerCase().includes(q)) return;
      shown++;
      const isChk = q ? true : it.checked;
      if (isChk) checked++;
      html.push(`
        <div class="mt-pop-item">
          <label>
            <input type="checkbox" class="mt-pop-chk" data-idx="${idx}" ${isChk ? 'checked' : ''}>
            <span class="val" title="${esc(it.val)}">${esc(it.val)}</span>
          </label>
          <span class="cnt">${it.cnt}</span>
        </div>
      `);
    });
    box.innerHTML = html.join('') || '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:12px;">검색 결과 없음</div>';
    box.querySelectorAll('.mt-pop-chk').forEach((chk) => {
      chk.onchange = () => {
        const idx = Number(chk.getAttribute('data-idx'));
        if (activePop && activePop.items[idx]) activePop.items[idx].checked = chk.checked;
        const all = Array.from(box.querySelectorAll('.mt-pop-chk'));
        document.getElementById('mt-pop-all').checked = all.length > 0 && all.every((c) => c.checked);
      };
    });
    document.getElementById('mt-pop-all').checked = shown > 0 && shown === checked;
  }

  function togglePopAll(checked) {
    if (!activePop) return;
    document.querySelectorAll('#mt-pop-list .mt-pop-chk').forEach((c) => {
      c.checked = checked;
      const idx = Number(c.getAttribute('data-idx'));
      if (activePop.items[idx]) activePop.items[idx].checked = checked;
    });
  }

  function confirmFilter() {
    if (!activePop) return;
    const st = registry.get(activePop.tableId);
    if (!st) return;
    const checkedBoxes = Array.from(document.querySelectorAll('#mt-pop-list .mt-pop-chk:checked'));
    if (!checkedBoxes.length) {
      toast('최소 1개 이상의 항목을 선택해 주세요.', 'err');
      return;
    }
    const q = (document.getElementById('mt-pop-search')?.value || '').trim();
    if (!q && checkedBoxes.length === activePop.items.length) {
      delete st.filters[activePop.colKey];
    } else {
      const set = new Set();
      checkedBoxes.forEach((c) => {
        const it = activePop.items[Number(c.getAttribute('data-idx'))];
        if (it) set.add(it.val);
      });
      st.filters[activePop.colKey] = set;
    }
    closePop();
    renderTableInner(st);
  }

  function clearCurrentColFilter() {
    if (!activePop) return;
    const st = registry.get(activePop.tableId);
    if (!st) return;
    delete st.filters[activePop.colKey];
    closePop();
    renderTableInner(st);
  }

  function applySort(dir) {
    if (!activePop) return;
    const st = registry.get(activePop.tableId);
    if (!st) return;
    st.sortCol = activePop.colKey;
    st.sortDir = dir;
    closePop();
    renderTableInner(st);
  }

  function closePop() {
    const pop = document.getElementById('mwms-table-pop');
    if (pop) pop.classList.remove('open');
    activePop = null;
  }

  function startResize(e, tableId, colKey, handleEl) {
    e.preventDefault();
    e.stopPropagation();
    closePop();
    const st = registry.get(tableId);
    if (!st || !st.containerEl) return;
    const tableEl = st.containerEl.querySelector('.mt-table');
    const colEl = st.containerEl.querySelector(`col[data-mt-col="${CSS.escape ? CSS.escape(colKey) : colKey}"]`);
    if (!tableEl || !colEl) return;

    const thEl = handleEl.closest('th');
    const startW = (thEl && thEl.offsetWidth) ? thEl.offsetWidth : (st.widths[colKey] || 110);
    const startTableW = tableEl.offsetWidth || parseInt(tableEl.style.width, 10) || 800;

    handleEl.classList.add('active');
    document.body.classList.add('mt-resizing');
    activeResize = {
      tableId,
      colKey,
      startX: e.clientX,
      startW,
      curW: startW,
      startTableW,
      colEl,
      tableEl,
      handleEl
    };
  }

  function onResizeMove(e) {
    if (!activeResize) return;
    const r = activeResize;
    const nextW = Math.max(MIN_COL_W, Math.min(MAX_COL_W, Math.round(r.startW + (e.clientX - r.startX))));
    r.curW = nextW;
    r.colEl.style.width = nextW + 'px';
    r.tableEl.style.width = (r.startTableW + (nextW - r.startW)) + 'px';
  }

  function onResizeEnd() {
    if (!activeResize) return;
    const r = activeResize;
    activeResize = null;
    lastResizeAt = Date.now();
    if (r.handleEl) r.handleEl.classList.remove('active');
    document.body.classList.remove('mt-resizing');
    const st = registry.get(r.tableId);
    if (st) {
      st.widths[r.colKey] = r.curW;
      saveWidths(st.tableId, st.widths);
      renderTableInner(st);
    }
  }

  function render(containerOrId, cfg) {
    ensureStyles();
    ensurePopDom();
    const el = (typeof containerOrId === 'string') ? document.getElementById(containerOrId) : containerOrId;
    if (!el || !cfg || !cfg.tableId) return;
    const st = getState(cfg.tableId);
    st.containerEl = el;
    st.cfg = cfg;
    renderTableInner(st);
  }

  function resetFilters(tableId) {
    const st = registry.get(tableId);
    if (!st) return;
    st.filters = {};
    st.sortCol = '';
    st.sortDir = '';
    if (st.containerEl && st.cfg) renderTableInner(st);
  }

  // 공용 엑셀(.xlsx) 다중 시트 다운로드 헬퍼
  function exportSheetsXlsx(filename, sheets) {
    if (typeof global.XLSX === 'undefined') {
      toast('엑셀 라이브러리(XLSX)가 로드되지 않았습니다.', 'err');
      return false;
    }
    const wb = global.XLSX.utils.book_new();
    (sheets || []).forEach((sh) => {
      const aoa = [sh.headers || []].concat(sh.rows || []);
      const ws = global.XLSX.utils.aoa_to_sheet(aoa);
      if (sh.textCols && ws['!ref']) {
        const range = global.XLSX.utils.decode_range(ws['!ref']);
        const textSet = new Set(sh.textCols);
        for (let R = 1; R <= range.e.r; R++) {
          textSet.forEach((C) => {
            const addr = global.XLSX.utils.encode_cell({ r: R, c: C });
            if (ws[addr]) { ws[addr].t = 's'; ws[addr].z = '@'; }
          });
        }
      }
      if (Array.isArray(sh.colWidths)) {
        ws['!cols'] = sh.colWidths.map((w) => ({ wch: w }));
      }
      const safeName = String(sh.name || 'Sheet').replace(/[\\/?*[\]:]/g, '_').slice(0, 31);
      global.XLSX.utils.book_append_sheet(wb, ws, safeName);
    });
    global.XLSX.writeFile(wb, filename);
    return true;
  }

  global.MWMS_TABLE = {
    render,
    resetFilters,
    closePop,
    exportSheetsXlsx
  };
})(window);
