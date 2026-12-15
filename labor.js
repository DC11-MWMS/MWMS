// =========================================================
// DC11 MWMS - 작업 및 타각 현황 모듈 (labor.js v1.2.1)
// - v1.2.0: 시프티(Shiftee) 근태 수동 연동 + LEFT JOIN 통합 그리드 + EM CSV/전체 CSV 다운로드 + 출근부 미등록 패널
// - v1.1.3: 로그 최적화 — 15초 반복 상태 확인 제거 (진입·버튼·배지 클릭 시 온디맨드 확인)
// - v1.1.0: 엑셀 스타일 컬럼 너비 조절(드래그 리사이즈 · 더블클릭 기본 복원 · 브라우저 자동 저장)
// =========================================================
(function () {
  const esc = window.escHtml || function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  const COL_NAMES = [
    'No.', '상태', '직군', '배정', '매칭ID',
    '이름', '세부/근태', '조출·비고', '공정코드', '활동시간',
    '시프티상태', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME',
    'OT HOURS', '시프티휴가', '시프티출퇴근', '시프티지점'
  ];

  const SHIFTEE_COL_START = 10;
  const DEFAULT_COL_WIDTHS = [
    50, 138, 68, 86, 108, 96, 130, 180, 175, 130,
    118, 92, 106, 92, 92, 82, 112, 138, 150
  ];
  const MIN_COL_WIDTH = 42;
  const MAX_COL_WIDTH = 600;

  const AUTO_CFG_KEY = 'dc11_mwms_labor_auto_v1';
  const COL_WIDTH_KEY_V1 = 'dc11_mwms_labor_col_widths_v1';
  const COL_WIDTH_KEY = 'dc11_mwms_labor_col_widths_v2';

  const L = {
    mounted: false,
    storerkey: 'HMOMNI',
    workDate: '',
    rosterData: [],
    stampMap: new Map(),
    excludedMap: new Map(),
    shifteeRows: [],
    shifteeMeta: null,
    shifteeUnmatchedRows: [],
    shifteeUnmatchedOpen: false,
    shifteeLoaded: false,
    meta: null,
    sqlConfig: null,
    allRows: [],
    visibleRows: [],
    colFilters: {},       // { colIdx(1..18): Set<string> }
    colWidths: DEFAULT_COL_WIDTHS.slice(),
    sortCol: 0,           // 0 = 기본 버킷순, 1..18 = 컬럼 인덱스
    sortDir: '',          // 'asc' | 'desc'
    selectedSet: new Set(),
    lastRowIdx: -1,
    lastColIdx: -1,
    isDragging: false,
    dragStartIdx: -1,
    resizing: null,       // { colIdx, startX, startW, handleEl }
    lastResizeAt: 0,
    busy: false,
    bridgeOnline: false,
    bridgeHost: '',
    autoEnabled: false,
    autoMin: 3,
    autoTimer: null,
    hbTimer: null,
    activeFilterCol: 0,
    filterItems: [],
    activeSettingsTab: 'excl'
  };

  // ================= 유틸 =================
  function todayYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function formatTimeHMS(iso) {
    if (!iso) return '미조회';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function formatShortDT(dtStr, targetYMD) {
    if (!dtStr || dtStr.length < 16) return dtStr || '-';
    const dPart = dtStr.slice(0, 10);
    const tPart = dtStr.slice(11, 16);
    if (dPart !== targetYMD) return `${dPart.slice(5, 10)} ${tPart}`;
    return tPart;
  }

  function formatActivityTime(st, targetYMD, isToday) {
    if (!st || !st.min_time) return '-';
    const startDisp = formatShortDT(st.min_time, targetYMD);
    if (!isToday && st.has_start) return `${startDisp}~미종료`;
    const endDisp = formatShortDT(st.max_time, targetYMD);
    return startDisp === endDisp ? startDisp : `${startDisp}~${endDisp}`;
  }

  function minutesSince(dtStr) {
    if (!dtStr) return 999999;
    const m = String(dtStr).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
    if (!m) return 999999;
    const dt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return Math.floor((Date.now() - dt.getTime()) / 60000);
  }

  function normFilterVal(v) {
    const s = String(v == null ? '' : v).trim();
    return s === '' ? '(빈 셀)' : s;
  }

  function resolveStorer() {
    const active = window.mwms ? window.mwms.getActiveStorer() : 'HMOMNI';
    return (!active || active === 'ALL') ? 'HMOMNI' : active;
  }

  function getUserRole() {
    const u = window.mwms ? window.mwms.getUser() : null;
    return u ? u.role : 'WORKER';
  }

  function getUserLoginId() {
    const u = window.mwms ? window.mwms.getUser() : null;
    return u ? u.login_id : '';
  }

  function loadAutoConfig() {
    try {
      const raw = localStorage.getItem(AUTO_CFG_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      L.autoEnabled = !!obj.enabled;
      L.autoMin = Math.max(1, parseInt(obj.min, 10) || 3);
    } catch (e) {}
  }

  function saveAutoConfig() {
    try {
      localStorage.setItem(AUTO_CFG_KEY, JSON.stringify({ enabled: L.autoEnabled, min: L.autoMin }));
    } catch (e) {}
  }

  function loadColWidths() {
    L.colWidths = DEFAULT_COL_WIDTHS.slice();
    try {
      const raw = localStorage.getItem(COL_WIDTH_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length === COL_NAMES.length) {
          L.colWidths = arr.map((w, idx) => {
            const n = parseInt(w, 10);
            return (isFinite(n) && n >= MIN_COL_WIDTH && n <= MAX_COL_WIDTH) ? n : DEFAULT_COL_WIDTHS[idx];
          });
          return;
        }
      }
      const rawV1 = localStorage.getItem(COL_WIDTH_KEY_V1);
      if (rawV1) {
        const arr1 = JSON.parse(rawV1);
        if (Array.isArray(arr1) && arr1.length === SHIFTEE_COL_START) {
          for (let i = 0; i < SHIFTEE_COL_START; i++) {
            const n = parseInt(arr1[i], 10);
            if (isFinite(n) && n >= MIN_COL_WIDTH && n <= MAX_COL_WIDTH) L.colWidths[i] = n;
          }
        }
      }
    } catch (e) {}
  }

  function saveColWidths() {
    try {
      localStorage.setItem(COL_WIDTH_KEY, JSON.stringify(L.colWidths));
    } catch (e) {}
  }

  function applyColWidthsToDom() {
    const cg = document.getElementById('lb-colgroup');
    const tbl = document.getElementById('lb-table');
    if (!cg || !tbl) return;
    let total = 0;
    const cols = cg.querySelectorAll('col');
    L.colWidths.forEach((w, idx) => {
      total += w;
      if (cols[idx]) cols[idx].style.width = w + 'px';
    });
    tbl.style.width = total + 'px';
  }

  function renderColgroup() {
    const cg = document.getElementById('lb-colgroup');
    if (!cg) return;
    cg.innerHTML = L.colWidths.map((w, idx) => `<col data-col-idx="${idx}" style="width:${w}px;">`).join('');
    applyColWidthsToDom();
  }

  async function copyText(text, toastMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      if (toastMsg) window.showToast(toastMsg);
    } catch (e) {
      window.showToast('클립보드 복사에 실패했습니다.', 'err');
    }
  }

  // ================= 스타일 주입 =================
  function ensureStyles() {
    if (document.getElementById('labor-styles-v120')) return;
    ['labor-styles', 'labor-styles-v113'].forEach((id) => {
      const old = document.getElementById(id);
      if (old) old.remove();
    });
    const st = document.createElement('style');
    st.id = 'labor-styles-v120';
    st.textContent = `
      body.lb-resizing-col, body.lb-resizing-col * {
        cursor: col-resize !important;
        user-select: none !important;
      }
      .lb-bar {
        background: #fff; border: 1px solid var(--border); border-radius: 4px;
        padding: 10px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .lb-bar-left, .lb-bar-right { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .lb-date {
        height: 32px; padding: 0 9px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12.5px; font-weight: 600; color: var(--text-main); background: #fff;
      }
      .lb-bridge-pill {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 700; border: 1px solid var(--border);
        background: #fff; color: var(--text-sub); cursor: pointer;
      }
      .lb-bridge-pill:hover { filter: brightness(0.96); }
      .lb-bridge-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }
      .lb-bridge-pill.online { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
      .lb-bridge-pill.offline { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
      .lb-auto-pill {
        font-size: 11.5px; font-weight: 700; padding: 4px 10px; border-radius: 99px;
        background: #fff; color: var(--text-sub); border: 1px solid var(--border);
      }
      .lb-auto-pill.on { background: #ECFDF5; color: #065F46; border-color: #A7F3D0; }

      .lb-summary {
        background: #fff; border: 1px solid var(--border); border-radius: 4px;
        padding: 9px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        font-size: 12px;
      }
      .lb-kpis { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lb-kpi {
        display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px;
        border-radius: 3px; font-size: 11.5px; font-weight: 600; background: #F4F7FA; color: var(--text-main);
        border: 1px solid var(--border-light);
      }
      .lb-kpi b { font-weight: 800; }
      .lb-kpi.k-miss { background: #FCE8E6; color: #A50E0E; border-color: #F6C7C2; }
      .lb-kpi.k-gap { background: #FEF3C7; color: #92400E; border-color: #FDE68A; }
      .lb-kpi.k-open { background: #E0F2FE; color: #0369A1; border-color: #BAE6FD; }
      .lb-kpi.k-extra { background: #F3E8FF; color: #6B21A8; border-color: #E9D5FF; }
      .lb-kpi.k-end { background: #E6F4EA; color: #137333; border-color: #C6E7CE; }
      .lb-sync-meta { font-size: 11.5px; color: var(--text-sub); display: flex; gap: 12px; flex-wrap: wrap; }

      .lb-table-wrap {
        background: #fff; border: 1px solid var(--border); border-radius: 4px; overflow: hidden;
      }
      .lb-table-scroll { max-height: calc(100vh - 280px); min-height: 360px; overflow: auto; }
      .lb-table {
        table-layout: fixed;
        border-collapse: collapse;
        min-width: 100%;
        font-size: 12.5px;
        user-select: none;
      }
      .lb-table thead th {
        position: sticky; top: 0; z-index: 5; background: #F4F7FA;
        border-bottom: 1px solid var(--border); border-right: 1px solid var(--border-light);
        padding: 8px 11px 8px 9px; font-weight: 700; color: var(--text-sub);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .lb-table thead th.lb-col-filterable { cursor: pointer; }
      .lb-table thead th.lb-col-filterable:hover { background: #E7F1F8; color: var(--ms-navy); }
      .lb-table thead th.filtered { background: #E0F2FE; color: var(--ms-navy); }
      .lb-th-inner { display: flex; align-items: center; justify-content: space-between; gap: 4px; overflow: hidden; }
      .lb-th-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lb-th-icons { font-size: 10px; opacity: 0.75; flex-shrink: 0; }

      .lb-col-resizer {
        position: absolute; top: 0; right: -3px; width: 7px; height: 100%;
        cursor: col-resize; z-index: 10; user-select: none;
      }
      .lb-col-resizer:hover::after, .lb-col-resizer.active::after {
        content: ''; position: absolute; top: 0; bottom: 0; left: 3px;
        width: 2px; background: var(--ms-topbar);
      }

      .lb-table tbody td {
        padding: 7px 9px; border-bottom: 1px solid var(--border-light);
        border-right: 1px solid #F1F5F9; white-space: nowrap;
        overflow: hidden; text-overflow: ellipsis; color: var(--text-main);
      }
      .lb-table tbody tr:hover td { background: #F5FAFD; }
      .lb-table tbody tr.lb-sel td { background: #DCEFFA !important; }
      .lb-table tbody td.lb-num { text-align: center; color: var(--text-muted); font-variant-numeric: tabular-nums; }

      .lb-st {
        display: inline-block; padding: 2px 7px; border-radius: 3px; font-size: 11px; font-weight: 700;
      }
      .lb-st-miss { background: #FCE8E6; color: #B91C1C; }
      .lb-st-wait { background: #F1F5F9; color: #475569; }
      .lb-st-gap { background: #FEF3C7; color: #B45309; }
      .lb-st-open { background: #E0F2FE; color: #0369A1; }
      .lb-st-extra { background: #F3E8FF; color: #7E22CE; }
      .lb-st-pda { background: #ECFEFF; color: #0E7490; }
      .lb-st-end { background: #E6F4EA; color: #15803D; }
      .lb-st-excl { background: #E2E8F0; color: #475569; }

      /* 헤더 필터 팝업 */
      .lb-filter-pop {
        display: none; position: fixed; z-index: 600; width: 270px;
        background: #fff; border: 1px solid var(--border); border-top: 2px solid var(--ms-navy);
        border-radius: 5px; box-shadow: 0 12px 30px rgba(0,24,42,0.22); padding: 10px;
      }
      .lb-filter-pop.open { display: block; }
      .lb-fp-sort { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
      .lb-fp-search {
        width: 100%; height: 30px; padding: 0 9px; border: 1px solid var(--border);
        border-radius: 4px; font-size: 12px; margin-bottom: 7px;
      }
      .lb-fp-ctrl {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 6px; font-size: 12px;
      }
      .lb-fp-list {
        max-height: 210px; overflow-y: auto; border: 1px solid var(--border-light);
        border-radius: 4px; padding: 4px; margin-bottom: 8px; background: #FAFBFD;
      }
      .lb-fp-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 4px 6px; border-radius: 3px; cursor: pointer; font-size: 12px;
      }
      .lb-fp-item:hover { background: #EDF6FB; }
      .lb-fp-item label { display: flex; align-items: center; gap: 6px; cursor: pointer; flex: 1; overflow: hidden; }
      .lb-fp-item span.val { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .lb-fp-item span.cnt { color: var(--text-muted); font-size: 11px; flex-shrink: 0; }
      .lb-fp-ft { display: flex; justify-content: flex-end; gap: 6px; }

      /* 우클릭 컨텍스트 메뉴 */
      .lb-ctx {
        display: none; position: fixed; z-index: 700; min-width: 230px;
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        box-shadow: 0 10px 26px rgba(0,24,42,0.22); padding: 5px 0;
      }
      .lb-ctx.open { display: block; }
      .lb-ctx-item {
        display: block; width: 100%; padding: 8px 13px; background: transparent; border: none;
        text-align: left; font-size: 12px; color: var(--text-main); cursor: pointer;
      }
      .lb-ctx-item:hover { background: #EDF6FB; color: var(--ms-navy); }
      .lb-ctx-sep { height: 1px; background: var(--border-light); margin: 4px 0; }

      /* 설정 모달 탭 */
      .lb-tabs { display: flex; border-bottom: 1px solid var(--border); margin-bottom: 14px; gap: 4px; }
      .lb-tab {
        padding: 8px 14px; background: transparent; border: none; border-bottom: 2px solid transparent;
        font-size: 12.5px; font-weight: 700; color: var(--text-sub); cursor: pointer;
      }
      .lb-tab.active { color: var(--ms-navy); border-bottom-color: var(--ms-topbar); }
      .lb-sql-area {
        width: 100%; height: 290px; padding: 10px; border: 1px solid var(--border); border-radius: 4px;
        font-family: 'Consolas', 'D2Coding', monospace; font-size: 11.5px; line-height: 1.45;
        resize: vertical; background: #FAFCFE; color: #0F172A;
      }
      .lb-excl-list { max-height: 220px; overflow-y: auto; border: 1px solid var(--border); border-radius: 4px; margin-bottom: 10px; }
      .lb-progress-banner {
        display: none; background: #E0F2FE; border: 1px solid #7DD3FC; color: #0C4A6E;
        border-radius: 4px; padding: 8px 12px; margin-bottom: 10px; font-size: 12px; font-weight: 600;
      }
      .lb-progress-banner.show { display: block; }

      /* 시프티 연동 추가 스타일 */
      .btn-shiftee { background: #0F766E; color: #fff; border-color: #0F766E; }
      .btn-shiftee:hover { background: #115E59; border-color: #115E59; }
      .btn-shiftee:disabled { opacity: 0.6; cursor: not-allowed; }
      .lb-kpi.k-sft-ok { background: #ECFDF5; color: #065F46; border-color: #A7F3D0; }
      .lb-kpi.k-sft-miss { background: #FFF7ED; color: #C2410C; border-color: #FED7AA; }
      .lb-kpi.k-sft-unreg {
        background: #FEF2F2; color: #B91C1C; border-color: #FECACA;
        cursor: pointer; transition: filter 0.12s;
      }
      .lb-kpi.k-sft-unreg:hover { filter: brightness(0.95); }
      .lb-table thead th.lb-th-sft { background: #EEF6F6; color: #115E59; }
      .lb-table thead th.lb-th-sft:hover { background: #DFEFEF; color: #0F766E; }
      .lb-table thead th.lb-th-sft.filtered { background: #CCFBF1; color: #0F766E; }
      .lb-table thead th.lb-sft-sep,
      .lb-table tbody td.lb-sft-sep { border-left: 2px solid #CBD5E1; }

      .lb-sft {
        display: inline-block; padding: 2px 7px; border-radius: 3px; font-size: 11px; font-weight: 700;
      }
      .lb-sft-ok { background: #E6F4EA; color: #15803D; }
      .lb-sft-open { background: #E0F2FE; color: #0369A1; }
      .lb-sft-warn { background: #FEF3C7; color: #B45309; }
      .lb-sft-leave { background: #F3E8FF; color: #6B21A8; }
      .lb-sft-miss { background: #FCE8E6; color: #B91C1C; }
      .lb-sft-none { background: #F1F5F9; color: #64748B; }

      /* 출근부 미등록(시프티 출근) 접이식 패널 */
      .lb-unreg-box {
        display: none; background: #fff; border: 1px solid #FECACA; border-radius: 4px;
        margin-bottom: 10px; overflow: hidden;
      }
      .lb-unreg-box.show { display: block; }
      .lb-unreg-hd {
        background: #FEF2F2; padding: 8px 14px; display: flex; align-items: center;
        justify-content: space-between; gap: 10px; flex-wrap: wrap;
        cursor: pointer; user-select: none; border-bottom: 1px solid transparent;
      }
      .lb-unreg-box.open .lb-unreg-hd { border-bottom-color: #FECACA; }
      .lb-unreg-title { font-size: 12.5px; font-weight: 700; color: #991B1B; display: flex; align-items: center; gap: 8px; }
      .lb-unreg-body { display: none; max-height: 240px; overflow: auto; }
      .lb-unreg-box.open .lb-unreg-body { display: block; }
      .lb-unreg-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .lb-unreg-table th {
        position: sticky; top: 0; background: #FFF5F5; color: #7F1D1D; font-weight: 700;
        padding: 6px 9px; border-bottom: 1px solid #FECACA; white-space: nowrap;
      }
      .lb-unreg-table td {
        padding: 6px 9px; border-bottom: 1px solid #FEE2E2; white-space: nowrap; color: var(--text-main);
      }
      .lb-unreg-table tr:hover td { background: #FFFBFB; }
    `;
    document.head.appendChild(st);
  }

  // ================= 페이지 진입 & 정리 =================
  window.renderLaborPage = async function () {
    ensureStyles();
    cleanupListenersAndTimers();
    loadAutoConfig();
    loadColWidths();

    L.mounted = true;
    L.storerkey = resolveStorer();
    if (!L.workDate) L.workDate = todayYMD();
    L.selectedSet.clear();
    L.lastRowIdx = -1;
    L.lastColIdx = -1;

    document.getElementById('workspace').innerHTML = `
      <div class="breadcrumb">
        <span>Home</span><span class="sep">&gt;</span><span>Labor</span><span class="sep">&gt;</span><strong>작업 및 타각 현황</strong>
      </div>

      <div class="page-header">
        <div class="page-title-row">
          <h2 class="page-title">작업 및 타각 현황 (${esc(L.storerkey)})</h2>
          <span id="lb-bridge-badge" class="lb-bridge-pill" onclick="window._lb.checkBridge()" title="클릭하여 동기화 상태 확인">
            <span class="lb-bridge-dot"></span><span>확인 중</span>
          </span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span id="lb-auto-badge" class="lb-auto-pill">자동 갱신: OFF</span>
          <button class="btn btn-outline" onclick="window._lb.openSettings()">설정</button>
        </div>
      </div>

      <div class="lb-bar">
        <div class="lb-bar-left">
          <label style="font-size:12px;font-weight:700;color:var(--text-sub);">조회일</label>
          <input type="date" id="lb-date" class="lb-date" value="${esc(L.workDate)}" onchange="window._lb.onDateChange(this.value)">
          <button id="lb-btn-roster" class="btn btn-navy" onclick="window._lb.syncRosterRemote()">출근부 갱신</button>
          <button id="lb-btn-stamp" class="btn btn-primary" onclick="window._lb.syncStampsRemote()">현황 갱신</button>
          <button id="lb-btn-shiftee" class="btn btn-shiftee" onclick="window._lb.syncShifteeRemote()" title="시프티 근태·일정 데이터를 수동으로 가져옵니다 (어제~조회일 2일 치)">시프티 갱신</button>
          <button id="lb-btn-reload" class="btn btn-outline" onclick="window._lb.loadFromSupabase(true)" title="저장된 최신 현황을 다시 불러옵니다">새로고침</button>
          <button id="lb-btn-clear" class="btn btn-outline" onclick="window._lb.clearFilters()">필터 초기화</button>
        </div>
        <div class="lb-bar-right">
          <button class="btn btn-outline btn-sm" onclick="window._lb.downloadEmCsv()" title="현재 필터 적용된 행을 EM 양식(A~G열 고정 + 우측 참고 컬럼) CSV로 다운로드">EM CSV</button>
          <button class="btn btn-outline btn-sm" onclick="window._lb.downloadAllCsv()" title="현재 필터 적용된 전체 19개 컬럼을 CSV로 다운로드">전체 CSV</button>
          <input type="file" id="lb-excel-input" accept=".xlsx,.xls" style="display:none;" onchange="window._lb.onManualExcelUpload(event)">
          <button class="btn btn-outline btn-sm" onclick="document.getElementById('lb-excel-input').click()" title="출근부 엑셀 파일 직접 업로드">엑셀 업로드</button>
          <button class="btn btn-outline btn-sm" onclick="window._lb.resetAllColWidths()" title="컬럼 너비를 기본값으로 되돌립니다">너비 초기화</button>
          <button class="btn btn-outline btn-sm" onclick="window._lb.copyRows(true)" title="선택된 행을 헤더 포함해 복사 (Ctrl+Shift+C)">선택 행 복사</button>
        </div>
      </div>

      <div id="lb-progress" class="lb-progress-banner"></div>

      <div class="lb-summary">
        <div id="lb-kpis" class="lb-kpis">데이터를 불러오는 중입니다...</div>
        <div id="lb-sync-meta" class="lb-sync-meta"></div>
      </div>

      <!-- 출근부 미등록(시프티 출근) 별도 영역 -->
      <div id="lb-unreg-box" class="lb-unreg-box">
        <div class="lb-unreg-hd" onclick="window._lb.toggleUnregPanel()">
          <div class="lb-unreg-title">
            <span id="lb-unreg-arrow">▸</span>
            <span id="lb-unreg-title-txt">출근부 미등록 (시프티 출근)</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center;" onclick="event.stopPropagation()">
            <button class="btn btn-outline btn-sm" onclick="window._lb.downloadUnregCsv()">미등록 CSV</button>
            <button class="btn btn-outline btn-sm" onclick="window._lb.copyUnregRows()">목록 복사</button>
          </div>
        </div>
        <div class="lb-unreg-body">
          <table class="lb-unreg-table">
            <thead>
              <tr>
                <th style="width:42px;text-align:center;">No.</th>
                <th>센터구분</th>
                <th>시프티지점</th>
                <th>직무</th>
                <th>UID</th>
                <th>성명</th>
                <th>시프티상태</th>
                <th>SHIFT</th>
                <th>WORKING HOURS</th>
                <th>START TIME</th>
                <th>END TIME</th>
                <th>OT HOURS</th>
                <th>시프티출퇴근</th>
                <th>시프티휴가</th>
              </tr>
            </thead>
            <tbody id="lb-unreg-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="lb-table-wrap">
        <div class="lb-table-scroll" id="lb-table-scroll">
          <table class="lb-table" id="lb-table">
            <colgroup id="lb-colgroup"></colgroup>
            <thead id="lb-thead"></thead>
            <tbody id="lb-tbody">
              <tr><td colspan="${COL_NAMES.length}" class="empty-row">데이터를 불러오는 중입니다...</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 헤더 필터 팝업 -->
      <div id="lb-filter-pop" class="lb-filter-pop">
        <div class="lb-fp-sort">
          <button class="btn btn-outline btn-sm" onclick="window._lb.applySort('asc')">↑ 오름차순</button>
          <button class="btn btn-outline btn-sm" onclick="window._lb.applySort('desc')">↓ 내림차순</button>
        </div>
        <input type="text" id="lb-fp-search" class="lb-fp-search" placeholder="항목 검색..." oninput="window._lb.renderFilterList(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();window._lb.confirmFilter();}">
        <div class="lb-fp-ctrl">
          <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
            <input type="checkbox" id="lb-fp-all" onchange="window._lb.toggleFilterAll(this.checked)"> (전체 선택)
          </label>
          <button class="btn btn-outline btn-sm" onclick="window._lb.clearCurrentColFilter()">이 열 해제</button>
        </div>
        <div id="lb-fp-list" class="lb-fp-list"></div>
        <div class="lb-fp-ft">
          <button class="btn btn-outline btn-sm" onclick="window._lb.closeFilterPop()">취소</button>
          <button class="btn btn-primary btn-sm" onclick="window._lb.confirmFilter()">적용</button>
        </div>
      </div>

      <!-- 우클릭 컨텍스트 메뉴 -->
      <div id="lb-ctx" class="lb-ctx"></div>

      <!-- 설정 모달 -->
      <div class="modal-backdrop" id="modal-labor-settings">
        <div class="modal" style="max-width:740px;">
          <div class="modal-hd">
            <span>작업 및 타각 현황 설정 (${esc(L.storerkey)})</span>
            <button class="modal-close" onclick="window.closeModal('modal-labor-settings')">&times;</button>
          </div>
          <div class="modal-bd">
            <div class="lb-tabs">
              <button class="lb-tab active" data-tab="excl" onclick="window._lb.switchSettingsTab('excl')">타각 제외 ID</button>
              <button class="lb-tab" data-tab="auto" onclick="window._lb.switchSettingsTab('auto')">자동 갱신</button>
              <button class="lb-tab" data-tab="sql" onclick="window._lb.switchSettingsTab('sql')">조회 쿼리 / 출근부 경로</button>
            </div>

            <!-- 탭 1: 제외 ID -->
            <div id="lb-stab-excl">
              <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;">
                등록된 ID는 전체 공용으로 저장되며 미타각·공백·추가 사용 ID에서 제외됩니다.
              </p>
              <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;">
                <input type="text" id="lb-ex-id" class="form-control" style="flex:1;min-width:140px;height:32px;" placeholder="제외 ID (사번 / RDT ID)">
                <input type="text" id="lb-ex-memo" class="form-control" style="flex:1.4;min-width:160px;height:32px;" placeholder="이름 / 메모">
                <button class="btn btn-primary" onclick="window._lb.addExcludedId()">추가 / 수정</button>
              </div>
              <div class="lb-excl-list">
                <table>
                  <thead><tr><th>제외 ID</th><th>이름 / 메모</th><th style="width:70px;">삭제</th></tr></thead>
                  <tbody id="lb-excl-tbody"></tbody>
                </table>
              </div>
            </div>

            <!-- 탭 2: 자동 갱신 -->
            <div id="lb-stab-auto" style="display:none;">
              <div class="form-group">
                <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:var(--text-main);">
                  <input type="checkbox" id="lb-set-auto-en"> 현황 자동 갱신 사용 (당일 조회 시에만 동작)
                </label>
              </div>
              <div class="form-group" style="max-width:240px;">
                <label>갱신 주기 (분)</label>
                <input type="number" id="lb-set-auto-min" class="form-control" min="1" max="60" value="3">
              </div>
              <p style="font-size:11.5px;color:var(--text-sub);line-height:1.5;margin-bottom:12px;">
                • 30초 이내에 이미 갱신된 이력이 있으면 중복 조회하지 않고 저장된 최신 데이터를 불러옵니다.<br>
                • 이 설정은 현재 브라우저에만 저장됩니다.
              </p>
              <button class="btn btn-primary" onclick="window._lb.saveAutoSettings()">자동 갱신 저장</button>
            </div>

            <!-- 탭 3: SQL 쿼리 & 출근부 경로 -->
            <div id="lb-stab-sql" style="display:none;">
              <div id="lb-sql-role-note" style="display:none;background:#FEF3C7;color:#92400E;padding:8px 11px;border-radius:4px;font-size:12px;margin-bottom:10px;">
                읽기 전용 모드입니다. 조회 쿼리 및 출근부 경로 수정은 ADMIN 권한에서만 가능합니다.
              </div>
              <div class="form-group">
                <label>출근부 파일 경로 (SharePoint URL 또는 로컬 경로)</label>
                <input type="text" id="lb-set-roster-src" class="form-control" placeholder="https://teamsite.maerskgroup.com/... 또는 C:\...">
                <div class="helper-txt">로컬 환경 설정에 경로가 별도 지정된 경우 해당 경로가 우선 적용됩니다.</div>
              </div>
              <div class="form-group">
                <label>타각 현황 조회 쿼리 (@EventDate1, @StorerKey 자동 치환)</label>
                <textarea id="lb-set-sql" class="lb-sql-area" spellcheck="false"></textarea>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <button id="lb-btn-sql-reset" class="btn btn-danger-outline" onclick="window._lb.resetDefaultSql()">기본 쿼리로 복구</button>
                <button id="lb-btn-sql-save" class="btn btn-primary" onclick="window._lb.saveSqlConfig()">쿼리 및 경로 저장</button>
              </div>
            </div>
          </div>
          <div class="modal-ft">
            <button class="btn btn-outline" onclick="window.closeModal('modal-labor-settings')">닫기</button>
          </div>
        </div>
      </div>
    `;

    renderColgroup();
    bindGlobalEvents();
    applyAutoTimer();
    checkBridgeHeartbeat();
    await loadFromSupabase(false);
  };

  function cleanupListenersAndTimers() {
    L.mounted = false;
    L.resizing = null;
    document.body.classList.remove('lb-resizing-col');
    if (L.autoTimer) { clearInterval(L.autoTimer); L.autoTimer = null; }
    if (L.hbTimer) { clearInterval(L.hbTimer); L.hbTimer = null; }
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onDocKeydown);
    document.removeEventListener('mousemove', onDocMouseMove);
    document.removeEventListener('mouseup', onDocMouseUp);
  }
  window.cleanupLaborTimers = cleanupListenersAndTimers;

  function bindGlobalEvents() {
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onDocKeydown);
    document.addEventListener('mousemove', onDocMouseMove);
    document.addEventListener('mouseup', onDocMouseUp);
  }

  function onDocClick(e) {
    if (!L.mounted) return;
    const fp = document.getElementById('lb-filter-pop');
    if (fp && fp.classList.contains('open') && !fp.contains(e.target) && !e.target.closest('.lb-col-filterable')) {
      fp.classList.remove('open');
    }
    const ctx = document.getElementById('lb-ctx');
    if (ctx && ctx.classList.contains('open') && !ctx.contains(e.target)) {
      ctx.classList.remove('open');
    }
  }

  function onDocMouseMove(e) {
    if (!L.mounted || !L.resizing) return;
    const { colIdx, startX, startW } = L.resizing;
    const delta = e.clientX - startX;
    const newW = Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, Math.round(startW + delta)));
    L.colWidths[colIdx] = newW;
    applyColWidthsToDom();
  }

  function onDocMouseUp() {
    L.isDragging = false;
    if (L.resizing) {
      if (L.resizing.handleEl) L.resizing.handleEl.classList.remove('active');
      L.resizing = null;
      L.lastResizeAt = Date.now();
      document.body.classList.remove('lb-resizing-col');
      saveColWidths();
    }
  }

  function startColResize(e, colIdx) {
    e.stopPropagation();
    e.preventDefault();
    closeFilterPop();
    closeCtxMenu();
    const ths = document.querySelectorAll('#lb-thead th');
    if (ths.length === COL_NAMES.length) {
      ths.forEach((th, idx) => {
        if (th.offsetWidth >= MIN_COL_WIDTH) L.colWidths[idx] = th.offsetWidth;
      });
      applyColWidthsToDom();
    }
    const handleEl = e.currentTarget;
    if (handleEl) handleEl.classList.add('active');
    L.resizing = {
      colIdx,
      startX: e.clientX,
      startW: L.colWidths[colIdx] || DEFAULT_COL_WIDTHS[colIdx],
      handleEl
    };
    document.body.classList.add('lb-resizing-col');
  }

  function resetSingleColWidth(e, colIdx) {
    e.stopPropagation();
    e.preventDefault();
    L.colWidths[colIdx] = DEFAULT_COL_WIDTHS[colIdx];
    L.lastResizeAt = Date.now();
    applyColWidthsToDom();
    saveColWidths();
    window.showToast(`[${COL_NAMES[colIdx]}] 열 너비가 기본값으로 복원되었습니다.`);
  }

  function resetAllColWidths() {
    L.colWidths = DEFAULT_COL_WIDTHS.slice();
    applyColWidthsToDom();
    saveColWidths();
    window.showToast('컬럼 너비가 초기화되었습니다.');
  }

  function onDocKeydown(e) {
    if (!L.mounted) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (document.querySelector('.modal-backdrop.open')) return;

    if (e.key === 'Escape') {
      closeFilterPop();
      closeCtxMenu();
      return;
    }
    if (e.ctrlKey && !e.altKey && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      selectAllRows();
    } else if (e.ctrlKey && e.shiftKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      copyRows(true);
    } else if (e.ctrlKey && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      copyRows(false);
    } else if (e.altKey && !e.ctrlKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      if (L.lastRowIdx >= 0 && L.lastColIdx >= 0) copyCell(L.lastRowIdx, L.lastColIdx);
    }
  }

  // ================= 브릿지 상태 & 작업 요청 =================
  async function checkBridgeHeartbeat() {
    if (!L.mounted) return;
    const el = document.getElementById('lb-bridge-badge');
    if (!el) return;
    try {
      const rows = await window.sceFetch('bridge_heartbeats?order=last_seen_at.desc&limit=1');
      if (rows && rows.length) {
        const hb = rows[0];
        const ageSec = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
        L.bridgeOnline = ageSec >= -30 && ageSec <= 150;
        L.bridgeHost = hb.host_name || hb.bridge_id || '';
        el.className = 'lb-bridge-pill ' + (L.bridgeOnline ? 'online' : 'offline');
        el.title = (L.bridgeOnline ? (L.bridgeHost ? `동기화 (${L.bridgeHost})` : '동기화') : '비동기화') + ' — 클릭하여 상태 재확인';
        el.innerHTML = `<span class="lb-bridge-dot"></span><span>${L.bridgeOnline ? '동기화' : '비동기화'}</span>`;
      } else {
        L.bridgeOnline = false;
        el.className = 'lb-bridge-pill offline';
        el.title = '비동기화 — 클릭하여 상태 재확인';
        el.innerHTML = '<span class="lb-bridge-dot"></span><span>비동기화</span>';
      }
    } catch (e) {}
  }

  function setProgress(msg) {
    const el = document.getElementById('lb-progress');
    if (!el) return;
    if (!msg) {
      el.classList.remove('show');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.add('show');
    }
  }

  function setButtonsDisabled(flag) {
    L.busy = flag;
    ['lb-btn-roster', 'lb-btn-stamp', 'lb-btn-shiftee', 'lb-btn-reload'].forEach((id) => {
      const b = document.getElementById(id);
      if (b) b.disabled = flag;
    });
  }

  async function enqueueAndWaitBridgeJob(jobType, payload, label) {
    const created = await window.sceFetch('bridge_jobs', {
      method: 'POST',
      headers: { 'Prefer': 'return=representation' },
      body: JSON.stringify({
        storerkey: L.storerkey,
        job_type: jobType,
        payload,
        status: 'PENDING',
        requested_by: getUserLoginId()
      })
    });
    if (!created || !created.length) throw new Error('조회 요청 등록에 실패했습니다.');
    const jobId = created[0].id;
    const startAt = Date.now();
    const timeoutMs = 170000;
    let lastStatus = 'PENDING';

    while (Date.now() - startAt < timeoutMs) {
      if (!L.mounted) return null;
      const elapsed = Math.floor((Date.now() - startAt) / 1000);
      setProgress(`${label} ${lastStatus === 'RUNNING' ? '조회 중' : '대기 중'} (${elapsed}초)`);
      await new Promise((r) => setTimeout(r, 1200));
      const rows = await window.sceFetch(`bridge_jobs?id=eq.${jobId}&limit=1`);
      if (!rows || !rows.length) continue;
      const j = rows[0];
      lastStatus = j.status;
      if (j.status === 'DONE') return j.result;
      if (j.status === 'ERROR') throw new Error(j.error_message || '조회 처리 오류');
    }
    throw new Error('응답 시간이 초과되었습니다. 동기화 상태를 확인해 주세요.');
  }

  async function syncRosterRemote() {
    if (L.busy) return;
    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      if (!confirm('현재 비동기화 상태입니다. 그래도 조회를 요청하시겠습니까?')) return;
    }
    setButtonsDisabled(true);
    setProgress('출근부 조회 요청 중...');
    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_ROSTER_SYNC',
        { storerkey: L.storerkey, work_date: L.workDate },
        '출근부'
      );
      if (!L.mounted) return;
      await loadFromSupabase(false);
      window.showToast(`출근부 갱신 완료 (${res ? res.rosterCount : 0}명 · ${res ? res.sourceLabel : ''})`);
    } catch (err) {
      window.showToast('출근부 갱신 실패: ' + err.message, 'err');
    } finally {
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  async function syncStampsRemote(isAuto) {
    if (L.busy) return;
    setButtonsDisabled(true);
    try {
      if (isAuto) {
        const metaRows = await window.sceFetch(
          `labor_sync_meta?storerkey=eq.${encodeURIComponent(L.storerkey)}&work_date=eq.${encodeURIComponent(L.workDate)}&limit=1`
        );
        if (metaRows && metaRows[0] && metaRows[0].stamp_synced_at) {
          const diffSec = (Date.now() - new Date(metaRows[0].stamp_synced_at).getTime()) / 1000;
          if (diffSec < 30) {
            await loadFromSupabase(false);
            return;
          }
        }
      }

      if (!isAuto) {
        await checkBridgeHeartbeat();
        if (!L.bridgeOnline) {
          if (!confirm('현재 비동기화 상태입니다. 그래도 조회를 요청하시겠습니까?')) return;
        }
      }
      setProgress('타각 현황 조회 요청 중...');
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_STAMP_QUERY',
        { storerkey: L.storerkey, work_date: L.workDate },
        '타각 현황'
      );
      if (!L.mounted) return;
      await loadFromSupabase(false);
      if (!isAuto) {
        window.showToast(`타각 현황 갱신 완료 (작업자 ${res ? res.userCount : 0}명)`);
      }
    } catch (err) {
      window.showToast('현황 갱신 실패: ' + err.message, 'err');
    } finally {
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  async function syncShifteeRemote() {
    if (L.busy) return;
    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      if (!confirm('현재 비동기화 상태입니다. 그래도 시프티 갱신을 요청하시겠습니까?')) return;
    }
    setButtonsDisabled(true);
    setProgress('시프티 데이터 수집 요청 중...');
    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_SHIFTEE_SYNC',
        { storerkey: L.storerkey, work_date: L.workDate, requested_by: getUserLoginId() },
        '시프티'
      );
      if (!L.mounted) return;
      await loadFromSupabase(false);
      const dayCnt = res && res.work_date_count != null ? res.work_date_count : 0;
      const totCnt = res && res.total_count != null ? res.total_count : 0;
      window.showToast(`시프티 갱신 완료 (${L.workDate}: ${dayCnt}건 · 2일 합계 ${totCnt}건)`);
    } catch (err) {
      await loadFromSupabase(false).catch(() => {});
      window.showToast('시프티 갱신 실패: ' + err.message, 'err');
    } finally {
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  // ================= Supabase 공유 데이터 로드 =================
  async function loadFromSupabase(showNotify) {
    const sk = encodeURIComponent(L.storerkey);
    const wd = encodeURIComponent(L.workDate);
    try {
      const [rosters, stamps, excluded, metas, shifteeRows, shifteeMetas] = await Promise.all([
        window.sceFetch(`labor_rosters?storerkey=eq.${sk}&work_date=eq.${wd}&order=row_seq.asc&limit=5000`),
        window.sceFetch(`labor_stamps?storerkey=eq.${sk}&work_date=eq.${wd}&limit=5000`),
        window.sceFetch(`labor_excluded_ids?storerkey=eq.${sk}&order=worker_id.asc&limit=2000`),
        window.sceFetch(`labor_sync_meta?storerkey=eq.${sk}&work_date=eq.${wd}&limit=1`),
        window.sceFetch(`labor_shiftee?work_date=eq.${wd}&limit=5000`).catch(() => []),
        window.sceFetch(`labor_shiftee_meta?work_date=eq.${wd}&limit=1`).catch(() => [])
      ]);

      L.rosterData = rosters || [];
      L.stampMap = new Map();
      (stamps || []).forEach((s) => L.stampMap.set(String(s.worker_id || '').toUpperCase(), s));

      L.excludedMap = new Map();
      (excluded || []).forEach((ex) => L.excludedMap.set(String(ex.worker_id || '').toUpperCase(), ex.memo || ''));

      L.meta = (metas && metas.length) ? metas[0] : null;
      L.shifteeRows = Array.isArray(shifteeRows) ? shifteeRows : [];
      L.shifteeMeta = (Array.isArray(shifteeMetas) && shifteeMetas.length) ? shifteeMetas[0] : null;
      L.shifteeLoaded = L.shifteeRows.length > 0 || !!(L.shifteeMeta && L.shifteeMeta.synced_at && !L.shifteeMeta.last_error);

      rebuildAndRender();
      if (showNotify) window.showToast('최신 현황을 불러왔습니다.');
    } catch (err) {
      window.showToast('데이터 로드 오류: ' + err.message, 'err');
    }
  }

  // ================= 시프티 매칭 & EM 포맷 유틸 =================
  function normShifteeId(v) {
    return String(v == null ? '' : v).trim().toUpperCase();
  }

  function normShifteeName(v) {
    return String(v == null ? '' : v).replace(/\s+/g, '').trim().toUpperCase();
  }

  function formatShifteeNum(v) {
    if (v === null || v === undefined || v === '') return '';
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    return String(Math.round(n * 100) / 100);
  }

  function formatShifteeClockRange(s) {
    if (!s) return '';
    const ci = String(s.actual_clock_in || '').trim();
    const co = String(s.actual_clock_out || '').trim();
    if (ci && co) return `${ci}~${co}`;
    if (ci && !co) return `${ci}~미퇴근`;
    if (!ci && co) return `미출근~${co}`;
    return '';
  }

  function formatShifteeLeave(s) {
    if (!s) return '';
    const lv = String(s.leave_name || '').trim();
    const nt = String(s.note || '').trim();
    if (lv && nt) return `${lv} (${nt})`;
    return lv || nt || '';
  }

  function shifteeRowPriority(s) {
    if (!s) return -1;
    const st = String(s.stamp_status || '');
    let score = 0;
    if (st === '정상타각') score += 50;
    else if (st === '퇴근미타각') score += 45;
    else if (st === '정상타각(일정외)') score += 40;
    else if (st === '미타각(부분휴가)') score += 30;
    else if (st === '미타각(일정만)') score += 25;
    else if (st.startsWith('휴가')) score += 10;
    if (s.working_hours != null && Number(s.working_hours) > 0) score += 15;
    if (s.actual_clock_in) score += 10;
    return score;
  }

  function pickBestShifteeRow(candidates, preferFL) {
    if (!candidates || !candidates.length) return null;
    if (candidates.length === 1) return candidates[0];
    return candidates.slice().sort((a, b) => {
      const aFl = /^FL\b/i.test(String(a.location_name || '')) ? 1 : 0;
      const bFl = /^FL\b/i.test(String(b.location_name || '')) ? 1 : 0;
      if (preferFL !== null && aFl !== bFl) return preferFL ? (bFl - aFl) : (aFl - bFl);
      return shifteeRowPriority(b) - shifteeRowPriority(a);
    })[0];
  }

  function buildShifteeIndexes() {
    const byUid = new Map();
    const byName = new Map();
    for (const s of L.shifteeRows) {
      const uid = normShifteeId(s.shiftee_uid);
      if (uid) {
        if (!byUid.has(uid)) byUid.set(uid, []);
        byUid.get(uid).push(s);
      }
      const nm = normShifteeName(s.emp_name);
      if (nm) {
        if (!byName.has(nm)) byName.set(nm, []);
        byName.get(nm).push(s);
      }
    }
    return { byUid, byName };
  }

  function matchShifteeForRow(workerType, workerId, workerName, idx, matchedEmpIds, matchedRowIds) {
    if (!L.shifteeRows.length) return null;
    const uType = String(workerType || '').toUpperCase();
    const nId = normShifteeId(workerId);
    const nName = normShifteeName(workerName);
    const validId = nId && nId !== '(ID미배정)';
    const validName = nName && nName !== '(출근부없음)';

    let found = null;
    if (uType === 'TEMP') {
      if (validName && idx.byName.has(nName)) {
        found = pickBestShifteeRow(idx.byName.get(nName), false);
      }
      if (!found && validId && idx.byUid.has(nId)) {
        found = pickBestShifteeRow(idx.byUid.get(nId), false);
      }
    } else if (uType === 'FL') {
      if (validId && idx.byUid.has(nId)) {
        found = pickBestShifteeRow(idx.byUid.get(nId), true);
      }
      if (!found && validName && idx.byName.has(nName)) {
        found = pickBestShifteeRow(idx.byName.get(nName), true);
      }
    } else {
      if (validId && idx.byUid.has(nId)) {
        found = pickBestShifteeRow(idx.byUid.get(nId), null);
      }
      if (!found && validName && idx.byName.has(nName)) {
        found = pickBestShifteeRow(idx.byName.get(nName), null);
      }
    }

    if (found) {
      if (found.id != null) matchedRowIds.add(found.id);
      if (found.shiftee_emp_id) matchedEmpIds.add(String(found.shiftee_emp_id));
    }
    return found;
  }

  function shifteeColsFromMatch(s) {
    if (!L.shifteeLoaded && !L.shifteeRows.length) {
      return ['-', '', '', '', '', '', '', '', ''];
    }
    if (!s) {
      return ['미매칭', '', '', '', '', '', '', '', ''];
    }
    return [
      s.stamp_status || '-',
      s.shift_label || '',
      formatShifteeNum(s.working_hours),
      s.start_time || '',
      s.end_time || '',
      formatShifteeNum(s.ot_hours),
      formatShifteeLeave(s),
      formatShifteeClockRange(s),
      s.location_name || ''
    ];
  }

  function shifteeBadgeClass(st) {
    if (!st || st === '-') return 'lb-sft-none';
    if (st === '미매칭') return 'lb-sft-miss';
    if (st.startsWith('정상타각')) return 'lb-sft-ok';
    if (st === '퇴근미타각') return 'lb-sft-open';
    if (st.startsWith('휴가')) return 'lb-sft-leave';
    return 'lb-sft-warn';
  }

  function isShifteeClockedIn(s) {
    if (!s) return false;
    if (String(s.actual_clock_in || '').trim()) return true;
    const st = String(s.stamp_status || '');
    return st === '정상타각' || st === '정상타각(일정외)' || st === '퇴근미타각';
  }

  // ================= 7단계 상태 분류 & 렌더링 =================
  function rebuildAndRender() {
    const isToday = L.workDate === todayYMD();
    const isDBLoaded = !!(L.meta && L.meta.stamp_synced_at) || L.stampMap.size > 0;

    const rosterIdSet = new Set();
    L.rosterData.forEach((item) => rosterIdSet.add(String(item.worker_id || '').toUpperCase()));

    const sftIdx = buildShifteeIndexes();
    const matchedEmpIds = new Set();
    const matchedRowIds = new Set();

    const buckets = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };

    // [A] 출근부 기준 매칭 (LEFT JOIN: MWMS 타각 현황 유지 + 시프티 데이터 병합)
    for (const item of L.rosterData) {
      const id = String(item.worker_id || '(ID미배정)').toUpperCase();
      const st = isDBLoaded ? L.stampMap.get(id) : null;
      const isExcluded = L.excludedMap.has(id);

      let statusText = '';
      let taskText = '-';
      let hourText = '-';
      let bucket = 5;

      if (!isDBLoaded) {
        if (isExcluded) {
          statusText = '타각제외';
          taskText = L.excludedMap.get(id) || '제외 등록';
          bucket = 7;
        } else {
          statusText = '현황 미조회';
          bucket = 1;
        }
      } else if (!st) {
        if (isExcluded) {
          statusText = '타각제외';
          taskText = L.excludedMap.get(id) || '제외 등록';
          bucket = 7;
        } else {
          statusText = '미타각';
          bucket = 1;
        }
      } else {
        hourText = formatActivityTime(st, L.workDate, isToday);
        if (st.has_start) {
          statusText = isToday ? '타각중 (미종료)' : '타각 미종료';
          taskText = st.start_task || '-';
          bucket = 3;
        } else if (isExcluded) {
          statusText = '타각제외';
          taskText = st.last_any_task || '-';
          bucket = 7;
        } else if (isToday) {
          const idleMin = minutesSince(st.last_any_time);
          if (idleMin < 60) {
            if (st.last_any_type === 'WMS') {
              statusText = 'PDA 최근이력';
              taskText = st.latest_wms_task || '-';
              bucket = 5;
            } else {
              statusText = '타각 종료 완료';
              taskText = st.latest_end_task || '-';
              bucket = 6;
            }
          } else {
            if (st.last_any_type === 'END') {
              statusText = '공백(1h+·종료)';
              taskText = st.latest_end_task || '-';
            } else {
              statusText = '공백(1h+·PDA)';
              taskText = st.latest_wms_task || '-';
            }
            bucket = 2;
          }
        } else {
          if (st.last_any_type === 'WMS') {
            statusText = 'PDA 작업이력';
            taskText = st.latest_wms_task || '-';
            bucket = 5;
          } else {
            statusText = '타각 종료 완료';
            taskText = st.latest_end_task || '-';
            bucket = 6;
          }
        }
      }

      const sftMatch = matchShifteeForRow(
        item.worker_type, id, item.worker_name, sftIdx, matchedEmpIds, matchedRowIds
      );

      buckets[bucket].push([
        '', statusText, item.worker_type || '', item.team || '', id,
        item.worker_name || '', item.detail || '', item.note || '', taskText, hourText,
        ...shifteeColsFromMatch(sftMatch)
      ]);
    }

    // [B] DB에는 있으나 출근부에 없는 ID
    if (isDBLoaded) {
      for (const [dbID, st] of L.stampMap.entries()) {
        if (rosterIdSet.has(dbID)) continue;
        const isExcluded = L.excludedMap.has(dbID);
        const hourText = formatActivityTime(st, L.workDate, isToday);
        const taskText = (st.has_start ? st.start_task : st.last_any_task) || '-';

        let dbDetail = 'PDA 작업이력';
        if (st.has_start) dbDetail = '705 타각중(미종료)';
        else if (st.last_any_type === 'END') dbDetail = '705 종료 완료';

        const memoName = isExcluded ? (L.excludedMap.get(dbID) || '제외 등록') : '(출근부 없음)';
        const sftMatch = matchShifteeForRow(
          '미등록', dbID, isExcluded ? memoName : '', sftIdx, matchedEmpIds, matchedRowIds
        );

        if (isExcluded) {
          buckets[7].push([
            '', '타각제외', '미등록', '-', dbID, memoName, dbDetail, '출근부 없음', taskText, hourText,
            ...shifteeColsFromMatch(sftMatch)
          ]);
        } else {
          buckets[4].push([
            '', '추가 사용 ID', '미등록', '-', dbID, '(출근부 없음)', dbDetail, '제외 대상 시 우클릭 등록', taskText, hourText,
            ...shifteeColsFromMatch(sftMatch)
          ]);
        }
      }
    }

    // [C] 출근부 미등록(시프티 출근): 시프티 출근 타각은 있으나 MWMS 타각 현황에 매칭되지 않은 인원
    L.shifteeUnmatchedRows = L.shifteeRows
      .filter((s) => {
        if (!isShifteeClockedIn(s)) return false;
        if (s.id != null && matchedRowIds.has(s.id)) return false;
        if (s.shiftee_emp_id && matchedEmpIds.has(String(s.shiftee_emp_id))) return false;
        return true;
      })
      .sort((a, b) => {
        const cCmp = String(a.center_group || '').localeCompare(String(b.center_group || ''), 'ko');
        if (cCmp !== 0) return cCmp;
        const lCmp = String(a.location_name || '').localeCompare(String(b.location_name || ''), 'ko');
        if (lCmp !== 0) return lCmp;
        return String(a.emp_name || '').localeCompare(String(b.emp_name || ''), 'ko');
      });

    L.allRows = [
      ...buckets[1], ...buckets[2], ...buckets[3],
      ...buckets[4], ...buckets[5], ...buckets[6], ...buckets[7]
    ];

    renderUnregPanel();
    renderTable();
  }

  function renderUnregPanel() {
    const box = document.getElementById('lb-unreg-box');
    const tbody = document.getElementById('lb-unreg-tbody');
    const titleEl = document.getElementById('lb-unreg-title-txt');
    const arrowEl = document.getElementById('lb-unreg-arrow');
    if (!box || !tbody) return;

    const list = L.shifteeUnmatchedRows || [];
    if (!list.length) {
      box.classList.remove('show', 'open');
      tbody.innerHTML = '';
      return;
    }

    box.classList.add('show');
    box.classList.toggle('open', !!L.shifteeUnmatchedOpen);
    if (arrowEl) arrowEl.textContent = L.shifteeUnmatchedOpen ? '▾' : '▸';
    if (titleEl) {
      const dc1 = list.filter((s) => s.center_group === 'DC11-1').length;
      const dc2 = list.filter((s) => s.center_group === 'DC11-2').length;
      const daily = list.length - dc1 - dc2;
      titleEl.textContent = `출근부 미등록 (시프티 출근 ${list.length}명 — DC11-1: ${dc1} · DC11-2: ${dc2} · 공통/기타: ${daily})`;
    }

    tbody.innerHTML = list.map((s, i) => `
      <tr>
        <td style="text-align:center;color:var(--text-muted);">${i + 1}</td>
        <td>${esc(s.center_group || '')}</td>
        <td>${esc(s.location_name || '')}</td>
        <td>${esc(s.position_name || '')}</td>
        <td style="font-weight:700;">${esc(s.shiftee_uid || '-')}</td>
        <td style="font-weight:700;">${esc(s.emp_name || '')}</td>
        <td><span class="lb-sft ${shifteeBadgeClass(s.stamp_status)}">${esc(s.stamp_status || '-')}</span></td>
        <td>${esc(s.shift_label || '')}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">${esc(formatShifteeNum(s.working_hours))}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.start_time || '')}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.end_time || '')}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;">${esc(formatShifteeNum(s.ot_hours))}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(formatShifteeClockRange(s))}</td>
        <td>${esc(formatShifteeLeave(s))}</td>
      </tr>
    `).join('');
  }

  function toggleUnregPanel(forceOpen) {
    L.shifteeUnmatchedOpen = (typeof forceOpen === 'boolean') ? forceOpen : !L.shifteeUnmatchedOpen;
    renderUnregPanel();
  }

  function rowMatchesFilters(row, skipCol) {
    for (const key of Object.keys(L.colFilters)) {
      const cIdx = Number(key);
      if (cIdx === skipCol) continue;
      const allowed = L.colFilters[cIdx];
      if (!allowed.has(normFilterVal(row[cIdx]))) return false;
    }
    return true;
  }

  function statusBadgeClass(st) {
    if (st === '미타각') return 'lb-st-miss';
    if (st === '현황 미조회') return 'lb-st-wait';
    if (st.includes('공백')) return 'lb-st-gap';
    if (st === '타각중 (미종료)' || st === '타각 미종료') return 'lb-st-open';
    if (st === '추가 사용 ID') return 'lb-st-extra';
    if (st.includes('PDA')) return 'lb-st-pda';
    if (st === '타각 종료 완료') return 'lb-st-end';
    return 'lb-st-excl';
  }

  function renderHeader() {
    const thead = document.getElementById('lb-thead');
    if (!thead) return;
    let html = '<tr>';
    COL_NAMES.forEach((name, idx) => {
      const resizerHtml = `<span class="lb-col-resizer" data-resize-col="${idx}" title="드래그: 너비 조절 / 더블클릭: 기본 너비" onmousedown="window._lb.startColResize(event, ${idx})" ondblclick="window._lb.resetSingleColWidth(event, ${idx})" onclick="event.stopPropagation()"></span>`;
      if (idx === 0) {
        html += `<th style="text-align:center;">${esc(name)}${resizerHtml}</th>`;
      } else {
        const isFiltered = !!L.colFilters[idx];
        const isSft = idx >= SHIFTEE_COL_START;
        const isSep = idx === SHIFTEE_COL_START;
        const sortMark = L.sortCol === idx ? (L.sortDir === 'asc' ? '↑' : '↓') : '';
        const filterMark = isFiltered ? '▼' : '▽';
        const cls = [
          'lb-col-filterable',
          isFiltered ? 'filtered' : '',
          isSft ? 'lb-th-sft' : '',
          isSep ? 'lb-sft-sep' : ''
        ].filter(Boolean).join(' ');
        html += `<th class="${cls}" onclick="window._lb.openFilterPop(event, ${idx})">
          <div class="lb-th-inner">
            <span class="lb-th-label">${esc(name)}</span>
            <span class="lb-th-icons">${sortMark} ${filterMark}</span>
          </div>
          ${resizerHtml}
        </th>`;
      }
    });
    html += '</tr>';
    thead.innerHTML = html;
  }

  function renderTable() {
    renderColgroup();
    renderHeader();

    let rows = L.allRows.filter((r) => rowMatchesFilters(r, -1));
    if (L.sortCol >= 1) {
      const c = L.sortCol;
      const dir = L.sortDir === 'desc' ? -1 : 1;
      rows = rows.slice().sort((a, b) =>
        String(a[c] || '').localeCompare(String(b[c] || ''), 'ko', { numeric: true, sensitivity: 'base' }) * dir
      );
    }
    L.visibleRows = rows;
    L.selectedSet.clear();

    let cntRoster = 0, cntMissing = 0, cntWait = 0, cntGap = 0, cntOpen = 0, cntPDA = 0, cntEnded = 0, cntExtra = 0, cntExcl = 0;
    let cntSftMatched = 0, cntSftUnmatched = 0;

    const tbody = document.getElementById('lb-tbody');
    if (!rows.length) {
      const emptyMsg = L.allRows.length
        ? '필터 조건에 맞는 항목이 없습니다.'
        : '조회된 출근부/타각 데이터가 없습니다. [출근부 갱신] 또는 [현황 갱신]을 눌러 주세요.';
      tbody.innerHTML = `<tr><td colspan="${COL_NAMES.length}" class="empty-row">${esc(emptyMsg)}</td></tr>`;
    } else {
      const htmlArr = rows.map((r, i) => {
        if (r[2] !== '미등록') cntRoster++;
        const st = r[1];
        if (st === '미타각') cntMissing++;
        else if (st === '현황 미조회') cntWait++;
        else if (st.includes('공백')) cntGap++;
        else if (st === '타각중 (미종료)' || st === '타각 미종료') cntOpen++;
        else if (st === '추가 사용 ID') cntExtra++;
        else if (st.includes('PDA')) cntPDA++;
        else if (st === '타각 종료 완료') cntEnded++;
        else if (st === '타각제외') cntExcl++;

        const sftSt = r[10] || '-';
        if (L.shifteeLoaded && r[2] !== '미등록') {
          if (sftSt === '미매칭') cntSftUnmatched++;
          else if (sftSt !== '-') cntSftMatched++;
        }

        const sftCellHtml = (sftSt && sftSt !== '-')
          ? `<span class="lb-sft ${shifteeBadgeClass(sftSt)}">${esc(sftSt)}</span>`
          : `<span style="color:var(--text-muted);">-</span>`;

        return `<tr data-row="${i}">
          <td class="lb-num" data-col="0">${i + 1}</td>
          <td data-col="1" title="${esc(st)}"><span class="lb-st ${statusBadgeClass(st)}">${esc(st)}</span></td>
          <td data-col="2" title="${esc(r[2])}">${esc(r[2])}</td>
          <td data-col="3" title="${esc(r[3])}">${esc(r[3])}</td>
          <td data-col="4" title="${esc(r[4])}" style="font-weight:700;">${esc(r[4])}</td>
          <td data-col="5" title="${esc(r[5])}">${esc(r[5])}</td>
          <td data-col="6" title="${esc(r[6])}">${esc(r[6])}</td>
          <td data-col="7" title="${esc(r[7])}" style="color:var(--text-sub);">${esc(r[7])}</td>
          <td data-col="8" title="${esc(r[8])}" style="font-family:Consolas,monospace;font-size:12px;">${esc(r[8])}</td>
          <td data-col="9" title="${esc(r[9])}" style="font-variant-numeric:tabular-nums;">${esc(r[9])}</td>
          <td class="lb-sft-sep" data-col="10" title="${esc(sftSt)}">${sftCellHtml}</td>
          <td data-col="11" title="${esc(r[11])}">${esc(r[11])}</td>
          <td data-col="12" title="${esc(r[12])}" style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;">${esc(r[12])}</td>
          <td data-col="13" title="${esc(r[13])}" style="font-variant-numeric:tabular-nums;">${esc(r[13])}</td>
          <td data-col="14" title="${esc(r[14])}" style="font-variant-numeric:tabular-nums;">${esc(r[14])}</td>
          <td data-col="15" title="${esc(r[15])}" style="text-align:right;font-variant-numeric:tabular-nums;${Number(r[15]) > 0 ? 'color:#B45309;font-weight:700;' : ''}">${esc(r[15])}</td>
          <td data-col="16" title="${esc(r[16])}" style="color:#6B21A8;">${esc(r[16])}</td>
          <td data-col="17" title="${esc(r[17])}" style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${esc(r[17])}</td>
          <td data-col="18" title="${esc(r[18])}" style="color:var(--text-sub);">${esc(r[18])}</td>
        </tr>`;
      });
      tbody.innerHTML = htmlArr.join('');
      bindTableRowEvents(tbody);
    }

    // 필터/정렬 초기화 버튼 배지 (oso.js 통일)
    const fCnt = Object.keys(L.colFilters).length;
    const clearBtn = document.getElementById('lb-btn-clear');
    if (clearBtn) {
      if (fCnt > 0) clearBtn.textContent = `필터 초기화 (${fCnt})`;
      else if (L.sortCol >= 1) clearBtn.textContent = '정렬 초기화';
      else clearBtn.textContent = '필터 초기화';
    }

    // 요약 바 업데이트
    const isDBLoaded = !!(L.meta && L.meta.stamp_synced_at) || L.stampMap.size > 0;
    const totalRoster = L.rosterData.length;
    const unregCnt = L.shifteeUnmatchedRows.length;
    const sftKpiHtml = L.shifteeLoaded ? `
      <span class="lb-kpi k-sft-ok">시프티 매칭 <b>${cntSftMatched}</b></span>
      ${cntSftUnmatched > 0 ? `<span class="lb-kpi k-sft-miss">시프티 미매칭 <b>${cntSftUnmatched}</b></span>` : ''}
      ${unregCnt > 0 ? `<span class="lb-kpi k-sft-unreg" onclick="window._lb.toggleUnregPanel()" title="클릭하여 출근부 미등록(시프티 출근) 목록 펼치기/접기">출근부 미등록(시프티 출근) <b>${unregCnt}</b></span>` : ''}
    ` : '';

    const kpiEl = document.getElementById('lb-kpis');
    if (kpiEl) {
      if (!isDBLoaded) {
        kpiEl.innerHTML = `
          <span class="lb-kpi">출근 인원 <b>${cntRoster}/${totalRoster}</b></span>
          <span class="lb-kpi">현황 미조회 <b>${cntWait}</b></span>
          <span class="lb-kpi">제외 <b>${cntExcl}</b></span>
          ${sftKpiHtml}
        `;
      } else {
        kpiEl.innerHTML = `
          <span class="lb-kpi">출근 인원 <b>${cntRoster}/${totalRoster}</b></span>
          <span class="lb-kpi k-miss">미타각 <b>${cntMissing}</b></span>
          <span class="lb-kpi k-gap">공백(1h+) <b>${cntGap}</b></span>
          <span class="lb-kpi k-open">타각중/미종료 <b>${cntOpen}</b></span>
          <span class="lb-kpi">PDA <b>${cntPDA}</b></span>
          <span class="lb-kpi k-end">종료 <b>${cntEnded}</b></span>
          <span class="lb-kpi k-extra">추가ID <b>${cntExtra}</b></span>
          <span class="lb-kpi">제외 <b>${cntExcl}</b></span>
          ${sftKpiHtml}
        `;
      }
    }

    const metaEl = document.getElementById('lb-sync-meta');
    if (metaEl) {
      const rTime = L.meta && L.meta.roster_synced_at ? formatTimeHMS(L.meta.roster_synced_at) : '미로드';
      const rSrc = L.meta && L.meta.roster_source ? ` (${L.meta.roster_source})` : '';
      const sTime = L.meta && L.meta.stamp_synced_at ? formatTimeHMS(L.meta.stamp_synced_at) : '미조회';
      const sftTime = L.shifteeMeta && L.shifteeMeta.synced_at ? formatTimeHMS(L.shifteeMeta.synced_at) : '미조회';
      const sftErr = L.shifteeMeta && L.shifteeMeta.last_error ? L.shifteeMeta.last_error : '';
      const sftInfoHtml = sftErr
        ? `<span style="color:var(--danger);font-weight:700;" title="${esc(sftErr)}">시프티: 오류 (${esc(sftTime)})</span>`
        : `<span>시프티: <strong>${esc(sftTime)}</strong>${L.shifteeRows.length ? ` (${L.shifteeRows.length}건)` : ''}</span>`;
      metaEl.innerHTML = `
        <span>출근부: <strong>${esc(rTime)}</strong>${esc(rSrc)}</span>
        <span>현황: <strong>${esc(sTime)}</strong></span>
        ${sftInfoHtml}
        <span style="color:var(--text-muted);">헤더 경계 드래그: 열 너비 조절 · 더블클릭: 셀 복사</span>
      `;
    }
  }

  // ================= CSV 다운로드 (EM CSV / 전체 CSV / 미등록 CSV) =================
  function csvCell(v) {
    const s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function triggerCsvDownload(filename, headerArr, rowArrays) {
    const lines = [headerArr.map(csvCell).join(',')];
    for (const r of rowArrays) {
      lines.push(r.map(csvCell).join(','));
    }
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function downloadEmCsv() {
    if (!L.visibleRows.length) {
      window.showToast('다운로드할 데이터가 없습니다.', 'err');
      return;
    }
    const headers = [
      'DATE', 'EMPLOYEE ID', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME', 'OT HOURS',
      '이름', '직군', '배정', '타각상태', '시프티상태', '시프티휴가', '시프티출퇴근', '시프티지점', '조출·비고'
    ];
    const body = L.visibleRows.map((r) => [
      L.workDate,
      r[4] || '',
      r[11] || '',
      r[12] || '',
      r[13] || '',
      r[14] || '',
      r[15] || '',
      r[5] || '',
      r[2] || '',
      r[3] || '',
      r[1] || '',
      r[10] || '',
      r[16] || '',
      r[17] || '',
      r[18] || '',
      r[7] || ''
    ]);
    triggerCsvDownload(`EM_Timeclock_${L.workDate}_${L.storerkey}.csv`, headers, body);
    window.showToast(`EM CSV 다운로드 완료 (${body.length}건)`);
  }

  function downloadAllCsv() {
    if (!L.visibleRows.length) {
      window.showToast('다운로드할 데이터가 없습니다.', 'err');
      return;
    }
    const body = L.visibleRows.map((r, i) => [String(i + 1), ...r.slice(1)]);
    triggerCsvDownload(`MWMS_Labor_${L.workDate}_${L.storerkey}.csv`, COL_NAMES, body);
    window.showToast(`전체 CSV 다운로드 완료 (${body.length}건)`);
  }

  function downloadUnregCsv() {
    const list = L.shifteeUnmatchedRows || [];
    if (!list.length) {
      window.showToast('출근부 미등록 인원이 없습니다.', 'err');
      return;
    }
    const headers = [
      'DATE', 'UID', '성명', '센터구분', '시프티지점', '직무', '시프티상태',
      'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME', 'OT HOURS', '시프티출퇴근', '시프티휴가'
    ];
    const body = list.map((s) => [
      L.workDate,
      s.shiftee_uid || '',
      s.emp_name || '',
      s.center_group || '',
      s.location_name || '',
      s.position_name || '',
      s.stamp_status || '',
      s.shift_label || '',
      formatShifteeNum(s.working_hours),
      s.start_time || '',
      s.end_time || '',
      formatShifteeNum(s.ot_hours),
      formatShifteeClockRange(s),
      formatShifteeLeave(s)
    ]);
    triggerCsvDownload(`Shiftee_Unregistered_${L.workDate}.csv`, headers, body);
    window.showToast(`출근부 미등록 CSV 다운로드 완료 (${body.length}건)`);
  }

  function copyUnregRows() {
    const list = L.shifteeUnmatchedRows || [];
    if (!list.length) {
      window.showToast('복사할 미등록 인원이 없습니다.', 'err');
      return;
    }
    const headers = ['센터구분', '시프티지점', '직무', 'UID', '성명', '시프티상태', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME', 'OT HOURS', '시프티출퇴근', '시프티휴가'];
    const lines = [headers.join('\t')];
    for (const s of list) {
      lines.push([
        s.center_group || '', s.location_name || '', s.position_name || '',
        s.shiftee_uid || '', s.emp_name || '', s.stamp_status || '',
        s.shift_label || '', formatShifteeNum(s.working_hours), s.start_time || '',
        s.end_time || '', formatShifteeNum(s.ot_hours), formatShifteeClockRange(s), formatShifteeLeave(s)
      ].join('\t'));
    }
    copyText(lines.join('\r\n'), `출근부 미등록 ${list.length}명 복사 완료`);
  }

  // ================= 행 선택 / 드래그 / 더블클릭 / 우클릭 =================
  function syncRowHighlight() {
    const rows = document.querySelectorAll('#lb-tbody tr[data-row]');
    rows.forEach((tr) => {
      const idx = Number(tr.dataset.row);
      tr.classList.toggle('lb-sel', L.selectedSet.has(idx));
    });
  }

  function bindTableRowEvents(tbody) {
    tbody.onmousedown = function (e) {
      const td = e.target.closest('td[data-col]');
      const tr = e.target.closest('tr[data-row]');
      if (!td || !tr) return;
      const rIdx = Number(tr.dataset.row);
      const cIdx = Number(td.dataset.col);

      L.lastRowIdx = rIdx;
      L.lastColIdx = cIdx;

      if (e.button === 2) {
        if (!L.selectedSet.has(rIdx)) {
          L.selectedSet.clear();
          L.selectedSet.add(rIdx);
          syncRowHighlight();
        }
        return;
      }

      if (e.shiftKey && L.dragStartIdx >= 0) {
        L.selectedSet.clear();
        const a = Math.min(L.dragStartIdx, rIdx);
        const b = Math.max(L.dragStartIdx, rIdx);
        for (let i = a; i <= b; i++) L.selectedSet.add(i);
      } else if (e.ctrlKey || e.metaKey) {
        if (L.selectedSet.has(rIdx)) L.selectedSet.delete(rIdx);
        else L.selectedSet.add(rIdx);
        L.dragStartIdx = rIdx;
      } else {
        L.selectedSet.clear();
        L.selectedSet.add(rIdx);
        L.dragStartIdx = rIdx;
        L.isDragging = true;
      }
      syncRowHighlight();
    };

    tbody.onmouseover = function (e) {
      if (!L.isDragging) return;
      const tr = e.target.closest('tr[data-row]');
      if (!tr) return;
      const rIdx = Number(tr.dataset.row);
      L.selectedSet.clear();
      const a = Math.min(L.dragStartIdx, rIdx);
      const b = Math.max(L.dragStartIdx, rIdx);
      for (let i = a; i <= b; i++) L.selectedSet.add(i);
      syncRowHighlight();
    };

    tbody.ondblclick = function (e) {
      const td = e.target.closest('td[data-col]');
      const tr = e.target.closest('tr[data-row]');
      if (!td || !tr) return;
      copyCell(Number(tr.dataset.row), Number(td.dataset.col));
    };

    tbody.oncontextmenu = function (e) {
      const td = e.target.closest('td[data-col]');
      const tr = e.target.closest('tr[data-row]');
      if (!td || !tr) return;
      e.preventDefault();
      const rIdx = Number(tr.dataset.row);
      const cIdx = Number(td.dataset.col);
      L.lastRowIdx = rIdx;
      L.lastColIdx = cIdx;
      showCtxMenu(e.clientX, e.clientY, rIdx, cIdx);
    };
  }

  function getCellVal(rIdx, cIdx) {
    const row = L.visibleRows[rIdx];
    if (!row) return '';
    return cIdx === 0 ? String(rIdx + 1) : String(row[cIdx] || '');
  }

  function copyCell(rIdx, cIdx) {
    const val = getCellVal(rIdx, cIdx);
    copyText(val, `셀 복사 완료 [${COL_NAMES[cIdx]}]: ${val}`);
  }

  function selectAllRows() {
    L.selectedSet.clear();
    for (let i = 0; i < L.visibleRows.length; i++) L.selectedSet.add(i);
    syncRowHighlight();
    window.showToast(`전체 ${L.visibleRows.length}건 선택됨 (Ctrl+C: 행 복사 / Ctrl+Shift+C: 헤더 포함)`);
  }

  function copyRows(includeHeader) {
    const indices = Array.from(L.selectedSet).sort((a, b) => a - b);
    if (!indices.length) {
      window.showToast('복사할 행을 먼저 선택해 주세요.', 'err');
      return;
    }
    const lines = [];
    if (includeHeader) lines.push(COL_NAMES.join('\t'));
    for (const rIdx of indices) {
      const row = L.visibleRows[rIdx];
      if (!row) continue;
      const cells = [String(rIdx + 1), ...row.slice(1)];
      lines.push(cells.join('\t'));
    }
    copyText(lines.join('\r\n'), `${indices.length}건 복사 완료${includeHeader ? ' (헤더 포함)' : ''}`);
  }

  function showCtxMenu(x, y, rIdx, cIdx) {
    const ctx = document.getElementById('lb-ctx');
    if (!ctx) return;
    const cellVal = getCellVal(rIdx, cIdx);
    const preview = cellVal.length > 22 ? cellVal.slice(0, 22) + '...' : cellVal;
    const row = L.visibleRows[rIdx];
    const rowId = row ? String(row[4] || '').toUpperCase() : '';
    const canExclude = rowId && rowId !== '(ID미배정)' && !L.excludedMap.has(rowId);

    let html = `
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyCell()">셀 복사 [${esc(COL_NAMES[cIdx])}: ${esc(preview)}] (더블클릭)</button>
      <div class="lb-ctx-sep"></div>
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyRows(false)">선택 행 복사 (Ctrl+C)</button>
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyRows(true)">헤더 포함 복사 (Ctrl+Shift+C)</button>
      <button class="lb-ctx-item" onclick="window._lb.ctxSelectAll()">전체 선택 (Ctrl+A)</button>
    `;
    if (canExclude) {
      html += `
        <div class="lb-ctx-sep"></div>
        <button class="lb-ctx-item" style="color:var(--ms-navy);font-weight:700;" onclick="window._lb.quickExcludeRow(${rIdx})">[${esc(rowId)}] 타각제외 목록에 등록</button>
      `;
    }
    ctx.innerHTML = html;
    ctx.classList.add('open');

    const w = ctx.offsetWidth || 240;
    const h = ctx.offsetHeight || 180;
    const left = (x + w > window.innerWidth - 10) ? Math.max(10, window.innerWidth - w - 10) : x;
    const top = (y + h > window.innerHeight - 10) ? Math.max(10, window.innerHeight - h - 10) : y;
    ctx.style.left = left + 'px';
    ctx.style.top = top + 'px';
  }

  function closeCtxMenu() {
    const ctx = document.getElementById('lb-ctx');
    if (ctx) ctx.classList.remove('open');
  }

  async function quickExcludeRow(rIdx) {
    closeCtxMenu();
    const row = L.visibleRows[rIdx];
    if (!row) return;
    const workerId = String(row[4] || '').trim().toUpperCase();
    const rawName = String(row[5] || '').trim();
    if (!workerId || workerId === '(ID미배정)') return;
    const memo = (!rawName || rawName === '(출근부 없음)') ? '추가ID 제외' : rawName;

    try {
      await window.sceFetch('labor_excluded_ids', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          storerkey: L.storerkey,
          worker_id: workerId,
          memo,
          created_by: getUserLoginId()
        })
      });
      L.excludedMap.set(workerId, memo);
      rebuildAndRender();
      window.showToast(`[${workerId}] 타각제외 목록에 등록되었습니다.`);
    } catch (err) {
      window.showToast('제외 등록 실패: ' + err.message, 'err');
    }
  }

  // ================= 엑셀 스타일 컬럼 헤더 필터 팝업 =================
  function openFilterPop(e, colIdx) {
    e.stopPropagation();
    if (Date.now() - L.lastResizeAt < 250) return;
    closeCtxMenu();
    if (!L.allRows.length) {
      window.showToast('먼저 출근부 또는 타각 현황을 불러와 주세요.', 'err');
      return;
    }

    L.activeFilterCol = colIdx;
    const counts = new Map();
    for (const r of L.allRows) {
      if (!rowMatchesFilters(r, colIdx)) continue;
      const v = normFilterVal(r[colIdx]);
      counts.set(v, (counts.get(v) || 0) + 1);
    }

    const keys = Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
    const existing = L.colFilters[colIdx];
    L.filterItems = keys.map((k) => ({
      val: k,
      cnt: counts.get(k),
      checked: !existing || existing.has(k)
    }));

    const searchInput = document.getElementById('lb-fp-search');
    if (searchInput) searchInput.value = '';
    renderFilterList('');

    const pop = document.getElementById('lb-filter-pop');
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
    if (searchInput) searchInput.focus();
  }

  function renderFilterList(query) {
    const q = String(query || '').trim().toLowerCase();
    const box = document.getElementById('lb-fp-list');
    if (!box) return;

    let shown = 0, checked = 0;
    const html = [];
    L.filterItems.forEach((it, idx) => {
      if (q && !it.val.toLowerCase().includes(q)) return;
      shown++;
      const isChk = q ? true : it.checked;
      if (isChk) checked++;
      html.push(`
        <div class="lb-fp-item">
          <label>
            <input type="checkbox" class="lb-fp-chk" data-idx="${idx}" ${isChk ? 'checked' : ''} onchange="window._lb.onFilterItemToggle(${idx}, this.checked)">
            <span class="val" title="${esc(it.val)}">${esc(it.val)}</span>
          </label>
          <span class="cnt">${it.cnt}</span>
        </div>
      `);
    });
    box.innerHTML = html.join('') || '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:12px;">검색 결과 없음</div>';

    const allChk = document.getElementById('lb-fp-all');
    if (allChk) allChk.checked = shown > 0 && shown === checked;
  }

  function onFilterItemToggle(idx, checked) {
    if (L.filterItems[idx]) L.filterItems[idx].checked = checked;
    const chks = Array.from(document.querySelectorAll('#lb-fp-list .lb-fp-chk'));
    const allChk = document.getElementById('lb-fp-all');
    if (allChk) allChk.checked = chks.length > 0 && chks.every((c) => c.checked);
  }

  function toggleFilterAll(checked) {
    const chks = document.querySelectorAll('#lb-fp-list .lb-fp-chk');
    chks.forEach((c) => {
      c.checked = checked;
      const idx = Number(c.dataset.idx);
      if (L.filterItems[idx]) L.filterItems[idx].checked = checked;
    });
  }

  function confirmFilter() {
    const chks = Array.from(document.querySelectorAll('#lb-fp-list .lb-fp-chk:checked'));
    if (!chks.length) {
      window.showToast('최소 1개 이상의 항목을 선택해 주세요.', 'err');
      return;
    }
    const q = (document.getElementById('lb-fp-search')?.value || '').trim();
    if (!q && chks.length === L.filterItems.length) {
      delete L.colFilters[L.activeFilterCol];
    } else {
      const allowed = new Set();
      chks.forEach((c) => {
        const it = L.filterItems[Number(c.dataset.idx)];
        if (it) allowed.add(it.val);
      });
      L.colFilters[L.activeFilterCol] = allowed;
    }
    closeFilterPop();
    renderTable();
  }

  function clearCurrentColFilter() {
    delete L.colFilters[L.activeFilterCol];
    closeFilterPop();
    renderTable();
  }

  function applySort(dir) {
    L.sortCol = L.activeFilterCol;
    L.sortDir = dir;
    closeFilterPop();
    renderTable();
  }

  function clearFilters() {
    L.colFilters = {};
    L.sortCol = 0;
    L.sortDir = '';
    closeFilterPop();
    renderTable();
  }

  function closeFilterPop() {
    const pop = document.getElementById('lb-filter-pop');
    if (pop) pop.classList.remove('open');
  }

  // ================= 수동 엑셀 업로드 (SheetJS 4개 시트 파싱) =================
  function excelValToYMD(val) {
    if (val == null || val === '') return '';
    if (typeof val === 'number') {
      const base = new Date(Date.UTC(1899, 11, 30));
      base.setUTCDate(base.getUTCDate() + Math.floor(val));
      const p = (n) => String(n).padStart(2, '0');
      return `${base.getUTCFullYear()}-${p(base.getUTCMonth() + 1)}-${p(base.getUTCDate())}`;
    }
    const s = String(val).trim();
    const m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return `${m[1]}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`;
    return s;
  }

  function excelValToTimeStr(val) {
    if (val == null || val === '') return '';
    if (typeof val === 'number') {
      const frac = val - Math.floor(val);
      if (frac > 0) {
        let totalMin = Math.round(frac * 1440);
        if (totalMin >= 1440) totalMin %= 1440;
        const p = (n) => String(n).padStart(2, '0');
        return `${p(Math.floor(totalMin / 60))}:${p(totalMin % 60)}`;
      }
    }
    return String(val).trim();
  }

  function buildMoveNote(label, flagVal, timeVal, timeOnlyLabel) {
    const f = String(flagVal || '').trim();
    const t = String(timeVal || '').trim();
    if (!f && !t) return '';
    if (f) {
      const uf = f.toUpperCase();
      const base = (f === 'ㅇ' || uf === 'O' || uf === 'Y' || f === '1') ? label : `${label}:${f}`;
      return t ? `${base}(${t})` : base;
    }
    return `${timeOnlyLabel}:${t}`;
  }

  async function onManualExcelUpload(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (typeof XLSX === 'undefined') {
      window.showToast('엑셀 파서(XLSX)가 로드되지 않았습니다.', 'err');
      return;
    }

    setButtonsDisabled(true);
    setProgress(`엑셀 파일(${file.name}) 읽는 중...`);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const targetYMD = L.workDate;
      const [, tM, tD] = targetYMD.split('-').map((x) => parseInt(x, 10));
      const roster = [];

      // 1) 출근부 (Temp)
      const wsTemp = wb.Sheets['출근부'];
      if (wsTemp) {
        const rows = XLSX.utils.sheet_to_json(wsTemp, { header: 1, raw: true, defval: '' });
        if (rows.length >= 2) {
          const hdr = rows[0];
          let cDate = 0, cName = 1, cAttend = 2, cNight = 6, cTeam = 7, cDetail = 8, cNote = 9;
          let cVfMove = -1, cChgTime = -1, cHmMove = -1, cRetTime = -1, cRdtId = -1;

          hdr.forEach((v, idx) => {
            const h = String(v || '').replace(/\s+/g, '').toUpperCase();
            if (!h) return;
            if (h === '날짜') cDate = idx;
            else if (h === '이름') cName = idx;
            else if (h.includes('출근여부')) cAttend = idx;
            else if (h.includes('야간조')) cNight = idx;
            else if (h === '배정') cTeam = idx;
            else if (h.includes('세부업무')) cDetail = idx;
            else if (h.includes('조출연장')) cNote = idx;
            else if (h.includes('VF이동')) cVfMove = idx;
            else if (h.includes('변경시간')) cChgTime = idx;
            else if (h.includes('H&M이동') || h.includes('HM이동')) cHmMove = idx;
            else if (h.includes('복귀시간')) cRetTime = idx;
            else if (h.includes('RDTID')) cRdtId = idx;
          });
          if (cRdtId < 0) cRdtId = hdr.length >= 15 ? 14 : 10;

          const cellTxt = (r, c) => (c >= 0 && c < r.length) ? String(r[c] == null ? '' : r[c]).trim() : '';
          for (let i = 1; i < rows.length; i++) {
            const r = rows[i];
            if (excelValToYMD(r[cDate]) !== targetYMD) continue;
            const attend = cellTxt(r, cAttend);
            if (!attend || attend === 'x' || attend === 'X' || attend.includes('결근')) continue;

            const rawID = cellTxt(r, cRdtId);
            const parts = [];
            const baseNote = cellTxt(r, cNote);
            const night = cellTxt(r, cNight);
            if (baseNote) parts.push(baseNote);
            if (night) parts.push('야간:' + night);
            const vfTag = buildMoveNote('VF이동', cellTxt(r, cVfMove), cChgTime >= 0 ? excelValToTimeStr(r[cChgTime]) : '', '변경');
            if (vfTag) parts.push(vfTag);
            const hmTag = buildMoveNote('H&M이동', cellTxt(r, cHmMove), cRetTime >= 0 ? excelValToTimeStr(r[cRetTime]) : '', '복귀');
            if (hmTag) parts.push(hmTag);

            roster.push({
              worker_type: 'Temp',
              team: cellTxt(r, cTeam),
              worker_id: rawID ? rawID.toUpperCase() : '(ID미배정)',
              worker_name: cellTxt(r, cName),
              detail: cellTxt(r, cDetail),
              note: parts.join(' / ')
            });
          }
        }
      }

      // 2) FL 3개 시트
      const flPairs = [['FL Retail', 'Retail'], ['FL Online', 'Online'], ['FL VF', 'VF']];
      const mdRe = new RegExp(`(^|\\D)0?${tM}[-/.]0?${tD}(\\D|$)`);
      for (const [sName, teamName] of flPairs) {
        const ws = wb.Sheets[sName];
        if (!ws) continue;
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
        if (rows.length < 2) continue;
        const hdr = rows[0];
        let todayCol = -1;
        for (let c = 4; c < hdr.length; c++) {
          const cell = hdr[c];
          if (cell === '' || cell == null) continue;
          if (excelValToYMD(cell) === targetYMD || mdRe.test(String(cell).trim())) {
            todayCol = c;
            break;
          }
        }
        if (todayCol < 0) continue;

        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const rawID = String(r[0] || '').trim();
          if (!rawID) continue;
          const rawSt = String(r[todayCol] || '').replace(/\r?\n/g, ' ').trim();
          if (!/출근|조출|반차|OT|특근|대근/.test(rawSt)) continue;

          roster.push({
            worker_type: 'FL',
            team: teamName,
            worker_id: rawID.toUpperCase(),
            worker_name: String(r[1] || '').trim(),
            detail: `${String(r[2] || '').trim()}/${String(r[3] || '').trim()}`,
            note: rawSt
          });
        }
      }

      setProgress(`출근부 ${roster.length}명 저장 중...`);
      await window.sceFetch(
        `labor_rosters?storerkey=eq.${encodeURIComponent(L.storerkey)}&work_date=eq.${encodeURIComponent(targetYMD)}`,
        { method: 'DELETE' }
      );

      const insertRows = roster.map((r, idx) => Object.assign({
        storerkey: L.storerkey,
        work_date: targetYMD,
        row_seq: idx + 1
      }, r));

      for (let i = 0; i < insertRows.length; i += 300) {
        await window.sceFetch('labor_rosters', {
          method: 'POST',
          headers: { 'Prefer': 'return=minimal' },
          body: JSON.stringify(insertRows.slice(i, i + 300))
        });
      }

      await window.sceFetch('rpc/labor_upsert_sync_meta', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: L.storerkey,
          p_work_date: targetYMD,
          p_kind: 'ROSTER',
          p_source: '엑셀 업로드',
          p_count: insertRows.length
        })
      });

      await loadFromSupabase(false);
      window.showToast(`출근부 업로드 완료 (${insertRows.length}명)`);
    } catch (err) {
      window.showToast('엑셀 업로드 오류: ' + err.message, 'err');
    } finally {
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  // ================= 설정 모달 (제외 ID / 자동 갱신 / SQL 쿼리) =================
  async function openSettings() {
    switchSettingsTab(L.activeSettingsTab || 'excl');
    renderExcludedTable();

    document.getElementById('lb-set-auto-en').checked = L.autoEnabled;
    document.getElementById('lb-set-auto-min').value = L.autoMin;

    const isAdmin = getUserRole() === 'ADMIN';
    document.getElementById('lb-sql-role-note').style.display = isAdmin ? 'none' : 'block';
    document.getElementById('lb-set-roster-src').disabled = !isAdmin;
    document.getElementById('lb-set-sql').disabled = !isAdmin;
    document.getElementById('lb-btn-sql-save').style.display = isAdmin ? '' : 'none';
    document.getElementById('lb-btn-sql-reset').style.display = isAdmin ? '' : 'none';

    try {
      const rows = await window.sceFetch(`labor_sql_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}&limit=1`);
      L.sqlConfig = (rows && rows.length) ? rows[0] : null;
      document.getElementById('lb-set-roster-src').value = L.sqlConfig ? (L.sqlConfig.roster_source || '') : '';
      document.getElementById('lb-set-sql').value = L.sqlConfig ? (L.sqlConfig.sql_text || '') : '';
    } catch (err) {
      window.showToast('조회 설정 로드 실패: ' + err.message, 'err');
    }

    window.openModal('modal-labor-settings');
  }

  function switchSettingsTab(tab) {
    L.activeSettingsTab = tab;
    document.querySelectorAll('#modal-labor-settings .lb-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    ['excl', 'auto', 'sql'].forEach((t) => {
      const el = document.getElementById('lb-stab-' + t);
      if (el) el.style.display = t === tab ? 'block' : 'none';
    });
  }

  function renderExcludedTable() {
    const tbody = document.getElementById('lb-excl-tbody');
    if (!tbody) return;
    const entries = Array.from(L.excludedMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (!entries.length) {
      tbody.innerHTML = '<tr><td colspan="3" class="empty-row" style="padding:18px !important;">등록된 제외 ID가 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = entries.map(([id, memo]) => `
      <tr>
        <td style="font-weight:700;cursor:pointer;" onclick="window._lb.fillExclInput('${esc(id)}','${esc(memo)}')">${esc(id)}</td>
        <td>${esc(memo)}</td>
        <td><button class="btn btn-danger-outline btn-sm" onclick="window._lb.deleteExcludedId('${esc(id)}')">삭제</button></td>
      </tr>
    `).join('');
  }

  async function addExcludedId() {
    const idEl = document.getElementById('lb-ex-id');
    const memoEl = document.getElementById('lb-ex-memo');
    const workerId = (idEl.value || '').trim().toUpperCase();
    const memo = (memoEl.value || '').trim();
    if (!workerId) {
      window.showToast('제외할 작업자 ID를 입력하세요.', 'err');
      return;
    }
    try {
      await window.sceFetch('labor_excluded_ids', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          storerkey: L.storerkey,
          worker_id: workerId,
          memo,
          created_by: getUserLoginId()
        })
      });
      L.excludedMap.set(workerId, memo);
      idEl.value = '';
      memoEl.value = '';
      renderExcludedTable();
      rebuildAndRender();
      window.showToast(`[${workerId}] 저장 완료`);
    } catch (err) {
      window.showToast('저장 실패: ' + err.message, 'err');
    }
  }

  async function deleteExcludedId(workerId) {
    try {
      await window.sceFetch(
        `labor_excluded_ids?storerkey=eq.${encodeURIComponent(L.storerkey)}&worker_id=eq.${encodeURIComponent(workerId)}`,
        { method: 'DELETE' }
      );
      L.excludedMap.delete(workerId);
      renderExcludedTable();
      rebuildAndRender();
      window.showToast(`[${workerId}] 제외 해제되었습니다.`);
    } catch (err) {
      window.showToast('삭제 실패: ' + err.message, 'err');
    }
  }

  function applyAutoTimer() {
    if (L.autoTimer) { clearInterval(L.autoTimer); L.autoTimer = null; }
    const badge = document.getElementById('lb-auto-badge');
    if (L.autoEnabled) {
      L.autoTimer = setInterval(() => {
        if (L.mounted && L.workDate === todayYMD() && !L.busy) {
          syncStampsRemote(true);
        }
      }, L.autoMin * 60000);
      if (badge) {
        badge.className = 'lb-auto-pill on';
        badge.textContent = `자동 갱신: ON (${L.autoMin}분)`;
      }
    } else if (badge) {
      badge.className = 'lb-auto-pill';
      badge.textContent = '자동 갱신: OFF';
    }
  }

  function saveAutoSettings() {
    L.autoEnabled = !!document.getElementById('lb-set-auto-en').checked;
    L.autoMin = Math.max(1, parseInt(document.getElementById('lb-set-auto-min').value, 10) || 3);
    saveAutoConfig();
    applyAutoTimer();
    window.showToast(L.autoEnabled ? `자동 갱신 ON (${L.autoMin}분 주기)` : '자동 갱신 OFF');
  }

  async function saveSqlConfig() {
    if (getUserRole() !== 'ADMIN') return;
    const roster_source = (document.getElementById('lb-set-roster-src').value || '').trim();
    const sql_text = (document.getElementById('lb-set-sql').value || '').trim();
    if (!sql_text) {
      window.showToast('조회 쿼리 내용을 입력해 주세요.', 'err');
      return;
    }
    try {
      if (L.sqlConfig) {
        await window.sceFetch(`labor_sql_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            sql_text,
            roster_source,
            updated_by: getUserLoginId(),
            updated_at: new Date().toISOString()
          })
        });
      } else {
        await window.sceFetch('labor_sql_configs', {
          method: 'POST',
          body: JSON.stringify({
            storerkey: L.storerkey,
            facility: L.storerkey === 'HMOMNI' ? 'KRHMO' : L.storerkey,
            sql_text,
            default_sql_text: sql_text,
            roster_source,
            updated_by: getUserLoginId()
          })
        });
      }
      if (L.sqlConfig) {
        L.sqlConfig.sql_text = sql_text;
        L.sqlConfig.roster_source = roster_source;
      }
      window.showToast('조회 쿼리 및 출근부 경로가 저장되었습니다. 다음 [현황 갱신]부터 반영됩니다.');
    } catch (err) {
      window.showToast('설정 저장 실패: ' + err.message, 'err');
    }
  }

  async function resetDefaultSql() {
    if (getUserRole() !== 'ADMIN' || !L.sqlConfig || !L.sqlConfig.default_sql_text) {
      window.showToast('복구할 기본 쿼리가 없습니다.', 'err');
      return;
    }
    if (!confirm('기본 조회 쿼리로 복구하시겠습니까?')) return;
    document.getElementById('lb-set-sql').value = L.sqlConfig.default_sql_text;
    await saveSqlConfig();
  }

  // ================= 공개 이벤트 핸들러 =================
  window._lb = {
    onDateChange: async (val) => {
      if (!val) return;
      L.workDate = val;
      L.colFilters = {};
      L.sortCol = 0;
      L.sortDir = '';
      await loadFromSupabase(false);
    },
    checkBridge: async () => {
      await checkBridgeHeartbeat();
      window.showToast(L.bridgeOnline ? '동기화 연결 정상' : '현재 비동기화 상태입니다.', L.bridgeOnline ? 'ok' : 'err');
    },
    syncRosterRemote,
    syncStampsRemote: () => syncStampsRemote(false),
    syncShifteeRemote,
    toggleUnregPanel,
    downloadEmCsv,
    downloadAllCsv,
    downloadUnregCsv,
    copyUnregRows,
    loadFromSupabase,
    clearFilters,
    onManualExcelUpload,
    startColResize,
    resetSingleColWidth,
    resetAllColWidths,
    openFilterPop,
    renderFilterList,
    onFilterItemToggle,
    toggleFilterAll,
    confirmFilter,
    clearCurrentColFilter,
    applySort,
    closeFilterPop,
    copyRows,
    ctxCopyCell: () => { closeCtxMenu(); if (L.lastRowIdx >= 0 && L.lastColIdx >= 0) copyCell(L.lastRowIdx, L.lastColIdx); },
    ctxCopyRows: (hdr) => { closeCtxMenu(); copyRows(hdr); },
    ctxSelectAll: () => { closeCtxMenu(); selectAllRows(); },
    quickExcludeRow,
    openSettings,
    switchSettingsTab,
    fillExclInput: (id, memo) => {
      document.getElementById('lb-ex-id').value = id;
      document.getElementById('lb-ex-memo').value = memo;
    },
    addExcludedId,
    deleteExcludedId,
    saveAutoSettings,
    saveSqlConfig,
    resetDefaultSql
  };
})();
