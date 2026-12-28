// =========================================================
// DC11 MWMS - 작업 및 타각 현황 모듈 (labor.js v1.5.1 - 시간대 타임라인 PDA 개별 세션(교차 공정 겹침 해소) · 연속 간트 바 / 시간대 셀 표)
// - v1.3.3: 설정 > 출근부 시트 탭 추가 (엑셀 탭 동적 추가·삭제·사용 토글 + FL 출근 인정 키워드 편집)
// - v1.3.0: 시프티 2단계 권한 제어(시프티 활성화 / 시프티 전체 데이터 조회 및 다운로드) +
//           단일 CSV 다운로드 + 시프티 Raw 전체 조회·CSV 다운로드 모달 + 설정 내 ADMIN 권한 관리 탭
// - v1.2.1: 시프티(Shiftee) 근태 수동 연동 + LEFT JOIN 통합 그리드 + 출근부 미등록 패널
// =========================================================
(function () {
  const esc = window.escHtml || function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  const BASE_COL_NAMES = [
    'No.', '상태', '직군', '배정', '매칭ID',
    '이름', '세부/근태', '조출·비고', '공정코드', '활동시간'
  ];
  const SHIFTEE_COL_NAMES = [
    '시프티상태', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME',
    'OT HOURS', '시프티휴가', '시프티출퇴근', '시프티지점'
  ];
  const FULL_COL_NAMES = BASE_COL_NAMES.concat(SHIFTEE_COL_NAMES);

  const SHIFTEE_COL_START = 10;
  const BASE_DEFAULT_COL_WIDTHS = [50, 138, 68, 86, 108, 96, 130, 180, 175, 130];
  const SHIFTEE_DEFAULT_COL_WIDTHS = [118, 92, 106, 92, 92, 82, 112, 138, 150];
  const FULL_DEFAULT_COL_WIDTHS = BASE_DEFAULT_COL_WIDTHS.concat(SHIFTEE_DEFAULT_COL_WIDTHS);

  const MIN_COL_WIDTH = 42;
  const MAX_COL_WIDTH = 600;

  const AUTO_CFG_KEY = 'dc11_mwms_labor_auto_v1';
  const COL_WIDTH_KEY_V1 = 'dc11_mwms_labor_col_widths_v1';
  const COL_WIDTH_KEY_V2 = 'dc11_mwms_labor_col_widths_v2';

  const DEFAULT_ROSTER_SHEETS = [
    { name: '출근부', type: 'TEMP', team: '', enabled: true },
    { name: 'FL Retail', type: 'FL', team: 'Retail', enabled: true },
    { name: 'FL Online', type: 'FL', team: 'Online', enabled: true },
    { name: 'FL VF', type: 'FL', team: 'VF', enabled: true },
    { name: 'FL Night', type: 'FL', team: 'Night', enabled: true }
  ];
  const DEFAULT_FL_KEYWORDS = ['출근', '조출', '반차', 'OT', '특근', '대근'];
  const DEFAULT_AUTO_END_SCHEDULES = [
    { time: '18:00', label: '정규 퇴근', enabled: true },
    { time: '20:50', label: 'OT 마감', enabled: true }
  ];
  const DEFAULT_AUTO_END_CFG = {
    enabled: false,
    dry_run: true,
    rdt_host: '10.157.43.142',
    rdt_port: 8029,
    rdt_user_id: '',
    rdt_password: '',
    schedules: DEFAULT_AUTO_END_SCHEDULES.map((x) => Object.assign({}, x)),
    exclude_night: true,
    include_unregistered: true,
    respect_excluded_ids: false,
    extra_exclude_ids: []
  };

  const L = {
    mounted: false,
    storerkey: 'HMOMNI',
    workDate: '',
    perm: { view: false, raw: false },
    rosterData: [],
    stampMap: new Map(),
    excludedMap: new Map(),
    shifteeRows: [],
    shifteeMeta: null,
    shifteeMatchedRowIds: new Set(),
    shifteeMatchedEmpIds: new Set(),
    shifteeUnmatchedRows: [],
    shifteeUnmatchedOpen: false,
    shifteeLoaded: false,
    shifteeRawFiltered: [],
    permUsersCache: [],
    permSchemaMissing: false,
    rosterSheetsCfg: {
      sheets: DEFAULT_ROSTER_SHEETS.map((x) => Object.assign({}, x)),
      fl_keywords: DEFAULT_FL_KEYWORDS.slice()
    },
    rosterSheetsSchemaMissing: false,
    meta: null,
    sqlConfig: null,
    allRows: [],
    visibleRows: [],
    colFilters: {},       // { colIdx(1..N): Set<string> }
    colWidths: BASE_DEFAULT_COL_WIDTHS.slice(),
    sortCol: 0,           // 0 = 기본 버킷순, 1..N = 컬럼 인덱스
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
    activeSettingsTab: 'excl',
    autoEndCfg: Object.assign({}, DEFAULT_AUTO_END_CFG, { schedules: DEFAULT_AUTO_END_SCHEDULES.map((x) => Object.assign({}, x)) }),
    autoEndLogs: [],
    autoEndSchemaMissing: false,
    autoEndOpenLogId: null,
    autoEndRunning: false,
    viewTab: 'table',       // 'table' | 'timeline'
    tlMode: 'gantt',        // 'gantt' | 'grid'
    tlRange: 'day',         // 'day' (08~21) | 'ext' (06~23) | 'all' (00~24)
    tlSource: 'all',        // 'all' | '705' | 'wms'
    tlQuery: '',
    tlTypeFilter: '',
    tlTeamFilter: '',
    tlActiveOnly: false,
    tlTaskFilter: '',
    tlHourFilter: -1,
    tlVisibleItems: [],
    tlRowShifteeMap: new Map()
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

  function hasShifteeView() {
    return !!(L.perm && (L.perm.view || L.perm.raw));
  }

  function hasShifteeRaw() {
    return !!(L.perm && L.perm.raw);
  }

  function getColNames() {
    return hasShifteeView() ? FULL_COL_NAMES : BASE_COL_NAMES;
  }

  function getDefaultColWidths() {
    return hasShifteeView() ? FULL_DEFAULT_COL_WIDTHS : BASE_DEFAULT_COL_WIDTHS;
  }

  function getColWidthKey() {
    return hasShifteeView() ? COL_WIDTH_KEY_V2 : COL_WIDTH_KEY_V1;
  }

  async function loadUserShifteePerm() {
    const loginId = getUserLoginId();
    const u = window.mwms ? window.mwms.getUser() : null;
    let rawFlag = !!(u && u.can_shiftee_raw);
    let viewFlag = !!(u && (u.can_shiftee_view || rawFlag));
    if (loginId) {
      try {
        const rows = await window.sceFetch(
          `app_users?login_id=eq.${encodeURIComponent(loginId)}&select=can_shiftee_view,can_shiftee_raw&limit=1`
        );
        if (rows && rows.length) {
          rawFlag = !!rows[0].can_shiftee_raw;
          viewFlag = !!(rows[0].can_shiftee_view || rawFlag);
        }
      } catch (e) {
        // 컬럼 미생성 시 안전하게 기본값(비노출) 유지
        rawFlag = false;
        viewFlag = false;
      }
    }
    L.perm = { view: viewFlag, raw: rawFlag };
    if (!viewFlag) {
      for (const k of Object.keys(L.colFilters)) {
        if (Number(k) >= SHIFTEE_COL_START) delete L.colFilters[k];
      }
      if (L.sortCol >= SHIFTEE_COL_START) {
        L.sortCol = 0;
        L.sortDir = '';
      }
    }
  }

  function loadColWidths() {
    const defW = getDefaultColWidths();
    const colCnt = defW.length;
    L.colWidths = defW.slice();
    try {
      const raw = localStorage.getItem(getColWidthKey());
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length === colCnt) {
          L.colWidths = arr.map((w, idx) => {
            const n = parseInt(w, 10);
            return (isFinite(n) && n >= MIN_COL_WIDTH && n <= MAX_COL_WIDTH) ? n : defW[idx];
          });
          return;
        }
      }
      if (hasShifteeView()) {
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
      }
    } catch (e) {}
  }

  function saveColWidths() {
    try {
      localStorage.setItem(getColWidthKey(), JSON.stringify(L.colWidths));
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
    if (document.getElementById('labor-styles-v150')) return;
    ['labor-styles', 'labor-styles-v113', 'labor-styles-v120', 'labor-styles-v130'].forEach((id) => {
      const old = document.getElementById(id);
      if (old) old.remove();
    });
    const st = document.createElement('style');
    st.id = 'labor-styles-v150';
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

      /* 시프티 Raw 모달 & 권한 관리 스타일 */
      .btn-sft-raw { background: #5B21B6; color: #fff; border-color: #5B21B6; }
      .btn-sft-raw:hover { background: #4C1D95; border-color: #4C1D95; }
      .lb-raw-toolbar {
        display: flex; align-items: center; justify-content: space-between;
        gap: 8px; flex-wrap: wrap; margin-bottom: 10px;
      }
      .lb-raw-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .lb-raw-filters input, .lb-raw-filters select {
        height: 30px; padding: 0 9px; border: 1px solid var(--border);
        border-radius: 4px; font-size: 12px; background: #fff; color: var(--text-main);
      }
      .lb-raw-scroll {
        max-height: 58vh; overflow: auto; border: 1px solid var(--border); border-radius: 4px;
      }
      .lb-raw-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .lb-raw-table th {
        position: sticky; top: 0; z-index: 2; background: #EEF6F6; color: #115E59;
        padding: 7px 9px; border-bottom: 1px solid var(--border); white-space: nowrap; font-weight: 700;
      }
      .lb-raw-table td {
        padding: 6px 9px; border-bottom: 1px solid var(--border-light); white-space: nowrap;
      }
      .lb-raw-table tr:hover td { background: #F5FAFD; }
      .lb-match-pill {
        display: inline-block; padding: 1px 6px; border-radius: 3px; font-size: 11px; font-weight: 700;
      }
      .lb-match-yes { background: #E6F4EA; color: #15803D; }
      .lb-match-no { background: #FCE8E6; color: #B91C1C; }
      .lb-perm-box {
        background: #F8FAFC; border: 1px solid var(--border); border-radius: 4px;
        padding: 10px 12px; margin-bottom: 12px;
      }
      .lb-ae-pill {
        font-size: 11.5px; font-weight: 700; padding: 4px 10px; border-radius: 99px;
        background: #fff; color: var(--text-sub); border: 1px solid var(--border);
        cursor: pointer;
      }
      .lb-ae-pill:hover { filter: brightness(0.96); }
      .lb-ae-pill.live { background: #ECFDF5; color: #065F46; border-color: #A7F3D0; }
      .lb-ae-pill.dry { background: #FEF3C7; color: #92400E; border-color: #FDE68A; }
      .lb-ae-card {
        background: #F8FAFC; border: 1px solid var(--border); border-radius: 5px;
        padding: 10px 12px; margin-bottom: 10px;
      }
      .lb-ae-sec-title {
        font-size: 12px; font-weight: 800; color: var(--ms-navy); margin-bottom: 7px;
      }
      .lb-ae-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .lb-ae-log-detail {
        background: #F8FAFC; padding: 8px 10px; border-top: 1px solid var(--border-light);
      }

      /* 메인 뷰 전환 탭 (현황 표 / 시간대 타임라인) */
      .lb-view-tabs {
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        margin-bottom: 8px; border-bottom: 2px solid var(--border); padding-bottom: 0;
      }
      .lb-vtab-group { display: flex; align-items: center; gap: 4px; }
      .lb-vtab {
        padding: 8px 16px; border: 1px solid transparent; border-bottom: none;
        border-radius: 5px 5px 0 0; background: transparent;
        font-size: 13px; font-weight: 700; color: var(--text-sub); cursor: pointer;
        margin-bottom: -2px; transition: background 0.12s, color 0.12s;
      }
      .lb-vtab:hover { background: #EEF4F9; color: var(--ms-navy); }
      .lb-vtab.active {
        background: #fff; color: var(--ms-navy);
        border-color: var(--border); border-top: 2px solid var(--ms-topbar);
        border-bottom: 2px solid #fff;
      }
      .lb-vtab-cnt {
        display: inline-block; margin-left: 5px; padding: 1px 6px; border-radius: 99px;
        font-size: 11px; font-weight: 700; background: #E2E8F0; color: #334155;
      }
      .lb-vtab.active .lb-vtab-cnt { background: #E0F2FE; color: #0369A1; }

      /* 타임라인 툴바 & 세그먼트 토글 */
      .lb-tl-wrap {
        background: #fff; border: 1px solid var(--border); border-radius: 4px; overflow: hidden;
      }
      .lb-tl-bar {
        padding: 9px 12px; border-bottom: 1px solid var(--border); background: #F8FAFC;
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      }
      .lb-tl-bar-left, .lb-tl-bar-right {
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
      }
      .lb-seg {
        display: inline-flex; border: 1px solid var(--border); border-radius: 4px; overflow: hidden; background: #fff;
      }
      .lb-seg button {
        padding: 4px 10px; border: none; border-right: 1px solid var(--border);
        background: transparent; font-size: 11.5px; font-weight: 700; color: var(--text-sub);
        cursor: pointer; white-space: nowrap;
      }
      .lb-seg button:last-child { border-right: none; }
      .lb-seg button:hover { background: #F1F5F9; color: var(--ms-navy); }
      .lb-seg button.active { background: var(--ms-navy); color: #fff; }
      .lb-tl-input {
        height: 28px; padding: 0 8px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12px; background: #fff; color: var(--text-main);
      }
      .lb-tl-legend {
        padding: 6px 12px; border-bottom: 1px solid var(--border-light); background: #fff;
        display: flex; align-items: center; gap: 5px; overflow-x: auto; white-space: nowrap;
        font-size: 11px;
      }
      .lb-tl-chip {
        display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
        border-radius: 99px; border: 1px solid #CBD5E1; background: #fff;
        font-size: 11px; font-weight: 700; color: #334155; cursor: pointer; flex-shrink: 0;
      }
      .lb-tl-chip:hover { filter: brightness(0.95); }
      .lb-tl-chip.active { box-shadow: 0 0 0 2px #0F172A; }
      .lb-tl-chip-dot { width: 8px; height: 8px; border-radius: 2px; display: inline-block; flex-shrink: 0; }
      .lb-tl-warn {
        display: none; padding: 7px 12px; background: #FEF3C7; color: #92400E;
        border-bottom: 1px solid #FDE68A; font-size: 12px; font-weight: 600;
      }
      .lb-tl-warn.show { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }

      /* 타임라인 스크롤 컨테이너 */
      .lb-tl-scroll {
        max-height: calc(100vh - 335px); min-height: 360px; overflow: auto; position: relative;
      }

      /* 간트 모드 테이블/그리드 */
      .lb-gantt-tbl {
        border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: 12px;
      }
      .lb-gantt-tbl th, .lb-gantt-tbl td {
        border-right: 1px solid var(--border-light); border-bottom: 1px solid var(--border-light);
        padding: 0; box-sizing: border-box;
      }
      .lb-gantt-tbl thead th {
        position: sticky; top: 0; z-index: 8; background: #F4F7FA; color: var(--text-sub);
        font-weight: 700; height: 30px; border-bottom: 1px solid var(--border);
      }
      .lb-gantt-tbl thead tr.lb-tl-cnt-row th {
        top: 30px; z-index: 7; height: 24px; background: #FAFBFD;
        font-size: 11px; font-weight: 700; color: #334155; border-bottom: 1px solid var(--border);
      }
      .lb-tl-sticky {
        position: sticky; background: #fff; z-index: 4;
      }
      .lb-gantt-tbl thead th.lb-tl-sticky {
        z-index: 12 !important; background: #F4F7FA;
      }
      .lb-gantt-tbl thead tr.lb-tl-cnt-row th.lb-tl-sticky {
        z-index: 11 !important; background: #FAFBFD;
      }
      .lb-tl-sticky-end { border-right: 2px solid #CBD5E1 !important; }
      .lb-tl-info-cell {
        padding: 4px 6px !important; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .lb-gantt-tbl tbody tr:hover td.lb-tl-sticky { background: #F0F9FF; }
      .lb-gantt-tbl tbody tr:hover td.lb-tl-track-td { background: #F8FCFF; }

      .lb-tl-hr-th {
        text-align: center; cursor: pointer; font-variant-numeric: tabular-nums;
      }
      .lb-tl-hr-th:hover { background: #E7F1F8 !important; color: var(--ms-navy); }
      .lb-tl-hr-th.active { background: #DBEAFE !important; color: #1D4ED8 !important; }
      .lb-tl-cnt-cell {
        position: relative; text-align: center; cursor: pointer; font-variant-numeric: tabular-nums;
      }
      .lb-tl-cnt-bar {
        position: absolute; left: 2px; right: 2px; bottom: 1px; height: 4px;
        border-radius: 2px; background: #E2E8F0; overflow: hidden;
      }
      .lb-tl-cnt-fill { height: 100%; background: #0284C7; }

      /* 간트 트랙 내부 */
      .lb-tl-track {
        position: relative; height: 44px; overflow: hidden;
      }
      .lb-tl-track.compact { height: 34px; }
      .lb-tl-grid-line {
        position: absolute; top: 0; bottom: 0; width: 1px; background: #EEF2F6; pointer-events: none;
      }
      .lb-tl-half-line {
        position: absolute; top: 0; bottom: 0; width: 0; border-left: 1px dashed #F1F5F9; pointer-events: none;
      }
      .lb-tl-break-band {
        position: absolute; top: 0; bottom: 0; pointer-events: none;
        background: repeating-linear-gradient(
          -45deg, rgba(148,163,184,0.11), rgba(148,163,184,0.11) 4px,
          rgba(226,232,240,0.06) 4px, rgba(226,232,240,0.06) 8px
        );
      }
      .lb-tl-now-line {
        position: absolute; top: 0; bottom: 0; width: 2px; background: #EF4444;
        z-index: 6; pointer-events: none;
      }
      .lb-tl-sft-strip {
        position: absolute; bottom: 1px; height: 3px; border-radius: 2px;
        background: rgba(15, 118, 110, 0.55); z-index: 2; pointer-events: none;
      }
      .lb-tl-bar-705 {
        position: absolute; top: 4px; height: 19px; border-radius: 3px;
        color: #fff; font-size: 10.5px; font-weight: 700; line-height: 19px;
        padding: 0 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        box-shadow: 0 1px 2px rgba(15,23,42,0.16); cursor: pointer; z-index: 3;
        font-family: Consolas, 'Malgun Gothic', sans-serif;
      }
      .lb-tl-bar-705.is-open {
        border-radius: 3px 0 0 3px;
        border-right: 3px solid #FDE047;
        background-image: repeating-linear-gradient(
          -45deg, rgba(255,255,255,0.16), rgba(255,255,255,0.16) 6px,
          transparent 6px, transparent 12px
        );
      }
      .lb-tl-bar-705.is-prev-day { border-top-left-radius: 0; border-bottom-left-radius: 0; }
      .lb-tl-bar-705.dim, .lb-tl-bar-wms.dim { opacity: 0.2; }
      .lb-tl-bar-705.hl, .lb-tl-bar-wms.hl { box-shadow: 0 0 0 2px #0F172A; z-index: 5; }
      .lb-tl-bar-wms {
        position: absolute; top: 26px; height: 14px; border-radius: 2px;
        font-size: 9.5px; font-weight: 700; line-height: 12px;
        padding: 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        border: 1px dashed; cursor: pointer; z-index: 3;
        font-family: Consolas, 'Malgun Gothic', sans-serif;
      }
      .lb-tl-bar-wms.solo { top: 9px; height: 18px; line-height: 16px; font-size: 10px; }
      .lb-tl-bar-fallback {
        position: absolute; top: 10px; height: 16px; border-radius: 3px;
        background: #CBD5E1; color: #334155; font-size: 10px; font-weight: 700; line-height: 16px;
        padding: 0 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; z-index: 2;
      }

      /* 시간대 셀 표 (GRID) 모드 */
      .lb-grid-cell {
        padding: 3px 4px !important; vertical-align: top; cursor: pointer;
        background: #fff;
      }
      .lb-grid-cell:hover { background: #F0F9FF !important; }
      .lb-grid-cell.is-break { background: #F8FAFC; }
      .lb-grid-cell.is-hr-hl { background: #EFF6FF; }
      .lb-grid-pills { display: flex; flex-direction: column; gap: 2px; }
      .lb-gpill {
        display: block; padding: 1px 4px; border-radius: 2px; font-size: 10px; font-weight: 700;
        line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        font-family: Consolas, 'Malgun Gothic', sans-serif;
      }
      .lb-gpill.is-705 { color: #fff; }
      .lb-gpill.is-open { border-right: 3px solid #FDE047; }
      .lb-gpill.is-wms { border: 1px dashed; }
      .lb-gpill.dim { opacity: 0.2; }
      .lb-gpill.hl { box-shadow: 0 0 0 1.5px #0F172A; }

      /* 플로팅 툴팁 */
      .lb-tl-tip {
        display: none; position: fixed; z-index: 900; max-width: 310px;
        background: #0F172A; color: #F8FAFC; border-radius: 5px; padding: 8px 10px;
        font-size: 11.5px; line-height: 1.5; pointer-events: none;
        box-shadow: 0 10px 24px rgba(15,23,42,0.35);
      }
      .lb-tl-tip.show { display: block; }
      .lb-tl-tip-hd { font-weight: 800; color: #38BDF8; margin-bottom: 3px; font-size: 12px; }
      .lb-tl-tip-row { display: flex; justify-content: space-between; gap: 10px; }
      .lb-tl-tip-k { color: #94A3B8; }
      .lb-tl-tip-v { font-weight: 700; color: #fff; font-variant-numeric: tabular-nums; }
    `;
    document.head.appendChild(st);
  }

  // ================= 페이지 진입 & 정리 =================
  window.renderLaborPage = async function () {
    ensureStyles();
    cleanupListenersAndTimers();
    loadAutoConfig();

    L.mounted = true;
    L.storerkey = resolveStorer();
    if (!L.workDate) L.workDate = todayYMD();
    L.selectedSet.clear();
    L.lastRowIdx = -1;
    L.lastColIdx = -1;

    await loadUserShifteePerm();
    if (!L.mounted) return;
    loadColWidths();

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
          <span id="lb-autoend-badge" class="lb-ae-pill" style="display:none;" onclick="window._lb.openSettings('autoend')" title="클릭하여 자동 타각 종료 설정 열기">자동종료: OFF</span>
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
          <button id="lb-btn-shiftee" class="btn btn-shiftee" style="${hasShifteeView() ? '' : 'display:none;'}" onclick="window._lb.syncShifteeRemote()" title="선택한 조회일 기준으로 시프티 근태·일정을 수동 조회합니다 (전일 야간조 포함 2일 치)">시프티 갱신</button>
          <button id="lb-btn-reload" class="btn btn-outline" onclick="window._lb.loadFromSupabase(true)" title="저장된 최신 현황을 다시 불러옵니다">새로고침</button>
          <button id="lb-btn-clear" class="btn btn-outline" onclick="window._lb.clearFilters()">필터 초기화</button>
        </div>
        <div class="lb-bar-right">
          <button id="lb-btn-csv" class="btn btn-outline btn-sm" onclick="window._lb.downloadMainCsv()" title="현재 필터 적용된 현황을 CSV로 다운로드">CSV 다운로드</button>
          <button id="lb-btn-sft-raw-view" class="btn btn-sft-raw btn-sm" style="${hasShifteeRaw() ? '' : 'display:none;'}" onclick="window._lb.openShifteeRawModal()" title="타각현황 JOIN과 무관하게 시프티 전체 Raw 데이터를 조회 및 CSV 다운로드합니다">시프티 Raw 조회</button>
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

      <!-- 메인 뷰 탭: 현황 표 / 시간대 타임라인 -->
      <div class="lb-view-tabs">
        <div class="lb-vtab-group">
          <button id="lb-vtab-table" class="lb-vtab ${L.viewTab === 'table' ? 'active' : ''}" onclick="window._lb.switchViewTab('table')">
            현황 표 <span id="lb-vtab-table-cnt" class="lb-vtab-cnt">0</span>
          </button>
          <button id="lb-vtab-timeline" class="lb-vtab ${L.viewTab === 'timeline' ? 'active' : ''}" onclick="window._lb.switchViewTab('timeline')">
            시간대 타임라인 (간트 · 시간표) <span id="lb-vtab-tl-cnt" class="lb-vtab-cnt">0</span>
          </button>
        </div>
        <div id="lb-vtab-hint" style="font-size:11.5px;color:var(--text-muted);padding-bottom:4px;">
          ${L.viewTab === 'timeline'
            ? '실선: 705 타각(노란 끝선=미종료) · 점선: PDA 스캔 · 회색 음영: 휴게/점심 · 행 우클릭: ADMIN 즉시 종료'
            : '현황 표의 필터는 시간대 타임라인에도 함께 적용됩니다.'}
        </div>
      </div>

      <div id="lb-view-table" class="lb-table-wrap" style="${L.viewTab === 'table' ? '' : 'display:none;'}">
        <div class="lb-table-scroll" id="lb-table-scroll">
          <table class="lb-table" id="lb-table">
            <colgroup id="lb-colgroup"></colgroup>
            <thead id="lb-thead"></thead>
            <tbody id="lb-tbody">
              <tr><td colspan="${getColNames().length}" class="empty-row">데이터를 불러오는 중입니다...</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 시간대 타임라인 뷰 (간트 바 / 시간별 셀 표 토글) -->
      <div id="lb-view-timeline" class="lb-tl-wrap" style="${L.viewTab === 'timeline' ? '' : 'display:none;'}">
        <div class="lb-tl-bar">
          <div class="lb-tl-bar-left">
            <div class="lb-seg" title="타임라인 표시 형식 전환">
              <button id="lb-tl-m-gantt" class="${L.tlMode === 'gantt' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('mode','gantt')">연속 간트 바</button>
              <button id="lb-tl-m-grid" class="${L.tlMode === 'grid' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('mode','grid')">시간대 셀 표</button>
            </div>
            <div class="lb-seg" title="표시 시간대 범위">
              <button id="lb-tl-r-day" class="${L.tlRange === 'day' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('range','day')">주간 08~21</button>
              <button id="lb-tl-r-ext" class="${L.tlRange === 'ext' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('range','ext')">확장 06~23</button>
              <button id="lb-tl-r-all" class="${L.tlRange === 'all' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('range','all')">전체 00~24</button>
            </div>
            <div class="lb-seg" title="표시 이력 구분">
              <button id="lb-tl-s-all" class="${L.tlSource === 'all' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('source','all')">전체(705+PDA)</button>
              <button id="lb-tl-s-705" class="${L.tlSource === '705' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('source','705')">705 타각만</button>
              <button id="lb-tl-s-wms" class="${L.tlSource === 'wms' ? 'active' : ''}" onclick="window._lb.setTimelineOpt('source','wms')">PDA만</button>
            </div>
          </div>
          <div class="lb-tl-bar-right">
            <input type="text" id="lb-tl-q" class="lb-tl-input" style="width:155px;" placeholder="ID / 이름 / 배정 / 공정..." value="${esc(L.tlQuery)}" oninput="window._lb.setTimelineOpt('query', this.value)">
            <select id="lb-tl-type" class="lb-tl-input" onchange="window._lb.setTimelineOpt('type', this.value)">
              <option value="">직군 전체</option>
              <option value="FL">FL</option>
              <option value="Temp">Temp</option>
              <option value="미등록">미등록</option>
            </select>
            <select id="lb-tl-team" class="lb-tl-input" onchange="window._lb.setTimelineOpt('team', this.value)">
              <option value="">배정 전체</option>
            </select>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;color:var(--text-main);cursor:pointer;">
              <input type="checkbox" id="lb-tl-active-only" ${L.tlActiveOnly ? 'checked' : ''} onchange="window._lb.setTimelineOpt('activeOnly', this.checked)"> 활동자만
            </label>
            <button id="lb-tl-reset-btn" class="btn btn-outline btn-sm" style="display:none;" onclick="window._lb.resetTimelineFilters()">타임라인 필터 해제</button>
            <button class="btn btn-outline btn-sm" onclick="window._lb.downloadTimelineCsv()" title="현재 표시 중인 시간대별 공정표를 CSV로 다운로드">타임라인 CSV</button>
          </div>
        </div>
        <div id="lb-tl-warn" class="lb-tl-warn"></div>
        <div id="lb-tl-legend" class="lb-tl-legend"></div>
        <div id="lb-tl-scroll" class="lb-tl-scroll" onscroll="window._lb.hideTlTip()"></div>
      </div>

      <!-- 타임라인 호버 툴팁 -->
      <div id="lb-tl-tip" class="lb-tl-tip"></div>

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
              <button class="lb-tab" data-tab="sheets" onclick="window._lb.switchSettingsTab('sheets')">출근부 시트</button>
              <button class="lb-tab" data-tab="sql" onclick="window._lb.switchSettingsTab('sql')">조회 쿼리 / 출근부 경로</button>
              <button id="lb-tab-btn-autoend" class="lb-tab" data-tab="autoend" style="display:none;" onclick="window._lb.switchSettingsTab('autoend')">자동 타각 종료</button>
              <button id="lb-tab-btn-sftperm" class="lb-tab" data-tab="sftperm" style="display:none;" onclick="window._lb.switchSettingsTab('sftperm')">시프티 권한</button>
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

            <!-- 탭 3: 출근부 시트 & FL 키워드 설정 -->
            <div id="lb-stab-sheets" style="display:none;">
              <div id="lb-sheets-role-note" style="display:none;background:#FEF3C7;color:#92400E;padding:8px 11px;border-radius:4px;font-size:12px;margin-bottom:10px;">
                읽기 전용 모드입니다. 출근부 시트 및 출근 인정 키워드 수정은 ADMIN 권한에서만 가능합니다.
              </div>
              <div id="lb-sheets-schema-warn" style="display:none;background:#FCE8E6;color:#991B1B;border:1px solid #F6C7C2;border-radius:4px;padding:9px 11px;font-size:12px;margin-bottom:10px;">
                labor_sql_configs 테이블에 roster_sheets 컬럼이 아직 생성되지 않았습니다. Supabase SQL Editor에서 ALTER TABLE SQL을 먼저 실행해 주세요. (실행 전까지는 기본 5개 시트로 동작합니다)
              </div>
              <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;line-height:1.5;">
                등록된 엑셀 탭은 서버 PC 원격 <strong>[출근부 갱신]</strong>과 웹 <strong>[엑셀 업로드]</strong> 모두에 자동 반영됩니다.
              </p>

              <div id="lb-rs-add-box" class="lb-perm-box">
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                  <input type="text" id="lb-rs-name" class="form-control" style="flex:1.4;min-width:140px;height:32px;" placeholder="엑셀 탭 이름 (예: FL Return)">
                  <select id="lb-rs-type" class="form-control" style="flex:1;min-width:128px;height:32px;" onchange="window._lb.onRosterSheetTypeChange()">
                    <option value="FL">FL 날짜표형</option>
                    <option value="TEMP">Temp 리스트형</option>
                  </select>
                  <input type="text" id="lb-rs-team" class="form-control" style="flex:1;min-width:120px;height:32px;" placeholder="배정 표시명 (예: Return)">
                  <button class="btn btn-primary" onclick="window._lb.addRosterSheet()">시트 추가</button>
                </div>
                <div class="helper-txt">FL 날짜표형: A~D열(ID·이름·직책·조) + E열~ 날짜 헤더 / Temp 리스트형: 날짜·이름·출근여부·배정 열 자동 인식</div>
              </div>

              <div class="lb-excl-list" style="max-height:210px;margin-bottom:12px;">
                <table>
                  <thead>
                    <tr>
                      <th style="width:54px;text-align:center;">사용</th>
                      <th>엑셀 탭 이름</th>
                      <th style="width:115px;">양식 유형</th>
                      <th style="width:140px;">배정 표시명</th>
                      <th style="width:68px;text-align:center;">관리</th>
                    </tr>
                  </thead>
                  <tbody id="lb-rs-tbody"></tbody>
                </table>
              </div>

              <div class="form-group" style="margin-bottom:10px;">
                <label>FL 출근 인정 키워드 (쉼표로 구분 · 셀에 하나라도 포함되면 출근자로 인식)</label>
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                  <input type="text" id="lb-rs-keywords" class="form-control" style="flex:1;min-width:240px;height:32px;" placeholder="출근, 조출, 반차, OT, 특근, 대근">
                  <button id="lb-btn-rs-kw-save" class="btn btn-primary" onclick="window._lb.saveRosterKeywords()">키워드 저장</button>
                </div>
              </div>

              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:11.5px;color:var(--text-muted);">시트 추가·토글·삭제 시 즉시 저장되며 다음 [출근부 갱신]부터 적용됩니다.</span>
                <button id="lb-btn-rs-reset" class="btn btn-danger-outline btn-sm" onclick="window._lb.resetDefaultRosterSheets()">기본 시트로 복구</button>
              </div>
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

            <!-- 탭 4: 자동 타각 종료 (ADMIN 전용) -->
            <div id="lb-stab-autoend" style="display:none;">
              <div id="lb-ae-schema-warn" style="display:none;background:#FCE8E6;color:#991B1B;border:1px solid #F6C7C2;border-radius:4px;padding:9px 11px;font-size:12px;margin-bottom:10px;">
                자동 타각 종료 테이블(labor_auto_end_configs, labor_auto_end_logs)이 아직 생성되지 않았습니다. Supabase SQL Editor에서 patch_labor_auto_end.sql을 먼저 실행해 주세요.
              </div>

              <div class="lb-ae-card">
                <div class="lb-ae-sec-title">1. 자동 실행 및 모드</div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
                  <label style="display:inline-flex;align-items:center;gap:7px;font-size:13px;font-weight:800;color:var(--ms-navy);cursor:pointer;">
                    <input type="checkbox" id="lb-ae-enabled"> 자동 타각 종료 스케줄 활성화 (ON)
                  </label>
                  <div style="display:flex;align-items:center;gap:12px;font-size:12px;font-weight:700;">
                    <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#92400E;">
                      <input type="radio" name="lb-ae-mode" value="DRY"> 모의 실행 (Dry-Run · 대상만 확인)
                    </label>
                    <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;color:#065F46;">
                      <input type="radio" name="lb-ae-mode" value="LIVE"> 실제 RDT 종료 (Live)
                    </label>
                  </div>
                </div>
                <div style="font-size:11.5px;color:var(--text-sub);line-height:1.5;">
                  지정 시각에 서버 브릿지가 <strong>출근부 → 타각 현황</strong>을 자동 갱신한 뒤 미종료자(Fn705)를 RDT로 일괄 종료하고, 종료 직후 현황을 재갱신합니다.<br>
                  ※ 이미 종료된 작업자(시작 화면 <code>Fn705-St2</code>)는 자동으로 ESC 스킵되어 오시작을 방지합니다.
                </div>
              </div>

              <div class="lb-ae-card">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:7px;">
                  <div class="lb-ae-sec-title" style="margin-bottom:0;">2. RDT 접속 계정 (ADMIN 전용)</div>
                  <button type="button" id="lb-ae-test-btn" class="btn btn-outline btn-sm" onclick="window._lb.testAutoEndRdt()">RDT 연결 테스트</button>
                </div>
                <div class="lb-ae-grid2" style="margin-bottom:8px;">
                  <div>
                    <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">RDT Host</label>
                    <input type="text" id="lb-ae-host" class="form-control" style="height:31px;" placeholder="10.157.43.142">
                  </div>
                  <div>
                    <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">RDT Port</label>
                    <input type="number" id="lb-ae-port" class="form-control" style="height:31px;" placeholder="8029">
                  </div>
                </div>
                <div class="lb-ae-grid2">
                  <div>
                    <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">RDT 아이디</label>
                    <input type="text" id="lb-ae-uid" class="form-control" style="height:31px;" placeholder="RDT 로그인 ID" autocomplete="off">
                  </div>
                  <div>
                    <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">RDT 비밀번호</label>
                    <div style="display:flex;gap:4px;">
                      <input type="password" id="lb-ae-pw" class="form-control" style="height:31px;flex:1;" placeholder="RDT 비밀번호" autocomplete="new-password">
                      <button type="button" class="btn btn-outline btn-sm" style="height:31px;" onclick="window._lb.toggleAutoEndPwVis()">표시</button>
                    </div>
                  </div>
                </div>
              </div>

              <div class="lb-ae-card">
                <div class="lb-ae-sec-title">3. 자동 실행 시각 (KST · 매일)</div>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
                  <input type="time" id="lb-ae-new-time" class="form-control" style="width:128px;height:30px;" value="18:00">
                  <input type="text" id="lb-ae-new-label" class="form-control" style="flex:1;min-width:140px;height:30px;" placeholder="구분명 (예: 정규 퇴근, OT 마감)">
                  <button type="button" class="btn btn-outline btn-sm" style="height:30px;" onclick="window._lb.addAutoEndSchedule()">+ 시각 추가</button>
                </div>
                <div class="lb-excl-list" style="max-height:135px;margin-bottom:0;">
                  <table>
                    <thead>
                      <tr>
                        <th style="width:52px;text-align:center;">사용</th>
                        <th style="width:92px;">시각</th>
                        <th>구분명</th>
                        <th style="width:66px;text-align:center;">삭제</th>
                      </tr>
                    </thead>
                    <tbody id="lb-ae-sched-tbody"></tbody>
                  </table>
                </div>
              </div>

              <div class="lb-ae-card">
                <div class="lb-ae-sec-title">4. 대상 필터 및 제외 설정</div>
                <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px;font-size:12px;font-weight:600;">
                  <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                    <input type="checkbox" id="lb-ae-excl-night"> 야간조(Night / 야간) 자동 제외 <span style="font-weight:400;color:var(--text-muted);">(권장)</span>
                  </label>
                  <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                    <input type="checkbox" id="lb-ae-inc-unreg"> 출근부 미등록(추가 사용 ID) 미종료 건도 자동 종료 포함
                  </label>
                  <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                    <input type="checkbox" id="lb-ae-resp-excl"> 타각제외 ID 목록에 등록된 ID는 자동 종료에서 제외
                  </label>
                </div>
                <div>
                  <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">자동 종료 고정 제외 ID (쉼표 또는 줄바꿈 구분)</label>
                  <input type="text" id="lb-ae-extra-excl" class="form-control" style="height:31px;" placeholder="예: ADMIN01, NIGHT01">
                </div>
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" id="lb-ae-dry-btn" class="btn btn-outline" onclick="window._lb.runAutoEndManual(true)">지금 모의 실행 (대상 확인)</button>
                  <button type="button" id="lb-ae-live-btn" class="btn btn-danger-outline" onclick="window._lb.runAutoEndManual(false)">지금 즉시 종료 실행</button>
                </div>
                <button type="button" class="btn btn-primary" onclick="window._lb.saveAutoEndConfig()">자동 종료 설정 저장</button>
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
                <strong style="font-size:12px;color:var(--ms-navy);">최근 실행 이력 (행 클릭 시 작업자별 상세 펼침)</strong>
                <button type="button" class="btn btn-outline btn-sm" onclick="window._lb.loadAutoEndLogs()">이력 새로고침</button>
              </div>
              <div class="lb-excl-list" style="max-height:220px;margin-bottom:0;">
                <table>
                  <thead>
                    <tr>
                      <th style="width:128px;">실행 시각</th>
                      <th style="width:98px;">구분</th>
                      <th style="width:66px;">모드</th>
                      <th style="width:64px;">상태</th>
                      <th>결과 요약</th>
                    </tr>
                  </thead>
                  <tbody id="lb-ae-logs-tbody">
                    <tr><td colspan="5" class="empty-row" style="padding:14px !important;">이력이 없습니다.</td></tr>
                  </tbody>
                </table>
              </div>
            </div>

            <!-- 탭 4: 시프티 권한 (ADMIN 전용) -->
            <div id="lb-stab-sftperm" style="display:none;">
              <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;line-height:1.5;">
                시프티 근태 정보는 민감 정보로, 아래 권한이 체크된 ID만 열람할 수 있습니다. (ADMIN 본인도 필요 시 체크 · Settings &gt; 사용자 및 권한 관리와 동일하게 연동됩니다)
              </p>
              <div id="lb-sftperm-schema-warn" style="display:none;background:#FCE8E6;color:#991B1B;border:1px solid #F6C7C2;border-radius:4px;padding:9px 11px;font-size:12px;margin-bottom:10px;">
                app_users 테이블에 시프티 권한 컬럼(can_shiftee_view, can_shiftee_raw)이 아직 생성되지 않았습니다. Supabase SQL Editor에서 ALTER TABLE SQL을 먼저 실행해 주세요.
              </div>
              <div class="lb-perm-box">
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
                  <input type="text" id="lb-sp-id" list="lb-sftperm-datalist" class="form-control" style="flex:1;min-width:170px;height:32px;" placeholder="로그인 ID 입력 또는 선택">
                  <datalist id="lb-sftperm-datalist"></datalist>
                  <button class="btn btn-primary" onclick="window._lb.saveShifteePermFromForm()">권한 저장</button>
                </div>
                <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;font-weight:600;color:var(--text-main);">
                  <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                    <input type="checkbox" id="lb-sp-view" checked onchange="window._lb.onPermFormChkChange('view')"> 시프티 활성화
                  </label>
                  <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                    <input type="checkbox" id="lb-sp-raw" onchange="window._lb.onPermFormChkChange('raw')"> 시프티 전체 데이터 조회 및 다운로드
                  </label>
                </div>
              </div>
              <div class="lb-excl-list" style="max-height:240px;">
                <table>
                  <thead>
                    <tr>
                      <th>로그인 ID</th>
                      <th>이름</th>
                      <th style="width:76px;">등급</th>
                      <th style="width:96px;text-align:center;">시프티 활성화</th>
                      <th style="width:155px;text-align:center;">전체 데이터 조회·다운</th>
                      <th style="width:64px;text-align:center;">해제</th>
                    </tr>
                  </thead>
                  <tbody id="lb-sftperm-tbody"></tbody>
                </table>
              </div>
            </div>
          </div>
          <div class="modal-ft">
            <button class="btn btn-outline" onclick="window.closeModal('modal-labor-settings')">닫기</button>
          </div>
        </div>
      </div>

      <!-- 시프티 전체 Raw 데이터 조회 모달 (시프티 전체 데이터 조회 및 다운로드 권한 전용) -->
      <div class="modal-backdrop" id="modal-shiftee-raw">
        <div class="modal" style="max-width:1280px;width:96%;">
          <div class="modal-hd">
            <span id="lb-raw-modal-title">시프티 전체 Raw 데이터</span>
            <button class="modal-close" onclick="window.closeModal('modal-shiftee-raw')">&times;</button>
          </div>
          <div class="modal-bd">
            <div class="lb-raw-toolbar">
              <div class="lb-raw-filters">
                <input type="text" id="lb-raw-q" style="width:200px;" placeholder="UID / 성명 / 지점 / 직무 검색..." oninput="window._lb.renderShifteeRawTable()">
                <select id="lb-raw-center" onchange="window._lb.renderShifteeRawTable()">
                  <option value="">센터 전체</option>
                  <option value="DC11-1">DC11-1</option>
                  <option value="DC11-2">DC11-2</option>
                  <option value="공통(Daily)">공통(Daily)</option>
                  <option value="기타">기타</option>
                </select>
                <select id="lb-raw-match" onchange="window._lb.renderShifteeRawTable()">
                  <option value="">매칭 여부 전체</option>
                  <option value="NO">타각현황 미매칭(누락 확인)</option>
                  <option value="YES">타각현황 매칭됨</option>
                </select>
                <select id="lb-raw-status" onchange="window._lb.renderShifteeRawTable()">
                  <option value="">시프티상태 전체</option>
                </select>
              </div>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <span id="lb-raw-count" style="font-size:12px;font-weight:700;color:var(--ms-navy);margin-right:4px;">0건</span>
                <button class="btn btn-outline btn-sm" onclick="window._lb.copyShifteeRawRows()">목록 복사</button>
                <button class="btn btn-shiftee btn-sm" onclick="window._lb.downloadShifteeRawCsv(true)">Raw CSV 다운로드</button>
              </div>
            </div>
            <div class="lb-raw-scroll">
              <table class="lb-raw-table">
                <thead>
                  <tr>
                    <th style="width:44px;text-align:center;">No.</th>
                    <th>타각매칭</th>
                    <th>센터구분</th>
                    <th>시프티지점</th>
                    <th>직무</th>
                    <th>UID</th>
                    <th>성명</th>
                    <th>시프티상태</th>
                    <th>SHIFT</th>
                    <th style="text-align:right;">WORKING HOURS</th>
                    <th>START TIME</th>
                    <th>END TIME</th>
                    <th style="text-align:right;">OT HOURS</th>
                    <th>원본일정</th>
                    <th>시프티출근</th>
                    <th>시프티퇴근</th>
                    <th>시프티휴가</th>
                    <th>유급시간</th>
                    <th>비고</th>
                  </tr>
                </thead>
                <tbody id="lb-raw-tbody"></tbody>
              </table>
            </div>
          </div>
          <div class="modal-ft">
            <button class="btn btn-outline" onclick="window.closeModal('modal-shiftee-raw')">닫기</button>
          </div>
        </div>
      </div>
    `;

    renderColgroup();
    bindGlobalEvents();
    applyAutoTimer();
    checkBridgeHeartbeat();
    if (getUserRole() === 'ADMIN') {
      loadAutoEndConfig(true);
    }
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
    if (ths.length === getColNames().length) {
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
      startW: L.colWidths[colIdx] || getDefaultColWidths()[colIdx],
      handleEl
    };
    document.body.classList.add('lb-resizing-col');
  }

  function resetSingleColWidth(e, colIdx) {
    e.stopPropagation();
    e.preventDefault();
    const defW = getDefaultColWidths();
    const names = getColNames();
    L.colWidths[colIdx] = defW[colIdx];
    L.lastResizeAt = Date.now();
    applyColWidthsToDom();
    saveColWidths();
    window.showToast(`[${names[colIdx]}] 열 너비가 기본값으로 복원되었습니다.`);
  }

  function resetAllColWidths() {
    L.colWidths = getDefaultColWidths().slice();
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
      hideTlTip();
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
    if (!hasShifteeView()) {
      window.showToast('시프티 권한이 없는 계정입니다.', 'err');
      return;
    }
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

  function applyPermButtonsVisibility() {
    const canView = hasShifteeView();
    const canRaw = hasShifteeRaw();
    const bSft = document.getElementById('lb-btn-shiftee');
    const bRawView = document.getElementById('lb-btn-sft-raw-view');
    if (bSft) bSft.style.display = canView ? '' : 'none';
    if (bRawView) bRawView.style.display = canRaw ? '' : 'none';
  }

  // ================= Supabase 공유 데이터 로드 =================
  async function loadFromSupabase(showNotify) {
    const sk = encodeURIComponent(L.storerkey);
    const wd = encodeURIComponent(L.workDate);
    try {
      const canView = hasShifteeView();
      const reqs = [
        window.sceFetch(`labor_rosters?storerkey=eq.${sk}&work_date=eq.${wd}&order=row_seq.asc&limit=5000`),
        window.sceFetch(`labor_stamps?storerkey=eq.${sk}&work_date=eq.${wd}&limit=5000`),
        window.sceFetch(`labor_excluded_ids?storerkey=eq.${sk}&order=worker_id.asc&limit=2000`),
        window.sceFetch(`labor_sync_meta?storerkey=eq.${sk}&work_date=eq.${wd}&limit=1`)
      ];
      if (canView) {
        reqs.push(
          window.sceFetch(`labor_shiftee?work_date=eq.${wd}&limit=5000`).catch(() => []),
          window.sceFetch(`labor_shiftee_meta?work_date=eq.${wd}&limit=1`).catch(() => [])
        );
      }

      const resArr = await Promise.all(reqs);
      const [rosters, stamps, excluded, metas] = resArr;
      const shifteeRows = canView ? resArr[4] : [];
      const shifteeMetas = canView ? resArr[5] : [];

      L.rosterData = rosters || [];
      L.stampMap = new Map();
      (stamps || []).forEach((s) => L.stampMap.set(String(s.worker_id || '').toUpperCase(), s));

      L.excludedMap = new Map();
      (excluded || []).forEach((ex) => L.excludedMap.set(String(ex.worker_id || '').toUpperCase(), ex.memo || ''));

      L.meta = (metas && metas.length) ? metas[0] : null;
      L.shifteeRows = (canView && Array.isArray(shifteeRows)) ? shifteeRows : [];
      L.shifteeMeta = (canView && Array.isArray(shifteeMetas) && shifteeMetas.length) ? shifteeMetas[0] : null;
      L.shifteeLoaded = canView && (L.shifteeRows.length > 0 || !!(L.shifteeMeta && L.shifteeMeta.synced_at && !L.shifteeMeta.last_error));

      applyPermButtonsVisibility();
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
    const canView = hasShifteeView();
    const canRaw = hasShifteeRaw();
    const isToday = L.workDate === todayYMD();
    const isDBLoaded = !!(L.meta && L.meta.stamp_synced_at) || L.stampMap.size > 0;

    const rosterIdSet = new Set();
    L.rosterData.forEach((item) => rosterIdSet.add(String(item.worker_id || '').toUpperCase()));

    const sftIdx = canView ? buildShifteeIndexes() : { byUid: new Map(), byName: new Map() };
    const matchedEmpIds = new Set();
    const matchedRowIds = new Set();
    const rowShifteeMap = new Map();

    const buckets = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };

    // [A] 출근부 기준 매칭 (권한자만 시프티 LEFT JOIN 병합)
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

      const baseRow = [
        '', statusText, item.worker_type || '', item.team || '', id,
        item.worker_name || '', item.detail || '', item.note || '', taskText, hourText
      ];
      if (canView) {
        const sftMatch = matchShifteeForRow(
          item.worker_type, id, item.worker_name, sftIdx, matchedEmpIds, matchedRowIds
        );
        if (sftMatch && id && id !== '(ID미배정)') rowShifteeMap.set(id, sftMatch);
        buckets[bucket].push(baseRow.concat(shifteeColsFromMatch(sftMatch)));
      } else {
        buckets[bucket].push(baseRow);
      }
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
        const baseRow = isExcluded
          ? ['', '타각제외', '미등록', '-', dbID, memoName, dbDetail, '출근부 없음', taskText, hourText]
          : ['', '추가 사용 ID', '미등록', '-', dbID, '(출근부 없음)', dbDetail, '제외 대상 시 우클릭 등록', taskText, hourText];

        if (canView) {
          const sftMatch = matchShifteeForRow(
            '미등록', dbID, isExcluded ? memoName : '', sftIdx, matchedEmpIds, matchedRowIds
          );
          if (sftMatch && dbID) rowShifteeMap.set(dbID, sftMatch);
          buckets[isExcluded ? 7 : 4].push(baseRow.concat(shifteeColsFromMatch(sftMatch)));
        } else {
          buckets[isExcluded ? 7 : 4].push(baseRow);
        }
      }
    }

    L.shifteeMatchedRowIds = matchedRowIds;
    L.shifteeMatchedEmpIds = matchedEmpIds;
    L.tlRowShifteeMap = rowShifteeMap;

    // [C] 출근부 미등록(시프티 출근): 시프티 전체 데이터 권한자만 표시
    if (canRaw) {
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
    } else {
      L.shifteeUnmatchedRows = [];
    }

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

    const list = hasShifteeRaw() ? (L.shifteeUnmatchedRows || []) : [];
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
    if (!hasShifteeRaw()) return;
    L.shifteeUnmatchedOpen = (typeof forceOpen === 'boolean') ? forceOpen : !L.shifteeUnmatchedOpen;
    renderUnregPanel();
  }

  function rowMatchesFilters(row, skipCol) {
    for (const key of Object.keys(L.colFilters)) {
      const cIdx = Number(key);
      if (cIdx === skipCol) continue;
      if (cIdx >= row.length) continue;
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
    const colNames = getColNames();
    let html = '<tr>';
    colNames.forEach((name, idx) => {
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
    const canView = hasShifteeView();
    const canRaw = hasShifteeRaw();
    const colNames = getColNames();
    renderColgroup();
    renderHeader();

    let rows = L.allRows.filter((r) => rowMatchesFilters(r, -1));
    if (L.sortCol >= 1 && L.sortCol < colNames.length) {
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
      tbody.innerHTML = `<tr><td colspan="${colNames.length}" class="empty-row">${esc(emptyMsg)}</td></tr>`;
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

        let sftCellsHtml = '';
        if (canView) {
          const sftSt = r[10] || '-';
          if (L.shifteeLoaded && r[2] !== '미등록') {
            if (sftSt === '미매칭') cntSftUnmatched++;
            else if (sftSt !== '-') cntSftMatched++;
          }
          const sftBadgeHtml = (sftSt && sftSt !== '-')
            ? `<span class="lb-sft ${shifteeBadgeClass(sftSt)}">${esc(sftSt)}</span>`
            : `<span style="color:var(--text-muted);">-</span>`;
          sftCellsHtml = `
            <td class="lb-sft-sep" data-col="10" title="${esc(sftSt)}">${sftBadgeHtml}</td>
            <td data-col="11" title="${esc(r[11] || '')}">${esc(r[11] || '')}</td>
            <td data-col="12" title="${esc(r[12] || '')}" style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;">${esc(r[12] || '')}</td>
            <td data-col="13" title="${esc(r[13] || '')}" style="font-variant-numeric:tabular-nums;">${esc(r[13] || '')}</td>
            <td data-col="14" title="${esc(r[14] || '')}" style="font-variant-numeric:tabular-nums;">${esc(r[14] || '')}</td>
            <td data-col="15" title="${esc(r[15] || '')}" style="text-align:right;font-variant-numeric:tabular-nums;${Number(r[15]) > 0 ? 'color:#B45309;font-weight:700;' : ''}">${esc(r[15] || '')}</td>
            <td data-col="16" title="${esc(r[16] || '')}" style="color:#6B21A8;">${esc(r[16] || '')}</td>
            <td data-col="17" title="${esc(r[17] || '')}" style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${esc(r[17] || '')}</td>
            <td data-col="18" title="${esc(r[18] || '')}" style="color:var(--text-sub);">${esc(r[18] || '')}</td>
          `;
        }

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
          ${sftCellsHtml}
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
    const sftKpiHtml = (canView && L.shifteeLoaded) ? `
      <span class="lb-kpi k-sft-ok">시프티 매칭 <b>${cntSftMatched}</b></span>
      ${cntSftUnmatched > 0 ? `<span class="lb-kpi k-sft-miss">시프티 미매칭 <b>${cntSftUnmatched}</b></span>` : ''}
      ${(canRaw && unregCnt > 0) ? `<span class="lb-kpi k-sft-unreg" onclick="window._lb.toggleUnregPanel()" title="클릭하여 출근부 미등록(시프티 출근) 목록 펼치기/접기">출근부 미등록(시프티 출근) <b>${unregCnt}</b></span>` : ''}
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
      let sftInfoHtml = '';
      if (canView) {
        const sftTime = L.shifteeMeta && L.shifteeMeta.synced_at ? formatTimeHMS(L.shifteeMeta.synced_at) : '미조회';
        const sftErr = L.shifteeMeta && L.shifteeMeta.last_error ? L.shifteeMeta.last_error : '';
        sftInfoHtml = sftErr
          ? `<span style="color:var(--danger);font-weight:700;" title="${esc(sftErr)}">시프티: 오류 (${esc(sftTime)})</span>`
          : `<span>시프티: <strong>${esc(sftTime)}</strong>${L.shifteeRows.length ? ` (${L.shifteeRows.length}건)` : ''}</span>`;
      }
      metaEl.innerHTML = `
        <span>출근부: <strong>${esc(rTime)}</strong>${esc(rSrc)}</span>
        <span>현황: <strong>${esc(sTime)}</strong></span>
        ${sftInfoHtml}
        <span style="color:var(--text-muted);">헤더 경계 드래그: 열 너비 조절 · 더블클릭: 셀 복사</span>
      `;
    }

    const tCntEl = document.getElementById('lb-vtab-table-cnt');
    if (tCntEl) tCntEl.textContent = String(rows.length);
    updateTimelineTeamSelect();
    if (L.viewTab === 'timeline') {
      renderTimeline();
    } else {
      const tlCntEl = document.getElementById('lb-vtab-tl-cnt');
      if (tlCntEl) tlCntEl.textContent = String(rows.length);
    }
  }

  // ================= CSV 다운로드 & 시프티 Raw 전체 조회 모달 =================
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

  function downloadMainCsv() {
    if (!L.visibleRows.length) {
      window.showToast('다운로드할 데이터가 없습니다.', 'err');
      return;
    }
    const colNames = getColNames();
    const headers = ['DATE', ...colNames];
    const body = L.visibleRows.map((r, i) => [L.workDate, String(i + 1), ...r.slice(1, colNames.length)]);
    const prefix = hasShifteeView() ? 'MWMS_Labor_Shiftee' : 'MWMS_Labor';
    triggerCsvDownload(`${prefix}_${L.workDate}_${L.storerkey}.csv`, headers, body);
    window.showToast(`CSV 다운로드 완료 (${body.length}건)`);
  }

  function isShifteeRowMatched(s) {
    if (!s) return false;
    if (s.id != null && L.shifteeMatchedRowIds.has(s.id)) return true;
    if (s.shiftee_emp_id && L.shifteeMatchedEmpIds.has(String(s.shiftee_emp_id))) return true;
    return false;
  }

  function getSortedShifteeRawRows() {
    return (L.shifteeRows || []).slice().sort((a, b) => {
      const cCmp = String(a.center_group || '').localeCompare(String(b.center_group || ''), 'ko');
      if (cCmp !== 0) return cCmp;
      const lCmp = String(a.location_name || '').localeCompare(String(b.location_name || ''), 'ko');
      if (lCmp !== 0) return lCmp;
      return String(a.emp_name || '').localeCompare(String(b.emp_name || ''), 'ko');
    });
  }

  function openShifteeRawModal() {
    if (!hasShifteeRaw()) {
      window.showToast('시프티 전체 데이터 조회 권한이 없습니다.', 'err');
      return;
    }
    const titleEl = document.getElementById('lb-raw-modal-title');
    if (titleEl) titleEl.textContent = `시프티 전체 Raw 데이터 (${L.workDate} · 총 ${L.shifteeRows.length}건)`;

    const qEl = document.getElementById('lb-raw-q');
    const cEl = document.getElementById('lb-raw-center');
    const mEl = document.getElementById('lb-raw-match');
    const stEl = document.getElementById('lb-raw-status');
    if (qEl) qEl.value = '';
    if (cEl) cEl.value = '';
    if (mEl) mEl.value = '';
    if (stEl) {
      const statuses = Array.from(new Set(L.shifteeRows.map((s) => String(s.stamp_status || '').trim()).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, 'ko'));
      stEl.innerHTML = '<option value="">시프티상태 전체</option>' +
        statuses.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
      stEl.value = '';
    }

    renderShifteeRawTable();
    window.openModal('modal-shiftee-raw');
  }

  function renderShifteeRawTable() {
    if (!hasShifteeRaw()) return;
    const q = (document.getElementById('lb-raw-q')?.value || '').trim().toLowerCase();
    const center = document.getElementById('lb-raw-center')?.value || '';
    const matchMode = document.getElementById('lb-raw-match')?.value || '';
    const stVal = document.getElementById('lb-raw-status')?.value || '';

    const allSorted = getSortedShifteeRawRows();
    const filtered = allSorted.filter((s) => {
      if (center && (s.center_group || '') !== center) return false;
      if (stVal && (s.stamp_status || '') !== stVal) return false;
      const matched = isShifteeRowMatched(s);
      if (matchMode === 'YES' && !matched) return false;
      if (matchMode === 'NO' && matched) return false;
      if (q) {
        const hay = `${s.shiftee_uid || ''} ${s.emp_name || ''} ${s.location_name || ''} ${s.position_name || ''} ${s.leave_name || ''} ${s.stamp_status || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    L.shifteeRawFiltered = filtered;
    const cntEl = document.getElementById('lb-raw-count');
    if (cntEl) {
      const unmCnt = filtered.filter((s) => !isShifteeRowMatched(s)).length;
      cntEl.textContent = `표시 ${filtered.length} / 전체 ${allSorted.length}건 (미매칭 ${unmCnt}건)`;
    }

    const tbody = document.getElementById('lb-raw-tbody');
    if (!tbody) return;
    if (!filtered.length) {
      const msg = allSorted.length ? '조건에 맞는 시프티 데이터가 없습니다.' : '조회된 시프티 데이터가 없습니다. 먼저 [시프티 갱신]을 눌러 주세요.';
      tbody.innerHTML = `<tr><td colspan="19" class="empty-row">${esc(msg)}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((s, i) => {
      const matched = isShifteeRowMatched(s);
      const matchBadge = matched
        ? '<span class="lb-match-pill lb-match-yes">매칭</span>'
        : '<span class="lb-match-pill lb-match-no">미매칭</span>';
      return `<tr>
        <td style="text-align:center;color:var(--text-muted);">${i + 1}</td>
        <td>${matchBadge}</td>
        <td>${esc(s.center_group || '')}</td>
        <td>${esc(s.location_name || '')}</td>
        <td>${esc(s.position_name || '')}</td>
        <td style="font-weight:700;">${esc(s.shiftee_uid || '')}</td>
        <td style="font-weight:700;">${esc(s.emp_name || '')}</td>
        <td><span class="lb-sft ${shifteeBadgeClass(s.stamp_status)}">${esc(s.stamp_status || '-')}</span></td>
        <td>${esc(s.shift_label || '')}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;font-weight:600;">${esc(formatShifteeNum(s.working_hours))}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.start_time || '')}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.end_time || '')}</td>
        <td style="text-align:right;font-variant-numeric:tabular-nums;${Number(s.ot_hours) > 0 ? 'color:#B45309;font-weight:700;' : ''}">${esc(formatShifteeNum(s.ot_hours))}</td>
        <td style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${esc(s.orig_schedule || '')}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.actual_clock_in || '')}</td>
        <td style="font-variant-numeric:tabular-nums;">${esc(s.actual_clock_out || '')}</td>
        <td style="color:#6B21A8;">${esc(s.leave_name || '')}</td>
        <td>${esc(s.leave_paid_hours || '')}</td>
        <td style="color:var(--text-sub);">${esc(s.note || '')}</td>
      </tr>`;
    }).join('');
  }

  function downloadShifteeRawCsv(useModalFilter) {
    if (!hasShifteeRaw()) {
      window.showToast('시프티 전체 데이터 다운로드 권한이 없습니다.', 'err');
      return;
    }
    const list = useModalFilter ? (L.shifteeRawFiltered || []) : getSortedShifteeRawRows();
    if (!list.length) {
      window.showToast('다운로드할 시프티 Raw 데이터가 없습니다. 먼저 [시프티 갱신]을 실행해 주세요.', 'err');
      return;
    }
    const headers = [
      'DATE', 'EMPLOYEE ID', '성명', '타각현황매칭', '센터구분', '시프티지점', '직무',
      '시프티상태', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME', 'OT HOURS',
      '원본근무일정', '시프티출근', '시프티퇴근', '시프티휴가', '휴가유급시간', '비고'
    ];
    const body = list.map((s) => [
      s.work_date || L.workDate,
      s.shiftee_uid || '',
      s.emp_name || '',
      isShifteeRowMatched(s) ? '매칭' : '미매칭',
      s.center_group || '',
      s.location_name || '',
      s.position_name || '',
      s.stamp_status || '',
      s.shift_label || '',
      formatShifteeNum(s.working_hours),
      s.start_time || '',
      s.end_time || '',
      formatShifteeNum(s.ot_hours),
      s.orig_schedule || '',
      s.actual_clock_in || '',
      s.actual_clock_out || '',
      s.leave_name || '',
      s.leave_paid_hours || '',
      s.note || ''
    ]);
    triggerCsvDownload(`Shiftee_Raw_${L.workDate}.csv`, headers, body);
    window.showToast(`시프티 Raw CSV 다운로드 완료 (${body.length}건)`);
  }

  function copyShifteeRawRows() {
    if (!hasShifteeRaw()) return;
    const list = L.shifteeRawFiltered || [];
    if (!list.length) {
      window.showToast('복사할 시프티 데이터가 없습니다.', 'err');
      return;
    }
    const headers = [
      'DATE', 'UID', '성명', '타각매칭', '센터구분', '시프티지점', '직무',
      '시프티상태', 'SHIFT', 'WORKING HOURS', 'START TIME', 'END TIME', 'OT HOURS',
      '원본일정', '시프티출근', '시프티퇴근', '시프티휴가', '유급시간', '비고'
    ];
    const lines = [headers.join('\t')];
    for (const s of list) {
      lines.push([
        s.work_date || L.workDate, s.shiftee_uid || '', s.emp_name || '',
        isShifteeRowMatched(s) ? '매칭' : '미매칭',
        s.center_group || '', s.location_name || '', s.position_name || '',
        s.stamp_status || '', s.shift_label || '', formatShifteeNum(s.working_hours),
        s.start_time || '', s.end_time || '', formatShifteeNum(s.ot_hours),
        s.orig_schedule || '', s.actual_clock_in || '', s.actual_clock_out || '',
        s.leave_name || '', s.leave_paid_hours || '', s.note || ''
      ].join('\t'));
    }
    copyText(lines.join('\r\n'), `시프티 Raw ${list.length}건 복사 완료`);
  }

  function downloadUnregCsv() {
    if (!hasShifteeRaw()) {
      window.showToast('시프티 전체 데이터 다운로드 권한이 없습니다.', 'err');
      return;
    }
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
    if (!hasShifteeRaw()) return;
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
    copyText(val, `셀 복사 완료 [${getColNames()[cIdx]}]: ${val}`);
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
    const colNames = getColNames();
    if (includeHeader) lines.push(colNames.join('\t'));
    for (const rIdx of indices) {
      const row = L.visibleRows[rIdx];
      if (!row) continue;
      const cells = [String(rIdx + 1), ...row.slice(1, colNames.length)];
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
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyCell()">셀 복사 [${esc(getColNames()[cIdx])}: ${esc(preview)}] (더블클릭)</button>
      <div class="lb-ctx-sep"></div>
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyRows(false)">선택 행 복사 (Ctrl+C)</button>
      <button class="lb-ctx-item" onclick="window._lb.ctxCopyRows(true)">헤더 포함 복사 (Ctrl+Shift+C)</button>
      <button class="lb-ctx-item" onclick="window._lb.ctxSelectAll()">전체 선택 (Ctrl+A)</button>
    `;
    if (getUserRole() === 'ADMIN') {
      const selOpenIds = getSelectedOpenStampIds();
      if (selOpenIds.length > 0) {
        const lbl = selOpenIds.length === 1
          ? `[${selOpenIds[0]}] RDT 즉시 종료 (Fn705)`
          : `선택 미종료 ${selOpenIds.length}명 RDT 즉시 종료 (Fn705)`;
        html += `
          <div class="lb-ctx-sep"></div>
          <button class="lb-ctx-item" style="color:#B91C1C;font-weight:700;" onclick="window._lb.endSelectedOpenWorkers()">${esc(lbl)}</button>
        `;
      }
    }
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

  // ================= 출근부 시트 설정 정규화 유틸 =================
  function escapeRegexLiteral(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function normalizeRosterSheetsConfig(raw) {
    let obj = raw;
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); } catch (e) { obj = null; }
    }
    let rawSheets = null;
    let rawKeywords = null;
    if (Array.isArray(obj)) {
      rawSheets = obj;
    } else if (obj && typeof obj === 'object') {
      if (Array.isArray(obj.sheets)) rawSheets = obj.sheets;
      if (Array.isArray(obj.fl_keywords) || typeof obj.fl_keywords === 'string') rawKeywords = obj.fl_keywords;
    }

    let sheets = [];
    if (Array.isArray(rawSheets) && rawSheets.length > 0) {
      const seen = new Set();
      for (const s of rawSheets) {
        if (!s || typeof s !== 'object') continue;
        const name = String(s.name || '').trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const type = String(s.type || 'FL').toUpperCase() === 'TEMP' ? 'TEMP' : 'FL';
        const team = String(s.team || '').trim();
        const enabled = s.enabled !== false;
        sheets.push({ name, type, team, enabled });
      }
    }
    if (!sheets.length) {
      sheets = DEFAULT_ROSTER_SHEETS.map((x) => Object.assign({}, x));
    }

    let kwList = [];
    if (Array.isArray(rawKeywords)) {
      kwList = rawKeywords.map((x) => String(x || '').trim()).filter(Boolean);
    } else if (typeof rawKeywords === 'string') {
      kwList = rawKeywords.split(/[,|\r\n]+/).map((x) => x.trim()).filter(Boolean);
    }
    kwList = Array.from(new Set(kwList));
    if (!kwList.length) kwList = DEFAULT_FL_KEYWORDS.slice();

    return { sheets, fl_keywords: kwList };
  }

  // ================= 수동 엑셀 업로드 (SheetJS 동적 시트 파싱) =================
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
      // 최신 출근부 시트 설정 조회 (미설정 시 기본 5개 시트 적용)
      let rosterCfg = normalizeRosterSheetsConfig(null);
      try {
        const cfgRows = await window.sceFetch(`labor_sql_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}&limit=1`);
        if (cfgRows && cfgRows[0]) {
          L.sqlConfig = cfgRows[0];
          rosterCfg = normalizeRosterSheetsConfig(cfgRows[0].roster_sheets);
        }
      } catch (cfgErr) {}

      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const targetYMD = L.workDate;
      const [, tM, tD] = targetYMD.split('-').map((x) => parseInt(x, 10));
      const roster = [];

      const activeSheets = rosterCfg.sheets.filter((s) => s.enabled !== false);
      const tempSheets = activeSheets.filter((s) => s.type === 'TEMP');
      const flSheets = activeSheets.filter((s) => s.type === 'FL');
      const flKwRe = new RegExp(
        rosterCfg.fl_keywords.map(escapeRegexLiteral).join('|') || DEFAULT_FL_KEYWORDS.join('|'),
        'i'
      );

      // 1) Temp 리스트형 시트 파싱
      for (const tCfg of tempSheets) {
        const wsTemp = wb.Sheets[tCfg.name];
        if (!wsTemp) continue;
        const rows = XLSX.utils.sheet_to_json(wsTemp, { header: 1, raw: true, defval: '' });
        if (rows.length < 2) continue;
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

          const teamVal = cellTxt(r, cTeam) || tCfg.team || '';
          roster.push({
            worker_type: 'Temp',
            team: teamVal,
            worker_id: rawID ? rawID.toUpperCase() : '(ID미배정)',
            worker_name: cellTxt(r, cName),
            detail: cellTxt(r, cDetail),
            note: parts.join(' / ')
          });
        }
      }

      // 2) FL 날짜표형 시트 파싱
      const mdRe = new RegExp(`(^|\\D)0?${tM}[-/.]0?${tD}(\\D|$)`);
      for (const fCfg of flSheets) {
        const ws = wb.Sheets[fCfg.name];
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

        const teamName = fCfg.team || fCfg.name;
        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          const rawID = String(r[0] || '').trim();
          if (!rawID) continue;
          const rawSt = String(r[todayCol] || '').replace(/\r?\n/g, ' ').trim();
          if (!flKwRe.test(rawSt)) continue;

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

  // ================= 설정 모달 (제외 ID / 자동 갱신 / SQL 쿼리 / 시프티 권한) =================
  async function openSettings(requestedTab) {
    const isAdmin = getUserRole() === 'ADMIN';
    const permTabBtn = document.getElementById('lb-tab-btn-sftperm');
    if (permTabBtn) permTabBtn.style.display = isAdmin ? '' : 'none';
    const aeTabBtn = document.getElementById('lb-tab-btn-autoend');
    if (aeTabBtn) aeTabBtn.style.display = isAdmin ? '' : 'none';

    const desired = requestedTab || L.activeSettingsTab || 'excl';
    const initTab = (!isAdmin && (desired === 'sftperm' || desired === 'autoend')) ? 'excl' : desired;
    switchSettingsTab(initTab);
    renderExcludedTable();

    document.getElementById('lb-set-auto-en').checked = L.autoEnabled;
    document.getElementById('lb-set-auto-min').value = L.autoMin;

    document.getElementById('lb-sql-role-note').style.display = isAdmin ? 'none' : 'block';
    document.getElementById('lb-set-roster-src').disabled = !isAdmin;
    document.getElementById('lb-set-sql').disabled = !isAdmin;
    document.getElementById('lb-btn-sql-save').style.display = isAdmin ? '' : 'none';
    document.getElementById('lb-btn-sql-reset').style.display = isAdmin ? '' : 'none';

    const sheetsRoleNote = document.getElementById('lb-sheets-role-note');
    const rsAddBox = document.getElementById('lb-rs-add-box');
    const rsKwInput = document.getElementById('lb-rs-keywords');
    const rsKwSave = document.getElementById('lb-btn-rs-kw-save');
    const rsReset = document.getElementById('lb-btn-rs-reset');
    if (sheetsRoleNote) sheetsRoleNote.style.display = isAdmin ? 'none' : 'block';
    if (rsAddBox) rsAddBox.style.display = isAdmin ? '' : 'none';
    if (rsKwInput) rsKwInput.disabled = !isAdmin;
    if (rsKwSave) rsKwSave.style.display = isAdmin ? '' : 'none';
    if (rsReset) rsReset.style.display = isAdmin ? '' : 'none';

    L.rosterSheetsSchemaMissing = false;
    try {
      const rows = await window.sceFetch(`labor_sql_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}&limit=1`);
      L.sqlConfig = (rows && rows.length) ? rows[0] : null;
      document.getElementById('lb-set-roster-src').value = L.sqlConfig ? (L.sqlConfig.roster_source || '') : '';
      document.getElementById('lb-set-sql').value = L.sqlConfig ? (L.sqlConfig.sql_text || '') : '';

      if (L.sqlConfig && !Object.prototype.hasOwnProperty.call(L.sqlConfig, 'roster_sheets')) {
        L.rosterSheetsSchemaMissing = true;
      }
      L.rosterSheetsCfg = normalizeRosterSheetsConfig(L.sqlConfig ? L.sqlConfig.roster_sheets : null);
    } catch (err) {
      L.rosterSheetsCfg = normalizeRosterSheetsConfig(null);
      window.showToast('조회 설정 로드 실패: ' + err.message, 'err');
    }

    onRosterSheetTypeChange();
    renderRosterSheetsPanel();

    if (isAdmin) {
      await Promise.all([
        loadShifteePermUsers(),
        loadAutoEndConfig(false),
        loadAutoEndLogs()
      ]);
    }

    window.openModal('modal-labor-settings');
  }

  function switchSettingsTab(tab) {
    if ((tab === 'sftperm' || tab === 'autoend') && getUserRole() !== 'ADMIN') tab = 'excl';
    L.activeSettingsTab = tab;
    document.querySelectorAll('#modal-labor-settings .lb-tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    ['excl', 'auto', 'sheets', 'sql', 'autoend', 'sftperm'].forEach((t) => {
      const el = document.getElementById('lb-stab-' + t);
      if (el) el.style.display = t === tab ? 'block' : 'none';
    });
  }

  function onRosterSheetTypeChange() {
    const typeEl = document.getElementById('lb-rs-type');
    const teamEl = document.getElementById('lb-rs-team');
    if (!typeEl || !teamEl) return;
    if (typeEl.value === 'TEMP') {
      teamEl.placeholder = '기본 배정 (빈칸 시 엑셀 배정열 사용)';
    } else {
      teamEl.placeholder = '배정 표시명 (예: Return, Night)';
    }
  }

  function renderRosterSheetsPanel() {
    const isAdmin = getUserRole() === 'ADMIN';
    const warnEl = document.getElementById('lb-sheets-schema-warn');
    if (warnEl) warnEl.style.display = L.rosterSheetsSchemaMissing ? 'block' : 'none';

    const kwEl = document.getElementById('lb-rs-keywords');
    if (kwEl) kwEl.value = (L.rosterSheetsCfg.fl_keywords || DEFAULT_FL_KEYWORDS).join(', ');

    const tbody = document.getElementById('lb-rs-tbody');
    if (!tbody) return;
    const sheets = L.rosterSheetsCfg.sheets || [];
    if (!sheets.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row" style="padding:18px !important;">등록된 시트가 없습니다.</td></tr>';
      return;
    }

    tbody.innerHTML = sheets.map((s, idx) => {
      const isTemp = s.type === 'TEMP';
      const typeBadge = isTemp
        ? '<span class="badge" style="background:#FEF3C7;color:#92400E;">Temp 리스트형</span>'
        : '<span class="badge" style="background:#E0F2FE;color:#0369A1;">FL 날짜표형</span>';
      const teamDisp = s.team || (isTemp ? '(엑셀 배정열)' : s.name);
      const delBtn = isAdmin
        ? `<button class="btn btn-danger-outline btn-sm" onclick="window._lb.deleteRosterSheet(${idx})">삭제</button>`
        : '<span style="color:var(--text-muted);">-</span>';
      return `<tr style="${s.enabled === false ? 'opacity:0.55;' : ''}">
        <td style="text-align:center;">
          <input type="checkbox" ${s.enabled !== false ? 'checked' : ''} ${isAdmin ? '' : 'disabled'} onchange="window._lb.toggleRosterSheet(${idx}, this.checked)">
        </td>
        <td style="font-weight:700;">${esc(s.name)}</td>
        <td>${typeBadge}</td>
        <td>${esc(teamDisp)}</td>
        <td style="text-align:center;">${delBtn}</td>
      </tr>`;
    }).join('');
  }

  async function persistRosterSheetsConfig(nextCfg, toastMsg) {
    if (getUserRole() !== 'ADMIN') return false;
    if (!L.sqlConfig) {
      window.showToast('먼저 [조회 쿼리 / 출근부 경로] 탭에서 기본 설정을 1회 저장해 주세요.', 'err');
      return false;
    }
    const cleanCfg = normalizeRosterSheetsConfig(nextCfg);
    try {
      await window.sceFetch(`labor_sql_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          roster_sheets: cleanCfg,
          updated_by: getUserLoginId(),
          updated_at: new Date().toISOString()
        })
      });
      L.rosterSheetsSchemaMissing = false;
      L.rosterSheetsCfg = cleanCfg;
      L.sqlConfig.roster_sheets = cleanCfg;
      renderRosterSheetsPanel();
      if (toastMsg) window.showToast(toastMsg);
      return true;
    } catch (err) {
      if (String(err.message || '').includes('roster_sheets')) {
        L.rosterSheetsSchemaMissing = true;
        renderRosterSheetsPanel();
        window.showToast('Supabase에서 roster_sheets 컬럼 추가 SQL을 먼저 실행해 주세요.', 'err');
      } else {
        window.showToast('출근부 시트 저장 실패: ' + err.message, 'err');
      }
      return false;
    }
  }

  async function addRosterSheet() {
    if (getUserRole() !== 'ADMIN') return;
    const nameEl = document.getElementById('lb-rs-name');
    const typeEl = document.getElementById('lb-rs-type');
    const teamEl = document.getElementById('lb-rs-team');
    const name = (nameEl?.value || '').trim();
    const type = (typeEl?.value || 'FL') === 'TEMP' ? 'TEMP' : 'FL';
    const team = (teamEl?.value || '').trim();

    if (!name) {
      window.showToast('엑셀 탭 이름을 입력해 주세요.', 'err');
      return;
    }

    const curSheets = (L.rosterSheetsCfg.sheets || []).map((x) => Object.assign({}, x));
    const dupIdx = curSheets.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
    if (dupIdx >= 0) {
      curSheets[dupIdx] = { name, type, team, enabled: true };
    } else {
      curSheets.push({ name, type, team, enabled: true });
    }

    const ok = await persistRosterSheetsConfig(
      { sheets: curSheets, fl_keywords: L.rosterSheetsCfg.fl_keywords },
      dupIdx >= 0 ? `[${name}] 시트 설정이 수정되었습니다.` : `[${name}] 시트가 추가되었습니다.`
    );
    if (ok) {
      if (nameEl) nameEl.value = '';
      if (teamEl) teamEl.value = '';
    }
  }

  async function toggleRosterSheet(idx, checked) {
    if (getUserRole() !== 'ADMIN') return;
    const curSheets = (L.rosterSheetsCfg.sheets || []).map((x) => Object.assign({}, x));
    if (!curSheets[idx]) return;
    curSheets[idx].enabled = !!checked;
    const ok = await persistRosterSheetsConfig(
      { sheets: curSheets, fl_keywords: L.rosterSheetsCfg.fl_keywords },
      `[${curSheets[idx].name}] ${checked ? '사용' : '미사용'}으로 변경되었습니다.`
    );
    if (!ok) renderRosterSheetsPanel();
  }

  async function deleteRosterSheet(idx) {
    if (getUserRole() !== 'ADMIN') return;
    const curSheets = (L.rosterSheetsCfg.sheets || []).map((x) => Object.assign({}, x));
    const target = curSheets[idx];
    if (!target) return;
    if (curSheets.length <= 1) {
      window.showToast('최소 1개 이상의 시트가 등록되어 있어야 합니다.', 'err');
      return;
    }
    if (!confirm(`[${target.name}] 시트를 목록에서 삭제하시겠습니까?`)) return;
    curSheets.splice(idx, 1);
    await persistRosterSheetsConfig(
      { sheets: curSheets, fl_keywords: L.rosterSheetsCfg.fl_keywords },
      `[${target.name}] 시트가 삭제되었습니다.`
    );
  }

  async function saveRosterKeywords() {
    if (getUserRole() !== 'ADMIN') return;
    const kwRaw = (document.getElementById('lb-rs-keywords')?.value || '').trim();
    const kwList = Array.from(new Set(kwRaw.split(/[,|\r\n]+/).map((x) => x.trim()).filter(Boolean)));
    if (!kwList.length) {
      window.showToast('최소 1개 이상의 출근 인정 키워드를 입력해 주세요.', 'err');
      return;
    }
    await persistRosterSheetsConfig(
      { sheets: L.rosterSheetsCfg.sheets, fl_keywords: kwList },
      `FL 출근 인정 키워드 저장 완료 (${kwList.join(', ')})`
    );
  }

  async function resetDefaultRosterSheets() {
    if (getUserRole() !== 'ADMIN') return;
    if (!confirm('출근부 시트 목록(기본 5개)과 FL 출근 인정 키워드를 기본값으로 복구하시겠습니까?')) return;
    await persistRosterSheetsConfig(
      {
        sheets: DEFAULT_ROSTER_SHEETS.map((x) => Object.assign({}, x)),
        fl_keywords: DEFAULT_FL_KEYWORDS.slice()
      },
      '기본 출근부 시트 및 키워드로 복구되었습니다.'
    );
  }

  function onPermFormChkChange(kind) {
    const vEl = document.getElementById('lb-sp-view');
    const rEl = document.getElementById('lb-sp-raw');
    if (!vEl || !rEl) return;
    if (kind === 'raw' && rEl.checked) vEl.checked = true;
    else if (kind === 'view' && !vEl.checked) rEl.checked = false;
  }

  async function loadShifteePermUsers() {
    L.permSchemaMissing = false;
    const warnEl = document.getElementById('lb-sftperm-schema-warn');
    if (warnEl) warnEl.style.display = 'none';
    try {
      const rows = await window.sceFetch(
        'app_users?select=id,login_id,display_name,role,is_active,can_shiftee_view,can_shiftee_raw&order=login_id.asc&limit=5000'
      );
      L.permUsersCache = Array.isArray(rows) ? rows : [];
    } catch (err) {
      L.permUsersCache = [];
      L.permSchemaMissing = true;
      if (warnEl) warnEl.style.display = 'block';
    }
    renderShifteePermPanel();
  }

  function renderShifteePermPanel() {
    const dl = document.getElementById('lb-sftperm-datalist');
    if (dl) {
      dl.innerHTML = L.permUsersCache.map((u) =>
        `<option value="${esc(u.login_id)}">${esc(u.display_name || '')} (${esc(u.role || '')})</option>`
      ).join('');
    }
    const tbody = document.getElementById('lb-sftperm-tbody');
    if (!tbody) return;
    const granted = L.permUsersCache.filter((u) => !!(u.can_shiftee_view || u.can_shiftee_raw));
    if (!granted.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-row" style="padding:18px !important;">시프티 권한이 부여된 계정이 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = granted.map((u) => {
      const isRaw = !!u.can_shiftee_raw;
      const isView = !!(u.can_shiftee_view || isRaw);
      return `<tr>
        <td style="font-weight:700;">${esc(u.login_id)}</td>
        <td>${esc(u.display_name || '')}</td>
        <td>${esc(u.role || '')}</td>
        <td style="text-align:center;">
          <input type="checkbox" ${isView ? 'checked' : ''} onchange="window._lb.updateShifteePermRow(${u.id}, 'view', this.checked)">
        </td>
        <td style="text-align:center;">
          <input type="checkbox" ${isRaw ? 'checked' : ''} onchange="window._lb.updateShifteePermRow(${u.id}, 'raw', this.checked)">
        </td>
        <td style="text-align:center;">
          <button class="btn btn-danger-outline btn-sm" onclick="window._lb.revokeShifteePerm(${u.id})">해제</button>
        </td>
      </tr>`;
    }).join('');
  }

  async function applyShifteePermPatch(targetUser, canView, canRaw) {
    const finalRaw = !!canRaw;
    const finalView = !!(canView || finalRaw);
    await window.sceFetch(`app_users?id=eq.${encodeURIComponent(targetUser.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ can_shiftee_view: finalView, can_shiftee_raw: finalRaw })
    });
    targetUser.can_shiftee_view = finalView;
    targetUser.can_shiftee_raw = finalRaw;
    renderShifteePermPanel();

    // 현재 로그인한 본인 계정의 권한을 변경한 경우 즉시 화면에 반영
    if (String(targetUser.login_id || '').toLowerCase() === String(getUserLoginId() || '').toLowerCase()) {
      const curU = window.mwms ? window.mwms.getUser() : null;
      if (curU) {
        curU.can_shiftee_view = finalView;
        curU.can_shiftee_raw = finalRaw;
      }
      await loadUserShifteePerm();
      loadColWidths();
      applyPermButtonsVisibility();
      await loadFromSupabase(false);
    }
  }

  async function saveShifteePermFromForm() {
    if (getUserRole() !== 'ADMIN') return;
    if (L.permSchemaMissing) {
      window.showToast('먼저 Supabase에서 app_users 권한 컬럼 SQL을 실행해 주세요.', 'err');
      return;
    }
    const idEl = document.getElementById('lb-sp-id');
    const rawId = (idEl?.value || '').trim();
    if (!rawId) {
      window.showToast('권한을 부여할 로그인 ID를 입력해 주세요.', 'err');
      return;
    }
    const target = L.permUsersCache.find((u) => String(u.login_id || '').toLowerCase() === rawId.toLowerCase());
    if (!target) {
      window.showToast(`등록되지 않은 로그인 ID입니다: ${rawId}`, 'err');
      return;
    }
    const canRaw = !!document.getElementById('lb-sp-raw')?.checked;
    const canView = !!(document.getElementById('lb-sp-view')?.checked || canRaw);
    try {
      await applyShifteePermPatch(target, canView, canRaw);
      if (idEl) idEl.value = '';
      window.showToast(`[${target.login_id}] 시프티 권한이 저장되었습니다.`);
    } catch (err) {
      window.showToast('시프티 권한 저장 실패: ' + err.message, 'err');
    }
  }

  async function updateShifteePermRow(userId, kind, checked) {
    if (getUserRole() !== 'ADMIN') return;
    const target = L.permUsersCache.find((u) => u.id === userId);
    if (!target) return;
    let nextView = !!target.can_shiftee_view;
    let nextRaw = !!target.can_shiftee_raw;
    if (kind === 'view') {
      nextView = !!checked;
      if (!nextView) nextRaw = false;
    } else if (kind === 'raw') {
      nextRaw = !!checked;
      if (nextRaw) nextView = true;
    }
    try {
      await applyShifteePermPatch(target, nextView, nextRaw);
      window.showToast(`[${target.login_id}] 권한 변경 완료`);
    } catch (err) {
      window.showToast('권한 변경 실패: ' + err.message, 'err');
      renderShifteePermPanel();
    }
  }

  async function revokeShifteePerm(userId) {
    if (getUserRole() !== 'ADMIN') return;
    const target = L.permUsersCache.find((u) => u.id === userId);
    if (!target) return;
    try {
      await applyShifteePermPatch(target, false, false);
      window.showToast(`[${target.login_id}] 시프티 권한이 해제되었습니다.`);
    } catch (err) {
      window.showToast('권한 해제 실패: ' + err.message, 'err');
    }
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

  // ================= 자동 타각 종료 (ADMIN 전용) =================
  function normalizeAutoEndSchedulesUI(raw) {
    let arr = raw;
    if (typeof arr === 'string') {
      try { arr = JSON.parse(arr); } catch (e) { arr = null; }
    }
    if (!Array.isArray(arr)) return DEFAULT_AUTO_END_SCHEDULES.map((x) => Object.assign({}, x));
    const out = [];
    const seen = new Set();
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const t = String(item.time || '').trim();
      if (!/^\d{2}:\d{2}$/.test(t) || seen.has(t)) continue;
      seen.add(t);
      out.push({ time: t, label: String(item.label || '').trim(), enabled: item.enabled !== false });
    }
    out.sort((a, b) => a.time.localeCompare(b.time));
    return out;
  }

  function updateAutoEndHeaderBadge() {
    const el = document.getElementById('lb-autoend-badge');
    if (!el) return;
    if (getUserRole() !== 'ADMIN' || L.autoEndSchemaMissing) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'inline-block';
    const c = L.autoEndCfg || DEFAULT_AUTO_END_CFG;
    const times = normalizeAutoEndSchedulesUI(c.schedules)
      .filter((s) => s.enabled)
      .map((s) => s.time);
    if (c.enabled && times.length > 0) {
      if (c.dry_run) {
        el.className = 'lb-ae-pill dry';
        el.textContent = `자동종료: 모의 (${times.join(', ')})`;
      } else {
        el.className = 'lb-ae-pill live';
        el.textContent = `자동종료: ON (${times.join(', ')})`;
      }
    } else {
      el.className = 'lb-ae-pill';
      el.textContent = '자동종료: OFF';
    }
  }

  async function loadAutoEndConfig(silent) {
    if (getUserRole() !== 'ADMIN') return;
    L.autoEndSchemaMissing = false;
    try {
      const rows = await window.sceFetch(
        `labor_auto_end_configs?storerkey=eq.${encodeURIComponent(L.storerkey)}&limit=1`
      );
      if (rows && rows.length) {
        const r = rows[0];
        L.autoEndCfg = {
          enabled: !!r.enabled,
          dry_run: r.dry_run !== false,
          rdt_host: String(r.rdt_host || '10.157.43.142'),
          rdt_port: parseInt(r.rdt_port, 10) || 8029,
          rdt_user_id: String(r.rdt_user_id || ''),
          rdt_password: String(r.rdt_password || ''),
          schedules: normalizeAutoEndSchedulesUI(r.schedules),
          exclude_night: r.exclude_night !== false,
          include_unregistered: r.include_unregistered !== false,
          respect_excluded_ids: !!r.respect_excluded_ids,
          extra_exclude_ids: Array.isArray(r.extra_exclude_ids) ? r.extra_exclude_ids : []
        };
      } else {
        L.autoEndCfg = Object.assign({}, DEFAULT_AUTO_END_CFG, {
          schedules: DEFAULT_AUTO_END_SCHEDULES.map((x) => Object.assign({}, x))
        });
      }
    } catch (err) {
      L.autoEndSchemaMissing = true;
      if (!silent) {
        console.warn('labor_auto_end_configs load error:', err.message);
      }
    }
    updateAutoEndHeaderBadge();
    renderAutoEndSettingsForm();
  }

  function renderAutoEndSettingsForm() {
    if (getUserRole() !== 'ADMIN') return;
    const warnEl = document.getElementById('lb-ae-schema-warn');
    if (warnEl) warnEl.style.display = L.autoEndSchemaMissing ? 'block' : 'none';

    const c = L.autoEndCfg || DEFAULT_AUTO_END_CFG;
    const enEl = document.getElementById('lb-ae-enabled');
    if (enEl) enEl.checked = !!c.enabled;

    document.querySelectorAll('input[name="lb-ae-mode"]').forEach((r) => {
      r.checked = (r.value === (c.dry_run ? 'DRY' : 'LIVE'));
    });

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    setVal('lb-ae-host', c.rdt_host || '10.157.43.142');
    setVal('lb-ae-port', c.rdt_port || 8029);
    setVal('lb-ae-uid', c.rdt_user_id || '');
    setVal('lb-ae-pw', c.rdt_password || '');
    setVal('lb-ae-extra-excl', (Array.isArray(c.extra_exclude_ids) ? c.extra_exclude_ids : []).join(', '));

    const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = !!val; };
    setChk('lb-ae-excl-night', c.exclude_night !== false);
    setChk('lb-ae-inc-unreg', c.include_unregistered !== false);
    setChk('lb-ae-resp-excl', !!c.respect_excluded_ids);

    renderAutoEndSchedulesTable();
  }

  function renderAutoEndSchedulesTable() {
    const tbody = document.getElementById('lb-ae-sched-tbody');
    if (!tbody) return;
    const list = normalizeAutoEndSchedulesUI(L.autoEndCfg ? L.autoEndCfg.schedules : null);
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-row" style="padding:12px !important;">등록된 실행 시각이 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map((s, idx) => `
      <tr style="${s.enabled ? '' : 'opacity:0.55;'}">
        <td style="text-align:center;">
          <input type="checkbox" ${s.enabled ? 'checked' : ''} onchange="window._lb.toggleAutoEndSchedule(${idx}, this.checked)">
        </td>
        <td style="font-weight:800;font-family:Consolas,monospace;color:var(--ms-navy);">${esc(s.time)}</td>
        <td>${esc(s.label || '-')}</td>
        <td style="text-align:center;">
          <button type="button" class="btn btn-danger-outline btn-sm" onclick="window._lb.deleteAutoEndSchedule(${idx})">삭제</button>
        </td>
      </tr>
    `).join('');
  }

  function addAutoEndSchedule() {
    if (getUserRole() !== 'ADMIN') return;
    const tEl = document.getElementById('lb-ae-new-time');
    const lEl = document.getElementById('lb-ae-new-label');
    const time = (tEl ? tEl.value : '').trim();
    const label = (lEl ? lEl.value : '').trim();
    if (!/^\d{2}:\d{2}$/.test(time)) {
      window.showToast('실행 시각(HH:MM)을 선택해 주세요.', 'err');
      return;
    }
    const list = normalizeAutoEndSchedulesUI(L.autoEndCfg.schedules);
    const idx = list.findIndex((x) => x.time === time);
    if (idx >= 0) {
      list[idx].label = label || list[idx].label;
      list[idx].enabled = true;
    } else {
      list.push({ time, label: label || `${time} 자동종료`, enabled: true });
    }
    list.sort((a, b) => a.time.localeCompare(b.time));
    L.autoEndCfg.schedules = list;
    if (lEl) lEl.value = '';
    renderAutoEndSchedulesTable();
  }

  function toggleAutoEndSchedule(idx, checked) {
    if (getUserRole() !== 'ADMIN') return;
    const list = normalizeAutoEndSchedulesUI(L.autoEndCfg.schedules);
    if (!list[idx]) return;
    list[idx].enabled = !!checked;
    L.autoEndCfg.schedules = list;
    renderAutoEndSchedulesTable();
  }

  function deleteAutoEndSchedule(idx) {
    if (getUserRole() !== 'ADMIN') return;
    const list = normalizeAutoEndSchedulesUI(L.autoEndCfg.schedules);
    if (!list[idx]) return;
    list.splice(idx, 1);
    L.autoEndCfg.schedules = list;
    renderAutoEndSchedulesTable();
  }

  function toggleAutoEndPwVis() {
    const el = document.getElementById('lb-ae-pw');
    if (!el) return;
    el.type = el.type === 'password' ? 'text' : 'password';
  }

  function readAutoEndFormObj() {
    const modeRadio = document.querySelector('input[name="lb-ae-mode"]:checked');
    const dryRun = !modeRadio || modeRadio.value !== 'LIVE';
    const extraRaw = (document.getElementById('lb-ae-extra-excl')?.value || '').trim();
    const extraIds = Array.from(new Set(
      extraRaw.split(/[\s,\r\n]+/).map((x) => x.trim().toUpperCase()).filter(Boolean)
    ));
    return {
      storerkey: L.storerkey,
      enabled: !!document.getElementById('lb-ae-enabled')?.checked,
      dry_run: dryRun,
      rdt_host: (document.getElementById('lb-ae-host')?.value || '10.157.43.142').trim(),
      rdt_port: parseInt(document.getElementById('lb-ae-port')?.value || '8029', 10) || 8029,
      rdt_user_id: (document.getElementById('lb-ae-uid')?.value || '').trim(),
      rdt_password: (document.getElementById('lb-ae-pw')?.value || '').trim(),
      schedules: normalizeAutoEndSchedulesUI(L.autoEndCfg.schedules),
      exclude_night: !!document.getElementById('lb-ae-excl-night')?.checked,
      include_unregistered: !!document.getElementById('lb-ae-inc-unreg')?.checked,
      respect_excluded_ids: !!document.getElementById('lb-ae-resp-excl')?.checked,
      extra_exclude_ids: extraIds,
      updated_by: getUserLoginId(),
      updated_at: new Date().toISOString()
    };
  }

  async function saveAutoEndConfig() {
    if (getUserRole() !== 'ADMIN') return;
    if (L.autoEndSchemaMissing) {
      window.showToast('먼저 Supabase에서 patch_labor_auto_end.sql을 실행해 주세요.', 'err');
      return;
    }
    const obj = readAutoEndFormObj();
    if (obj.enabled && !obj.dry_run && (!obj.rdt_user_id || !obj.rdt_password)) {
      window.showToast('실제 RDT 종료(Live)를 켜려면 RDT 아이디와 비밀번호를 입력해 주세요.', 'err');
      return;
    }
    try {
      await window.sceFetch('labor_auto_end_configs?on_conflict=storerkey', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(obj)
      });
      L.autoEndCfg = obj;
      updateAutoEndHeaderBadge();

      // 서버 브릿지에 스케줄 즉시 리로드 알림 (비동기 · 오류 무시)
      window.sceFetch('bridge_jobs', {
        method: 'POST',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          storerkey: L.storerkey,
          job_type: 'LABOR_AUTO_END_RELOAD',
          payload: { storerkey: L.storerkey, actor_login_id: getUserLoginId() },
          status: 'PENDING',
          requested_by: getUserLoginId()
        })
      }).catch(() => {});

      window.showToast(`자동 타각 종료 설정 저장 완료 (${obj.enabled ? (obj.dry_run ? 'ON · 모의실행' : 'ON · 실제종료') : 'OFF'})`);
    } catch (err) {
      window.showToast('설정 저장 실패: ' + err.message, 'err');
    }
  }

  async function testAutoEndRdt() {
    if (getUserRole() !== 'ADMIN' || L.autoEndRunning) return;
    const obj = readAutoEndFormObj();
    if (!obj.rdt_user_id || !obj.rdt_password) {
      window.showToast('테스트할 RDT 아이디와 비밀번호를 입력해 주세요.', 'err');
      return;
    }
    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      window.showToast('서버 PC 브릿지가 비동기화 상태입니다.', 'err');
      return;
    }
    L.autoEndRunning = true;
    const btn = document.getElementById('lb-ae-test-btn');
    if (btn) { btn.disabled = true; btn.textContent = '접속 테스트 중...'; }
    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_AUTO_END',
        {
          action: 'TEST_RDT',
          storerkey: L.storerkey,
          rdt_host: obj.rdt_host,
          rdt_port: obj.rdt_port,
          rdt_user_id: obj.rdt_user_id,
          rdt_password: obj.rdt_password,
          actor_login_id: getUserLoginId()
        },
        'RDT 연결 테스트'
      );
      window.showToast(`RDT Job capture(${res && res.screen ? res.screen : 'Fn705'}) 접속 및 로그아웃 정상 확인!`);
    } catch (err) {
      window.showToast('RDT 연결 테스트 실패: ' + err.message, 'err');
    } finally {
      L.autoEndRunning = false;
      setProgress('');
      if (btn) { btn.disabled = false; btn.textContent = 'RDT 연결 테스트'; }
    }
  }

  async function runAutoEndManual(isDryRun) {
    if (getUserRole() !== 'ADMIN' || L.autoEndRunning) return;
    if (L.autoEndSchemaMissing) {
      window.showToast('먼저 Supabase에서 patch_labor_auto_end.sql을 실행해 주세요.', 'err');
      return;
    }
    if (!isDryRun) {
      const ok = confirm(
        `[${L.workDate}] 현재 미종료 대상자를 RDT(Fn705)로 즉시 종료 실행하시겠습니까?\n` +
        `• 실행 직전 출근부·타각 현황을 최신화한 뒤 필터링된 대상자만 종료합니다.\n` +
        `• 이미 종료된 작업자는 자동으로 건너뜁니다.`
      );
      if (!ok) return;
    }
    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      if (!confirm('현재 비동기화 상태입니다. 그래도 요청을 등록하시겠습니까?')) return;
    }

    L.autoEndRunning = true;
    const dBtn = document.getElementById('lb-ae-dry-btn');
    const lBtn = document.getElementById('lb-ae-live-btn');
    if (dBtn) dBtn.disabled = true;
    if (lBtn) lBtn.disabled = true;

    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_AUTO_END',
        {
          action: 'RUN',
          storerkey: L.storerkey,
          work_date: L.workDate,
          dry_run: !!isDryRun,
          actor_login_id: getUserLoginId()
        },
        isDryRun ? '자동 종료 모의실행' : '자동 타각 종료'
      );
      await loadAutoEndLogs();
      if (!isDryRun) await loadFromSupabase(false);
      if (res) {
        if (isDryRun) {
          window.showToast(`모의실행 완료: 종료 대상 ${res.total_candidates || 0}명 · 제외 ${res.skipped_count || 0}명 (하단 이력 클릭하여 확인)`);
        } else {
          window.showToast(`종료 실행 완료: 종료 ${res.ended_count || 0}명 · 이미종료 ${res.already_ended_count || 0}명 · 제외 ${res.skipped_count || 0}명 · 오류 ${res.error_count || 0}명`);
        }
        if (L.autoEndLogs.length > 0) {
          L.autoEndOpenLogId = L.autoEndLogs[0].id;
          renderAutoEndLogsTable();
        }
      }
    } catch (err) {
      await loadAutoEndLogs().catch(() => {});
      window.showToast((isDryRun ? '모의실행 실패: ' : '종료 실행 실패: ') + err.message, 'err');
    } finally {
      L.autoEndRunning = false;
      setProgress('');
      if (dBtn) dBtn.disabled = false;
      if (lBtn) lBtn.disabled = false;
    }
  }

  function getSelectedOpenStampIds() {
    const out = [];
    const seen = new Set();
    const indices = Array.from(L.selectedSet).sort((a, b) => a - b);
    for (const rIdx of indices) {
      const row = L.visibleRows[rIdx];
      if (!row) continue;
      const wid = String(row[4] || '').trim().toUpperCase();
      if (!wid || wid === '(ID미배정)' || seen.has(wid)) continue;
      const st = L.stampMap.get(wid);
      if (st && st.has_start) {
        seen.add(wid);
        out.push(wid);
      }
    }
    return out;
  }

  async function endSelectedOpenWorkers() {
    closeCtxMenu();
    if (getUserRole() !== 'ADMIN' || L.busy || L.autoEndRunning) return;
    const ids = getSelectedOpenStampIds();
    if (!ids.length) {
      window.showToast('선택된 행 중 미종료(타각중) 인원이 없습니다.', 'err');
      return;
    }
    const preview = ids.length <= 6 ? ids.join(', ') : `${ids.slice(0, 6).join(', ')} 외 ${ids.length - 6}명`;
    if (!confirm(`선택한 미종료 작업자 ${ids.length}명을 RDT(Fn705)로 즉시 종료하시겠습니까?\n\n대상: ${preview}`)) return;

    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      window.showToast('서버 PC 브릿지가 비동기화 상태입니다.', 'err');
      return;
    }

    setButtonsDisabled(true);
    L.autoEndRunning = true;
    setProgress(`선택 인원 ${ids.length}명 RDT 종료 요청 중...`);
    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_AUTO_END',
        {
          action: 'RUN',
          storerkey: L.storerkey,
          work_date: L.workDate,
          dry_run: false,
          explicit_worker_ids: ids,
          actor_login_id: getUserLoginId()
        },
        `선택 인원(${ids.length}명) RDT 종료`
      );
      await loadFromSupabase(false);
      window.showToast(`RDT 종료 완료: 종료 ${res ? res.ended_count : 0}명 · 이미종료 ${res ? res.already_ended_count : 0}명 · 오류 ${res ? res.error_count : 0}명`);
    } catch (err) {
      window.showToast('RDT 즉시 종료 실패: ' + err.message, 'err');
    } finally {
      L.autoEndRunning = false;
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  async function loadAutoEndLogs() {
    if (getUserRole() !== 'ADMIN') return;
    try {
      const rows = await window.sceFetch(
        `labor_auto_end_logs?storerkey=eq.${encodeURIComponent(L.storerkey)}&order=created_at.desc&limit=20`
      );
      L.autoEndLogs = Array.isArray(rows) ? rows : [];
    } catch (e) {
      L.autoEndLogs = [];
    }
    renderAutoEndLogsTable();
  }

  function toggleAutoEndLogDetail(logId) {
    L.autoEndOpenLogId = (L.autoEndOpenLogId === logId) ? null : logId;
    renderAutoEndLogsTable();
  }

  function renderAutoEndLogsTable() {
    const tbody = document.getElementById('lb-ae-logs-tbody');
    if (!tbody) return;
    if (!L.autoEndLogs.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-row" style="padding:14px !important;">실행 이력이 없습니다.</td></tr>';
      return;
    }

    const fmtTs = (iso) => {
      if (!iso) return '-';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    };

    const resBadge = (r) => {
      if (r === 'ENDED') return '<span class="lb-st lb-st-end">종료완료</span>';
      if (r === 'ALREADY_ENDED') return '<span class="lb-st lb-st-pda">이미종료</span>';
      if (r === 'DRY_RUN') return '<span class="lb-st lb-st-gap">종료예정</span>';
      if (r === 'SKIPPED') return '<span class="lb-st lb-st-excl">제외</span>';
      return '<span class="lb-st lb-st-miss">오류</span>';
    };

    const html = [];
    for (const log of L.autoEndLogs) {
      const isOpen = L.autoEndOpenLogId === log.id;
      const runLbl = log.run_type === 'SCHEDULE'
        ? `자동 ${log.schedule_time || ''}`
        : (log.run_type === 'MANUAL_SELECTED' ? '선택종료' : '수동실행');
      const modeBadge = log.dry_run
        ? '<span class="badge" style="background:#FEF3C7;color:#92400E;">모의</span>'
        : '<span class="badge badge-active">실제</span>';
      const stBadge = log.status === 'ERROR'
        ? '<span class="badge badge-inactive">오류</span>'
        : (log.status === 'EMPTY' ? '<span class="badge badge-worker">대상없음</span>' : '<span class="badge badge-manager">완료</span>');

      const summaryTxt = log.status === 'ERROR'
        ? `<span style="color:var(--danger);">${esc(log.error_message || '오류')}</span>`
        : (log.dry_run
            ? `대상 <strong>${log.total_candidates}명</strong> · 제외 ${log.skipped_count}명`
            : `종료 <strong style="color:#15803D;">${log.ended_count}</strong> / 대상 ${log.total_candidates} · 이미종료 ${log.already_ended_count} · 제외 ${log.skipped_count}${log.error_count > 0 ? ` · <strong style="color:var(--danger);">오류 ${log.error_count}</strong>` : ''}`);

      html.push(`<tr style="cursor:pointer;" onclick="window._lb.toggleAutoEndLogDetail(${log.id})">
        <td style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${isOpen ? '▾' : '▸'} ${esc(fmtTs(log.created_at))}</td>
        <td style="font-weight:700;">${esc(runLbl)}${log.schedule_label ? ` <span style="font-weight:400;color:var(--text-muted);">(${esc(log.schedule_label)})</span>` : ''}</td>
        <td>${modeBadge}</td>
        <td>${stBadge}</td>
        <td>${summaryTxt}</td>
      </tr>`);

      if (isOpen) {
        const details = Array.isArray(log.details) ? log.details : [];
        let detHtml = '';
        if (!details.length) {
          detHtml = '<div style="font-size:11.5px;color:var(--text-muted);padding:4px 0;">상세 대상자가 없습니다.</div>';
        } else {
          detHtml = `<table style="width:100%;font-size:11.5px;border-collapse:collapse;">
            <thead><tr style="background:#EEF2F6;">
              <th style="padding:4px 6px;">ID</th><th style="padding:4px 6px;">이름</th><th style="padding:4px 6px;">직군/배정</th><th style="padding:4px 6px;">공정</th><th style="padding:4px 6px;">결과</th><th style="padding:4px 6px;">비고</th>
            </tr></thead>
            <tbody>${details.map((d) => `<tr>
              <td style="padding:4px 6px;font-weight:700;">${esc(d.worker_id || '')}</td>
              <td style="padding:4px 6px;">${esc(d.worker_name || '')}</td>
              <td style="padding:4px 6px;color:var(--text-sub);">${esc((d.worker_type || '') + (d.team ? '/' + d.team : ''))}</td>
              <td style="padding:4px 6px;font-family:Consolas,monospace;">${esc(d.job_type || d.start_task || '-')}</td>
              <td style="padding:4px 6px;">${resBadge(d.result)}</td>
              <td style="padding:4px 6px;color:var(--text-sub);">${esc(d.message || '')}</td>
            </tr>`).join('')}</tbody>
          </table>`;
        }
        html.push(`<tr><td colspan="5" class="lb-ae-log-detail">${detHtml}</td></tr>`);
      }
    }
    tbody.innerHTML = html.join('');
  }

  // ================= 시간대 타임라인 (간트 바 / 시간별 셀 표) =================
  const TL_BREAKS = [
    { startMin: 10 * 60 + 40, endMin: 10 * 60 + 55, label: '오전 휴게' },
    { startMin: 12 * 60,      endMin: 13 * 60 + 10, label: '점심시간' },
    { startMin: 15 * 60 + 20, endMin: 15 * 60 + 40, label: '오후 휴게' }
  ];

  const TL_PALETTE_IBD = ['#2563EB', '#0284C7', '#1D4ED8', '#0369A1', '#0891B2', '#3B82F6'];
  const TL_PALETTE_OBD = ['#059669', '#16A34A', '#0D9488', '#15803D', '#047857', '#10B981'];
  const TL_PALETTE_RTN = ['#7C3AED', '#9333EA', '#6D28D9', '#A21CAF', '#8B5CF6', '#C026D3'];
  const TL_PALETTE_OTH = ['#D97706', '#EA580C', '#B45309', '#475569', '#CA8A04', '#C2410C'];

  function hashStrSimple(s) {
    let h = 0;
    const str = String(s || '');
    for (let i = 0; i < str.length; i++) {
      h = ((h << 5) - h + str.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getTaskColor(taskCode) {
    const t = String(taskCode || '').trim().toUpperCase();
    const h = hashStrSimple(t);
    let bg = TL_PALETTE_OTH[h % TL_PALETTE_OTH.length];
    if (t.startsWith('IBD')) bg = TL_PALETTE_IBD[h % TL_PALETTE_IBD.length];
    else if (t.startsWith('OBD')) bg = TL_PALETTE_OBD[h % TL_PALETTE_OBD.length];
    else if (t.startsWith('RTN') || t.startsWith('RET')) bg = TL_PALETTE_RTN[h % TL_PALETTE_RTN.length];
    return bg;
  }

  function hexToSoftRgba(hex, alpha) {
    const m = String(hex || '').match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
    if (!m) return `rgba(71,85,105,${alpha})`;
    return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
  }

  function parseDtToDayMin(dtStr, workDate) {
    const m = String(dtStr || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    const dPart = `${m[1]}-${m[2]}-${m[3]}`;
    const minOfDay = (+m[4]) * 60 + (+m[5]) + ((+(m[6] || 0)) / 60);
    if (dPart === workDate) return minOfDay;
    if (dPart < workDate) return 0; // 전일 시작 야간조 -> 00:00 클램핑
    return 1440;
  }

  function parseHmsToDayMin(hmsStr) {
    const m = String(hmsStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    return (+m[1]) * 60 + (+m[2]) + ((+(m[3] || 0)) / 60);
  }

  function formatDurationKo(startStr, endStr) {
    const parseMs = (s) => {
      const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
      if (!m) return NaN;
      return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
    };
    const a = parseMs(startStr);
    const b = parseMs(endStr);
    if (!isFinite(a) || !isFinite(b) || b < a) return '-';
    const totalMin = Math.round((b - a) / 60000);
    if (totalMin < 1) return '1분 미만';
    const hh = Math.floor(totalMin / 60);
    const mm = totalMin % 60;
    return hh > 0 ? `${hh}시간 ${mm}분` : `${mm}분`;
  }

  function getTimelineRangeHours() {
    if (L.tlRange === 'all') return { startH: 0, endH: 24, pxPerHour: 66 };
    if (L.tlRange === 'ext') return { startH: 6, endH: 23, pxPerHour: 76 };
    return { startH: 8, endH: 21, pxPerHour: 88 };
  }

  function getWorkerTimelineRaw(workerId) {
    const st = L.stampMap.get(workerId);
    if (!st) return [];
    let tl = st.timeline;
    if (typeof tl === 'string') {
      try { tl = JSON.parse(tl); } catch (e) { tl = []; }
    }
    if (!Array.isArray(tl)) return [];
    return tl.filter((seg) => seg && seg.t && seg.s);
  }

  function filterTimelineBySource(rawList) {
    if (L.tlSource === '705') return rawList.filter((x) => x.k === 'START' || x.k === 'END');
    if (L.tlSource === 'wms') return rawList.filter((x) => x.k === 'WMS');
    return rawList;
  }

  // 간트 바 렌더링용: 705 타각(wat)과 PDA 개별 세션(wms)을 실제 시간순 그대로 분리 유지
  function buildGanttSegments(segs, workDate) {
    const wat = [];
    const wms = [];
    for (const seg of segs) {
      const sMin = parseDtToDayMin(seg.s, workDate);
      const eMinRaw = parseDtToDayMin(seg.e || seg.s, workDate);
      if (sMin === null || eMinRaw === null) continue;
      const eMin = Math.max(sMin, eMinRaw);
      const item = {
        k: seg.k || 'WMS',
        t: String(seg.t || '').trim(),
        s: seg.s,
        e: seg.e || seg.s,
        sMin,
        eMin,
        fromPrevDay: String(seg.s || '').slice(0, 10) < workDate
      };
      if (item.k === 'WMS') wms.push(item);
      else wat.push(item);
    }

    // 시간순 정렬 후, 다른 공정이 끼어들지 않고 실제 시간이 겹치거나 맞닿은 동일 공정만 중복 정리
    wms.sort((a, b) => (a.sMin - b.sMin) || (a.eMin - b.eMin) || a.t.localeCompare(b.t));
    const cleanWms = [];
    for (const cur of wms) {
      const prev = cleanWms[cleanWms.length - 1];
      if (prev && prev.t === cur.t && cur.sMin <= prev.eMin) {
        if (cur.eMin > prev.eMin) {
          prev.eMin = cur.eMin;
          prev.e = cur.e;
        }
      } else {
        cleanWms.push(cur);
      }
    }

    wat.sort((a, b) => (a.sMin - b.sMin) || (a.eMin - b.eMin));
    return { wat, wms: cleanWms };
  }

  // 특정 시간(h:00 ~ h+1:00)에 겹치는 세그먼트 추출 (실제 시작~종료 시각 기준 + 작업 순서 유지)
  function getSegsInHour(segs, hour, workDate) {
    const hStart = hour * 60;
    const hEnd = (hour + 1) * 60;
    const matched = [];
    for (const seg of segs) {
      let overlaps = false;
      const sMin = parseDtToDayMin(seg.s, workDate);
      const eMin = parseDtToDayMin(seg.e || seg.s, workDate);
      if (sMin !== null && eMin !== null) {
        const effEnd = eMin > sMin ? eMin : (sMin + 0.01);
        overlaps = effEnd > hStart && sMin < hEnd;
      } else if (seg.k === 'WMS' && typeof seg.h === 'number') {
        overlaps = seg.h === hour;
      }
      if (!overlaps) continue;
      matched.push(seg);
    }
    const ord = { START: 0, END: 1, WMS: 2 };
    matched.sort((a, b) => {
      const ka = ord[a.k] ?? 9;
      const kb = ord[b.k] ?? 9;
      if (ka !== kb) return ka - kb;
      return String(a.s || '').localeCompare(String(b.s || '')) || String(a.t).localeCompare(String(b.t));
    });
    // 연속으로 같은 구분·같은 공정만 1개로 정리 (SIN -> MUL -> SIN 순서는 그대로 유지)
    const out = [];
    for (const seg of matched) {
      const prev = out[out.length - 1];
      if (prev && prev.k === seg.k && prev.t === seg.t) continue;
      out.push(seg);
    }
    return out;
  }

  function switchViewTab(tab) {
    L.viewTab = (tab === 'timeline') ? 'timeline' : 'table';
    hideTlTip();
    closeFilterPop();
    closeCtxMenu();

    const tBtn = document.getElementById('lb-vtab-table');
    const lBtn = document.getElementById('lb-vtab-timeline');
    const tDiv = document.getElementById('lb-view-table');
    const lDiv = document.getElementById('lb-view-timeline');
    const hint = document.getElementById('lb-vtab-hint');
    if (tBtn) tBtn.classList.toggle('active', L.viewTab === 'table');
    if (lBtn) lBtn.classList.toggle('active', L.viewTab === 'timeline');
    if (tDiv) tDiv.style.display = L.viewTab === 'table' ? '' : 'none';
    if (lDiv) lDiv.style.display = L.viewTab === 'timeline' ? '' : 'none';
    if (hint) {
      hint.textContent = L.viewTab === 'timeline'
        ? '실선: 705 타각(노란 끝선=미종료) · 점선: PDA 스캔 · 회색 음영: 휴게/점심 · 행 우클릭: ADMIN 즉시 종료'
        : '현황 표의 필터는 시간대 타임라인에도 함께 적용됩니다.';
    }
    if (L.viewTab === 'timeline') {
      renderTimeline();
    }
  }

  function updateTimelineTeamSelect() {
    const sel = document.getElementById('lb-tl-team');
    if (!sel) return;
    const teams = Array.from(new Set(
      L.visibleRows.map((r) => String(r[3] || '').trim()).filter((x) => x && x !== '-')
    )).sort((a, b) => a.localeCompare(b, 'ko'));
    const cur = L.tlTeamFilter;
    sel.innerHTML = '<option value="">배정 전체</option>' +
      teams.map((t) => `<option value="${esc(t)}"${t === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
    if (cur && !teams.includes(cur)) {
      L.tlTeamFilter = '';
      sel.value = '';
    }
  }

  function setTimelineOpt(key, val) {
    if (key === 'mode') L.tlMode = val === 'grid' ? 'grid' : 'gantt';
    else if (key === 'range') L.tlRange = (val === 'all' || val === 'ext') ? val : 'day';
    else if (key === 'source') L.tlSource = (val === '705' || val === 'wms') ? val : 'all';
    else if (key === 'query') L.tlQuery = String(val || '');
    else if (key === 'type') L.tlTypeFilter = String(val || '');
    else if (key === 'team') L.tlTeamFilter = String(val || '');
    else if (key === 'activeOnly') L.tlActiveOnly = !!val;
    else if (key === 'task') L.tlTaskFilter = (L.tlTaskFilter === val) ? '' : String(val || '');
    else if (key === 'hour') L.tlHourFilter = (L.tlHourFilter === val) ? -1 : Number(val);

    // 토글 버튼 active 동기화
    const syncSeg = (pairs) => pairs.forEach(([id, on]) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('active', on);
    });
    syncSeg([
      ['lb-tl-m-gantt', L.tlMode === 'gantt'],
      ['lb-tl-m-grid', L.tlMode === 'grid'],
      ['lb-tl-r-day', L.tlRange === 'day'],
      ['lb-tl-r-ext', L.tlRange === 'ext'],
      ['lb-tl-r-all', L.tlRange === 'all'],
      ['lb-tl-s-all', L.tlSource === 'all'],
      ['lb-tl-s-705', L.tlSource === '705'],
      ['lb-tl-s-wms', L.tlSource === 'wms']
    ]);
    renderTimeline();
  }

  function resetTimelineFilters() {
    L.tlQuery = '';
    L.tlTypeFilter = '';
    L.tlTeamFilter = '';
    L.tlActiveOnly = false;
    L.tlTaskFilter = '';
    L.tlHourFilter = -1;
    const qEl = document.getElementById('lb-tl-q');
    const tyEl = document.getElementById('lb-tl-type');
    const tmEl = document.getElementById('lb-tl-team');
    const acEl = document.getElementById('lb-tl-active-only');
    if (qEl) qEl.value = '';
    if (tyEl) tyEl.value = '';
    if (tmEl) tmEl.value = '';
    if (acEl) acEl.checked = false;
    renderTimeline();
  }

  function renderTimeline() {
    const scrollEl = document.getElementById('lb-tl-scroll');
    const legendEl = document.getElementById('lb-tl-legend');
    const warnEl = document.getElementById('lb-tl-warn');
    const cntEl = document.getElementById('lb-vtab-tl-cnt');
    const resetBtn = document.getElementById('lb-tl-reset-btn');
    if (!scrollEl) return;

    hideTlTip();
    const workDate = L.workDate;
    const { startH, endH, pxPerHour } = getTimelineRangeHours();
    const hourCount = endH - startH;
    const totalTrackPx = hourCount * pxPerHour;
    const minBound = startH * 60;
    const maxBound = endH * 60;

    // 1. 기본 항목 구성 (현황 표 필터 결과 L.visibleRows 기반)
    const baseItems = L.visibleRows.map((row) => {
      const workerId = String(row[4] || '').toUpperCase();
      const st = L.stampMap.get(workerId) || null;
      const rawSegs = getWorkerTimelineRaw(workerId);
      const segs = filterTimelineBySource(rawSegs);
      const sft = hasShifteeView() ? (L.tlRowShifteeMap.get(workerId) || null) : null;
      return {
        row,
        status: String(row[1] || ''),
        workerType: String(row[2] || ''),
        team: String(row[3] || ''),
        workerId,
        workerName: String(row[5] || ''),
        st,
        rawSegs,
        segs,
        sft
      };
    });

    // timeline 미적재(구버전 데이터) 감지
    let hasAnyStamp = false;
    let hasAnyTimeline = false;
    for (const it of baseItems) {
      if (it.st && it.st.min_time) hasAnyStamp = true;
      if (it.rawSegs.length > 0) { hasAnyTimeline = true; break; }
    }
    if (warnEl) {
      if (hasAnyStamp && !hasAnyTimeline) {
        warnEl.innerHTML = `
          <span>이 날짜는 시간대 상세 이력 적용 전에 수집된 데이터입니다. <strong>[현황 갱신]</strong>을 1회 실행하면 시간대별 공정 타임라인이 표시됩니다.</span>
          <button class="btn btn-primary btn-sm" onclick="window._lb.syncStampsRemote()">지금 현황 갱신</button>
        `;
        warnEl.classList.add('show');
      } else {
        warnEl.classList.remove('show');
        warnEl.innerHTML = '';
      }
    }

    // 2. 공정코드 범례 집계 (검색/직군/배정 필터 전 기준)
    const taskWorkers = new Map(); // taskCode -> Set(workerId)
    for (const it of baseItems) {
      for (const seg of it.segs) {
        if (!taskWorkers.has(seg.t)) taskWorkers.set(seg.t, new Set());
        taskWorkers.get(seg.t).add(it.workerId);
      }
    }
    const legendEntries = Array.from(taskWorkers.entries())
      .map(([t, set]) => ({ t, cnt: set.size }))
      .sort((a, b) => (b.cnt - a.cnt) || a.t.localeCompare(b.t));

    if (legendEl) {
      if (!legendEntries.length) {
        legendEl.innerHTML = '<span style="color:var(--text-muted);">표시할 공정코드 이력이 없습니다.</span>';
      } else {
        const chips = legendEntries.map((x) => {
          const col = getTaskColor(x.t);
          const isAct = L.tlTaskFilter === x.t;
          return `<button type="button" class="lb-tl-chip${isAct ? ' active' : ''}" onclick="window._lb.setTimelineOpt('task','${esc(x.t)}')" title="클릭하여 [${esc(x.t)}] 작업자만 필터링">
            <span class="lb-tl-chip-dot" style="background:${col};"></span>
            <span>${esc(x.t)}</span>
            <span style="color:var(--text-muted);font-weight:600;">${x.cnt}</span>
          </button>`;
        });
        legendEl.innerHTML = `<span style="color:var(--text-sub);font-weight:700;flex-shrink:0;">공정 범례:</span>` + chips.join('');
      }
    }

    // 3. 타임라인 전용 필터 적용
    const q = L.tlQuery.trim().toLowerCase();
    const filtered = baseItems.filter((it) => {
      if (L.tlTypeFilter && it.workerType !== L.tlTypeFilter) return false;
      if (L.tlTeamFilter && it.team !== L.tlTeamFilter) return false;
      if (L.tlActiveOnly && it.segs.length === 0) return false;
      if (L.tlTaskFilter && !it.segs.some((s) => s.t === L.tlTaskFilter)) return false;
      if (L.tlHourFilter >= 0 && getSegsInHour(it.segs, L.tlHourFilter, workDate).length === 0) return false;
      if (q) {
        const taskStr = it.segs.map((s) => s.t).join(' ');
        const hay = `${it.workerId} ${it.workerName} ${it.team} ${it.workerType} ${it.status} ${taskStr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    L.tlVisibleItems = filtered;
    if (cntEl) cntEl.textContent = String(filtered.length);

    const hasTlFilter = !!(q || L.tlTypeFilter || L.tlTeamFilter || L.tlActiveOnly || L.tlTaskFilter || L.tlHourFilter >= 0);
    if (resetBtn) resetBtn.style.display = hasTlFilter ? '' : 'none';

    // 4. 시간대별 활동 인원 집계
    const hourCounts = [];
    let maxHourCnt = 1;
    for (let h = startH; h < endH; h++) {
      let c = 0;
      for (const it of filtered) {
        if (getSegsInHour(it.segs, h, workDate).length > 0) c++;
      }
      hourCounts.push({ h, c });
      if (c > maxHourCnt) maxHourCnt = c;
    }

    // 좌측 고정 컬럼 너비
    const W_NO = 38, W_TEAM = 84, W_ID = 92, W_NAME = 74, W_ST = 84;
    const L_TEAM = W_NO;
    const L_ID = L_TEAM + W_TEAM;
    const L_NAME = L_ID + W_ID;
    const L_ST = L_NAME + W_NAME;
    const LEFT_TOTAL = L_ST + W_ST;

    const stickyColsHtml = `
      <col style="width:${W_NO}px;">
      <col style="width:${W_TEAM}px;">
      <col style="width:${W_ID}px;">
      <col style="width:${W_NAME}px;">
      <col style="width:${W_ST}px;">
    `;
    const stickyHdr1Html = `
      <th class="lb-tl-sticky" style="left:0;text-align:center;">No.</th>
      <th class="lb-tl-sticky" style="left:${L_TEAM}px;padding:0 6px;">직군/배정</th>
      <th class="lb-tl-sticky" style="left:${L_ID}px;padding:0 6px;">매칭ID</th>
      <th class="lb-tl-sticky" style="left:${L_NAME}px;padding:0 6px;">이름</th>
      <th class="lb-tl-sticky lb-tl-sticky-end" style="left:${L_ST}px;padding:0 6px;">상태</th>
    `;
    const filterTag = L.tlHourFilter >= 0
      ? `${String(L.tlHourFilter).padStart(2, '0')}시 필터`
      : (L.tlTaskFilter ? `공정: ${L.tlTaskFilter}` : `활동 인원 (${filtered.length}명)`);
    const stickyHdr2Html = `
      <th colspan="5" class="lb-tl-sticky lb-tl-sticky-end" style="left:0;text-align:left;padding:0 8px;color:var(--ms-navy);">
        ${esc(filterTag)}
      </th>
    `;

    const hourHdr1Html = hourCounts.map(({ h }) => {
      const hh = String(h).padStart(2, '0');
      const isAct = L.tlHourFilter === h;
      return `<th class="lb-tl-hr-th${isAct ? ' active' : ''}" onclick="window._lb.setTimelineOpt('hour', ${h})" title="클릭하여 ${hh}시 활동 인원만 필터링">${hh}:00</th>`;
    }).join('');

    const hourHdr2Html = hourCounts.map(({ h, c }) => {
      const pct = Math.round((c / maxHourCnt) * 100);
      const isAct = L.tlHourFilter === h;
      return `<th class="lb-tl-cnt-cell${isAct ? ' active' : ''}" onclick="window._lb.setTimelineOpt('hour', ${h})" title="${String(h).padStart(2, '0')}시 활동: ${c}명">
        <span>${c > 0 ? c + '명' : '-'}</span>
        <div class="lb-tl-cnt-bar"><div class="lb-tl-cnt-fill" style="width:${pct}%;"></div></div>
      </th>`;
    }).join('');

    // 현재 시각선 위치 (오늘 조회 시)
    let nowLineHtml = '';
    if (workDate === todayYMD()) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      if (nowMin >= minBound && nowMin <= maxBound) {
        const leftPx = ((nowMin - minBound) / 60) * pxPerHour;
        nowLineHtml = `<div class="lb-tl-now-line" style="left:${leftPx.toFixed(1)}px;" title="현재 시각 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}"></div>`;
      }
    }

    if (!filtered.length) {
      const colHtml = stickyColsHtml + hourCounts.map(() => `<col style="width:${pxPerHour}px;">`).join('');
      scrollEl.innerHTML = `
        <table class="lb-gantt-tbl" style="width:${LEFT_TOTAL + totalTrackPx}px;">
          <colgroup>${colHtml}</colgroup>
          <thead>
            <tr>${stickyHdr1Html}${hourHdr1Html}</tr>
            <tr class="lb-tl-cnt-row">${stickyHdr2Html}${hourHdr2Html}</tr>
          </thead>
          <tbody>
            <tr><td colspan="${5 + hourCount}" class="empty-row" style="padding:36px !important;">표시할 작업자 데이터가 없습니다.</td></tr>
          </tbody>
        </table>
      `;
      return;
    }

    if (L.tlMode === 'gantt') {
      // 배경 눈금 + 휴게 음영 사전 생성 (행마다 재사용)
      const bgLinesArr = [];
      for (let i = 0; i < hourCount; i++) {
        const x = i * pxPerHour;
        if (i > 0) bgLinesArr.push(`<div class="lb-tl-grid-line" style="left:${x}px;"></div>`);
        bgLinesArr.push(`<div class="lb-tl-half-line" style="left:${x + pxPerHour / 2}px;"></div>`);
      }
      for (const br of TL_BREAKS) {
        const s = Math.max(minBound, br.startMin);
        const e = Math.min(maxBound, br.endMin);
        if (e > s) {
          const lPx = ((s - minBound) / 60) * pxPerHour;
          const wPx = ((e - s) / 60) * pxPerHour;
          bgLinesArr.push(`<div class="lb-tl-break-band" style="left:${lPx.toFixed(1)}px;width:${wPx.toFixed(1)}px;" title="${br.label}"></div>`);
        }
      }
      const trackBgHtml = bgLinesArr.join('') + nowLineHtml;

      const bodyRows = filtered.map((it, idx) => {
        const { wat, wms } = buildGanttSegments(it.segs, workDate);
        const hasBothLanes = wat.length > 0 && wms.length > 0;
        const barsHtml = [];

        // 시프티 출퇴근/근무일정 하단 기준선 (권한자 전용)
        if (it.sft) {
          const ci = parseHmsToDayMin(it.sft.actual_clock_in || it.sft.start_time);
          const co = parseHmsToDayMin(it.sft.actual_clock_out || it.sft.end_time);
          if (ci !== null && co !== null && co > ci) {
            const cs = Math.max(minBound, ci);
            const ce = Math.min(maxBound, co);
            if (ce > cs) {
              const lPx = ((cs - minBound) / 60) * pxPerHour;
              const wPx = Math.max(4, ((ce - cs) / 60) * pxPerHour);
              barsHtml.push(`<div class="lb-tl-sft-strip" style="left:${lPx.toFixed(1)}px;width:${wPx.toFixed(1)}px;"></div>`);
            }
          }
        }

        // 705 타각 바 (상단 레인)
        for (const seg of wat) {
          const cs = Math.max(minBound, seg.sMin);
          const ce = Math.min(maxBound, seg.eMin);
          if (ce < minBound || cs > maxBound) continue;
          const lPx = ((cs - minBound) / 60) * pxPerHour;
          const wPx = Math.max(14, ((ce - cs) / 60) * pxPerHour);
          const col = getTaskColor(seg.t);
          const isHl = L.tlTaskFilter && L.tlTaskFilter === seg.t;
          const isDim = L.tlTaskFilter && L.tlTaskFilter !== seg.t;
          const cls = [
            'lb-tl-bar-705',
            seg.k === 'START' ? 'is-open' : '',
            seg.fromPrevDay ? 'is-prev-day' : '',
            isHl ? 'hl' : '',
            isDim ? 'dim' : ''
          ].filter(Boolean).join(' ');
          const topStyle = hasBothLanes ? '' : 'top:8px;height:20px;line-height:20px;';
          const prefix = seg.fromPrevDay ? '◀ ' : (seg.k === 'START' ? '● ' : '');
          barsHtml.push(`<div class="${cls}" style="left:${lPx.toFixed(1)}px;width:${wPx.toFixed(1)}px;background-color:${col};${topStyle}"
            onmouseenter="window._lb.showTlTip(event,${idx},'${esc(seg.k)}','${esc(seg.t)}','${esc(seg.s)}','${esc(seg.e)}')"
            onmousemove="window._lb.moveTlTip(event)"
            onmouseleave="window._lb.hideTlTip()">${prefix}${esc(seg.t)}</div>`);
        }

        // PDA/WMS 스캔 바 (하단 레인 · 짧은 스캔 막대가 다음 막대를 덮지 않도록 폭 보정)
        const visWms = [];
        for (const seg of wms) {
          const cs = Math.max(minBound, seg.sMin);
          const ce = Math.min(maxBound, seg.eMin);
          if (ce < minBound || cs > maxBound) continue;
          visWms.push({
            seg,
            lPx: ((cs - minBound) / 60) * pxPerHour,
            rawW: ((ce - cs) / 60) * pxPerHour
          });
        }
        for (let wi = 0; wi < visWms.length; wi++) {
          const { seg, lPx, rawW } = visWms[wi];
          let wPx = Math.max(8, rawW);
          const nextItem = visWms[wi + 1];
          if (nextItem && nextItem.lPx > lPx) {
            const avail = nextItem.lPx - lPx - 1;
            if (avail < wPx) wPx = Math.max(4, avail);
          }
          const col = getTaskColor(seg.t);
          const bgSoft = hexToSoftRgba(col, 0.16);
          const isHl = L.tlTaskFilter && L.tlTaskFilter === seg.t;
          const isDim = L.tlTaskFilter && L.tlTaskFilter !== seg.t;
          const cls = [
            'lb-tl-bar-wms',
            hasBothLanes ? '' : 'solo',
            isHl ? 'hl' : '',
            isDim ? 'dim' : ''
          ].filter(Boolean).join(' ');
          const labelTxt = wPx >= 26 ? `P:${esc(seg.t)}` : (wPx >= 12 ? esc(seg.t) : '');
          const padStyle = wPx < 12 ? 'padding:0;' : '';
          barsHtml.push(`<div class="${cls}" style="left:${lPx.toFixed(1)}px;width:${wPx.toFixed(1)}px;background-color:${bgSoft};border-color:${col};color:${col};${padStyle}"
            onmouseenter="window._lb.showTlTip(event,${idx},'WMS','${esc(seg.t)}','${esc(seg.s)}','${esc(seg.e)}')"
            onmousemove="window._lb.moveTlTip(event)"
            onmouseleave="window._lb.hideTlTip()">${labelTxt}</div>`);
        }

        // 구버전 데이터(timeline 미적재) 요약 바 폴백
        if (!hasAnyTimeline && it.st && it.st.min_time) {
          const sMin = parseDtToDayMin(it.st.min_time, workDate);
          const eMin = parseDtToDayMin(it.st.max_time || it.st.min_time, workDate);
          if (sMin !== null && eMin !== null) {
            const cs = Math.max(minBound, sMin);
            const ce = Math.min(maxBound, Math.max(sMin, eMin));
            if (ce >= minBound && cs <= maxBound) {
              const lPx = ((cs - minBound) / 60) * pxPerHour;
              const wPx = Math.max(18, ((ce - cs) / 60) * pxPerHour);
              barsHtml.push(`<div class="lb-tl-bar-fallback" style="left:${lPx.toFixed(1)}px;width:${wPx.toFixed(1)}px;" title="재갱신 필요: ${esc(it.st.min_time)} ~ ${esc(it.st.max_time)}">${esc(it.row[8] || '활동이력')}</div>`);
            }
          }
        }

        const teamTxt = it.team && it.team !== '-' ? `${it.workerType}/${it.team}` : it.workerType;
        return `<tr oncontextmenu="window._lb.onTlRowCtx(event, ${idx})">
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:0;text-align:center;color:var(--text-muted);">${idx + 1}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_TEAM}px;color:var(--text-sub);" title="${esc(teamTxt)}">${esc(teamTxt)}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_ID}px;font-weight:700;" title="${esc(it.workerId)}">${esc(it.workerId)}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_NAME}px;" title="${esc(it.workerName)}">${esc(it.workerName)}</td>
          <td class="lb-tl-sticky lb-tl-sticky-end lb-tl-info-cell" style="left:${L_ST}px;" title="${esc(it.status)}"><span class="lb-st ${statusBadgeClass(it.status)}">${esc(it.status)}</span></td>
          <td colspan="${hourCount}" class="lb-tl-track-td">
            <div class="lb-tl-track${hasBothLanes ? '' : ' compact'}" style="width:${totalTrackPx}px;">
              ${trackBgHtml}
              ${barsHtml.join('')}
            </div>
          </td>
        </tr>`;
      });

      const colHtml = stickyColsHtml + hourCounts.map(() => `<col style="width:${pxPerHour}px;">`).join('');
      scrollEl.innerHTML = `
        <table class="lb-gantt-tbl" style="width:${LEFT_TOTAL + totalTrackPx}px;">
          <colgroup>${colHtml}</colgroup>
          <thead>
            <tr>${stickyHdr1Html}${hourHdr1Html}</tr>
            <tr class="lb-tl-cnt-row">${stickyHdr2Html}${hourHdr2Html}</tr>
          </thead>
          <tbody>${bodyRows.join('')}</tbody>
        </table>
      `;
    } else {
      // ===== 시간대 셀 표 (GRID) 모드 =====
      const gridPx = Math.max(pxPerHour, 94);
      const gridTotalPx = hourCount * gridPx;
      const colHtml = stickyColsHtml + hourCounts.map(() => `<col style="width:${gridPx}px;">`).join('');

      const bodyRows = filtered.map((it, idx) => {
        const teamTxt = it.team && it.team !== '-' ? `${it.workerType}/${it.team}` : it.workerType;
        const cellsHtml = hourCounts.map(({ h }) => {
          const hSegs = getSegsInHour(it.segs, h, workDate);
          const isBreakHr = h === 12;
          const isHlHr = L.tlHourFilter === h;
          const tdCls = ['lb-grid-cell', isBreakHr ? 'is-break' : '', isHlHr ? 'is-hr-hl' : ''].filter(Boolean).join(' ');
          if (!hSegs.length) {
            return `<td class="${tdCls}"></td>`;
          }
          const copyVal = hSegs.map((s) => `${s.k === 'WMS' ? '[PDA]' : ''}${s.t}`).join(', ');
          const pills = hSegs.map((seg) => {
            const col = getTaskColor(seg.t);
            const isHl = L.tlTaskFilter && L.tlTaskFilter === seg.t;
            const isDim = L.tlTaskFilter && L.tlTaskFilter !== seg.t;
            if (seg.k === 'WMS') {
              const bgSoft = hexToSoftRgba(col, 0.14);
              const pCls = ['lb-gpill is-wms', isHl ? 'hl' : '', isDim ? 'dim' : ''].filter(Boolean).join(' ');
              return `<span class="${pCls}" style="background:${bgSoft};border-color:${col};color:${col};"
                onmouseenter="window._lb.showTlTip(event,${idx},'WMS','${esc(seg.t)}','${esc(seg.s)}','${esc(seg.e)}')"
                onmousemove="window._lb.moveTlTip(event)"
                onmouseleave="window._lb.hideTlTip()">P:${esc(seg.t)}</span>`;
            }
            const pCls = ['lb-gpill is-705', seg.k === 'START' ? 'is-open' : '', isHl ? 'hl' : '', isDim ? 'dim' : ''].filter(Boolean).join(' ');
            const dot = seg.k === 'START' ? '● ' : '';
            return `<span class="${pCls}" style="background:${col};"
              onmouseenter="window._lb.showTlTip(event,${idx},'${esc(seg.k)}','${esc(seg.t)}','${esc(seg.s)}','${esc(seg.e)}')"
              onmousemove="window._lb.moveTlTip(event)"
              onmouseleave="window._lb.hideTlTip()">${dot}${esc(seg.t)}</span>`;
          }).join('');
          return `<td class="${tdCls}" onclick="window._lb.copyTlCell('${esc(it.workerId)}', ${h}, '${esc(copyVal)}')">
            <div class="lb-grid-pills">${pills}</div>
          </td>`;
        }).join('');

        return `<tr oncontextmenu="window._lb.onTlRowCtx(event, ${idx})">
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:0;text-align:center;color:var(--text-muted);">${idx + 1}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_TEAM}px;color:var(--text-sub);" title="${esc(teamTxt)}">${esc(teamTxt)}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_ID}px;font-weight:700;" title="${esc(it.workerId)}">${esc(it.workerId)}</td>
          <td class="lb-tl-sticky lb-tl-info-cell" style="left:${L_NAME}px;" title="${esc(it.workerName)}">${esc(it.workerName)}</td>
          <td class="lb-tl-sticky lb-tl-sticky-end lb-tl-info-cell" style="left:${L_ST}px;" title="${esc(it.status)}"><span class="lb-st ${statusBadgeClass(it.status)}">${esc(it.status)}</span></td>
          ${cellsHtml}
        </tr>`;
      });

      scrollEl.innerHTML = `
        <table class="lb-gantt-tbl" style="width:${LEFT_TOTAL + gridTotalPx}px;">
          <colgroup>${colHtml}</colgroup>
          <thead>
            <tr>${stickyHdr1Html}${hourHdr1Html}</tr>
            <tr class="lb-tl-cnt-row">${stickyHdr2Html}${hourHdr2Html}</tr>
          </thead>
          <tbody>${bodyRows.join('')}</tbody>
        </table>
      `;
    }
  }

  function showTlTip(e, idx, kind, taskCode, startStr, endStr) {
    const tip = document.getElementById('lb-tl-tip');
    const it = L.tlVisibleItems[idx];
    if (!tip || !it) return;
    const kindLbl = kind === 'START'
      ? '705 타각중 (미종료)'
      : (kind === 'END' ? '705 타각 종료' : 'PDA / WMS 스캔');
    const fmt = (s) => {
      if (!s) return '-';
      const d = String(s).slice(0, 10);
      const t = String(s).slice(11, 19);
      return d && d !== L.workDate ? `${d.slice(5)} ${t}` : (t || s);
    };
    const dur = formatDurationKo(startStr, endStr);
    const sftLine = it.sft
      ? `<div class="lb-tl-tip-row"><span class="lb-tl-tip-k">시프티</span><span class="lb-tl-tip-v">${esc(formatShifteeClockRange(it.sft) || ((it.sft.start_time || '') + '~' + (it.sft.end_time || '')))}</span></div>`
      : '';
    const adminHint = (kind === 'START' && getUserRole() === 'ADMIN')
      ? `<div style="margin-top:4px;color:#FDE047;font-size:10.5px;">※ 행 우클릭 → RDT 즉시 종료 가능</div>`
      : '';

    tip.innerHTML = `
      <div class="lb-tl-tip-hd">${esc(it.workerName || it.workerId)} (${esc(it.workerId)})</div>
      <div class="lb-tl-tip-row"><span class="lb-tl-tip-k">구분</span><span class="lb-tl-tip-v">${esc(kindLbl)}</span></div>
      <div class="lb-tl-tip-row"><span class="lb-tl-tip-k">공정코드</span><span class="lb-tl-tip-v">${esc(taskCode)}</span></div>
      <div class="lb-tl-tip-row"><span class="lb-tl-tip-k">시간</span><span class="lb-tl-tip-v">${esc(fmt(startStr))} ~ ${esc(fmt(endStr))}</span></div>
      <div class="lb-tl-tip-row"><span class="lb-tl-tip-k">소요</span><span class="lb-tl-tip-v">${esc(dur)}</span></div>
      ${sftLine}
      ${adminHint}
    `;
    tip.classList.add('show');
    moveTlTip(e);
  }

  function moveTlTip(e) {
    const tip = document.getElementById('lb-tl-tip');
    if (!tip || !tip.classList.contains('show')) return;
    const w = tip.offsetWidth || 260;
    const h = tip.offsetHeight || 120;
    let left = e.clientX + 14;
    let top = e.clientY + 14;
    if (left + w > window.innerWidth - 10) left = Math.max(10, e.clientX - w - 14);
    if (top + h > window.innerHeight - 10) top = Math.max(10, e.clientY - h - 14);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function hideTlTip() {
    const tip = document.getElementById('lb-tl-tip');
    if (tip) tip.classList.remove('show');
  }

  function copyTlCell(workerId, hour, val) {
    if (!val) return;
    copyText(val, `[${workerId} ${String(hour).padStart(2, '0')}시] 복사: ${val}`);
  }

  function onTlRowCtx(e, idx) {
    e.preventDefault();
    hideTlTip();
    const it = L.tlVisibleItems[idx];
    const ctx = document.getElementById('lb-ctx');
    if (!it || !ctx) return;

    const isOpen = !!(it.st && it.st.has_start);
    const canEnd = getUserRole() === 'ADMIN' && isOpen && it.workerId && it.workerId !== '(ID미배정)';

    let html = `
      <button class="lb-ctx-item" onclick="window._lb.copyTlWorkerId(${idx})">매칭ID 복사 [${esc(it.workerId)}]</button>
      <button class="lb-ctx-item" onclick="window._lb.copyTlWorkerSummary(${idx})">작업자 타임라인 요약 복사</button>
    `;
    if (canEnd) {
      html += `
        <div class="lb-ctx-sep"></div>
        <button class="lb-ctx-item" style="color:#B91C1C;font-weight:700;" onclick="window._lb.endSingleOpenWorker('${esc(it.workerId)}')">[${esc(it.workerId)}] RDT 즉시 종료 (Fn705)</button>
      `;
    }
    ctx.innerHTML = html;
    ctx.classList.add('open');
    const w = ctx.offsetWidth || 240;
    const h = ctx.offsetHeight || 130;
    ctx.style.left = ((e.clientX + w > window.innerWidth - 10) ? Math.max(10, window.innerWidth - w - 10) : e.clientX) + 'px';
    ctx.style.top = ((e.clientY + h > window.innerHeight - 10) ? Math.max(10, window.innerHeight - h - 10) : e.clientY) + 'px';
  }

  function copyTlWorkerId(idx) {
    closeCtxMenu();
    const it = L.tlVisibleItems[idx];
    if (!it) return;
    copyText(it.workerId, `ID 복사 완료: ${it.workerId}`);
  }

  function copyTlWorkerSummary(idx) {
    closeCtxMenu();
    const it = L.tlVisibleItems[idx];
    if (!it) return;
    const parts = it.segs.map((s) => {
      const k = s.k === 'START' ? '[705진행]' : (s.k === 'END' ? '[705]' : '[PDA]');
      return `${k}${s.t}(${String(s.s || '').slice(11, 16)}~${String(s.e || '').slice(11, 16)})`;
    });
    const txt = `${it.workerId}\t${it.workerName}\t${it.team}\t${parts.join(' / ') || '이력없음'}`;
    copyText(txt, `[${it.workerId}] 타임라인 요약 복사 완료`);
  }

  async function endSingleOpenWorker(workerId) {
    closeCtxMenu();
    if (getUserRole() !== 'ADMIN' || L.busy || L.autoEndRunning) return;
    const wid = String(workerId || '').trim().toUpperCase();
    if (!wid) return;
    if (!confirm(`[${wid}] 작업자의 미종료 타각을 RDT(Fn705)로 즉시 종료하시겠습니까?`)) return;

    await checkBridgeHeartbeat();
    if (!L.bridgeOnline) {
      window.showToast('서버 PC 브릿지가 비동기화 상태입니다.', 'err');
      return;
    }

    setButtonsDisabled(true);
    L.autoEndRunning = true;
    setProgress(`[${wid}] RDT 종료 요청 중...`);
    try {
      const res = await enqueueAndWaitBridgeJob(
        'LABOR_AUTO_END',
        {
          action: 'RUN',
          storerkey: L.storerkey,
          work_date: L.workDate,
          dry_run: false,
          explicit_worker_ids: [wid],
          actor_login_id: getUserLoginId()
        },
        `[${wid}] RDT 종료`
      );
      await loadFromSupabase(false);
      window.showToast(`RDT 종료 완료: 종료 ${res ? res.ended_count : 0}건 · 이미종료 ${res ? res.already_ended_count : 0}건 · 오류 ${res ? res.error_count : 0}건`);
    } catch (err) {
      window.showToast('RDT 즉시 종료 실패: ' + err.message, 'err');
    } finally {
      L.autoEndRunning = false;
      setProgress('');
      setButtonsDisabled(false);
    }
  }

  function downloadTimelineCsv() {
    if (!L.tlVisibleItems.length) {
      window.showToast('다운로드할 타임라인 데이터가 없습니다.', 'err');
      return;
    }
    const { startH, endH } = getTimelineRangeHours();
    const hours = [];
    for (let h = startH; h < endH; h++) hours.push(h);

    const headers = ['DATE', 'No.', '상태', '직군', '배정', '매칭ID', '이름', ...hours.map((h) => `${String(h).padStart(2, '0')}시`)];
    const body = L.tlVisibleItems.map((it, i) => {
      const hCols = hours.map((h) => {
        const list = getSegsInHour(it.segs, h, L.workDate);
        return list.map((s) => (s.k === 'WMS' ? `[PDA]${s.t}` : (s.k === 'START' ? `[진행]${s.t}` : s.t))).join(' / ');
      });
      return [L.workDate, String(i + 1), it.status, it.workerType, it.team, it.workerId, it.workerName, ...hCols];
    });
    triggerCsvDownload(`MWMS_Labor_Timeline_${L.workDate}_${L.storerkey}.csv`, headers, body);
    window.showToast(`타임라인 CSV 다운로드 완료 (${body.length}명)`);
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
    downloadMainCsv,
    openShifteeRawModal,
    renderShifteeRawTable,
    downloadShifteeRawCsv,
    copyShifteeRawRows,
    downloadUnregCsv,
    copyUnregRows,
    onPermFormChkChange,
    saveShifteePermFromForm,
    updateShifteePermRow,
    revokeShifteePerm,
    onRosterSheetTypeChange,
    addRosterSheet,
    toggleRosterSheet,
    deleteRosterSheet,
    saveRosterKeywords,
    resetDefaultRosterSheets,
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
    resetDefaultSql,
    addAutoEndSchedule,
    toggleAutoEndSchedule,
    deleteAutoEndSchedule,
    toggleAutoEndPwVis,
    saveAutoEndConfig,
    testAutoEndRdt,
    runAutoEndManual,
    endSelectedOpenWorkers,
    loadAutoEndLogs,
    toggleAutoEndLogDetail,
    switchViewTab,
    setTimelineOpt,
    resetTimelineFilters,
    downloadTimelineCsv,
    showTlTip,
    moveTlTip,
    hideTlTip,
    copyTlCell,
    onTlRowCtx,
    copyTlWorkerId,
    copyTlWorkerSummary,
    endSingleOpenWorker
  };
})();
