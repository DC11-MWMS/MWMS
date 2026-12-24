// =========================================================
// DC11 MWMS - Return > 입고 Scan PC Module (return_inbound.js v2.7.4)
// - 4탭 구성: 입고 스캔 / 일별 현황(꺾은선 추이 차트) / 생산성 현황(2계층) / CS Check
// - 상단 버튼: RDT 모니터 / 한진 리스트(모달) / 설정(규칙·브랜드 바코드 75x50·65x30·시스템) / 새로고침
// - PDA 스캔 열기(pda.html?module=return) · RDT 상태 단순화(완료/지연) · 타 모듈 UI/툴팁 통일
// =========================================================
(function () {
  'use strict';

  const esc = (s) => (window.escHtml
    ? window.escHtml(s)
    : String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const toast = (msg, type) => (window.showToast ? window.showToast(msg, type) : alert(msg));

  const RC = () => window.RETURN_CORE;

  const CHART_COLORS = {
    TOTAL: '#0284C7',
    HM:    '#DC2626',
    COS:   '#1E293B',
    ARK:   '#15803D',
    AOS:   '#7C3AED'
  };

  const DEFAULT_BREAK_TIMES = [
    { label: '오전 휴게', start: '10:40', end: '10:55', enabled: true },
    { label: '점심 시간', start: '12:00', end: '13:10', enabled: true },
    { label: '오후 휴게', start: '15:20', end: '15:40', enabled: true }
  ];

  const DEFAULT_CS_REMARK_PRESETS = [
    '별도 보관',
    '사진 촬영',
    '불량/파손 확인',
    '오배송 회수'
  ];

  const S = {
    mounted: false,
    storerkey: 'HMOMNI',
    currentTab: 'SCAN', // 'SCAN' | 'DAILY' | 'PROD' | 'CS_CHECK'
    scanDate: '',

    // Bridge & RDT session state
    bridgeOnline: false,
    bridgeHost: '',
    myRdtSession: null,
    allRdtSessions: [],
    rdtMonitorWorkerId: '',
    rdtMonitorViewMode: 'GRID', // 'GRID' (전체 동시 보기) | 'SINGLE' (1명 확대 · 제어)
    rdtMonitorTimer: null,
    pollTimer: null,

    // Master caches
    brandRules: [],
    hanjinRows: [],
    hanjinMap: new Map(),
    csHolds: [],
    csMap: new Map(),
    breakTimes: DEFAULT_BREAK_TIMES.slice(),
    rdtConnCfg: { host: '10.157.43.142', port: '8029' },
    containerCfg: { enabled: false, per_page: 2, default_counts: { HM: 10, COS: 10, ARK: 10, AOS: 10 } },
    todayContainers: [],
    containerStatusMap: new Map(),
    activeContainerFilter: '',
    dupOnlyFilter: false,
    selectedContainerId: '',

    // Tab 1: 입고 스캔 (조회일 기준)
    todayLogs: [],
    todaySummary: { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 },
    rdtCounts: { done: 0, delayed: 0 },

    // Tab 2: 일별 현황 + 꺾은선 추이 차트
    dailyStartDate: '',
    dailyEndDate: '',
    dailyRows: [],
    chartMode: 'ALL',      // 'TOTAL' | 'BRANDS' | 'ALL'
    chartFocusBrand: null, // null | 'HM' | 'COS' | 'ARK' | 'AOS'

    // Tab 3: 생산성 현황 (2계층)
    prodStartDate: '',
    prodEndDate: '',
    prodWorkers: [],
    prodDaily: [],

    // Tab 4: CS Check
    csStatusFilter: 'ALL',
    csQuery: '',
    csRemarkPresets: DEFAULT_CS_REMARK_PRESETS.slice(),
    editingCsPresetIdx: -1,
    csAddLookup: null,
    csAddLookupTimer: null,
    csAddLookupSeq: 0,
    csAddBrandTouched: false,
    csAddStatusTouched: false,

    // 한진 리스트 모달
    hanjinDateFilter: 'ALL',
    hanjinStatusFilter: 'ALL',
    hanjinQuery: '',

    // 설정 모달
    settingsTab: 'RULES', // 'RULES' | 'CS_CFG' | 'CONTAINER' | 'BARCODE' | 'LEGACY' | 'SYS'
    barcodeSize: '75x50', // '75x50' | '65x30'

    // 기존 엑셀 이관 상태
    legacy: {
      fileName: '',
      workbook: null,
      sheetNames: [],
      selectedSheet: '',
      rawRows: [],        // [{ scan_date, tracking_no, brand, carrier, isError, checkVal }]
      minDate: '',
      maxDate: '',
      filterFrom: '',
      filterTo: '',
      excludeError: true,
      dedupFile: true,
      skipDbExisting: true,
      uploading: false,
      progressDone: 0,
      progressTotal: 0,
      lastResult: null
    }
  };

  function getUser() {
    return (window.mwms && window.mwms.getUser())
      ? window.mwms.getUser()
      : { login_id: '', display_name: '', role: 'WORKER' };
  }

  function canManage() {
    const u = getUser();
    return u.role === 'ADMIN' || u.role === 'MANAGER';
  }

  function resolveStorer() {
    const active = window.mwms ? window.mwms.getActiveStorer() : 'HMOMNI';
    return (!active || active === 'ALL') ? 'HMOMNI' : active;
  }

  function firstOfMonthYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  }

  function formatHM(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtMins(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60), r = m % 60;
    return h > 0 ? `${h}시간 ${r}분` : `${r}분`;
  }

  function getPdaReturnUrl() {
    try {
      return new URL('./pda.html?module=return', window.location.href).href;
    } catch (e) {
      return './pda.html?module=return';
    }
  }

  async function sceFetchAll(restPath, maxRows) {
    const pageSize = 1000;
    const limit = maxRows || 20000;
    let all = [];
    for (let from = 0; from < limit; from += pageSize) {
      const to = from + pageSize - 1;
      const chunk = await window.sceFetch(restPath, {
        headers: { 'Range-Unit': 'items', 'Range': `${from}-${to}` }
      });
      if (!Array.isArray(chunk) || chunk.length === 0) break;
      all = all.concat(chunk);
      if (chunk.length < pageSize) break;
    }
    return all;
  }

  // ================= 스타일 1회 주입 =================
  function ensureStyles() {
    if (document.getElementById('return-inbound-style-v2')) return;
    const old = document.getElementById('return-inbound-style');
    if (old) old.remove();
    const st = document.createElement('style');
    st.id = 'return-inbound-style-v2';
    st.textContent = `
      .ret-pill {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 700;
        border: 1px solid var(--border); background: #fff; color: var(--text-sub);
        cursor: pointer;
      }
      .ret-pill:hover { filter: brightness(0.96); }
      .ret-pill.online, .ret-pill.ok { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
      .ret-pill.offline, .ret-pill.err { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
      .ret-pill.warn { background: #FEF3C7; border-color: #FDE68A; color: #92400E; }
      .ret-pill.idle { background: #EFF6FF; border-color: #BFDBFE; color: #1D4ED8; }
      .ret-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }

      .ret-tabs {
        display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 2px solid var(--border);
        margin-bottom: 12px;
      }
      .ret-tab {
        padding: 8px 15px; background: #EEF2F6; border: 1px solid var(--border);
        border-bottom: none; border-radius: 5px 5px 0 0; font-size: 12.5px; font-weight: 700;
        color: var(--text-sub); cursor: pointer; margin-bottom: -2px;
      }
      .ret-tab:hover { background: #E2ECF5; color: var(--ms-navy); }
      .ret-tab.active {
        background: #fff; color: var(--ms-navy); border-color: var(--border);
        border-top: 3px solid var(--ms-topbar); padding-bottom: 10px;
      }

      .ret-bar {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 9px 12px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      }
      .ret-bar-left, .ret-bar-right { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
      .ret-bar input[type="date"], .ret-bar input[type="text"], .ret-bar select {
        height: 30px; padding: 0 8px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12px; font-weight: 600; background: #fff; color: var(--text-main);
      }

      .ret-kpi-grid {
        display: grid; grid-template-columns: repeat(7, minmax(96px, 1fr)); gap: 8px;
        margin-bottom: 10px;
      }
      @media (max-width: 1060px) {
        .ret-kpi-grid { grid-template-columns: repeat(4, 1fr); }
      }
      .ret-kpi {
        background: #fff; border: 1px solid var(--border); border-top: 3px solid var(--ms-topbar);
        border-radius: 5px; padding: 8px 10px; text-align: center;
      }
      .ret-kpi .k { font-size: 11px; font-weight: 800; color: var(--text-sub); margin-bottom: 2px; }
      .ret-kpi .v { font-size: 19px; font-weight: 900; color: var(--ms-navy); font-variant-numeric: tabular-nums; }
      .ret-kpi .s { font-size: 10.5px; font-weight: 700; color: var(--text-muted); margin-top: 1px; }
      .ret-kpi.k-total { background: #EFF6FF; border-color: #BFDBFE; border-top-color: #00243D; }
      .ret-kpi.k-cs { background: #FFFBEB; border-color: #FDE68A; border-top-color: #D97706; }

      .ret-chip {
        display: inline-block; padding: 2px 7px; border-radius: 3px;
        font-size: 11px; font-weight: 800; white-space: nowrap;
      }
      .ret-chip-ok { background: #DCFCE7; color: #166534; }
      .ret-chip-warn { background: #FEF3C7; color: #92400E; }
      .ret-chip-err { background: #FEE2E2; color: #B91C1C; }
      .ret-chip-blue { background: #DBEAFE; color: #1D4ED8; }
      .ret-chip-cs { background: #DC2626; color: #FFFFFF; }

      /* Line Chart Card */
      .ret-chart-card {
        background: #fff; border: 1px solid var(--border); border-radius: 6px;
        padding: 12px 14px; margin-bottom: 12px; position: relative;
      }
      .ret-chart-hd {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        flex-wrap: wrap; margin-bottom: 8px;
      }
      .ret-seg {
        display: inline-flex; background: #F1F5F9; border: 1px solid var(--border);
        border-radius: 5px; padding: 2px; gap: 2px;
      }
      .ret-seg-btn {
        height: 26px; padding: 0 11px; border: none; border-radius: 4px;
        background: transparent; color: var(--text-sub); font-size: 11.5px; font-weight: 800;
        cursor: pointer; white-space: nowrap;
      }
      .ret-seg-btn:hover { color: var(--ms-navy); }
      .ret-seg-btn.active { background: var(--ms-navy); color: #fff; }

      .ret-legend-row {
        display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px;
      }
      .ret-lg-chip {
        display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px;
        border-radius: 99px; font-size: 11.5px; font-weight: 800; cursor: pointer;
        border: 1.5px solid #CBD5E1; background: #fff; color: var(--text-main);
        transition: opacity 0.12s, border-color 0.12s;
      }
      .ret-lg-chip.dim { opacity: 0.38; }
      .ret-lg-chip.focused { box-shadow: 0 0 0 2px rgba(2,132,199,0.22); }
      .ret-lg-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }

      .ret-chart-wrap { position: relative; width: 100%; overflow-x: auto; }
      .ret-chart-svg { display: block; width: 100%; min-width: 560px; height: 245px; }
      .ret-chart-tip {
        position: absolute; display: none; pointer-events: none; z-index: 30;
        background: rgba(0, 36, 61, 0.95); color: #fff; border-radius: 6px;
        padding: 8px 11px; font-size: 11.5px; line-height: 1.5; min-width: 145px;
        box-shadow: 0 8px 20px rgba(0, 24, 42, 0.28);
      }

      /* Dropzone inside Hanjin Modal */
      .ret-dropzone {
        background: #F8FAFC; border: 2px dashed #3196C4; border-radius: 6px;
        padding: 16px; text-align: center; cursor: pointer; margin-bottom: 10px;
        transition: background 0.15s, border-color 0.15s;
      }
      .ret-dropzone:hover, .ret-dropzone.dragover {
        background: #E0F2FE; border-color: #00243D;
      }

      .ret-bc-preview-grid {
        display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 12px 0;
      }
      .ret-bc-preview-card {
        background: #fff; border: 2px solid #CBD5E1; border-radius: 6px;
        padding: 10px 8px; text-align: center;
      }

      /* OSO-style Live RDT Monitor Modal */
      .ret-rdt-mon-grid {
        display: grid; grid-template-columns: 1.15fr 1fr; gap: 12px; align-items: stretch;
      }
      @media (max-width: 900px) {
        .ret-rdt-mon-grid { grid-template-columns: 1fr; }
      }
      .ret-rdt-term {
        background: #0B1220; color: #34D399; border: 2px solid #1E293B; border-radius: 6px;
        padding: 10px 12px; font-family: Consolas, 'D2Coding', monospace; font-size: 12px;
        line-height: 1.28; min-height: 310px; max-height: 360px; overflow: auto;
        white-space: pre; margin: 0;
      }
      .ret-rdt-logbox {
        background: #0F172A; color: #E2E8F0; border: 1.5px solid #334155; border-radius: 6px;
        padding: 8px 10px; font-family: Consolas, 'Malgun Gothic', monospace; font-size: 11.5px;
        line-height: 1.48; min-height: 310px; max-height: 360px; overflow-y: auto;
      }
      .ret-rdt-log-line { border-bottom: 1px solid rgba(148,163,184,0.12); padding: 2px 0; word-break: break-all; }
      .ret-rdt-log-ts { color: #64748B; margin-right: 6px; }
      .ret-rdt-log-OK { color: #34D399; font-weight: 700; }
      .ret-rdt-log-ERR { color: #F87171; font-weight: 700; }
      .ret-rdt-log-WARN { color: #FBBF24; font-weight: 700; }
      .ret-rdt-log-SEND, .ret-rdt-log-KEY { color: #38BDF8; font-weight: 700; }
      .ret-rdt-log-STEP, .ret-rdt-log-INFO { color: #CBD5E1; }
      .ret-rdt-wchip {
        display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 800; cursor: pointer;
        border: 1.5px solid #CBD5E1; background: #fff; color: var(--text-main);
      }
      .ret-rdt-wchip.active {
        box-shadow: 0 0 0 2px rgba(2,132,199,0.28); border-color: #00243D !important;
      }
      .ret-key-bar {
        display: flex; align-items: center; gap: 5px; flex-wrap: wrap; margin-top: 8px;
      }
      .ret-key-btn {
        height: 28px; padding: 0 9px; border-radius: 4px; border: 1px solid #94A3B8;
        background: #F8FAFC; color: #0F172A; font-size: 11.5px; font-weight: 800; cursor: pointer;
      }
      .ret-key-btn:hover { background: #E2E8F0; }

      /* Multi-worker RDT simultaneous grid */
      .ret-rdt-multi-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
        gap: 10px; align-items: stretch;
      }
      .ret-rdt-card {
        background: #fff; border: 1.5px solid var(--border); border-radius: 6px;
        overflow: hidden; display: flex; flex-direction: column;
      }
      .ret-rdt-card-hd {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 7px 10px; background: #F8FAFC; border-bottom: 1px solid var(--border-light);
      }
      .ret-rdt-card-term {
        background: #0B1220; color: #34D399; padding: 8px 10px; margin: 0;
        font-family: Consolas, 'D2Coding', monospace; font-size: 11px; line-height: 1.24;
        height: 235px; overflow: auto; white-space: pre;
      }
      .ret-rdt-card-logs {
        background: #0F172A; color: #CBD5E1; padding: 6px 9px;
        font-family: Consolas, 'Malgun Gothic', monospace; font-size: 10.5px; line-height: 1.4;
        min-height: 58px; max-height: 76px; overflow-y: auto; border-top: 1px solid #1E293B;
      }
      /* 일별 현황 숫자 드래그/복사 자유 허용 */
      #ret-mt-daily-table td, #ret-mt-daily-table td * {
        user-select: text !important;
        -webkit-user-select: text !important;
        cursor: text !important;
      }
      #ret-mt-daily-table button {
        user-select: none !important;
        cursor: pointer !important;
      }
      .ret-container-chip {
        display: inline-block; padding: 2px 7px; border-radius: 4px;
        font-family: Consolas, monospace; font-size: 11px; font-weight: 800;
        background: #E0F2FE; color: #0369A1; border: 1px solid #7DD3FC;
      }
      .ret-rt-strip {
        display: flex; align-items: center; gap: 6px;
        background: #FFFFFF; border: 1px solid var(--border); border-radius: 5px;
        padding: 6px 10px; margin-bottom: 10px;
        overflow-x: auto; white-space: nowrap;
      }
      .ret-rt-strip-lbl {
        font-size: 11.5px; font-weight: 900; color: var(--ms-navy);
        flex-shrink: 0; margin-right: 2px;
      }
      .ret-rt-chip {
        display: inline-flex; align-items: center; gap: 5px;
        height: 25px; padding: 0 9px; border-radius: 99px;
        font-size: 11.5px; font-weight: 800; cursor: pointer;
        border: 1.5px solid #CBD5E1; background: #F8FAFC; color: #334155;
        flex-shrink: 0; transition: box-shadow 0.12s;
      }
      .ret-rt-chip:hover { filter: brightness(0.96); }
      .ret-rt-chip.active {
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.35);
        border-color: #00243D !important;
      }
      .ret-rt-chip.closed {
        background: #F1F5F9 !important; color: #64748B !important;
        border-color: #CBD5E1 !important;
      }
      .ret-rt-dot {
        width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: currentColor;
      }
      .ret-qchip-wrap {
        display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 6px;
      }
      .ret-qchip {
        height: 24px; padding: 0 9px; border-radius: 99px;
        border: 1px solid #CBD5E1; background: #F8FAFC; color: #334155;
        font-size: 11.5px; font-weight: 700; cursor: pointer;
        transition: background 0.12s, border-color 0.12s, color 0.12s;
      }
      .ret-qchip:hover {
        background: #E0F2FE; border-color: #0284C7; color: #0369A1;
      }
      .ret-cs-lookup {
        border-radius: 5px; padding: 8px 10px; font-size: 12px; line-height: 1.45;
        margin-bottom: 10px; display: none;
      }
      .ret-cs-lookup.show { display: block; }
      .ret-cs-lookup.hit { background: #FEF2F2; border: 1px solid #FCA5A5; color: #991B1B; font-weight: 700; }
      .ret-cs-lookup.dup { background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; font-weight: 700; }
      .ret-cs-lookup.ok  { background: #F8FAFC; border: 1px solid #E2E8F0; color: #475569; }
    `;
    document.head.appendChild(st);
  }

  // ================= 타이머 정리 =================
  function cleanupReturnInboundTimers() {
    S.mounted = false;
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
    if (S.rdtMonitorTimer) { clearInterval(S.rdtMonitorTimer); S.rdtMonitorTimer = null; }
    if (RC()) RC().stopTTS();
  }
  window.cleanupReturnInboundTimers = cleanupReturnInboundTimers;

  // ================= 진입점 =================
  async function renderReturnInboundPage() {
    if (!RC()) {
      toast('return_core.js 파일이 로드되지 않았습니다.', 'err');
      return;
    }
    ensureStyles();
    cleanupReturnInboundTimers();

    S.mounted = true;
    S.storerkey = resolveStorer();
    S.scanDate = RC().todayYMD();
    if (!S.dailyStartDate) S.dailyStartDate = RC().shiftYMD(-13);
    if (!S.dailyEndDate) S.dailyEndDate = S.scanDate;
    if (!S.prodStartDate) S.prodStartDate = S.scanDate;
    if (!S.prodEndDate) S.prodEndDate = S.scanDate;
    S.currentTab = 'SCAN';

    renderShell();
    await Promise.all([
      loadMasters(),
      refreshBridgeAndSessions(),
      loadTodayLogs(false)
    ]);

    // Log Ingestion 절감: 30초 간격 자동 갱신 + 백그라운드 탭 일시정지
    S.pollTimer = setInterval(async () => {
      if (!S.mounted || document.hidden) return;
      await refreshBridgeAndSessions();
      if (S.currentTab === 'SCAN') {
        await refreshTodayLogsQuiet();
      }
    }, 30000);
  }
  window.renderReturnInboundPage = renderReturnInboundPage;

  // ================= 마스터 로드 =================
  async function loadMasters() {
    const sk = encodeURIComponent(S.storerkey);
    const sinceDate = RC().shiftYMD(-30);
    try {
      const [rules, hanjin, csRows, cfgRows] = await Promise.all([
        window.sceFetch(`return_brand_rules?storerkey=eq.${sk}&order=rule_type.asc,brand.asc,id.asc`).catch(() => []),
        sceFetchAll(`return_hanjin_manifest?storerkey=eq.${sk}&upload_date=gte.${sinceDate}&order=upload_date.desc,tracking_no.asc`, 20000).catch(() => []),
        sceFetchAll(`return_cs_holds?storerkey=eq.${sk}&order=created_at.desc`, 5000).catch(() => []),
        window.sceFetch("oso_ui_configs?config_key=in.(RETURN_RDT_CONN,OSO_RDT_CONN,OSO_BREAK_TIMES,RETURN_CONTAINER_CFG,RETURN_CS_REMARK_PRESETS)").catch(() => [])
      ]);

      S.brandRules = Array.isArray(rules) ? rules : [];
      S.hanjinRows = Array.isArray(hanjin) ? hanjin : [];
      S.hanjinMap = new Map();
      S.hanjinRows.forEach((h) => {
        const tn = RC().normalizeTracking(h.tracking_no);
        if (tn) S.hanjinMap.set(tn, h);
      });

      S.csHolds = Array.isArray(csRows) ? csRows : [];
      S.csMap = new Map();
      S.csHolds.forEach((c) => {
        const tn = RC().normalizeTracking(c.tracking_no);
        if (tn) S.csMap.set(tn, c);
      });

      if (Array.isArray(cfgRows)) {
        const pickedConn = cfgRows.find((x) => x.config_key === 'RETURN_RDT_CONN') || cfgRows.find((x) => x.config_key === 'OSO_RDT_CONN');
        if (pickedConn && pickedConn.config_value) {
          S.rdtConnCfg = {
            host: String(pickedConn.config_value.host || '10.157.43.142'),
            port: String(pickedConn.config_value.port || '8029')
          };
        }
        const brkRow = cfgRows.find((x) => x.config_key === 'OSO_BREAK_TIMES');
        if (brkRow && Array.isArray(brkRow.config_value)) {
          S.breakTimes = brkRow.config_value;
        }
        const contRow = cfgRows.find((x) => x.config_key === 'RETURN_CONTAINER_CFG');
        if (contRow && contRow.config_value) {
          S.containerCfg = RC().normalizeContainerConfig(contRow.config_value);
        }
        const presetRow = cfgRows.find((x) => x.config_key === 'RETURN_CS_REMARK_PRESETS');
        if (presetRow && Array.isArray(presetRow.config_value)) {
          S.csRemarkPresets = presetRow.config_value
            .map((v) => String(v == null ? '' : v).trim())
            .filter(Boolean);
        }
      }
    } catch (e) {
      toast('마스터 데이터 로드 실패: ' + e.message, 'err');
    }
  }

  // ================= 브릿지 & RDT 세션 동기화 =================
  async function refreshBridgeAndSessions() {
    try {
      const u = getUser();
      const myId = String(u.login_id || '').trim().toUpperCase();
      const [br, sessRows] = await Promise.all([
        RC().checkReturnBridgeOnline(),
        window.sceFetch(`return_rdt_sessions?storerkey=eq.${encodeURIComponent(S.storerkey)}&order=updated_at.desc&limit=30`).catch(() => [])
      ]);
      S.bridgeOnline = br.online;
      S.bridgeHost = br.host;
      S.allRdtSessions = Array.isArray(sessRows) ? sessRows : [];
      S.myRdtSession = S.allRdtSessions.find((x) => String(x.worker_id || '').toUpperCase() === myId) || null;
      updateHeaderPills();
      const monModal = document.getElementById('modal-ret-rdt');
      if (monModal && monModal.classList.contains('open')) {
        renderRdtMonitorBody();
      }
    } catch (e) {}
  }

  function updateHeaderPills() {
    const brEl = document.getElementById('ret-bridge-pill');
    if (brEl) {
      if (S.bridgeOnline) {
        brEl.className = 'ret-pill online';
        brEl.title = (S.bridgeHost ? `동기화 (${S.bridgeHost})` : '동기화') + ' — 클릭하여 상태 재확인';
        brEl.innerHTML = '<span class="ret-dot"></span><span>동기화</span>';
      } else {
        brEl.className = 'ret-pill offline';
        brEl.title = '비동기화 — 클릭하여 상태 재확인';
        brEl.innerHTML = '<span class="ret-dot"></span><span>비동기화</span>';
      }
    }

    const rdtEl = document.getElementById('ret-my-rdt-pill');
    if (rdtEl) {
      if (S.myRdtSession) {
        const meta = RC().getRdtStatusMeta(S.myRdtSession.status);
        const msg = S.myRdtSession.status_message || '클릭하여 RDT 모니터 열기';
        rdtEl.className = 'ret-pill ' + meta.cls;
        rdtEl.title = msg;
        rdtEl.innerHTML = `<span class="ret-dot"></span><span>${esc(meta.label)}</span>`;
      } else {
        const readyCnt = S.allRdtSessions.filter((x) => {
          const st = String(x.status || '').toUpperCase();
          return st === 'READY' || st === 'BUSY';
        }).length;
        const totalCnt = S.allRdtSessions.length;
        if (readyCnt > 0) {
          rdtEl.className = 'ret-pill ok';
          rdtEl.title = `현재 활성 RDT 세션 ${readyCnt}명 — 클릭하여 RDT 모니터 열기`;
          rdtEl.innerHTML = `<span class="ret-dot"></span><span>RDT 활성 ${readyCnt}명</span>`;
        } else if (totalCnt > 0) {
          rdtEl.className = 'ret-pill warn';
          rdtEl.title = `등록된 RDT 세션 ${totalCnt}명 — 클릭하여 RDT 모니터 확인`;
          rdtEl.innerHTML = `<span class="ret-dot"></span><span>RDT 세션 ${totalCnt}명</span>`;
        } else {
          rdtEl.className = 'ret-pill off';
          rdtEl.title = '활성 RDT 세션 없음 — 클릭하여 RDT 모니터 열기';
          rdtEl.innerHTML = '<span class="ret-dot"></span><span>RDT 대기</span>';
        }
      }
    }
  }

  // ================= 당일 입고 로그 + 롤테이너 상태 로드 & 집계 =================
  function applyContainerRows(cRows) {
    S.todayContainers = Array.isArray(cRows) ? cRows : [];
    S.containerStatusMap = new Map();
    S.todayContainers.forEach((c) => {
      const cid = String(c.container_id || '').trim().toUpperCase();
      if (cid) S.containerStatusMap.set(cid, c);
    });
  }

  async function loadTodayLogs(showNotify) {
    const sk = encodeURIComponent(S.storerkey);
    const sd = encodeURIComponent(S.scanDate);
    try {
      const [rows, cRows] = await Promise.all([
        sceFetchAll(`return_inbound_logs?storerkey=eq.${sk}&scan_date=eq.${sd}&order=id.desc`, 10000),
        window.sceFetch(`return_containers?storerkey=eq.${sk}&scan_date=eq.${sd}&order=container_id.asc&limit=200`).catch(() => [])
      ]);
      S.todayLogs = Array.isArray(rows) ? rows : [];
      applyContainerRows(cRows);
      recomputeTodayMetrics();
      renderTabs();
      if (S.currentTab === 'SCAN') renderScanTab();
      if (showNotify) toast('최신 현황을 불러왔습니다.');
    } catch (err) {
      toast('입고 현황 조회 실패: ' + err.message, 'err');
    }
  }

  async function refreshTodayLogsQuiet() {
    const sk = encodeURIComponent(S.storerkey);
    const sd = encodeURIComponent(S.scanDate);
    try {
      const [rows, cRows] = await Promise.all([
        sceFetchAll(`return_inbound_logs?storerkey=eq.${sk}&scan_date=eq.${sd}&order=id.desc`, 10000),
        window.sceFetch(`return_containers?storerkey=eq.${sk}&scan_date=eq.${sd}&order=container_id.asc&limit=200`).catch(() => [])
      ]);
      if (!Array.isArray(rows)) return;
      const prevSig = `${S.todayLogs.length}|${S.rdtCounts.done}|${S.rdtCounts.delayed}|${S.todayContainers.map((c) => c.container_id + ':' + c.status).join(',')}`;
      S.todayLogs = rows;
      applyContainerRows(cRows);
      recomputeTodayMetrics();
      const nextSig = `${S.todayLogs.length}|${S.rdtCounts.done}|${S.rdtCounts.delayed}|${S.todayContainers.map((c) => c.container_id + ':' + c.status).join(',')}`;
      if (prevSig !== nextSig) {
        renderTabs();
        renderScanTab();
      }
    } catch (e) {}
  }

  function isRdtDoneStatus(rs) {
    const s = String(rs || '').toUpperCase();
    return s === 'DONE' || s === 'DUPLICATE' || s === 'SKIPPED';
  }

  function recomputeTodayMetrics() {
    const sum = { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 };
    const rdt = { done: 0, delayed: 0 };
    for (const r of S.todayLogs) {
      sum.total++;
      if (r.is_cs_check) sum.cs++;
      const b = String(r.brand || '').toUpperCase();
      if (b === 'HM') sum.hm++;
      else if (b === 'COS') sum.cos++;
      else if (b === 'ARK') sum.ark++;
      else if (b === 'AOS') sum.aos++;
      else sum.unclass++;

      if (isRdtDoneStatus(r.rdt_status)) rdt.done++;
      else rdt.delayed++;
    }
    S.todaySummary = sum;
    S.rdtCounts = rdt;
  }

  // ================= 메인 셸 렌더링 =================
  function renderShell() {
    const manage = canManage();
    document.getElementById('workspace').innerHTML = `
      <div class="breadcrumb">
        <span>Home</span><span class="sep">&gt;</span><span>Return</span><span class="sep">&gt;</span><strong>입고 Scan</strong>
      </div>

      <div class="page-header">
        <div class="page-title-row">
          <h2 class="page-title">입고 Scan (${esc(S.storerkey)})</h2>
          <span id="ret-bridge-pill" class="ret-pill" onclick="window._retIn.checkBridge()" title="클릭하여 상태 재확인">
            <span class="ret-dot"></span><span>확인 중</span>
          </span>
          <span id="ret-my-rdt-pill" class="ret-pill" onclick="window._retIn.openRdtReconnectModal()" title="클릭하여 RDT 실시간 화면·로그 확인">
            <span class="ret-dot"></span><span>RDT 확인 중</span>
          </span>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button class="btn btn-primary" onclick="window._retIn.openGlobalSearchModal()">송장 검색</button>
          <button class="btn btn-navy" onclick="window._retIn.openRdtReconnectModal()">RDT 모니터</button>
          <button class="btn btn-outline" onclick="window._retIn.openHanjinModal()">한진 리스트</button>
          ${manage ? '<button class="btn btn-outline" onclick="window._retIn.openSettings(\'RULES\')">설정</button>' : ''}
          <button class="btn btn-outline" onclick="window._retIn.reloadAll()">새로고침</button>
        </div>
      </div>

      <div id="ret-tabs" class="ret-tabs"></div>
      <div id="ret-tab-body"></div>
    `;
    updateHeaderPills();
  }

  function renderTabs() {
    const el = document.getElementById('ret-tabs');
    if (!el) return;
    const waitCsCnt = S.csHolds.filter((c) => c.status === 'WAITING').length;
    const tabs = [
      { id: 'SCAN', label: `입고 스캔 (${S.todayLogs.length.toLocaleString()})` },
      { id: 'DAILY', label: '일별 현황' },
      { id: 'PROD', label: '생산성 현황' },
      { id: 'CS_CHECK', label: `CS Check (${waitCsCnt > 0 ? `대기 ${waitCsCnt}` : S.csHolds.length})` }
    ];
    el.innerHTML = tabs.map((t) =>
      `<button class="ret-tab ${S.currentTab === t.id ? 'active' : ''}" onclick="window._retIn.switchTab('${t.id}')">${esc(t.label)}</button>`
    ).join('');
  }

  function renderCurrentTabBody() {
    if (S.currentTab === 'SCAN') renderScanTab();
    else if (S.currentTab === 'DAILY') loadAndRenderDailyTab();
    else if (S.currentTab === 'PROD') loadAndRenderProdTab();
    else renderCsTab();
  }

  // ================= 배지 헬퍼 =================
  function brandChipHtml(brand) {
    const m = RC().getBrandMeta(brand);
    return `<span class="ret-chip" style="background:${m.bg};color:${m.text};border:1px solid ${m.border};">${esc(m.label)}</span>`;
  }

  function rdtStatusChipHtml(status, msg) {
    const done = isRdtDoneStatus(status);
    const tip = msg && msg !== 'OK' ? ` title="${esc(msg)}"` : '';
    return done
      ? `<span class="ret-chip ret-chip-ok"${tip}>완료</span>`
      : `<span class="ret-chip ret-chip-warn"${tip}>지연</span>`;
  }

  function classifySourceLabel(src) {
    if (src === 'HANJIN_LIST') return '한진 리스트';
    if (src === 'RANGE') return '대역대';
    if (src === 'MANUAL') return '수동 분류';
    if (src === 'BACKFILL') return '자동 보정';
    return '미분류';
  }

  function renderRolltainerChipStripHtml() {
    const list = buildContainerSummaryList().filter((x) => x.container_id !== '(미지정)');
    if (!S.containerCfg.enabled && !list.length) return '';

    const openCnt = list.filter((x) => x.status !== 'CLOSED').length;
    const closedCnt = list.filter((x) => x.status === 'CLOSED').length;

    const allAct = !S.activeContainerFilter ? ' active' : '';
    let chipsHtml = `<button type="button" class="ret-rt-chip${allAct}" onclick="window._retIn.toggleContainerFilter('')">전체 (${S.todayLogs.length})</button>`;

    if (!list.length) {
      chipsHtml += '<span style="font-size:11.5px;color:var(--text-muted);margin-left:4px;">스캔된 롤테이너 없음</span>';
    } else {
      chipsHtml += list.map((rec) => {
        const isClosed = rec.status === 'CLOSED';
        const isAct = S.activeContainerFilter === rec.container_id;
        const primaryBrand = rec.primary_brand || Array.from(rec.brands)[0] || '';
        const bm = RC().getBrandMeta(primaryBrand);
        const shortLbl = RC().formatRolltainerShort(rec.container_id);
        const style = isClosed ? '' : `background:${bm.bg};border-color:${bm.border};color:${bm.text};`;
        const tip = isClosed
          ? `${rec.container_id} · 마감 (${rec.closed_at ? RC().formatHMS(rec.closed_at) : '-'}) · ${rec.count}건`
          : `${rec.container_id} · 적재 중 · ${rec.count}건`;
        const icon = isClosed ? '✓' : '<span class="ret-rt-dot"></span>';
        return `<button type="button" class="ret-rt-chip${isClosed ? ' closed' : ''}${isAct ? ' active' : ''}" style="${style}" title="${esc(tip)}" onclick="window._retIn.toggleContainerFilter('${esc(rec.container_id)}')">${icon}<span>${esc(shortLbl)}</span><strong>${rec.count}</strong></button>`;
      }).join('');
    }

    return `
      <div class="ret-rt-strip">
        <span class="ret-rt-strip-lbl">롤테이너 (${list.length}대 · 적재 ${openCnt} / 마감 ${closedCnt})</span>
        ${chipsHtml}
      </div>
    `;
  }

  function toggleContainerFilter(cid) {
    const val = String(cid || '');
    S.activeContainerFilter = (S.activeContainerFilter === val) ? '' : val;
    renderScanTab();
  }

  function toggleDupOnlyFilter() {
    S.dupOnlyFilter = !S.dupOnlyFilter;
    renderScanTab();
  }

  // ================= 탭 1: 입고 스캔 (관제 + PDA 스캔 열기) =================
  function renderScanTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const s = S.todaySummary;
    const r = S.rdtCounts;
    const manage = canManage();

    // 조회일 기준 동일 송장 중복 횟수 계산
    const dupCountMap = new Map();
    for (const row of S.todayLogs) {
      const tn = String(row.tracking_no || '').trim();
      if (!tn) continue;
      dupCountMap.set(tn, (dupCountMap.get(tn) || 0) + 1);
    }
    const isRowDup = (row) => {
      const tn = String(row.tracking_no || '').trim();
      return (dupCountMap.get(tn) || 0) > 1 || Number(row.parcel_seq) > 1;
    };
    const dupRowCount = S.todayLogs.filter(isRowDup).length;
    if (dupRowCount === 0 && S.dupOnlyFilter) S.dupOnlyFilter = false;

    const dupBtnStyle = S.dupOnlyFilter
      ? 'background:#D97706;color:#fff;border-color:#B45309;'
      : 'border-color:#F59E0B;color:#B45309;background:#FFFBEB;';

    body.innerHTML = `
      <div class="ret-bar">
        <div class="ret-bar-left">
          <label for="ret-scan-date" style="font-size:12px;font-weight:700;color:var(--text-sub);">조회일</label>
          <input type="date" id="ret-scan-date" value="${esc(S.scanDate)}" onchange="window._retIn.onScanDateChange(this.value)">
          <a class="btn btn-primary btn-sm" style="background:#0284C7;text-decoration:none;" href="${esc(getPdaReturnUrl())}" target="_blank" rel="noopener">PDA 스캔 열기</a>
          ${(S.containerCfg.enabled || S.todayContainers.length > 0 || S.todayLogs.some((x) => x.container_id)) ? '<button class="btn btn-navy btn-sm" onclick="window._retIn.openContainerStatusModal()">롤테이너 현황</button>' : ''}
          ${S.containerCfg.enabled ? '<button class="btn btn-outline btn-sm" onclick="window._retIn.openQrPrintModal()">롤테이너 QR 출력</button>' : ''}
          ${dupRowCount > 0 ? `<button type="button" class="btn btn-outline btn-sm" style="${dupBtnStyle}" onclick="window._retIn.toggleDupOnlyFilter()">${S.dupOnlyFilter ? `중복만 보기 해제 (${dupRowCount}건)` : `중복만 보기 (${dupRowCount}건)`}</button>` : ''}
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportTodayExcel()">엑셀(.xlsx)</button>
        </div>
        <div class="ret-bar-right" style="font-size:12px;color:var(--text-sub);">
          <span>RDT: <strong style="color:#059669;">완료 ${r.done.toLocaleString()}</strong> · <strong style="color:${r.delayed > 0 ? '#D97706' : '#64748B'};">지연 ${r.delayed.toLocaleString()}</strong></span>
          ${r.delayed > 0 ? `<button class="btn btn-outline btn-sm" onclick="window._retIn.reassignPendingToMe()">내 RDT로 일괄 전송</button>` : ''}
        </div>
      </div>

      <div class="ret-kpi-grid">
        <div class="ret-kpi" style="border-top-color:#DC2626;"><div class="k">HM</div><div class="v" style="color:#991B1B;">${s.hm.toLocaleString()}</div></div>
        <div class="ret-kpi" style="border-top-color:#0F172A;"><div class="k">COS</div><div class="v" style="color:#0F172A;">${s.cos.toLocaleString()}</div></div>
        <div class="ret-kpi" style="border-top-color:#15803D;"><div class="k">ARK</div><div class="v" style="color:#14532D;">${s.ark.toLocaleString()}</div></div>
        <div class="ret-kpi" style="border-top-color:#7C3AED;"><div class="k">AOS</div><div class="v" style="color:#5B21B6;">${s.aos.toLocaleString()}</div></div>
        <div class="ret-kpi" style="border-top-color:#64748B;"><div class="k">미분류</div><div class="v" style="color:${s.unclass > 0 ? '#D97706' : '#64748B'};">${s.unclass.toLocaleString()}</div></div>
        <div class="ret-kpi k-total"><div class="k">총 입고량</div><div class="v">${s.total.toLocaleString()}</div></div>
        <div class="ret-kpi k-cs"><div class="k">CS Check</div><div class="v" style="color:${s.cs > 0 ? '#DC2626' : '#92400E'};">${s.cs.toLocaleString()}</div></div>
      </div>

      ${renderRolltainerChipStripHtml()}

      <div id="ret-mt-today-logs"></div>
    `;

    if (window.MWMS_TABLE) {
      let filteredLogs = S.activeContainerFilter
        ? S.todayLogs.filter((row) => (String(row.container_id || '').trim() || '(미지정)') === S.activeContainerFilter)
        : S.todayLogs;
      if (S.dupOnlyFilter) {
        filteredLogs = filteredLogs.filter(isRowDup);
      }
      const tableRows = filteredLogs.map((row) => {
        const tn = String(row.tracking_no || '').trim();
        const dayCnt = dupCountMap.get(tn) || 1;
        const dup = dayCnt > 1 || Number(row.parcel_seq) > 1;
        return Object.assign({}, row, {
          _rdtTxt: isRdtDoneStatus(row.rdt_status) ? '완료' : '지연',
          _dupDayCnt: dayCnt,
          _dupTxt: dup ? '중복' : '-'
        });
      });
      const filterParts = [];
      if (S.activeContainerFilter) filterParts.push(`<span style="color:#0369A1;">${esc(RC().formatRolltainerShort(S.activeContainerFilter))}</span>`);
      if (S.dupOnlyFilter) filterParts.push(`<span style="color:#B45309;">중복만 보기</span>`);
      const filterTitle = filterParts.length
        ? ` — ${filterParts.join(' · ')} (${filteredLogs.length}건)`
        : '';

      const cols = [
        { key: 'scanned_at', label: '스캔 시각', width: 92, getValue: (row) => RC().formatHMS(row.scanned_at), renderHtml: (row) => `<span style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${RC().formatHMS(row.scanned_at)}</span>` },
        {
          key: 'tracking_no', label: '송장번호', width: 162,
          renderHtml: (row) => {
            const seqBadge = Number(row.parcel_seq) > 1
              ? ` <span class="ret-chip ret-chip-blue" style="font-size:10px;padding:1px 5px;">${Number(row.parcel_seq)}차</span>`
              : '';
            return `<strong style="font-family:Consolas,monospace;">${esc(row.tracking_no)}</strong>${seqBadge}`;
          }
        },
        {
          key: '_dupTxt', label: '중복', width: 82,
          getValue: (row) => row._dupTxt,
          renderHtml: (row) => {
            if (row._dupDayCnt > 1) {
              return `<span class="ret-chip ret-chip-warn" title="금일 동일 송장 ${row._dupDayCnt}건 스캔">중복(${row._dupDayCnt}건)</span>`;
            }
            if (Number(row.parcel_seq) > 1) {
              return `<span class="ret-chip ret-chip-blue" title="이전 일자 스캔 이력 있음 (${Number(row.parcel_seq)}차)">타일중복</span>`;
            }
            return '<span style="color:var(--text-muted);">-</span>';
          }
        },
        { key: 'brand', label: '브랜드', width: 82, renderHtml: (row) => brandChipHtml(row.brand) },
        {
          key: 'container_id', label: '롤테이너', width: 136,
          getValue: (row) => row.container_id || '-',
          renderHtml: (row) => row.container_id
            ? `<span class="ret-container-chip" title="${esc(row.container_id)}">${esc(row.container_id)}</span>`
            : '<span style="color:var(--text-muted);">-</span>'
        },
        { key: 'carrier', label: '택배사', width: 68, getValue: (row) => row.carrier || '-' },
        { key: 'classify_source', label: '분류 기준', width: 88, getValue: (row) => classifySourceLabel(row.classify_source) },
        {
          key: 'is_cs_check', label: 'CS Check', width: 90,
          getValue: (row) => row.is_cs_check ? 'CS Check' : '',
          renderHtml: (row) => row.is_cs_check ? `<span class="ret-chip ret-chip-cs" title="${esc(row.cs_memo || '')}">CS Check</span>` : '-'
        },
        { key: 'cs_memo', label: 'CS 전달내용', width: 185, getValue: (row) => row.cs_memo || '-', renderHtml: (row) => `<span style="font-size:11.5px;color:${row.is_cs_check ? '#B91C1C' : 'var(--text-muted)'};font-weight:${row.is_cs_check ? '700' : '400'};">${esc(row.cs_memo || '-')}</span>` },
        { key: 'worker_name', label: '작업자', width: 98, getValue: (row) => row.worker_name || row.worker_id },
        { key: '_rdtTxt', label: 'RDT 상태', width: 82, renderHtml: (row) => rdtStatusChipHtml(row.rdt_status, row.rdt_message) },
        {
          key: '_edit', label: '브랜드 변경', width: 92, filterable: false, getValue: () => '',
          renderHtml: (row) => `<select style="height:24px;font-size:11px;border:1px solid var(--border);border-radius:3px;" onchange="window._retIn.changeLogBrand(${row.id}, this.value)">
            ${['HM','COS','ARK','AOS','미분류'].map((b) => `<option value="${b}" ${row.brand === b ? 'selected' : ''}>${b}</option>`).join('')}
          </select>`
        }
      ];

      if (manage) {
        cols.push({
          key: '_del', label: '삭제', width: 62, filterable: false, getValue: () => '',
          renderHtml: (row) => `<button type="button" class="btn btn-danger-outline btn-sm" onclick="window._retIn.deleteInboundLog(${row.id})">삭제</button>`
        });
      }

      window.MWMS_TABLE.render('ret-mt-today-logs', {
        tableId: 'ret_today_inbound_logs',
        maxHeight: '55vh',
        emptyText: '해당 조건에 입고 스캔된 내역이 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">입고 스캔 내역 (${esc(S.scanDate)})${filterTitle}</strong>`,
        rows: tableRows,
        columns: cols
      });
    }
  }

  async function changeLogBrand(logId, newBrand) {
    try {
      const carrier = (newBrand === 'ARK' || newBrand === 'AOS') ? '한진' : ((newBrand === 'HM' || newBrand === 'COS') ? '롯데' : '미확인');
      const res = await window.sceFetch('rpc/return_update_log_brand', {
        method: 'POST',
        body: JSON.stringify({
          p_log_id: logId,
          p_new_brand: newBrand,
          p_new_carrier: carrier,
          p_source: newBrand === '미분류' ? 'UNCLASSIFIED' : 'MANUAL'
        })
      });
      if (res && res.ok) {
        toast(`브랜드가 [${newBrand}](으)로 변경되었습니다.`);
        await loadTodayLogs(false);
      }
    } catch (err) {
      toast('브랜드 변경 실패: ' + err.message, 'err');
    }
  }

  async function deleteInboundLog(logId) {
    if (!canManage()) {
      toast('관리자(ADMIN/MANAGER)만 삭제할 수 있습니다.', 'err');
      return;
    }
    const target = S.todayLogs.find((x) => Number(x.id) === Number(logId));
    const seqTxt = target && Number(target.parcel_seq) > 1 ? ` (${target.parcel_seq}차)` : '';
    const desc = target
      ? `[${target.tracking_no}${seqTxt} · ${target.brand || '-'} · ${RC().formatHMS(target.scanned_at)}]`
      : `ID ${logId}`;
    if (!confirm(`${desc} 입고 내역을 삭제하시겠습니까?
삭제 후 일별 집계에도 자동 반영됩니다.`)) return;

    const targetDate = (target && target.scan_date) ? target.scan_date : S.scanDate;
    try {
      const deleted = await window.sceFetch(`return_inbound_logs?id=eq.${encodeURIComponent(logId)}`, {
        method: 'DELETE',
        headers: { 'Prefer': 'return=representation' }
      });
      if (Array.isArray(deleted) && deleted.length === 0) {
        toast('삭제 권한이 없거나 이미 삭제된 항목입니다.', 'err');
        await loadTodayLogs(false);
        return;
      }
      await window.sceFetch('rpc/return_rebuild_daily_summary', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_dates: [targetDate]
        })
      }).catch(() => {});
      toast('입고 내역이 삭제되었습니다.');
      await loadTodayLogs(false);
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  }

  async function reassignPendingToMe() {
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    if (!myId) return;
    if (!confirm(`[${S.scanDate}]의 RDT 지연 건을 내 RDT 세션(${myId})으로 일괄 전송하시겠습니까?`)) return;
    try {
      const cnt = await window.sceFetch('rpc/return_reassign_pending_rdt', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_scan_date: S.scanDate,
          p_target_worker_id: myId,
          p_include_errors: true
        })
      });
      toast(`${cnt || 0}건을 [${myId}] RDT 세션으로 배정했습니다.`);
      if (!S.myRdtSession || S.myRdtSession.status !== 'READY') {
        openRdtReconnectModal();
      }
      await loadTodayLogs(false);
    } catch (err) {
      toast('일괄 전송 요청 실패: ' + err.message, 'err');
    }
  }

  // ================= 탭 2: 일별 현황 + 단일 꺾은선 차트 (전체 / 브랜드별 / 전체+브랜드별 토글) =================
  async function loadAndRenderDailyTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;
    body.innerHTML = '<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">일별 현황을 조회 중입니다...</div>';

    try {
      const rows = await window.sceFetch('rpc/return_get_daily_summary', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_start_date: S.dailyStartDate,
          p_end_date: S.dailyEndDate
        })
      });
      S.dailyRows = Array.isArray(rows) ? rows : [];
      renderDailyTabUI();
    } catch (err) {
      body.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderDailyTabUI() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    body.innerHTML = `
      <div class="ret-bar">
        <div class="ret-bar-left">
          <strong style="font-size:12.5px;color:var(--ms-navy);">조회 기간</strong>
          <input type="date" id="ret-d-from" value="${esc(S.dailyStartDate)}">
          <span>~</span>
          <input type="date" id="ret-d-to" value="${esc(S.dailyEndDate)}">
          <button class="btn btn-primary btn-sm" onclick="window._retIn.applyDailyRange()">조회</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setDailyPreset('7D')">최근 7일</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setDailyPreset('14D')">최근 14일</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setDailyPreset('MONTH')">이번 달</button>
        </div>
        <div class="ret-bar-right">
          <button class="btn btn-navy btn-sm" onclick="window._retIn.openDailyChartModal()">입고 추이 차트</button>
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportDailyExcel()">엑셀(.xlsx)</button>
        </div>
      </div>

      <div id="ret-mt-daily-table"></div>
    `;

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('ret-mt-daily-table', {
        tableId: 'ret_daily_summary_tbl',
        maxHeight: '64vh',
        emptyText: '해당 기간의 일별 입고 데이터가 없습니다.',
        toolbarLeftHtml: '<strong style="color:var(--ms-navy);">일별 · 브랜드별 입고 현황</strong>',
        rows: S.dailyRows,
        columns: [
          { key: 'scan_date', label: '입고일자', width: 115, renderHtml: (r) => `<strong style="color:var(--ms-navy);">${esc(r.scan_date)}</strong>` },
          { key: 'hm_qty', label: 'HM', width: 96, sortType: 'num', renderHtml: (r) => `<strong style="color:#991B1B;">${Number(r.hm_qty || 0)}</strong>` },
          { key: 'cos_qty', label: 'COS', width: 96, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.cos_qty || 0)}</strong>` },
          { key: 'ark_qty', label: 'ARK', width: 96, sortType: 'num', renderHtml: (r) => `<strong style="color:#14532D;">${Number(r.ark_qty || 0)}</strong>` },
          { key: 'aos_qty', label: 'AOS', width: 96, sortType: 'num', renderHtml: (r) => `<strong style="color:#5B21B6;">${Number(r.aos_qty || 0)}</strong>` },
          { key: 'unclass_qty', label: '미분류', width: 84, sortType: 'num', renderHtml: (r) => `<span style="color:${r.unclass_qty > 0 ? '#D97706' : 'var(--text-muted)'};font-weight:700;">${Number(r.unclass_qty || 0)}</span>` },
          { key: 'total_qty', label: '합계', width: 110, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;font-size:13.5px;">${Number(r.total_qty || 0)}</strong>` },
          { key: 'cs_check_qty', label: 'CS Check', width: 92, sortType: 'num', renderHtml: (r) => `<span style="color:${r.cs_check_qty > 0 ? '#DC2626' : 'var(--text-muted)'};font-weight:800;">${Number(r.cs_check_qty || 0)}</span>` }
        ]
      });
    }
  }

  function ensureDailyChartModal() {
    if (document.getElementById('modal-ret-daily-chart')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-daily-chart';
    div.innerHTML = `
      <div class="modal" style="max-width:1060px;width:95vw;">
        <div class="modal-hd">
          <span id="ret-dc-modal-title">입고 추이 및 기간 합계</span>
          <button class="modal-close" onclick="closeModal('modal-ret-daily-chart')">&times;</button>
        </div>
        <div class="modal-bd" id="ret-dc-modal-bd" style="max-height:82vh;"></div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ret-daily-chart')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openDailyChartModal() {
    ensureDailyChartModal();
    renderDailyChartModalBody();
    window.openModal('modal-ret-daily-chart');
  }

  function renderDailyChartModalBody() {
    const bd = document.getElementById('ret-dc-modal-bd');
    const titleEl = document.getElementById('ret-dc-modal-title');
    if (!bd) return;
    if (titleEl) titleEl.textContent = `입고 추이 및 기간 합계 (${S.dailyStartDate} ~ ${S.dailyEndDate})`;

    const sum = S.dailyRows.reduce((a, r) => {
      a.hm += Number(r.hm_qty) || 0;
      a.cos += Number(r.cos_qty) || 0;
      a.ark += Number(r.ark_qty) || 0;
      a.aos += Number(r.aos_qty) || 0;
      a.unclass += Number(r.unclass_qty) || 0;
      a.total += Number(r.total_qty) || 0;
      a.cs += Number(r.cs_check_qty) || 0;
      return a;
    }, { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 });

    const dayCnt = S.dailyRows.length;
    const avgDaily = dayCnt > 0 ? Math.round(sum.total / dayCnt) : 0;
    const pct = (v) => sum.total > 0 ? `${Math.round((v / sum.total) * 1000) / 10}%` : '0%';

    bd.innerHTML = `
      <div class="ret-kpi-grid" style="margin-bottom:12px;">
        <div class="ret-kpi k-total"><div class="k">기간 합계 (${dayCnt}일)</div><div class="v">${sum.total.toLocaleString()}</div><div class="s">일평균 ${avgDaily.toLocaleString()}</div></div>
        <div class="ret-kpi" style="border-top-color:#DC2626;"><div class="k">HM</div><div class="v" style="color:#991B1B;">${sum.hm.toLocaleString()}</div><div class="s">${pct(sum.hm)}</div></div>
        <div class="ret-kpi" style="border-top-color:#0F172A;"><div class="k">COS</div><div class="v" style="color:#0F172A;">${sum.cos.toLocaleString()}</div><div class="s">${pct(sum.cos)}</div></div>
        <div class="ret-kpi" style="border-top-color:#15803D;"><div class="k">ARK</div><div class="v" style="color:#14532D;">${sum.ark.toLocaleString()}</div><div class="s">${pct(sum.ark)}</div></div>
        <div class="ret-kpi" style="border-top-color:#7C3AED;"><div class="k">AOS</div><div class="v" style="color:#5B21B6;">${sum.aos.toLocaleString()}</div><div class="s">${pct(sum.aos)}</div></div>
        <div class="ret-kpi" style="border-top-color:#64748B;"><div class="k">미분류</div><div class="v" style="color:${sum.unclass > 0 ? '#D97706' : '#64748B'};">${sum.unclass.toLocaleString()}</div><div class="s">${pct(sum.unclass)}</div></div>
        <div class="ret-kpi k-cs"><div class="k">CS Check</div><div class="v" style="color:${sum.cs > 0 ? '#DC2626' : '#92400E'};">${sum.cs.toLocaleString()}</div><div class="s">${pct(sum.cs)}</div></div>
      </div>

      <div class="ret-chart-card" style="margin-bottom:0;">
        <div class="ret-chart-hd">
          <strong style="font-size:13px;color:var(--ms-navy);">입고 추이</strong>
          <div class="ret-seg">
            <button class="ret-seg-btn ${S.chartMode === 'TOTAL' ? 'active' : ''}" onclick="window._retIn.setChartMode('TOTAL')">전체</button>
            <button class="ret-seg-btn ${S.chartMode === 'BRANDS' ? 'active' : ''}" onclick="window._retIn.setChartMode('BRANDS')">브랜드별</button>
            <button class="ret-seg-btn ${S.chartMode === 'ALL' ? 'active' : ''}" onclick="window._retIn.setChartMode('ALL')">전체+브랜드별</button>
          </div>
        </div>
        <div id="ret-chart-legend" class="ret-legend-row"></div>
        <div class="ret-chart-wrap" id="ret-chart-wrap">
          <div id="ret-chart-tip" class="ret-chart-tip"></div>
          <div id="ret-chart-svg-box"></div>
        </div>
      </div>
    `;

    renderDailyLineChart();
  }

  function renderDailyLineChart() {
    const svgBox = document.getElementById('ret-chart-svg-box');
    const lgBox = document.getElementById('ret-chart-legend');
    if (!svgBox || !lgBox) return;

    const pts = S.dailyRows.slice().sort((a, b) => String(a.scan_date).localeCompare(String(b.scan_date)));

    const showTotal = (S.chartMode === 'TOTAL' || (S.chartMode === 'ALL' && !S.chartFocusBrand));
    const showBrands = (S.chartMode === 'BRANDS' || S.chartMode === 'ALL');

    let lgHtml = '';
    if (S.chartMode === 'TOTAL' || S.chartMode === 'ALL') {
      const dim = !!S.chartFocusBrand;
      lgHtml += `<button type="button" class="ret-lg-chip ${dim ? 'dim' : ''}" onclick="window._retIn.toggleChartBrand(null)">
        <span class="ret-lg-dot" style="background:${CHART_COLORS.TOTAL};"></span><span>전체 합계</span>
      </button>`;
    }
    if (showBrands) {
      ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
        const isFoc = S.chartFocusBrand === b;
        const isDim = S.chartFocusBrand && !isFoc;
        lgHtml += `<button type="button" class="ret-lg-chip ${isFoc ? 'focused' : ''} ${isDim ? 'dim' : ''}" style="border-color:${isFoc ? CHART_COLORS[b] : '#CBD5E1'};" onclick="window._retIn.toggleChartBrand('${b}')">
          <span class="ret-lg-dot" style="background:${CHART_COLORS[b]};"></span><span>${b}</span>
        </button>`;
      });
    }
    lgBox.innerHTML = lgHtml;

    if (!pts.length) {
      svgBox.innerHTML = '<div style="height:180px;display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:12.5px;">표시할 입고 추이 데이터가 없습니다.</div>';
      return;
    }

    const series = [];
    if (showTotal) {
      series.push({ key: 'TOTAL', label: '전체', color: CHART_COLORS.TOTAL, width: 2.8, fill: true, values: pts.map((p) => Number(p.total_qty) || 0) });
    }
    if (showBrands) {
      const brandKeys = S.chartFocusBrand ? [S.chartFocusBrand] : ['HM', 'COS', 'ARK', 'AOS'];
      const fieldMap = { HM: 'hm_qty', COS: 'cos_qty', ARK: 'ark_qty', AOS: 'aos_qty' };
      brandKeys.forEach((bk) => {
        series.push({
          key: bk,
          label: bk,
          color: CHART_COLORS[bk],
          width: S.chartFocusBrand ? 2.6 : 2.0,
          fill: !!S.chartFocusBrand,
          values: pts.map((p) => Number(p[fieldMap[bk]]) || 0)
        });
      });
    }

    const W = 960;
    const H = 240;
    const padL = 52, padR = 26, padT = 24, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    let maxVal = 0;
    series.forEach((sr) => sr.values.forEach((v) => { if (v > maxVal) maxVal = v; }));
    const yMax = Math.max(10, Math.ceil((maxVal * 1.16) / 10) * 10);

    const n = pts.length;
    const xAt = (i) => n === 1 ? (padL + plotW / 2) : (padL + (i / (n - 1)) * plotW);
    const yAt = (v) => padT + plotH - (v / yMax) * plotH;

    let gridHtml = '';
    for (let k = 0; k <= 4; k++) {
      const val = Math.round((yMax * k) / 4);
      const y = yAt(val);
      gridHtml += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${k === 0 ? '#CBD5E1' : '#E2E8F0'}" stroke-dasharray="${k === 0 ? '' : '4 3'}" stroke-width="1"/>`;
      gridHtml += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748B" font-weight="600">${val.toLocaleString()}</text>`;
    }

    const step = n > 14 ? Math.ceil(n / 14) : 1;
    let xLblHtml = '';
    pts.forEach((p, i) => {
      if (i % step !== 0 && i !== n - 1) return;
      const lbl = String(p.scan_date || '').slice(5).replace('-', '/');
      xLblHtml += `<text x="${xAt(i)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#334155" font-weight="700">${esc(lbl)}</text>`;
    });

    let linesHtml = '';
    const primarySeries = series[0];
    series.forEach((sr) => {
      if (n > 1) {
        const dLine = sr.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
        if (sr.fill) {
          const dArea = `${dLine} L${xAt(n - 1).toFixed(1)},${yAt(0).toFixed(1)} L${xAt(0).toFixed(1)},${yAt(0).toFixed(1)} Z`;
          linesHtml += `<path d="${dArea}" fill="${sr.color}" fill-opacity="0.08"/>`;
        }
        linesHtml += `<path d="${dLine}" fill="none" stroke="${sr.color}" stroke-width="${sr.width}" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      sr.values.forEach((v, i) => {
        const cx = xAt(i), cy = yAt(v);
        linesHtml += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${sr === primarySeries ? 4.4 : 3.4}" fill="#FFFFFF" stroke="${sr.color}" stroke-width="2.1"/>`;
        if ((sr.key === 'TOTAL' || S.chartFocusBrand) && (n <= 16 || i % step === 0 || i === n - 1)) {
          linesHtml += `<text x="${cx.toFixed(1)}" y="${(cy - 9).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="800" fill="${sr.color}">${v.toLocaleString()}</text>`;
        }
      });
    });

    const colW = n > 1 ? (plotW / (n - 1)) : plotW;
    let hitHtml = '<line id="ret-chart-guide" x1="0" y1="' + padT + '" x2="0" y2="' + (padT + plotH) + '" stroke="#94A3B8" stroke-dasharray="3 3" stroke-width="1" style="display:none;"/>';
    pts.forEach((p, i) => {
      const cx = xAt(i);
      const rx = Math.max(padL, cx - colW / 2);
      const rw = Math.min(W - padR, cx + colW / 2) - rx;
      hitHtml += `<rect x="${rx.toFixed(1)}" y="${padT}" width="${Math.max(12, rw).toFixed(1)}" height="${plotH}" fill="transparent" data-idx="${i}"/>`;
    });

    svgBox.innerHTML = `<svg class="ret-chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
      ${gridHtml}${xLblHtml}${linesHtml}${hitHtml}
    </svg>`;

    const tip = document.getElementById('ret-chart-tip');
    const wrap = document.getElementById('ret-chart-wrap');
    const guide = document.getElementById('ret-chart-guide');
    svgBox.querySelectorAll('rect[data-idx]').forEach((rect) => {
      const idx = Number(rect.getAttribute('data-idx'));
      const p = pts[idx];
      rect.addEventListener('mouseenter', (ev) => {
        if (guide) {
          const gx = xAt(idx).toFixed(1);
          guide.setAttribute('x1', gx);
          guide.setAttribute('x2', gx);
          guide.style.display = 'block';
        }
        if (tip && wrap) {
          tip.innerHTML = `
            <div style="font-weight:900;color:#7DD3FC;margin-bottom:3px;border-bottom:1px solid rgba(255,255,255,0.18);padding-bottom:2px;">${esc(p.scan_date)}</div>
            <div>합계: <strong>${Number(p.total_qty || 0).toLocaleString()}</strong></div>
            <div>HM: ${Number(p.hm_qty || 0).toLocaleString()} · COS: ${Number(p.cos_qty || 0).toLocaleString()}</div>
            <div>ARK: ${Number(p.ark_qty || 0).toLocaleString()} · AOS: ${Number(p.aos_qty || 0).toLocaleString()}</div>
            ${Number(p.cs_check_qty) > 0 ? `<div style="color:#FCA5A5;">CS Check: ${Number(p.cs_check_qty).toLocaleString()}</div>` : ''}
          `;
          tip.style.display = 'block';
          const wr = wrap.getBoundingClientRect();
          const left = Math.min(wr.width - 165, Math.max(8, ev.clientX - wr.left + 14));
          const top = Math.max(6, ev.clientY - wr.top - 10);
          tip.style.left = left + 'px';
          tip.style.top = top + 'px';
        }
      });
      rect.addEventListener('mouseleave', () => {
        if (guide) guide.style.display = 'none';
        if (tip) tip.style.display = 'none';
      });
    });
  }

  function jumpToScanDate(ymd) {
    if (!ymd) return;
    S.scanDate = ymd;
    S.currentTab = 'SCAN';
    renderTabs();
    loadTodayLogs(false);
  }

  // ================= 탭 3: 생산성 현황 (2계층 — 타 모듈 동일 계산 기준) =================
  function calcBreakMin(startIso, endIso) {
    if (!startIso || !endIso) return 0;
    const s = new Date(startIso), e = new Date(endIso);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) return 0;
    let overlapMs = 0;
    const cur = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    const endDay = new Date(e.getFullYear(), e.getMonth(), e.getDate());
    while (cur <= endDay) {
      for (const b of S.breakTimes) {
        if (!b.enabled || !b.start || !b.end) continue;
        const [sh, sm] = b.start.split(':').map((x) => parseInt(x, 10) || 0);
        const [eh, em] = b.end.split(':').map((x) => parseInt(x, 10) || 0);
        const bs = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), sh, sm, 0);
        const be = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate(), eh, em, 0);
        if (be <= bs) continue;
        const os = Math.max(s.getTime(), bs.getTime());
        const oe = Math.min(e.getTime(), be.getTime());
        if (oe > os) overlapMs += (oe - os);
      }
      cur.setDate(cur.getDate() + 1);
    }
    return Math.round(overlapMs / 60000);
  }

  function calcWorkerProdMetrics(w) {
    const totalMin = (w.start_at && w.end_at)
      ? Math.max(1, Math.round((new Date(w.end_at) - new Date(w.start_at)) / 60000))
      : 0;
    const breakMin = calcBreakMin(w.start_at, w.end_at);
    const pureMin = totalMin > 0 ? Math.max(1, totalMin - breakMin) : 0;
    const cnt = Number(w.inbound_cnt) || 0;
    const uph = pureMin > 0 ? Math.round((cnt / pureMin) * 60) : 0;
    return { totalMin, breakMin, pureMin, cnt, uph };
  }

  function buildDailyProdStats() {
    const dayMap = new Map();
    (S.prodWorkers || []).forEach((w) => {
      const m = calcWorkerProdMetrics(w);
      if (m.cnt <= 0) return;
      const d = w.work_date;
      if (!dayMap.has(d)) {
        dayMap.set(d, { work_date: d, inbound_cnt: 0, cs_cnt: 0, workerSet: new Set(), total_man_min: 0 });
      }
      const rec = dayMap.get(d);
      rec.inbound_cnt += m.cnt;
      rec.cs_cnt += Number(w.cs_cnt) || 0;
      rec.total_man_min += m.pureMin;
      rec.workerSet.add(String(w.worker_id || w.worker_name));
    });

    const list = Array.from(dayMap.values()).map((r) => ({
      work_date: r.work_date,
      inbound_cnt: r.inbound_cnt,
      cs_cnt: r.cs_cnt,
      worker_count: r.workerSet.size,
      total_man_min: r.total_man_min,
      overall_uph: r.total_man_min > 0 ? Math.round((r.inbound_cnt / r.total_man_min) * 60) : 0
    }));
    list.sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)));
    S.prodDaily = list;
    return list;
  }

  async function loadAndRenderProdTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;
    body.innerHTML = '<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">생산성 현황을 집계하는 중입니다...</div>';

    try {
      let workers = null;
      try {
        const res = await window.sceFetch('rpc/return_get_productivity_report', {
          method: 'POST',
          body: JSON.stringify({
            p_storerkey: S.storerkey,
            p_start_date: S.prodStartDate,
            p_end_date: S.prodEndDate
          })
        });
        if (res && Array.isArray(res.workers)) workers = res.workers;
      } catch (rpcErr) {
        // SQL v1.2 미적용 시 라이브 로그 직접 집계 폴백
        const sk = encodeURIComponent(S.storerkey);
        const logs = await sceFetchAll(
          `return_inbound_logs?storerkey=eq.${sk}&scan_date=gte.${S.prodStartDate}&scan_date=lte.${S.prodEndDate}&select=scan_date,worker_id,worker_name,is_cs_check,scanned_at`,
          25000
        );
        const map = new Map();
        (logs || []).forEach((l) => {
          const wid = String(l.worker_id || '').trim().toUpperCase();
          const key = `${l.scan_date}||${wid}`;
          let rec = map.get(key);
          if (!rec) {
            rec = { work_date: l.scan_date, worker_id: wid, worker_name: l.worker_name || wid, inbound_cnt: 0, cs_cnt: 0, start_at: l.scanned_at, end_at: l.scanned_at };
            map.set(key, rec);
          }
          rec.inbound_cnt++;
          if (l.is_cs_check) rec.cs_cnt++;
          if (l.scanned_at && l.scanned_at < rec.start_at) rec.start_at = l.scanned_at;
          if (l.scanned_at && l.scanned_at > rec.end_at) rec.end_at = l.scanned_at;
        });
        workers = Array.from(map.values()).sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)) || (b.inbound_cnt - a.inbound_cnt));
      }

      S.prodWorkers = workers || [];
      buildDailyProdStats();
      renderProdTabUI();
    } catch (err) {
      body.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">생산성 조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderProdTabUI() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const sumCnt = S.prodDaily.reduce((a, r) => a + r.inbound_cnt, 0);
    const sumMan = S.prodDaily.reduce((a, r) => a + r.total_man_min, 0);
    const uniqW = new Set((S.prodWorkers || []).map((w) => String(w.worker_id || w.worker_name))).size;
    const periodUph = sumMan > 0 ? Math.round((sumCnt / sumMan) * 60) : 0;

    body.innerHTML = `
      <div class="ret-bar">
        <div class="ret-bar-left">
          <strong style="font-size:12.5px;color:var(--ms-navy);">생산성 조회 기간</strong>
          <input type="date" id="ret-pr-from" value="${esc(S.prodStartDate)}">
          <span>~</span>
          <input type="date" id="ret-pr-to" value="${esc(S.prodEndDate)}">
          <button class="btn btn-primary btn-sm" onclick="window._retIn.applyProdRange()">조회</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setProdPreset('TODAY')">오늘</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setProdPreset('WEEK')">최근 7일</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setProdPreset('MONTH')">이번 달</button>
        </div>
        <div class="ret-bar-right">
          <span style="font-size:11.5px;color:var(--text-sub);">
            기간 합계: <strong style="color:var(--ms-navy);">${sumCnt.toLocaleString()}건</strong> · 실투입 ${uniqW}명 ·
            <strong style="color:#047857;">전체 ${periodUph.toLocaleString()} 건/h</strong>
          </span>
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportProdExcel()">생산성 엑셀(.xlsx)</button>
        </div>
      </div>

      <div id="ret-tbl-prod-daily" style="margin-bottom:14px;"></div>
      <div id="ret-tbl-prod-worker"></div>
    `;

    if (!window.MWMS_TABLE) return;

    window.MWMS_TABLE.render('ret-tbl-prod-daily', {
      tableId: 'ret_prod_daily',
      maxHeight: '280px',
      emptyText: '해당 기간의 일별 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">1. 일별 전체 생산성</strong>',
      rows: S.prodDaily,
      columns: [
        { key: 'work_date', label: '입고일자', width: 115, renderHtml: (r) => `<strong>${esc(r.work_date)}</strong>` },
        { key: 'inbound_cnt', label: '총 입고량', width: 120, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;">${r.inbound_cnt.toLocaleString()}건</strong>` },
        { key: 'cs_cnt', label: 'CS Check', width: 96, sortType: 'num', renderHtml: (r) => r.cs_cnt > 0 ? `<span class="ret-chip ret-chip-cs">${r.cs_cnt}</span>` : '0' },
        { key: 'worker_count', label: '실투입 인원', width: 100, sortType: 'num', renderHtml: (r) => `<strong>${r.worker_count}명</strong>` },
        { key: 'total_man_min', label: '총 투입 공수', width: 116, sortType: 'num', renderHtml: (r) => r.total_man_min > 0 ? fmtMins(r.total_man_min) : '-' },
        { key: 'overall_uph', label: '전체 건/h', width: 120, sortType: 'num', renderHtml: (r) => `<span class="ret-chip ret-chip-ok" style="font-size:12px;">${r.overall_uph.toLocaleString()} /h</span>` }
      ]
    });

    const wRows = (S.prodWorkers || []).map((w) => {
      const m = calcWorkerProdMetrics(w);
      return Object.assign({}, w, {
        _startHM: formatHM(w.start_at),
        _endHM: formatHM(w.end_at),
        _totalMin: m.totalMin,
        _breakMin: m.breakMin,
        _pureMin: m.pureMin,
        _uph: m.uph
      });
    });

    window.MWMS_TABLE.render('ret-tbl-prod-worker', {
      tableId: 'ret_prod_worker',
      maxHeight: '380px',
      emptyText: '해당 기간의 작업자별 실적이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">2. 작업자별 생산성 (개별)</strong>',
      rows: wRows,
      columns: [
        { key: 'work_date', label: '일자', width: 105 },
        { key: 'worker_name', label: '작업자', width: 150, getValue: (r) => `${r.worker_name} (${r.worker_id})`, renderHtml: (r) => `<strong>${esc(r.worker_name)}</strong> <span style="font-size:11px;color:var(--text-muted);">(${esc(r.worker_id)})</span>` },
        { key: 'inbound_cnt', label: '입고 건수', width: 110, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.inbound_cnt || 0).toLocaleString()}건</strong>` },
        { key: 'cs_cnt', label: 'CS Check', width: 88, sortType: 'num', renderHtml: (r) => r.cs_cnt > 0 ? `<span class="ret-chip ret-chip-cs">${r.cs_cnt}</span>` : '0' },
        { key: '_startHM', label: '시작', width: 72 },
        { key: '_endHM', label: '종료', width: 72 },
        { key: '_totalMin', label: '총 경과', width: 88, sortType: 'num', renderHtml: (r) => fmtMins(r._totalMin) },
        { key: '_breakMin', label: '휴게 차감', width: 86, sortType: 'num', renderHtml: (r) => `<span style="color:var(--text-sub);">${r._breakMin > 0 ? `-${r._breakMin}분` : '0분'}</span>` },
        { key: '_pureMin', label: '순수시간', width: 92, sortType: 'num', renderHtml: (r) => `<strong>${fmtMins(r._pureMin)}</strong>` },
        { key: '_uph', label: '개인 건/h', width: 108, sortType: 'num', renderHtml: (r) => `<span class="ret-chip ret-chip-ok">${r._uph.toLocaleString()} /h</span>` }
      ]
    });
  }

  function exportProdExcel() {
    if (!window.MWMS_TABLE) return;
    if (!S.prodDaily.length && !S.prodWorkers.length) {
      toast('다운로드할 생산성 데이터가 없습니다.', 'err');
      return;
    }
    const sh1 = S.prodDaily.map((d) => [
      d.work_date, d.inbound_cnt, d.cs_cnt, d.worker_count, d.total_man_min, d.overall_uph
    ]);
    const sh2 = (S.prodWorkers || []).map((w) => {
      const m = calcWorkerProdMetrics(w);
      return [
        w.work_date, String(w.worker_id || ''), String(w.worker_name || ''),
        m.cnt, Number(w.cs_cnt) || 0, formatHM(w.start_at), formatHM(w.end_at),
        m.totalMin, m.breakMin, m.pureMin, m.uph
      ];
    });
    const fname = `Return_생산성_${S.prodStartDate}_${S.prodEndDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_일별_전체생산성',
        headers: ['입고일자', '총 입고량', 'CS Check', '실투입인원', '총공수(분)', '전체 건/h'],
        rows: sh1, textCols: [0], colWidths: [13, 11, 10, 11, 11, 12]
      },
      {
        name: '2_작업자별_생산성',
        headers: ['입고일자', '작업자ID', '작업자명', '입고건수', 'CS Check', '시작시각', '종료시각', '총경과(분)', '휴게차감(분)', '순수시간(분)', '개인 건/h'],
        rows: sh2, textCols: [0, 1], colWidths: [13, 12, 12, 10, 10, 10, 10, 11, 12, 12, 12]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  // ================= 탭 4: CS Check (Scan check 시트 업로드 · 붙여넣기 · 비고 관리) =================
  function parseDelimitedText(text, delim) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; }
          else { inQuotes = false; }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"' && field === '') {
          inQuotes = true;
        } else if (ch === delim) {
          row.push(field);
          field = '';
        } else if (ch === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field !== '' || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function renderCsTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const q = S.csQuery.trim().toLowerCase();
    const filtered = S.csHolds.filter((c) => {
      if (S.csStatusFilter !== 'ALL' && c.status !== S.csStatusFilter) return false;
      if (q && !`${c.tracking_no} ${c.order_no} ${c.memo} ${c.note || ''} ${c.brand} ${c.arrived_worker}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((c) => Object.assign({}, c, {
      _stLabel: c.status === 'WAITING' ? '입고 대기' : (c.status === 'ARRIVED' ? '입고 확인' : '처리 완료')
    }));

    body.innerHTML = `
      <div class="ret-bar">
        <div class="ret-bar-left">
          <button type="button" class="btn btn-primary btn-sm" onclick="window._retIn.openCsAddModal()">+ Check 등록</button>
          <select onchange="window._retIn.setCsFilter('status', this.value)">
            <option value="ALL" ${S.csStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
            <option value="WAITING" ${S.csStatusFilter === 'WAITING' ? 'selected' : ''}>입고 대기</option>
            <option value="ARRIVED" ${S.csStatusFilter === 'ARRIVED' ? 'selected' : ''}>입고 확인</option>
            <option value="COMPLETED" ${S.csStatusFilter === 'COMPLETED' ? 'selected' : ''}>처리 완료</option>
          </select>
          <input type="text" value="${esc(S.csQuery)}" placeholder="송장번호 / 주문번호 / Remark / 비고 검색" style="width:270px;" oninput="window._retIn.setCsFilter('q', this.value)">
        </div>
        <div class="ret-bar-right">
          <button type="button" class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportCsExcel()">엑셀(.xlsx)</button>
        </div>
      </div>

      <div id="ret-mt-cs"></div>
    `;

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('ret-mt-cs', {
        tableId: 'ret_cs_holds',
        maxHeight: '64vh',
        emptyText: '등록된 CS Check 항목이 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">CS Check 목록 (${filtered.length}건)</strong>`,
        rows: filtered,
        columns: [
          {
            key: '_stLabel', label: '상태', width: 88,
            renderHtml: (c) => c.status === 'WAITING'
              ? '<span class="ret-chip ret-chip-warn">입고 대기</span>'
              : (c.status === 'ARRIVED' ? '<span class="ret-chip ret-chip-cs">입고 확인</span>' : '<span class="ret-chip ret-chip-ok">처리 완료</span>')
          },
          { key: 'created_at', label: '등록일', width: 92, getValue: (c) => c.created_at ? String(RC().formatDT(c.created_at)).slice(0, 10) : '-', renderHtml: (c) => `<span style="font-size:11.5px;color:var(--text-sub);">${esc(c.created_at ? String(RC().formatDT(c.created_at)).slice(0, 10) : '-')}</span>` },
          { key: 'tracking_no', label: '송장번호', width: 136, renderHtml: (c) => `<strong style="font-family:Consolas,monospace;">${esc(c.tracking_no)}</strong>` },
          { key: 'brand', label: '브랜드', width: 72, renderHtml: (c) => c.brand ? brandChipHtml(c.brand) : '-' },
          {
            key: 'container_id', label: '롤테이너', width: 132,
            getValue: (c) => c.container_id || '-',
            renderHtml: (c) => c.container_id
              ? `<span class="ret-container-chip">${esc(c.container_id)}</span>`
              : '<span style="color:var(--text-muted);">-</span>'
          },
          { key: 'order_no', label: '주문번호', width: 118, renderHtml: (c) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(c.order_no || '-')}</span>` },
          { key: 'memo', label: 'Remark (전달내용)', width: 260, renderHtml: (c) => `<span style="font-weight:700;color:${c.status === 'COMPLETED' ? 'var(--text-sub)' : '#991B1B'};white-space:pre-wrap;line-height:1.35;">${esc(c.memo || '-')}</span>` },
          {
            key: 'arrived_at', label: '입고 확인', width: 130,
            getValue: (c) => c.arrived_at ? `${RC().formatDT(c.arrived_at)} ${c.arrived_worker || ''}` : '-',
            renderHtml: (c) => c.arrived_at
              ? `<span style="font-size:11px;color:#0369A1;font-weight:700;">${RC().formatDT(c.arrived_at).slice(5, 16)} ${esc(c.arrived_worker || '')}</span>`
              : '<span style="color:var(--text-muted);">-</span>'
          },
          {
            key: 'completed_at', label: '처리일자', width: 92,
            getValue: (c) => c.completed_at ? String(RC().formatDT(c.completed_at)).slice(0, 10) : '-',
            renderHtml: (c) => `<span style="font-size:11.5px;color:#047857;font-weight:700;">${esc(c.completed_at ? String(RC().formatDT(c.completed_at)).slice(0, 10) : '-')}</span>`
          },
          {
            key: 'note', label: '비고', width: 150,
            getValue: (c) => c.note || '',
            renderHtml: (c) => `<span style="font-size:11.5px;color:var(--text-main);cursor:pointer;text-decoration:underline dotted #94A3B8;" title="클릭하여 비고 수정" onclick="window._retIn.editCsNote(${c.id})">${esc(c.note || '입력...')}</span>`
          },
          {
            key: '_act', label: '관리', width: 186, filterable: false, getValue: () => '',
            renderHtml: (c) => `<div style="display:flex;gap:4px;">
              <button class="btn btn-outline btn-sm" onclick="window._retIn.openCsEditModal(${c.id})">수정</button>
              ${c.status !== 'COMPLETED' ? `<button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.markCsCompleted(${c.id})">처리 완료</button>` : ''}
              <button class="btn btn-danger-outline btn-sm" onclick="window._retIn.deleteCsHold(${c.id})">삭제</button>
            </div>`
          }
        ]
      });
    }
  }

  async function upsertCsHoldRows(rows) {
    const nowIso = new Date().toISOString();
    // PostgREST 일괄 UPSERT 제약: 배열 내 모든 객체의 키 구성을 완전히 통일
    const normalized = rows.map((r) => ({
      storerkey: r.storerkey || S.storerkey,
      tracking_no: r.tracking_no,
      order_no: r.order_no || '',
      memo: r.memo || '',
      note: r.note || '',
      brand: r.brand || '',
      status: r.status || 'WAITING',
      created_by: r.created_by || '',
      created_at: r.created_at || nowIso,
      completed_at: r.completed_at || null,
      completed_by: r.completed_by || ''
    }));

    for (let i = 0; i < normalized.length; i += 200) {
      const slice = normalized.slice(i, i + 200);
      try {
        await window.sceFetch('return_cs_holds?on_conflict=storerkey,tracking_no', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(slice)
        });
      } catch (err) {
        // SQL v1.6.1 note 컬럼 미적용 환경 호환 폴백
        if (String(err.message || '').toLowerCase().includes('note')) {
          const stripped = slice.map((r) => {
            const copy = Object.assign({}, r);
            delete copy.note;
            return copy;
          });
          await window.sceFetch('return_cs_holds?on_conflict=storerkey,tracking_no', {
            method: 'POST',
            headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify(stripped)
          });
        } else {
          throw err;
        }
      }
    }
  }

  function mergeCsCandidate(dedupMap, item) {
    const prev = dedupMap.get(item.tracking_no);
    if (!prev) {
      dedupMap.set(item.tracking_no, item);
      return;
    }
    // 중복 송장 병합: COMPLETED 상태 우선, 비어있지 않은 Remark/비고/주문번호/등록일 보완
    if (item.status === 'COMPLETED' && prev.status !== 'COMPLETED') {
      prev.status = 'COMPLETED';
      if (item.completed_at) prev.completed_at = item.completed_at;
      if (item.completed_by) prev.completed_by = item.completed_by;
    }
    if (!prev.created_at && item.created_at) prev.created_at = item.created_at;
    if (!prev.order_no && item.order_no) prev.order_no = item.order_no;
    if (item.memo && (!prev.memo || item.memo.length > prev.memo.length)) prev.memo = item.memo;
    if (!prev.note && item.note) prev.note = item.note;
  }

  async function submitCsBulk() {
    const ta = document.getElementById('ret-cs-paste');
    const raw = (ta ? ta.value : '').trim();
    if (!raw) { toast('등록할 CS Check 내역을 입력해 주세요.', 'err'); return; }

    const delim = raw.includes('\t') ? '\t' : ',';
    const grid = parseDelimitedText(raw, delim);
    const u = getUser();
    const dedup = new Map();

    for (const parts of grid) {
      if (!parts || !parts.length) continue;
      const c0 = String(parts[0] || '').trim();
      const c1 = String(parts[1] || '').trim();
      if (!c0 && !c1) continue;
      if (/^(date|날짜|일자|송장|운송장|tracking)/i.test(c0) || /^(운송장|송장|tracking)/i.test(c1)) continue;

      // 패턴 A: Scan check 엑셀 행 그대로 붙여넣기 (Col0=Date, Col1=운송장번호, ..., Col6=처리여부, Col7=처리일자, Col8=Remark, Col9=비고)
      const firstDate = parseExcelDateYMD(c0);
      const secondTn = RC().normalizeTracking(c1);
      if (firstDate && secondTn && /^\d{8,14}$/.test(secondTn) && parts.length >= 7) {
        const orderNo = String(parts[3] || '').trim();
        const doneFlag = /^y$/i.test(String(parts[6] || '').trim());
        const doneDate = parseExcelDateYMD(parts[7]);
        const memo = String(parts[8] || '').trim();
        const note = String(parts[9] || '').trim();
        const cls = RC().classifyTracking(secondTn, S.hanjinMap, S.brandRules);
        const obj = {
          storerkey: S.storerkey,
          tracking_no: secondTn,
          order_no: orderNo,
          memo,
          note,
          brand: cls.matched ? cls.brand : '',
          status: doneFlag ? 'COMPLETED' : 'WAITING',
          created_by: u.login_id || '',
          created_at: `${firstDate}T09:00:00+09:00`
        };
        if (doneFlag) {
          obj.completed_at = doneDate ? `${doneDate}T18:00:00+09:00` : `${firstDate}T18:00:00+09:00`;
          obj.completed_by = '기존이관';
        }
        mergeCsCandidate(dedup, obj);
        continue;
      }

      // 패턴 B: 간편 입력 (송장번호 / 주문번호 / 전달내용 또는 송장번호 / 전달내용)
      const tn = RC().normalizeTracking(c0);
      if (!tn || tn.length < 6) continue;

      let orderNo = '';
      let memo = '';
      if (parts.length === 2) {
        memo = c1;
      } else {
        orderNo = c1;
        memo = parts.slice(2).join(' ').trim();
      }
      const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);
      mergeCsCandidate(dedup, {
        storerkey: S.storerkey,
        tracking_no: tn,
        order_no: orderNo,
        memo,
        note: '',
        brand: cls.matched ? cls.brand : '',
        status: 'WAITING',
        created_by: u.login_id || ''
      });
    }

    const rows = Array.from(dedup.values());
    if (!rows.length) { toast('유효한 송장번호가 없습니다.', 'err'); return; }

    try {
      await upsertCsHoldRows(rows);
      if (ta) ta.value = '';
      await loadMasters();
      renderTabs();
      if (S.currentTab === 'CS_CHECK') renderCsTab();
      const doneCnt = rows.filter((x) => x.status === 'COMPLETED').length;
      const waitCnt = rows.length - doneCnt;
      toast(`CS Check ${rows.length}건 등록 완료 (대기 ${waitCnt} / 처리완료 ${doneCnt})`);
    } catch (err) {
      toast('CS Check 등록 실패: ' + err.message, 'err');
    }
  }

  async function onCsFileSelected(e) {
    const file = e && e.target && e.target.files ? e.target.files[0] : null;
    if (e && e.target) e.target.value = '';
    if (!file) return;
    if (typeof XLSX === 'undefined') {
      toast('엑셀 파서(XLSX)가 로드되지 않았습니다.', 'err');
      return;
    }

    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array', cellStyles: false, cellFormula: false, cellHTML: false, cellNF: false });
      const names = wb.SheetNames || [];
      if (!names.length) { toast('시트가 없는 파일입니다.', 'err'); return; }

      const sheetName =
        names.find((n) => n.trim().toLowerCase() === 'scan check') ||
        names.find((n) => n.toLowerCase().includes('check') || n.toLowerCase().includes('cs')) ||
        names[0];

      const ws = wb.Sheets[sheetName];
      const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
      if (!aoa || aoa.length < 2) { toast('읽을 데이터가 없습니다.', 'err'); return; }

      const normH = (x) => String(x == null ? '' : x).trim().toLowerCase().replace(/\s+/g, '');
      let hdrIdx = 0;
      let colDate = -1, colTrack = -1, colOrder = -1, colDone = -1, colDoneDate = -1, colRemark = -1, colNote = -1;

      for (let r = 0; r < Math.min(5, aoa.length); r++) {
        const row = aoa[r] || [];
        let dI = -1, tI = -1, oI = -1, yI = -1, ddI = -1, rmI = -1, nI = -1;
        for (let c = 0; c < row.length; c++) {
          const h = normH(row[c]);
          if (!h) continue;
          if (dI === -1 && (h === 'date' || h === '날짜' || h === '등록일' || h === '일자')) dI = c;
          if (tI === -1 && (h === '운송장번호' || h === '송장번호' || h === '반송장' || h === '송장' || h === 'tracking_no')) tI = c;
          if (oI === -1 && (h === '주문번호' || h === 'order_no' || h === 'orderno')) oI = c;
          if (yI === -1 && (h === '처리여부' || h === '완료여부' || h === 'status')) yI = c;
          if (ddI === -1 && (h === '처리일자' || h === '완료일자')) ddI = c;
          if (rmI === -1 && (h === 'remark' || h === '전달내용' || h === '내용' || h === '사유' || h === 'memo')) rmI = c;
          if (nI === -1 && (h === '비고' || h === 'note')) nI = c;
        }
        if (tI !== -1) {
          hdrIdx = r;
          colDate = dI; colTrack = tI; colOrder = oI; colDone = yI; colDoneDate = ddI; colRemark = rmI; colNote = nI;
          break;
        }
      }

      // 헤더 미발견 시 Scan check 기본 컬럼 위치 폴백
      if (colTrack === -1) {
        hdrIdx = 0;
        colDate = 0; colTrack = 1; colOrder = 3; colDone = 6; colDoneDate = 7; colRemark = 8; colNote = 9;
      }

      const u = getUser();
      const dedup = new Map();
      for (let r = hdrIdx + 1; r < aoa.length; r++) {
        const row = aoa[r];
        if (!row || !row.length) continue;
        const rawTn = row[colTrack];
        const tn = typeof rawTn === 'number' ? Math.round(rawTn).toString() : RC().normalizeTracking(rawTn);
        if (!tn || tn.length < 6) continue;

        const regDate = colDate >= 0 ? parseExcelDateYMD(row[colDate]) : '';
        const orderNo = colOrder >= 0 ? String(row[colOrder] == null ? '' : row[colOrder]).trim() : '';
        const doneRaw = colDone >= 0 ? String(row[colDone] == null ? '' : row[colDone]).trim() : '';
        const isDone = /^(y|yes|완료|처리완료|o|1)$/i.test(doneRaw);
        const doneDate = colDoneDate >= 0 ? parseExcelDateYMD(row[colDoneDate]) : '';
        const memo = colRemark >= 0 ? String(row[colRemark] == null ? '' : row[colRemark]).trim() : '';
        const note = colNote >= 0 ? String(row[colNote] == null ? '' : row[colNote]).trim() : '';

        const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);
        const obj = {
          storerkey: S.storerkey,
          tracking_no: tn,
          order_no: orderNo,
          memo,
          note,
          brand: cls.matched ? cls.brand : '',
          status: isDone ? 'COMPLETED' : 'WAITING',
          created_by: u.login_id || ''
        };
        if (regDate) obj.created_at = `${regDate}T09:00:00+09:00`;
        if (isDone) {
          obj.completed_at = doneDate ? `${doneDate}T18:00:00+09:00` : (regDate ? `${regDate}T18:00:00+09:00` : new Date().toISOString());
          obj.completed_by = '기존이관';
        }
        mergeCsCandidate(dedup, obj);
      }

      const items = Array.from(dedup.values());
      if (!items.length) {
        toast(`[${sheetName}] 시트에서 유효한 운송장번호를 찾지 못했습니다.`, 'err');
        return;
      }

      const waitCnt = items.filter((x) => x.status !== 'COMPLETED').length;
      const doneCnt = items.length - waitCnt;
      if (!confirm(`[${sheetName}] 시트에서 총 ${items.length}건 (입고 대기 ${waitCnt}건 / 처리 완료 ${doneCnt}건)을 인식했습니다.\nCS Check에 일괄 등록할까요?`)) {
        return;
      }

      await upsertCsHoldRows(items);
      await loadMasters();
      renderTabs();
      if (S.currentTab === 'CS_CHECK') renderCsTab();
      toast(`CS Check ${items.length}건 업로드 완료 (입고 대기 ${waitCnt} / 처리 완료 ${doneCnt})`);
    } catch (err) {
      toast('Scan check 엑셀 업로드 실패: ' + err.message, 'err');
    }
  }

  function renderCsRemarkChipsHtml(targetTextareaId) {
    if (!S.csRemarkPresets || !S.csRemarkPresets.length) return '';
    return `<div class="ret-qchip-wrap">${S.csRemarkPresets.map((txt, idx) =>
      `<button type="button" class="ret-qchip" onclick="window._retIn.applyCsRemarkPreset('${esc(targetTextareaId)}', ${idx})">+ ${esc(txt)}</button>`
    ).join('')}</div>`;
  }

  function applyCsRemarkPreset(textareaId, idx) {
    const txt = (S.csRemarkPresets && S.csRemarkPresets[idx]) ? String(S.csRemarkPresets[idx]).trim() : '';
    const el = document.getElementById(textareaId);
    if (!txt || !el) return;
    const cur = el.value.trim();
    if (!cur) {
      el.value = txt;
    } else if (!cur.includes(txt)) {
      el.value = cur + ', ' + txt;
    }
    el.focus();
  }

  function ensureCsAddModal() {
    if (document.getElementById('modal-ret-cs-add')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-cs-add';
    div.innerHTML = `
      <div class="modal" style="max-width:540px;width:95vw;">
        <div class="modal-hd">
          <span>CS Check 등록</span>
          <button class="modal-close" onclick="closeModal('modal-ret-cs-add')">&times;</button>
        </div>
        <form onsubmit="window._retIn.saveCsAdd(event, false)">
          <div class="modal-bd">
            <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:10px;margin-bottom:10px;">
              <div class="form-group" style="margin-bottom:0;">
                <label>송장번호 *</label>
                <input type="text" id="ret-csa-tracking" class="form-control" style="font-family:Consolas,monospace;" placeholder="송장번호 입력 또는 스캔" required autocomplete="off" oninput="window._retIn.onCsAddTrackingInput(this.value)">
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label>브랜드</label>
                <select id="ret-csa-brand" class="form-control" onchange="window._retIn.onCsAddBrandChange()">
                  <option value="">자동 판별</option>
                  <option value="HM">HM</option>
                  <option value="COS">COS</option>
                  <option value="ARK">ARK</option>
                  <option value="AOS">AOS</option>
                  <option value="미분류">미분류</option>
                </select>
              </div>
            </div>

            <div id="ret-csa-lookup" class="ret-cs-lookup"></div>

            <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:10px;margin-bottom:12px;">
              <div class="form-group" style="margin-bottom:0;">
                <label>주문번호</label>
                <input type="text" id="ret-csa-order" class="form-control" style="font-family:Consolas,monospace;" placeholder="선택 입력">
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label>상태</label>
                <select id="ret-csa-status" class="form-control" onchange="window._retIn.onCsAddStatusChange()">
                  <option value="WAITING">입고 대기</option>
                  <option value="ARRIVED">입고 확인</option>
                  <option value="COMPLETED">처리 완료</option>
                </select>
              </div>
            </div>

            <div class="form-group" style="margin-bottom:12px;">
              <label>Remark (전달내용)</label>
              <div id="ret-csa-qchips"></div>
              <textarea id="ret-csa-memo" class="form-control" style="height:82px;padding:8px 10px;line-height:1.45;resize:vertical;" placeholder="CS 요청 전달내용 입력"></textarea>
            </div>

            <div class="form-group" style="margin-bottom:0;">
              <label>비고</label>
              <input type="text" id="ret-csa-note" class="form-control" placeholder="선택 입력 (예: 환불처리 완료)">
            </div>
          </div>
          <div class="modal-ft">
            <button type="button" class="btn btn-outline" onclick="closeModal('modal-ret-cs-add')">취소</button>
            <button type="button" id="ret-csa-btn-cont" class="btn btn-navy" onclick="window._retIn.saveCsAdd(event, true)">등록 후 계속</button>
            <button type="submit" id="ret-csa-btn-save" class="btn btn-primary">등록</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(div);
  }

  function resetCsAddForm() {
    if (S.csAddLookupTimer) { clearTimeout(S.csAddLookupTimer); S.csAddLookupTimer = null; }
    S.csAddLookupSeq++;
    S.csAddLookup = null;
    S.csAddBrandTouched = false;
    S.csAddStatusTouched = false;

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('ret-csa-tracking', '');
    setVal('ret-csa-brand', '');
    setVal('ret-csa-order', '');
    setVal('ret-csa-status', 'WAITING');
    setVal('ret-csa-memo', '');
    setVal('ret-csa-note', '');

    const lk = document.getElementById('ret-csa-lookup');
    if (lk) { lk.className = 'ret-cs-lookup'; lk.innerHTML = ''; }

    const qBox = document.getElementById('ret-csa-qchips');
    if (qBox) qBox.innerHTML = renderCsRemarkChipsHtml('ret-csa-memo');
  }

  function openCsAddModal() {
    ensureCsAddModal();
    resetCsAddForm();
    window.openModal('modal-ret-cs-add');
    setTimeout(() => {
      const el = document.getElementById('ret-csa-tracking');
      if (el) el.focus();
    }, 60);
  }

  function onCsAddBrandChange() {
    S.csAddBrandTouched = true;
  }

  function onCsAddStatusChange() {
    S.csAddStatusTouched = true;
  }

  function onCsAddTrackingInput(rawVal) {
    if (S.csAddLookupTimer) { clearTimeout(S.csAddLookupTimer); S.csAddLookupTimer = null; }
    const tn = RC().normalizeTracking(rawVal);
    const lk = document.getElementById('ret-csa-lookup');
    const brandSel = document.getElementById('ret-csa-brand');
    const stSel = document.getElementById('ret-csa-status');

    S.csAddLookup = null;
    if (!tn || tn.length < 6) {
      if (!S.csAddBrandTouched && brandSel) brandSel.value = '';
      if (!S.csAddStatusTouched && stSel) stSel.value = 'WAITING';
      if (lk) { lk.className = 'ret-cs-lookup'; lk.innerHTML = ''; }
      return;
    }

    // 1) 브랜드 자동 판별 (사용자가 수동 선택하지 않은 경우)
    const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);
    if (!S.csAddBrandTouched && brandSel) {
      brandSel.value = cls.matched ? cls.brand : '';
    }

    // 2) 기존 CS Check 중복 등록 사전 안내
    const existingCs = S.csMap.get(tn) || null;
    if (existingCs && lk) {
      const stTxt = existingCs.status === 'COMPLETED' ? '처리 완료' : (existingCs.status === 'ARRIVED' ? '입고 확인' : '입고 대기');
      lk.className = 'ret-cs-lookup show dup';
      lk.innerHTML = `이미 CS Check에 등록된 송장입니다 (${esc(stTxt)}${existingCs.memo ? ` · ${esc(existingCs.memo.slice(0, 30))}` : ''}). 등록 시 기존 내용을 덮어씁니다.`;
    } else if (lk) {
      lk.className = 'ret-cs-lookup show ok';
      lk.innerHTML = '기입고 이력 확인 중...';
    }

    // 3) 기입고 즉시 확인 (디바운스 300ms)
    const seq = ++S.csAddLookupSeq;
    S.csAddLookupTimer = setTimeout(async () => {
      try {
        const sk = encodeURIComponent(S.storerkey);
        const rows = await window.sceFetch(
          `return_inbound_logs?storerkey=eq.${sk}&tracking_no=eq.${encodeURIComponent(tn)}&order=scanned_at.desc&limit=1`
        ).catch(() => []);
        if (seq !== S.csAddLookupSeq) return;

        const hit = (Array.isArray(rows) && rows.length) ? rows[0] : null;
        S.csAddLookup = { trackingNo: tn, foundLog: hit, existingCs };

        if (hit) {
          if (!S.csAddBrandTouched && brandSel && hit.brand && hit.brand !== '미분류') {
            brandSel.value = hit.brand;
          }
          if (!S.csAddStatusTouched && stSel) {
            stSel.value = 'ARRIVED';
          }
          if (lk) {
            const dt = hit.scanned_at ? RC().formatDT(hit.scanned_at).slice(5, 16) : (hit.scan_date || '-');
            const who = hit.worker_name || hit.worker_id || '-';
            const cidTxt = hit.container_id ? ` · 롤테이너 <strong>${esc(hit.container_id)}</strong>` : '';
            const dupNote = existingCs ? '<div style="margin-top:3px;color:#92400E;">※ 이미 CS Check에 등록된 송장입니다 (저장 시 덮어쓰기).</div>' : '';
            lk.className = 'ret-cs-lookup show hit';
            lk.innerHTML = `이미 입고된 송장입니다 — ${esc(dt)} · ${esc(who)}${cidTxt}<br><span style="font-weight:600;font-size:11.5px;">상태가 [입고 확인]으로 자동 설정되었습니다. 현장에서 별도 회수해 주세요.</span>${dupNote}`;
          }
        } else {
          if (!S.csAddStatusTouched && stSel) stSel.value = 'WAITING';
          if (lk && !existingCs) {
            const bHint = cls.matched ? ` (${esc(cls.brand)} · ${esc(cls.carrier)} 자동 판별)` : '';
            lk.className = 'ret-cs-lookup show ok';
            lk.innerHTML = `미입고 송장 — [입고 대기] 상태로 등록됩니다${bHint}`;
          }
        }
      } catch (e) {}
    }, 300);
  }

  async function saveCsAdd(e, keepOpen) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const rawTn = document.getElementById('ret-csa-tracking')?.value || '';
    const tn = RC().normalizeTracking(rawTn);
    if (!tn || tn.length < 6) {
      toast('유효한 송장번호(6자리 이상)를 입력해 주세요.', 'err');
      const inp = document.getElementById('ret-csa-tracking');
      if (inp) inp.focus();
      return;
    }

    const existingCs = S.csMap.get(tn) || null;
    if (existingCs) {
      if (!confirm(`[${tn}]은 이미 CS Check에 등록된 송장입니다.
입력한 내용으로 덮어쓰시겠습니까?`)) {
        return;
      }
    }

    const orderNo = (document.getElementById('ret-csa-order')?.value || '').trim();
    const memo = (document.getElementById('ret-csa-memo')?.value || '').trim();
    const note = (document.getElementById('ret-csa-note')?.value || '').trim();
    let status = document.getElementById('ret-csa-status')?.value || 'WAITING';
    let brand = (document.getElementById('ret-csa-brand')?.value || '').trim();

    // 혹시 사용자가 빠르게 바로 등록을 눌러 디바운스 조회가 아직 안 끝났다면 즉시 1회 확인
    let hit = (S.csAddLookup && S.csAddLookup.trackingNo === tn) ? S.csAddLookup.foundLog : null;
    if (!S.csAddLookup || S.csAddLookup.trackingNo !== tn) {
      try {
        const sk = encodeURIComponent(S.storerkey);
        const rows = await window.sceFetch(
          `return_inbound_logs?storerkey=eq.${sk}&tracking_no=eq.${encodeURIComponent(tn)}&order=scanned_at.desc&limit=1`
        ).catch(() => []);
        if (Array.isArray(rows) && rows.length) hit = rows[0];
      } catch (ignore) {}
    }

    if (hit && !S.csAddStatusTouched && status === 'WAITING') {
      status = 'ARRIVED';
    }
    if (!brand) {
      if (hit && hit.brand && hit.brand !== '미분류') {
        brand = hit.brand;
      } else {
        const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);
        if (cls && cls.matched) brand = cls.brand;
      }
    }

    const u = getUser();
    const nowIso = new Date().toISOString();
    const payload = {
      storerkey: S.storerkey,
      tracking_no: tn,
      order_no: orderNo,
      memo,
      note,
      brand,
      status,
      created_by: u.login_id || '',
      created_at: (existingCs && existingCs.created_at) ? existingCs.created_at : nowIso,
      arrived_at: hit ? hit.scanned_at : ((existingCs && existingCs.arrived_at) ? existingCs.arrived_at : null),
      arrived_worker: hit ? (hit.worker_name || hit.worker_id || '') : ((existingCs && existingCs.arrived_worker) ? existingCs.arrived_worker : ''),
      container_id: hit ? (hit.container_id || '') : ((existingCs && existingCs.container_id) ? existingCs.container_id : ''),
      completed_at: status === 'COMPLETED' ? nowIso : null,
      completed_by: status === 'COMPLETED' ? (u.display_name || u.login_id || '') : ''
    };

    const btnSave = document.getElementById('ret-csa-btn-save');
    const btnCont = document.getElementById('ret-csa-btn-cont');
    if (btnSave) btnSave.disabled = true;
    if (btnCont) btnCont.disabled = true;

    try {
      try {
        await window.sceFetch('return_cs_holds?on_conflict=storerkey,tracking_no', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(payload)
        });
      } catch (err) {
        if (String(err.message || '').toLowerCase().includes('note')) {
          const copy = Object.assign({}, payload);
          delete copy.note;
          await window.sceFetch('return_cs_holds?on_conflict=storerkey,tracking_no', {
            method: 'POST',
            headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify(copy)
          });
        } else {
          throw err;
        }
      }

      await loadMasters();
      renderTabs();
      if (S.currentTab === 'CS_CHECK') renderCsTab();

      const arrivedMsg = hit ? ' (기입고 확인됨)' : '';
      toast(`[${tn}] CS Check 등록 완료${arrivedMsg}`);

      if (keepOpen) {
        resetCsAddForm();
        const inp = document.getElementById('ret-csa-tracking');
        if (inp) inp.focus();
      } else {
        window.closeModal('modal-ret-cs-add');
      }
    } catch (err) {
      toast('CS Check 등록 실패: ' + err.message, 'err');
    } finally {
      if (btnSave) btnSave.disabled = false;
      if (btnCont) btnCont.disabled = false;
    }
  }

  function ensureCsEditModal() {
    if (document.getElementById('modal-ret-cs-edit')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-cs-edit';
    div.innerHTML = `
      <div class="modal" style="max-width:520px;width:95vw;">
        <div class="modal-hd">
          <span>CS Check 수정</span>
          <button class="modal-close" onclick="closeModal('modal-ret-cs-edit')">&times;</button>
        </div>
        <form onsubmit="window._retIn.saveCsEdit(event)">
          <div class="modal-bd">
            <input type="hidden" id="ret-cse-id">
            <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:10px;margin-bottom:12px;">
              <div class="form-group" style="margin-bottom:0;">
                <label>송장번호 *</label>
                <input type="text" id="ret-cse-tracking" class="form-control" style="font-family:Consolas,monospace;" required autocomplete="off">
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label>상태</label>
                <select id="ret-cse-status" class="form-control">
                  <option value="WAITING">입고 대기</option>
                  <option value="ARRIVED">입고 확인</option>
                  <option value="COMPLETED">처리 완료</option>
                </select>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1.2fr 1.3fr;gap:10px;margin-bottom:12px;">
              <div class="form-group" style="margin-bottom:0;">
                <label>브랜드</label>
                <select id="ret-cse-brand" class="form-control">
                  <option value="">자동 / 미지정</option>
                  <option value="HM">HM</option>
                  <option value="COS">COS</option>
                  <option value="ARK">ARK</option>
                  <option value="AOS">AOS</option>
                  <option value="미분류">미분류</option>
                </select>
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label>주문번호</label>
                <input type="text" id="ret-cse-order" class="form-control" style="font-family:Consolas,monospace;" placeholder="선택 입력">
              </div>
              <div class="form-group" style="margin-bottom:0;">
                <label>롤테이너</label>
                <input type="text" id="ret-cse-container" class="form-control" style="font-family:Consolas,monospace;" placeholder="선택 입력">
              </div>
            </div>
            <div class="form-group" style="margin-bottom:12px;">
              <label>Remark (전달내용)</label>
              <div id="ret-cse-qchips"></div>
              <textarea id="ret-cse-memo" class="form-control" style="height:82px;padding:8px 10px;line-height:1.45;resize:vertical;" placeholder="CS 전달내용 입력"></textarea>
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label>비고</label>
              <input type="text" id="ret-cse-note" class="form-control" placeholder="예: 환불처리 완료">
            </div>
          </div>
          <div class="modal-ft">
            <button type="button" class="btn btn-outline" onclick="closeModal('modal-ret-cs-edit')">취소</button>
            <button type="submit" id="ret-cse-submit" class="btn btn-primary">저장</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openCsEditModal(id) {
    const cur = S.csHolds.find((c) => Number(c.id) === Number(id));
    if (!cur) { toast('수정할 항목을 찾을 수 없습니다.', 'err'); return; }
    ensureCsEditModal();
    document.getElementById('ret-cse-id').value = cur.id;
    document.getElementById('ret-cse-tracking').value = cur.tracking_no || '';
    document.getElementById('ret-cse-status').value = cur.status || 'WAITING';
    document.getElementById('ret-cse-brand').value = cur.brand || '';
    document.getElementById('ret-cse-order').value = cur.order_no || '';
    document.getElementById('ret-cse-container').value = cur.container_id || '';
    document.getElementById('ret-cse-memo').value = cur.memo || '';
    document.getElementById('ret-cse-note').value = cur.note || '';
    const qBox = document.getElementById('ret-cse-qchips');
    if (qBox) qBox.innerHTML = renderCsRemarkChipsHtml('ret-cse-memo');
    window.openModal('modal-ret-cs-edit');
    setTimeout(() => {
      const el = document.getElementById('ret-cse-memo');
      if (el) el.focus();
    }, 60);
  }

  async function saveCsEdit(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const id = Number(document.getElementById('ret-cse-id')?.value || 0);
    if (!id) return;

    const rawTn = document.getElementById('ret-cse-tracking')?.value || '';
    const tn = RC().normalizeTracking(rawTn);
    if (!tn || tn.length < 6) {
      toast('유효한 송장번호를 입력해 주세요.', 'err');
      return;
    }

    const status = document.getElementById('ret-cse-status')?.value || 'WAITING';
    let brand = (document.getElementById('ret-cse-brand')?.value || '').trim();
    const orderNo = (document.getElementById('ret-cse-order')?.value || '').trim();
    const containerId = (document.getElementById('ret-cse-container')?.value || '').trim().toUpperCase();
    const memo = (document.getElementById('ret-cse-memo')?.value || '').trim();
    const note = (document.getElementById('ret-cse-note')?.value || '').trim();

    if (!brand) {
      const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);
      if (cls && cls.matched) brand = cls.brand;
    }

    const cur = S.csHolds.find((c) => Number(c.id) === id);
    const u = getUser();
    const patch = {
      tracking_no: tn,
      status,
      brand,
      order_no: orderNo,
      container_id: containerId,
      memo,
      note
    };
    if (status === 'COMPLETED') {
      if (!cur || cur.status !== 'COMPLETED' || !cur.completed_at) {
        patch.completed_at = new Date().toISOString();
        patch.completed_by = u.display_name || u.login_id || '';
      }
    } else {
      patch.completed_at = null;
      patch.completed_by = '';
    }

    const btn = document.getElementById('ret-cse-submit');
    if (btn) { btn.disabled = true; btn.textContent = '저장 중...'; }
    try {
      try {
        await window.sceFetch(`return_cs_holds?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=minimal' },
          body: JSON.stringify(patch)
        });
      } catch (err) {
        // SQL v1.6.1 note 컬럼 미적용 환경 호환 폴백
        if (String(err.message || '').toLowerCase().includes('note')) {
          const copy = Object.assign({}, patch);
          delete copy.note;
          await window.sceFetch(`return_cs_holds?id=eq.${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Prefer': 'return=minimal' },
            body: JSON.stringify(copy)
          });
        } else {
          throw err;
        }
      }
      window.closeModal('modal-ret-cs-edit');
      await loadMasters();
      renderTabs();
      renderCsTab();
      toast('CS Check 항목이 수정되었습니다.');
    } catch (err) {
      const msg = String(err.message || '');
      if (msg.includes('23505') || msg.toLowerCase().includes('duplicate')) {
        toast('이미 등록된 송장번호입니다.', 'err');
      } else {
        toast('수정 실패: ' + msg, 'err');
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '저장'; }
    }
  }

  async function editCsNote(id) {
    const cur = S.csHolds.find((c) => c.id === id);
    if (!cur) return;
    const val = prompt(`[${cur.tracking_no}] 비고 입력 (예: 환불처리 완료)`, cur.note || '');
    if (val === null) return;
    try {
      await window.sceFetch(`return_cs_holds?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ note: val.trim() })
      });
      await loadMasters();
      renderCsTab();
      toast('비고가 저장되었습니다.');
    } catch (err) {
      toast('비고 저장 실패 (SQL v1.6.1 실행 확인): ' + err.message, 'err');
    }
  }

  async function markCsCompleted(id) {
    try {
      const u = getUser();
      await window.sceFetch(`return_cs_holds?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          status: 'COMPLETED',
          completed_at: new Date().toISOString(),
          completed_by: u.display_name || u.login_id || ''
        })
      });
      await loadMasters();
      renderTabs();
      renderCsTab();
      toast('처리 완료되었습니다.');
    } catch (err) {
      toast('처리 실패: ' + err.message, 'err');
    }
  }

  async function deleteCsHold(id) {
    if (!confirm('이 CS Check 항목을 삭제하시겠습니까?')) return;
    try {
      await window.sceFetch(`return_cs_holds?id=eq.${id}`, { method: 'DELETE' });
      await loadMasters();
      renderTabs();
      renderCsTab();
      toast('삭제되었습니다.');
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  }

  function exportCsExcel() {
    if (!window.MWMS_TABLE || !S.csHolds.length) {
      toast('다운로드할 CS Check 데이터가 없습니다.', 'err');
      return;
    }
    const rows = S.csHolds.map((c) => [
      c.created_at ? String(RC().formatDT(c.created_at)).slice(0, 10) : '',
      String(c.tracking_no || ''),
      String(c.brand || ''),
      String(c.container_id || ''),
      String(c.order_no || ''),
      c.status === 'COMPLETED' ? 'Y' : (c.status === 'ARRIVED' ? '입고확인' : ''),
      c.completed_at ? String(RC().formatDT(c.completed_at)).slice(0, 10) : '',
      String(c.memo || ''),
      String(c.note || ''),
      c.arrived_at ? RC().formatDT(c.arrived_at) : '',
      String(c.arrived_worker || '')
    ]);
    const fname = `Return_CS_Check_${RC().todayYMD()}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [{
      name: 'Scan_check',
      headers: ['Date', '운송장번호', '브랜드', '롤테이너', '주문번호', '처리여부', '처리일자', 'Remark', '비고', '입고확인시각', '확인작업자'],
      rows,
      textCols: [0, 1, 3, 4, 6, 9],
      colWidths: [12, 16, 9, 20, 15, 10, 12, 36, 20, 19, 12]
    }]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  // ================= 모달 1: 한진 리스트 업로드 & 미입고 확인 =================
  function ensureHanjinModal() {
    if (document.getElementById('modal-ret-hanjin')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-hanjin';
    div.innerHTML = `
      <div class="modal" style="max-width:1040px;width:95vw;">
        <div class="modal-hd">
          <span>한진 반품 리스트 관리</span>
          <button class="modal-close" onclick="closeModal('modal-ret-hanjin')">&times;</button>
        </div>
        <div class="modal-bd" id="ret-hanjin-modal-bd" style="max-height:78vh;">로딩 중...</div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ret-hanjin')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  async function openHanjinModal() {
    ensureHanjinModal();
    window.openModal('modal-ret-hanjin');
    await loadMasters();
    await renderHanjinModalBody();
  }

  async function renderHanjinModalBody() {
    const bd = document.getElementById('ret-hanjin-modal-bd');
    if (!bd) return;

    const sk = encodeURIComponent(S.storerkey);
    const sinceDate = RC().shiftYMD(-30);
    let recentScanMap = new Map();
    try {
      const recentLogs = await sceFetchAll(
        `return_inbound_logs?storerkey=eq.${sk}&scan_date=gte.${sinceDate}&select=tracking_no,brand,scan_date,scanned_at,worker_name`,
        20000
      );
      (recentLogs || []).forEach((l) => recentScanMap.set(RC().normalizeTracking(l.tracking_no), l));
    } catch (e) {}

    const uploadDates = Array.from(new Set(S.hanjinRows.map((h) => h.upload_date).filter(Boolean))).sort().reverse();
    const dateOpts = uploadDates.map((d) => `<option value="${esc(d)}" ${S.hanjinDateFilter === d ? 'selected' : ''}>${esc(d)}</option>`).join('');

    const q = S.hanjinQuery.trim().toLowerCase();
    let scannedCnt = 0, unscannedCnt = 0, mismatchCnt = 0;

    const enriched = S.hanjinRows.map((h) => {
      const tn = RC().normalizeTracking(h.tracking_no);
      const hit = recentScanMap.get(tn) || null;
      const isMismatch = !!(hit && hit.brand !== '미분류' && hit.brand !== h.brand);
      const stCode = !hit ? 'UNSCANNED' : (isMismatch ? 'MISMATCH' : 'SCANNED');
      if (S.hanjinDateFilter === 'ALL' || h.upload_date === S.hanjinDateFilter) {
        if (!hit) unscannedCnt++;
        else { scannedCnt++; if (isMismatch) mismatchCnt++; }
      }
      return Object.assign({}, h, {
        _stCode: stCode,
        _stLabel: !hit ? '미입고' : (isMismatch ? `불일치(${hit.brand})` : '입고 완료'),
        _scanAt: hit ? RC().formatDT(hit.scanned_at) : '-',
        _scanWorker: hit ? (hit.worker_name || '-') : '-'
      });
    }).filter((row) => {
      if (S.hanjinDateFilter !== 'ALL' && row.upload_date !== S.hanjinDateFilter) return false;
      if (S.hanjinStatusFilter !== 'ALL' && row._stCode !== S.hanjinStatusFilter) return false;
      if (q && !`${row.tracking_no} ${row.brand} ${row.contract_no} ${row.delivery_date} ${row.outbound_no}`.toLowerCase().includes(q)) return false;
      return true;
    });

    bd.innerHTML = `
      <div id="ret-hj-drop" class="ret-dropzone" onclick="document.getElementById('ret-hj-file').click()">
        <input type="file" id="ret-hj-file" accept=".xlsx,.xls" style="display:none;" onchange="window._retIn.onHanjinFileSelected(event)">
        <div style="font-size:14px;font-weight:900;color:var(--ms-navy);margin-bottom:2px;">한진 반품 리스트 엑셀(.xlsx) 업로드</div>
        <div style="font-size:11.5px;color:var(--text-sub);">원본 파일 클릭 또는 드래그&amp;드롭 (AOS/ARK 자동 매핑)</div>
      </div>

      <div class="ret-bar">
        <div class="ret-bar-left">
          <select onchange="window._retIn.setHanjinFilter('date', this.value)">
            <option value="ALL" ${S.hanjinDateFilter === 'ALL' ? 'selected' : ''}>전체 업로드일 (최근 30일)</option>
            ${dateOpts}
          </select>
          <select onchange="window._retIn.setHanjinFilter('status', this.value)">
            <option value="ALL" ${S.hanjinStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
            <option value="UNSCANNED" ${S.hanjinStatusFilter === 'UNSCANNED' ? 'selected' : ''}>미입고</option>
            <option value="SCANNED" ${S.hanjinStatusFilter === 'SCANNED' ? 'selected' : ''}>입고 완료</option>
            <option value="MISMATCH" ${S.hanjinStatusFilter === 'MISMATCH' ? 'selected' : ''}>브랜드 불일치</option>
          </select>
          <input type="text" value="${esc(S.hanjinQuery)}" placeholder="송장 / 계약번호 / 출고번호 검색" style="width:220px;" oninput="window._retIn.setHanjinFilter('q', this.value)">
        </div>
        <div class="ret-bar-right" style="font-size:12px;font-weight:700;color:var(--text-sub);">
          입고 완료 <strong style="color:#059669;">${scannedCnt.toLocaleString()}</strong> ·
          미입고 <strong style="color:${unscannedCnt > 0 ? '#DC2626' : '#64748B'};">${unscannedCnt.toLocaleString()}</strong>
          ${mismatchCnt > 0 ? ` · 불일치 <strong style="color:#D97706;">${mismatchCnt}</strong>` : ''}
        </div>
      </div>

      <div id="ret-mt-hanjin-modal"></div>
    `;

    const dz = document.getElementById('ret-hj-drop');
    if (dz) {
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('dragover'); };
      dz.ondragleave = () => dz.classList.remove('dragover');
      dz.ondrop = (e) => {
        e.preventDefault();
        dz.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          uploadHanjinExcelFile(e.dataTransfer.files[0]);
        }
      };
    }

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('ret-mt-hanjin-modal', {
        tableId: 'ret_hanjin_manifest',
        maxHeight: '46vh',
        emptyText: '업로드된 한진 반품 리스트가 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">한진 리스트 (${enriched.length.toLocaleString()}건)</strong>`,
        rows: enriched,
        columns: [
          {
            key: '_stLabel', label: '입고 여부', width: 96,
            renderHtml: (r) => r._stCode === 'UNSCANNED'
              ? '<span class="ret-chip ret-chip-err">미입고</span>'
              : (r._stCode === 'MISMATCH' ? `<span class="ret-chip ret-chip-warn">${esc(r._stLabel)}</span>` : '<span class="ret-chip ret-chip-ok">입고 완료</span>')
          },
          { key: 'tracking_no', label: '운송장번호', width: 135, renderHtml: (r) => `<strong style="font-family:Consolas,monospace;">${esc(r.tracking_no)}</strong>` },
          { key: 'brand', label: '브랜드', width: 74, renderHtml: (r) => brandChipHtml(r.brand) },
          { key: 'contract_no', label: '계약번호', width: 88 },
          { key: 'delivery_date', label: '배송일자', width: 92 },
          { key: 'pickup_date', label: '집하일자', width: 92 },
          { key: 'outbound_no', label: '출고번호', width: 180, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-size:11px;">${esc(r.outbound_no || '-')}</span>` },
          { key: 'upload_date', label: '업로드일', width: 92 },
          { key: '_scanAt', label: '입고 시각', width: 132, renderHtml: (r) => `<span style="font-size:11.5px;color:var(--text-sub);">${esc(r._scanAt)}</span>` },
          { key: '_scanWorker', label: '작업자', width: 86 }
        ]
      });
    }
  }

  async function uploadHanjinExcelFile(file) {
    if (typeof XLSX === 'undefined') {
      toast('엑셀 파서(XLSX)가 로드되지 않았습니다.', 'err');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
      if (!rawRows.length) { toast('엑셀 파일에 데이터가 없습니다.', 'err'); return; }

      const contractMap = new Map();
      S.brandRules.forEach((r) => {
        if (r.is_active !== false && r.rule_type === 'CONTRACT' && r.contract_no) {
          contractMap.set(String(r.contract_no).trim(), String(r.brand || '').toUpperCase());
        }
      });
      if (!contractMap.has('6479331')) contractMap.set('6479331', 'AOS');
      if (!contractMap.has('6479335')) contractMap.set('6479335', 'ARK');

      const u = getUser();
      const today = RC().todayYMD();
      const dedup = new Map();

      for (const row of rawRows) {
        const tnRaw = row['운송장번호'] || row['송장번호'] || row['tracking_no'] || '';
        const tn = RC().normalizeTracking(tnRaw);
        if (!tn || !/^\d{10,14}$/.test(tn)) continue;

        const contractNo = String(row['수하인 계약번호'] || row['계약번호'] || '').trim();
        const receiverName = String(row['수하인 성명/상호'] || '').trim().toUpperCase();
        let brand = contractMap.get(contractNo) || '';
        if (!brand) {
          if (receiverName.startsWith('&')) brand = 'AOS';
          else if (receiverName.startsWith('A')) brand = 'ARK';
          else brand = '미분류';
        }

        dedup.set(tn, {
          storerkey: S.storerkey,
          tracking_no: tn,
          brand,
          contract_no: contractNo,
          delivery_date: String(row['배송일자'] || '').trim(),
          pickup_date: String(row['집하일자'] || '').trim(),
          reservation_no: String(row['예약번호'] || '').trim(),
          outbound_no: String(row['출고번호'] || '').trim(),
          upload_date: today,
          uploaded_by: u.login_id || ''
        });
      }

      const items = Array.from(dedup.values());
      if (!items.length) {
        toast('유효한 운송장번호가 없습니다.', 'err');
        return;
      }

      for (let i = 0; i < items.length; i += 300) {
        await window.sceFetch('return_hanjin_manifest?on_conflict=storerkey,tracking_no', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(items.slice(i, i + 300))
        });
      }

      const bf = await window.sceFetch('rpc/return_backfill_from_hanjin', {
        method: 'POST',
        body: JSON.stringify({ p_storerkey: S.storerkey, p_days_back: 14 })
      }).catch(() => null);

      await Promise.all([loadMasters(), loadTodayLogs(false)]);
      const aosCnt = items.filter((x) => x.brand === 'AOS').length;
      const arkCnt = items.filter((x) => x.brand === 'ARK').length;
      const bfMsg = (bf && bf.backfilled_count > 0) ? ` · 미분류 ${bf.backfilled_count}건 보정` : '';
      toast(`한진 리스트 ${items.length}건 업로드 완료 (AOS ${aosCnt} / ARK ${arkCnt}${bfMsg})`);
      await renderHanjinModalBody();
    } catch (err) {
      toast('한진 엑셀 업로드 실패: ' + err.message, 'err');
    }
  }

  // ================= 모달 2: 멀티 작업자 실시간 RDT 모니터 (전체 동시 보기 / 1명 확대 · 제어) =================
  function ensureRdtMonitorModal() {
    if (document.getElementById('modal-ret-rdt')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-rdt';
    div.innerHTML = `
      <div class="modal" style="max-width:1280px;width:96vw;">
        <div class="modal-hd">
          <span>Return RDT 실시간 모니터</span>
          <button class="modal-close" onclick="window._retIn.closeRdtMonitor()">&times;</button>
        </div>
        <div class="modal-bd" style="max-height:84vh;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
            <div class="ret-seg">
              <button type="button" id="ret-rdt-mode-GRID" class="ret-seg-btn active" onclick="window._retIn.setRdtMonitorMode('GRID')">전체 동시 보기</button>
              <button type="button" id="ret-rdt-mode-SINGLE" class="ret-seg-btn" onclick="window._retIn.setRdtMonitorMode('SINGLE')">1명 확대 · 제어</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span id="ret-rdt-summary-txt" style="font-size:12px;font-weight:700;color:var(--text-sub);">-</span>
              <button type="button" class="btn btn-outline btn-sm" onclick="window._retIn.refreshRdtMonitorNow()">화면 갱신</button>
              <button type="button" id="ret-rdt-purge-off-btn" class="btn btn-danger-outline btn-sm" onclick="window._retIn.purgeOfflineRdtSessions()">미연결 일괄 삭제</button>
            </div>
          </div>

          <div id="ret-rdt-grid-wrap"></div>

          <div id="ret-rdt-single-wrap" style="display:none;">
            <div id="ret-rdt-worker-tabs" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:10px;"></div>

            <div id="ret-rdt-conn-bar" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;background:#F8FAFC;border:1px solid var(--border);border-radius:5px;padding:8px 10px;margin-bottom:10px;">
              <div id="ret-rdt-modal-info" style="font-size:12px;line-height:1.45;"></div>
              <form onsubmit="window._retIn.submitRdtReconnect(event)" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <input type="password" id="ret-rdt-pw-inp" class="form-control" style="height:30px;width:155px;font-size:12px;" placeholder="RDT 비밀번호" autocomplete="current-password">
                <button type="submit" class="btn btn-primary btn-sm">연결 / 재연결</button>
                <button type="button" id="ret-rdt-del-btn" class="btn btn-danger-outline btn-sm" onclick="window._retIn.disconnectAndDeleteRdtSession()">연결 끊기 / 삭제</button>
              </form>
            </div>

            <div class="ret-rdt-mon-grid">
              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                  <strong style="font-size:12.5px;color:var(--ms-navy);">실시간 RDT 화면</strong>
                  <span id="ret-rdt-screen-updated" style="font-size:11px;color:var(--text-muted);">-</span>
                </div>
                <pre id="ret-rdt-term-pre" class="ret-rdt-term">연결된 RDT 세션이 없습니다.</pre>
                <div class="ret-key-bar">
                  <button type="button" class="ret-key-btn" onclick="window._retIn.sendRdtKey('__ENTER__')">Enter</button>
                  <button type="button" class="ret-key-btn" onclick="window._retIn.sendRdtKey('__TAB__')">Tab</button>
                  <button type="button" class="ret-key-btn" onclick="window._retIn.sendRdtKey('__ESC__')">ESC</button>
                  <button type="button" class="ret-key-btn" onclick="window._retIn.sendRdtKey('__TEXT_CR__:7')">7 (Inquiry)</button>
                  <button type="button" class="ret-key-btn" onclick="window._retIn.sendRdtKey('__TEXT_CR__:1')">1 (GDR)</button>
                  <input type="text" id="ret-rdt-custom-key" class="form-control" style="height:28px;flex:1;min-width:120px;font-size:12px;font-family:Consolas,monospace;" placeholder="직접 입력 후 Enter" onkeydown="if(event.key==='Enter'){event.preventDefault();window._retIn.sendRdtCustomText();}">
                  <button type="button" class="btn btn-navy btn-sm" onclick="window._retIn.sendRdtCustomText()">전송</button>
                </div>
              </div>

              <div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
                  <strong style="font-size:12.5px;color:var(--ms-navy);">실시간 처리 로그</strong>
                  <span id="ret-rdt-log-cnt" style="font-size:11px;color:var(--text-muted);">0건</span>
                </div>
                <div id="ret-rdt-log-box" class="ret-rdt-logbox"></div>
              </div>
            </div>
          </div>
        </div>
        <div class="modal-ft">
          <button type="button" class="btn btn-outline" onclick="window._retIn.closeRdtMonitor()">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function getSelectedMonitorSession() {
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    const targetId = S.rdtMonitorWorkerId || myId;
    return S.allRdtSessions.find((s) => String(s.worker_id || '').toUpperCase() === targetId) || null;
  }

  function renderRdtMonitorBody() {
    const gBtn = document.getElementById('ret-rdt-mode-GRID');
    const sBtn = document.getElementById('ret-rdt-mode-SINGLE');
    const gWrap = document.getElementById('ret-rdt-grid-wrap');
    const sWrap = document.getElementById('ret-rdt-single-wrap');
    if (!gWrap || !sWrap) return;

    const totalCnt = S.allRdtSessions.length;
    const readyCnt = S.allRdtSessions.filter((x) => {
      const st = String(x.status || '').toUpperCase();
      return st === 'READY' || st === 'BUSY';
    }).length;
    const offlineCnt = S.allRdtSessions.filter((x) => {
      const st = String(x.status || '').toUpperCase();
      return st === 'OFFLINE' || st === 'ERROR' || st === 'AUTH_ERROR';
    }).length;

    if (gBtn) {
      gBtn.textContent = `전체 동시 보기 (${totalCnt})`;
      gBtn.className = 'ret-seg-btn' + (S.rdtMonitorViewMode === 'GRID' ? ' active' : '');
    }
    if (sBtn) {
      sBtn.className = 'ret-seg-btn' + (S.rdtMonitorViewMode === 'SINGLE' ? ' active' : '');
    }
    const sumEl = document.getElementById('ret-rdt-summary-txt');
    if (sumEl) {
      sumEl.textContent = `연결됨 ${readyCnt}명 / 등록 ${totalCnt}명`;
    }
    const purgeBtn = document.getElementById('ret-rdt-purge-off-btn');
    if (purgeBtn) purgeBtn.style.display = offlineCnt > 0 ? 'inline-flex' : 'none';

    if (S.rdtMonitorViewMode === 'GRID') {
      gWrap.style.display = 'block';
      sWrap.style.display = 'none';
      renderRdtMonitorGrid(gWrap);
    } else {
      gWrap.style.display = 'none';
      sWrap.style.display = 'block';
      renderRdtMonitorSingle();
    }
  }

  function renderRdtMonitorGrid(container) {
    if (!S.allRdtSessions.length) {
      container.innerHTML = `
        <div style="padding:36px 20px;text-align:center;background:#F8FAFC;border:1px dashed var(--border);border-radius:6px;color:var(--text-sub);">
          <div style="font-size:14px;font-weight:800;color:var(--ms-navy);margin-bottom:6px;">현재 연결된 작업자 RDT 세션이 없습니다.</div>
          <div style="font-size:12px;margin-bottom:12px;">작업자가 PDA로 로그인해 [입고 Scan]에 진입하면 이곳에 작업자별 RDT 화면이 동시에 표시됩니다.</div>
          <button type="button" class="btn btn-primary btn-sm" onclick="window._retIn.setRdtMonitorMode('SINGLE')">1명 확대 · 수동 연결로 전환</button>
        </div>
      `;
      return;
    }

    container.innerHTML = `<div class="ret-rdt-multi-grid">${S.allRdtSessions.map((s) => {
      const wid = String(s.worker_id || '').toUpperCase();
      const wname = s.worker_name || wid;
      const m = RC().getRdtStatusMeta(s.status);
      const scr = (s.screen_text && String(s.screen_text).trim())
        ? String(s.screen_text)
        : (s.status_message || '화면 대기 중...');
      const logs = Array.isArray(s.recent_logs) ? s.recent_logs.slice(-3).reverse() : [];
      const logsHtml = logs.length
        ? logs.map((l) => {
            const lv = String(l.level || 'INFO').toUpperCase();
            return `<div class="ret-rdt-log-line"><span class="ret-rdt-log-ts">[${esc(l.ts || '-')}]</span><span class="ret-rdt-log-${esc(lv)}">${esc(l.msg || '')}</span></div>`;
          }).join('')
        : '<div style="color:#64748B;">로그 없음</div>';

      return `
        <div class="ret-rdt-card" style="border-top:3px solid ${m.color};">
          <div class="ret-rdt-card-hd">
            <div style="min-width:0;">
              <div style="font-size:12.5px;font-weight:900;color:var(--ms-navy);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                ${esc(wname)} <span style="font-weight:600;color:var(--text-muted);">(${esc(wid)})</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;margin-top:2px;font-size:11px;">
                <span style="padding:1px 6px;border-radius:3px;font-weight:800;background:${m.bg};color:${m.color};border:1px solid ${m.border};">${esc(m.label.replace('RDT ', ''))}</span>
                <span style="color:var(--text-sub);font-weight:700;">처리 ${Number(s.processed_count || 0)}건</span>
                <span style="color:var(--text-muted);">${s.updated_at ? RC().formatHMS(s.updated_at) : ''}</span>
              </div>
            </div>
            <div style="display:flex;gap:4px;flex-shrink:0;">
              <button type="button" class="btn btn-navy btn-sm" onclick="window._retIn.focusRdtMonitorWorker('${esc(wid)}')">제어</button>
              <button type="button" class="btn btn-danger-outline btn-sm" title="연결 끊기 / 삭제" onclick="window._retIn.disconnectAndDeleteRdtSession('${esc(wid)}')">&times;</button>
            </div>
          </div>
          <pre class="ret-rdt-card-term">${esc(scr)}</pre>
          <div class="ret-rdt-card-logs">${logsHtml}</div>
        </div>
      `;
    }).join('')}</div>`;
  }

  function renderRdtMonitorSingle() {
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();

    const tabMap = new Map();
    S.allRdtSessions.forEach((s) => {
      const wid = String(s.worker_id || '').toUpperCase();
      if (wid) tabMap.set(wid, s);
    });
    if (myId && !tabMap.has(myId)) {
      tabMap.set(myId, { worker_id: myId, worker_name: u.display_name || myId, status: 'OFFLINE' });
    }

    if (!S.rdtMonitorWorkerId || !tabMap.has(S.rdtMonitorWorkerId)) {
      S.rdtMonitorWorkerId = S.allRdtSessions[0]
        ? String(S.allRdtSessions[0].worker_id).toUpperCase()
        : myId;
    }

    const tabsEl = document.getElementById('ret-rdt-worker-tabs');
    if (tabsEl) {
      tabsEl.innerHTML = Array.from(tabMap.values()).map((s) => {
        const wid = String(s.worker_id || '').toUpperCase();
        const m = RC().getRdtStatusMeta(s.status);
        const act = wid === S.rdtMonitorWorkerId ? ' active' : '';
        return `<button type="button" class="ret-rdt-wchip${act}" style="background:${m.bg};color:${m.color};border-color:${m.border};" onclick="window._retIn.selectRdtMonitorWorker('${esc(wid)}')">
          <span class="ret-dot"></span>
          <span>${esc(s.worker_name || wid)} (${esc(wid)}) · ${esc(m.label.replace('RDT ', ''))}</span>
        </button>`;
      }).join('');
    }

    const sel = getSelectedMonitorSession();
    const selId = S.rdtMonitorWorkerId || myId;
    const selName = sel ? (sel.worker_name || selId) : (selId === myId ? (u.display_name || myId) : selId);
    const meta = RC().getRdtStatusMeta(sel ? sel.status : 'OFFLINE');
    const msg = (sel && sel.status_message) ? sel.status_message : '세션 미연결';

    const infoEl = document.getElementById('ret-rdt-modal-info');
    if (infoEl) {
      infoEl.innerHTML =
        `<strong>${esc(selName)} (${esc(selId)})</strong> · ` +
        `<strong style="color:${meta.color};">${esc(meta.label)}</strong> · ` +
        `<span>${esc(msg)}</span>` +
        (sel ? ` · <span style="color:var(--text-sub);">처리 ${Number(sel.processed_count || 0)}건</span>` : '');
    }

    const delBtn = document.getElementById('ret-rdt-del-btn');
    if (delBtn) delBtn.disabled = !sel;

    const updEl = document.getElementById('ret-rdt-screen-updated');
    if (updEl) updEl.textContent = sel && sel.updated_at ? `갱신 ${RC().formatHMS(sel.updated_at)}` : '-';

    const termEl = document.getElementById('ret-rdt-term-pre');
    if (termEl) {
      const scr = (sel && sel.screen_text) ? String(sel.screen_text) : '';
      termEl.textContent = scr.trim()
        ? scr
        : (S.bridgeOnline
            ? 'RDT 화면 대기 중 — 우측 상단에서 비밀번호 입력 후 [연결 / 재연결]을 누르거나 PDA에서 로그인해 주세요.'
            : '서버 PC의 return_rdt_bridge.js가 비동기화 상태입니다.');
    }

    const logBox = document.getElementById('ret-rdt-log-box');
    const logCnt = document.getElementById('ret-rdt-log-cnt');
    const logs = (sel && Array.isArray(sel.recent_logs)) ? sel.recent_logs : [];
    if (logCnt) logCnt.textContent = `${logs.length}건`;
    if (logBox) {
      if (!logs.length) {
        logBox.innerHTML = '<div style="color:#64748B;">표시할 RDT 로그가 없습니다.</div>';
      } else {
        logBox.innerHTML = logs.slice().reverse().map((l) => {
          const lv = String(l.level || 'INFO').toUpperCase();
          return `<div class="ret-rdt-log-line"><span class="ret-rdt-log-ts">[${esc(l.ts || '-')}]</span><span class="ret-rdt-log-${esc(lv)}">[${esc(lv)}] ${esc(l.msg || '')}</span></div>`;
        }).join('');
      }
    }
  }

  async function openRdtReconnectModal() {
    ensureRdtMonitorModal();
    window.openModal('modal-ret-rdt');
    await refreshBridgeAndSessions();

    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    S.rdtMonitorViewMode = S.allRdtSessions.length >= 2 ? 'GRID' : (S.allRdtSessions.length === 1 ? 'GRID' : 'SINGLE');
    S.rdtMonitorWorkerId = S.allRdtSessions[0]
      ? String(S.allRdtSessions[0].worker_id).toUpperCase()
      : myId;
    const pwInp = document.getElementById('ret-rdt-pw-inp');
    if (pwInp) pwInp.value = (S.rdtMonitorWorkerId === myId) ? (RC().getRdtPassword() || '') : '';
    renderRdtMonitorBody();

    if (S.rdtMonitorTimer) clearInterval(S.rdtMonitorTimer);
    S.rdtMonitorTimer = setInterval(() => {
      const m = document.getElementById('modal-ret-rdt');
      if (!m || !m.classList.contains('open')) {
        clearInterval(S.rdtMonitorTimer);
        S.rdtMonitorTimer = null;
        return;
      }
      if (!document.hidden) refreshBridgeAndSessions();
    }, 2500);
  }

  function closeRdtMonitor() {
    if (S.rdtMonitorTimer) {
      clearInterval(S.rdtMonitorTimer);
      S.rdtMonitorTimer = null;
    }
    window.closeModal('modal-ret-rdt');
  }

  function setRdtMonitorMode(mode) {
    S.rdtMonitorViewMode = mode === 'SINGLE' ? 'SINGLE' : 'GRID';
    renderRdtMonitorBody();
  }

  function focusRdtMonitorWorker(wid) {
    S.rdtMonitorWorkerId = String(wid || '').trim().toUpperCase();
    S.rdtMonitorViewMode = 'SINGLE';
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    const pwInp = document.getElementById('ret-rdt-pw-inp');
    if (pwInp) pwInp.value = (S.rdtMonitorWorkerId === myId) ? (RC().getRdtPassword() || '') : '';
    renderRdtMonitorBody();
  }

  function selectRdtMonitorWorker(wid) {
    S.rdtMonitorWorkerId = String(wid || '').trim().toUpperCase();
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    const pwInp = document.getElementById('ret-rdt-pw-inp');
    if (pwInp) pwInp.value = (S.rdtMonitorWorkerId === myId) ? (RC().getRdtPassword() || '') : '';
    renderRdtMonitorBody();
  }

  async function submitRdtReconnect(e) {
    e.preventDefault();
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    const targetId = S.rdtMonitorWorkerId || myId;
    const sel = getSelectedMonitorSession();
    const targetName = sel ? (sel.worker_name || targetId) : (targetId === myId ? (u.display_name || myId) : targetId);
    const pw = (document.getElementById('ret-rdt-pw-inp')?.value || '').trim();
    try {
      await RC().requestRdtSessionConnect(S.storerkey, targetId, targetName, pw || null);
      toast(`[${targetId}] RDT 연결 요청 전송됨`);
      await refreshBridgeAndSessions();
      renderRdtMonitorBody();
    } catch (err) {
      toast('RDT 연결 요청 실패: ' + err.message, 'err');
    }
  }

  async function disconnectAndDeleteRdtSession(explicitWid) {
    const wid = String(explicitWid || (getSelectedMonitorSession() && getSelectedMonitorSession().worker_id) || '').trim().toUpperCase();
    if (!wid) return;
    const target = S.allRdtSessions.find((s) => String(s.worker_id || '').toUpperCase() === wid);
    const label = target ? `${target.worker_name || wid} (${wid})` : wid;
    if (!confirm(`[${label}] RDT 세션을 종료하고 목록에서 삭제하시겠습니까?`)) return;
    try {
      await window.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(wid)}`, {
        method: 'DELETE'
      });
      if (S.rdtMonitorWorkerId === wid) S.rdtMonitorWorkerId = '';
      toast(`[${wid}] RDT 세션이 종료·삭제되었습니다.`);
      await refreshBridgeAndSessions();
      renderRdtMonitorBody();
    } catch (err) {
      toast('세션 삭제 실패: ' + err.message, 'err');
    }
  }

  async function purgeOfflineRdtSessions() {
    const targets = S.allRdtSessions.filter((s) => {
      const st = String(s.status || '').toUpperCase();
      return st === 'OFFLINE' || st === 'ERROR' || st === 'AUTH_ERROR';
    });
    if (!targets.length) return;
    if (!confirm(`미연결·오류 상태 세션 ${targets.length}건을 목록에서 일괄 삭제하시겠습니까?`)) return;
    try {
      for (const t of targets) {
        await window.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(t.worker_id)}`, { method: 'DELETE' });
      }
      toast(`${targets.length}건 정리 완료`);
      await refreshBridgeAndSessions();
      renderRdtMonitorBody();
    } catch (err) {
      toast('일괄 정리 실패: ' + err.message, 'err');
    }
  }

  async function sendRdtKey(keyToken) {
    const targetId = S.rdtMonitorWorkerId || String(getUser().login_id || '').trim().toUpperCase();
    if (!targetId) return;
    try {
      await window.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(targetId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({
          pending_key: keyToken,
          key_nonce: Date.now()
        })
      });
      setTimeout(() => refreshBridgeAndSessions(), 600);
    } catch (err) {
      toast('키 전송 실패: ' + err.message, 'err');
    }
  }

  async function sendRdtCustomText() {
    const inp = document.getElementById('ret-rdt-custom-key');
    if (!inp) return;
    const txt = inp.value;
    inp.value = '';
    if (!txt) {
      await sendRdtKey('__ENTER__');
      return;
    }
    await sendRdtKey('__TEXT_CR__:' + txt);
  }

  // ================= 모달 2-B: 당일 롤테이너 현황 (적재 중 / 마감 상태 통합) =================
  function ensureContainerStatusModal() {
    if (document.getElementById('modal-ret-containers')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-containers';
    div.innerHTML = `
      <div class="modal" style="max-width:1080px;width:95vw;">
        <div class="modal-hd">
          <span id="ret-cs-mon-title">롤테이너 현황</span>
          <button class="modal-close" onclick="closeModal('modal-ret-containers')">&times;</button>
        </div>
        <div class="modal-bd" id="ret-cs-mon-bd" style="max-height:80vh;"></div>
        <div class="modal-ft">
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportContainerExcel()">롤테이너별 엑셀(.xlsx)</button>
          <button class="btn btn-outline" onclick="closeModal('modal-ret-containers')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function buildContainerSummaryList() {
    const map = new Map();

    // 1) return_containers 테이블에 등록된 롤테이너 먼저 반영 (0건 오픈/마감 포함)
    (S.todayContainers || []).forEach((c) => {
      const cid = String(c.container_id || '').trim().toUpperCase();
      if (!cid) return;
      const p = RC().parseRolltainerQr(cid);
      const b = String(c.brand || (p.ok ? p.brand : '') || '').toUpperCase();
      const brands = new Set();
      if (b) brands.add(b);
      const workers = new Set();
      if (c.worker_name || c.worker_id) workers.add(c.worker_name || c.worker_id);
      map.set(cid, {
        container_id: cid,
        primary_brand: b,
        status: String(c.status || 'OPEN').toUpperCase(),
        opened_at: c.opened_at || null,
        closed_at: c.closed_at || null,
        count: 0,
        cs_cnt: 0,
        brands,
        workers,
        first_at: c.opened_at || null,
        last_at: c.closed_at || c.opened_at || null,
        items: []
      });
    });

    // 2) 당일 입고 로그 합산
    (S.todayLogs || []).forEach((r) => {
      const cid = String(r.container_id || '').trim().toUpperCase() || '(미지정)';
      let rec = map.get(cid);
      if (!rec) {
        const p = cid !== '(미지정)' ? RC().parseRolltainerQr(cid) : { ok: false };
        const stRow = S.containerStatusMap.get(cid);
        rec = {
          container_id: cid,
          primary_brand: (stRow && stRow.brand) || (p.ok ? p.brand : '') || '',
          status: stRow ? String(stRow.status || 'OPEN').toUpperCase() : 'OPEN',
          opened_at: stRow ? stRow.opened_at : r.scanned_at,
          closed_at: stRow ? stRow.closed_at : null,
          count: 0,
          cs_cnt: 0,
          brands: new Set(),
          workers: new Set(),
          first_at: r.scanned_at,
          last_at: r.scanned_at,
          items: []
        };
        map.set(cid, rec);
      }
      rec.count++;
      if (r.is_cs_check) rec.cs_cnt++;
      if (r.brand) {
        rec.brands.add(r.brand);
        if (!rec.primary_brand && ['HM', 'COS', 'ARK', 'AOS'].includes(r.brand)) rec.primary_brand = r.brand;
      }
      if (r.worker_name || r.worker_id) rec.workers.add(r.worker_name || r.worker_id);
      if (r.scanned_at && (!rec.first_at || r.scanned_at < rec.first_at)) rec.first_at = r.scanned_at;
      if (r.scanned_at && (!rec.last_at || r.scanned_at > rec.last_at)) rec.last_at = r.scanned_at;
      rec.items.push(r);
    });

    return Array.from(map.values()).sort((a, b) => {
      if (a.container_id === '(미지정)') return 1;
      if (b.container_id === '(미지정)') return -1;
      // 적재 중(OPEN)을 앞으로, 마감(CLOSED)을 뒤로 정렬
      const sa = a.status === 'CLOSED' ? 1 : 0;
      const sb = b.status === 'CLOSED' ? 1 : 0;
      if (sa !== sb) return sa - sb;
      return a.container_id.localeCompare(b.container_id);
    });
  }

  function openContainerStatusModal() {
    ensureContainerStatusModal();
    S.selectedContainerId = '';
    renderContainerStatusBody();
    window.openModal('modal-ret-containers');
  }

  function selectContainerDetail(cid) {
    S.selectedContainerId = cid;
    renderContainerStatusBody();
  }

  function renderContainerStatusBody() {
    const bd = document.getElementById('ret-cs-mon-bd');
    const titleEl = document.getElementById('ret-cs-mon-title');
    if (!bd) return;
    const list = buildContainerSummaryList();
    const realList = list.filter((x) => x.container_id !== '(미지정)');
    const openCnt = realList.filter((x) => x.status !== 'CLOSED').length;
    const closedCnt = realList.filter((x) => x.status === 'CLOSED').length;
    if (titleEl) titleEl.textContent = `롤테이너 현황 (${S.scanDate} · 총 ${realList.length}대 / 적재 중 ${openCnt} · 마감 ${closedCnt})`;

    if (!list.length) {
      bd.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text-muted);">해당 일자에 입고 기록이 없습니다.</div>';
      return;
    }

    const selRec = list.find((x) => x.container_id === S.selectedContainerId) || list[0];
    S.selectedContainerId = selRec ? selRec.container_id : '';

    const summaryRowsHtml = list.map((rec) => {
      const act = rec.container_id === S.selectedContainerId ? 'background:#EFF6FF;' : '';
      const brandBadges = Array.from(rec.brands).map((b) => brandChipHtml(b)).join(' ');
      const stChip = rec.container_id === '(미지정)'
        ? '<span class="ret-chip" style="background:#F1F5F9;color:#64748B;">-</span>'
        : (rec.status === 'CLOSED'
            ? '<span class="ret-chip" style="background:#E2E8F0;color:#475569;">마감</span>'
            : '<span class="ret-chip ret-chip-ok">적재 중</span>');
      const timeTxt = rec.status === 'CLOSED' && rec.closed_at
        ? `${RC().formatHMS(rec.first_at)} ~ ${RC().formatHMS(rec.closed_at)}`
        : `${RC().formatHMS(rec.first_at)} ~ ${RC().formatHMS(rec.last_at)}`;
      return `<tr style="cursor:pointer;${act}" onclick="window._retIn.selectContainerDetail('${esc(rec.container_id)}')">
        <td>${stChip}</td>
        <td><strong style="font-family:Consolas,monospace;color:#0369A1;">${esc(rec.container_id)}</strong></td>
        <td>${brandBadges || '-'}</td>
        <td style="text-align:right;"><strong>${rec.count.toLocaleString()}건</strong></td>
        <td style="text-align:center;">${rec.cs_cnt > 0 ? `<span class="ret-chip ret-chip-cs">${rec.cs_cnt}</span>` : '-'}</td>
        <td style="font-size:11.5px;color:var(--text-sub);">${esc(Array.from(rec.workers).join(', '))}</td>
        <td style="font-size:11.5px;color:var(--text-muted);">${timeTxt}</td>
      </tr>`;
    }).join('');

    const detailRowsHtml = (selRec ? selRec.items : []).map((r, i) => `
      <tr>
        <td style="text-align:center;color:var(--text-muted);">${i + 1}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;">${esc(r.tracking_no)}${Number(r.parcel_seq) > 1 ? ` (${r.parcel_seq}차)` : ''}</td>
        <td>${brandChipHtml(r.brand)}</td>
        <td>${r.is_cs_check ? '<span class="ret-chip ret-chip-cs">CS</span>' : '-'}</td>
        <td style="font-size:11.5px;">${esc(r.worker_name || r.worker_id)}</td>
        <td style="font-size:11.5px;color:var(--text-sub);">${RC().formatHMS(r.scanned_at)}</td>
      </tr>
    `).join('') || '<tr><td colspan="6" class="empty-row">적재된 송장이 없습니다.</td></tr>';

    bd.innerHTML = `
      <div style="display:grid;grid-template-columns:1.25fr 1fr;gap:12px;align-items:start;">
        <div class="table-card">
          <div style="padding:8px 10px;border-bottom:1px solid var(--border-light);font-weight:800;font-size:12.5px;color:var(--ms-navy);">
            1. 롤테이너 목록 (클릭하여 적재 송장 확인)
          </div>
          <div class="table-scroll" style="max-height:56vh;">
            <table>
              <thead><tr><th>상태</th><th>롤테이너 ID</th><th>브랜드</th><th style="text-align:right;">수량</th><th>CS</th><th>작업자</th><th>적재 시간</th></tr></thead>
              <tbody>${summaryRowsHtml}</tbody>
            </table>
          </div>
        </div>

        <div class="table-card">
          <div style="padding:8px 10px;border-bottom:1px solid var(--border-light);font-weight:800;font-size:12.5px;color:var(--ms-navy);">
            2. [${esc(selRec ? selRec.container_id : '-')}] 적재 송장 (${selRec ? selRec.count : 0}건)
          </div>
          <div class="table-scroll" style="max-height:56vh;">
            <table>
              <thead><tr><th style="width:40px;">#</th><th>송장번호</th><th>브랜드</th><th>CS</th><th>작업자</th><th>시각</th></tr></thead>
              <tbody>${detailRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function exportContainerExcel() {
    if (!window.MWMS_TABLE) return;
    const list = buildContainerSummaryList();
    if (!list.length) { toast('다운로드할 롤테이너 데이터가 없습니다.', 'err'); return; }
    const sh1 = list.map((r) => [
      S.scanDate, r.container_id,
      r.container_id === '(미지정)' ? '-' : (r.status === 'CLOSED' ? '마감' : '적재 중'),
      Array.from(r.brands).join(', '), r.count, r.cs_cnt,
      Array.from(r.workers).join(', '), RC().formatHMS(r.first_at),
      r.status === 'CLOSED' && r.closed_at ? RC().formatHMS(r.closed_at) : RC().formatHMS(r.last_at)
    ]);
    const sh2 = S.todayLogs.map((r) => [
      S.scanDate, r.container_id || '(미지정)', String(r.tracking_no || ''), Number(r.parcel_seq) || 1,
      String(r.brand || ''), r.is_cs_check ? 'Y' : '', String(r.worker_name || r.worker_id || ''), RC().formatDT(r.scanned_at)
    ]);
    const fname = `Return_롤테이너현황_${S.scanDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_롤테이너_요약',
        headers: ['입고일자', '롤테이너ID', '상태', '브랜드', '적재수량', 'CS건수', '작업자', '시작시각', '종료/마감시각'],
        rows: sh1, textCols: [0, 1], colWidths: [13, 24, 9, 14, 10, 8, 18, 11, 13]
      },
      {
        name: '2_롤테이너별_송장상세',
        headers: ['입고일자', '롤테이너ID', '송장번호', '차수', '브랜드', 'CS', '작업자', '스캔일시'],
        rows: sh2, textCols: [0, 1, 2, 7], colWidths: [13, 24, 16, 7, 9, 6, 12, 20]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  // ================= 모달 2-C: 전체 일자 송장 검색 (입고 이력 · 롤테이너 · CS Check · 한진 리스트 통합 조회) =================
  function ensureGlobalSearchModal() {
    if (document.getElementById('modal-ret-search')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-search';
    div.innerHTML = `
      <div class="modal" style="max-width:1160px;width:96vw;">
        <div class="modal-hd">
          <span>전체 일자 송장 검색 (${esc(S.storerkey)})</span>
          <button class="modal-close" onclick="closeModal('modal-ret-search')">&times;</button>
        </div>
        <div class="modal-bd" style="max-height:82vh;">
          <form onsubmit="window._retIn.runGlobalTrackingSearch(event)" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
            <input type="text" id="ret-gsearch-inp" class="form-control" style="flex:1;min-width:240px;height:34px;font-family:Consolas,monospace;font-size:13px;" placeholder="송장번호 · 주문번호 · 롤테이너 ID 입력 (전체 또는 일부, 예: 끝 4자리)" autocomplete="off">
            <button type="submit" id="ret-gsearch-btn" class="btn btn-primary" style="height:34px;padding:0 18px;">전체 일자 검색</button>
          </form>
          <div id="ret-gsearch-extra" style="margin-bottom:8px;"></div>
          <div id="ret-gsearch-result">
            <div style="padding:36px 20px;text-align:center;color:var(--text-muted);background:#F8FAFC;border:1px dashed var(--border);border-radius:6px;">
              송장번호, 주문번호 또는 롤테이너 ID를 입력하고 Enter를 누르면 전체 입고 일자에서 조회합니다.
            </div>
          </div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ret-search')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openGlobalSearchModal(prefill) {
    ensureGlobalSearchModal();
    window.openModal('modal-ret-search');
    const inp = document.getElementById('ret-gsearch-inp');
    if (inp) {
      if (typeof prefill === 'string' && prefill.trim()) {
        inp.value = prefill.trim();
        runGlobalTrackingSearch();
      } else {
        setTimeout(() => { inp.focus(); inp.select(); }, 80);
      }
    }
  }

  async function runGlobalTrackingSearch(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const inp = document.getElementById('ret-gsearch-inp');
    const raw = (inp ? inp.value : '').trim();
    const resBox = document.getElementById('ret-gsearch-result');
    const extraBox = document.getElementById('ret-gsearch-extra');
    const btn = document.getElementById('ret-gsearch-btn');

    if (!raw || raw.length < 3) {
      toast('검색어를 3글자 이상 입력해 주세요.', 'err');
      if (inp) inp.focus();
      return;
    }

    // PostgREST or=(...) 필터 구문 깨짐 방지
    const cleanQ = raw.replace(/[(),*\\'"]/g, '').trim();
    if (!cleanQ) {
      toast('유효한 검색어를 입력해 주세요.', 'err');
      return;
    }

    const sk = encodeURIComponent(S.storerkey);
    const pat = encodeURIComponent(`*${cleanQ}*`);
    const numQ = cleanQ.replace(/[\s\-_]+/g, '');
    const numPat = encodeURIComponent(`*${numQ}*`);

    if (btn) { btn.disabled = true; btn.textContent = '조회 중...'; }
    if (extraBox) extraBox.innerHTML = '';
    if (resBox) resBox.innerHTML = '<div style="padding:28px;text-align:center;color:var(--text-muted);">전체 일자 이력을 조회 중입니다...</div>';

    try {
      const [logs, csRows, hjRows] = await Promise.all([
        window.sceFetch(
          `return_inbound_logs?storerkey=eq.${sk}&or=(tracking_no.ilike.${numPat},cs_order_no.ilike.${pat},container_id.ilike.${pat})&order=scanned_at.desc&limit=300`
        ).catch(() => []),
        window.sceFetch(
          `return_cs_holds?storerkey=eq.${sk}&or=(tracking_no.ilike.${numPat},order_no.ilike.${pat})&order=created_at.desc&limit=50`
        ).catch(() => []),
        window.sceFetch(
          `return_hanjin_manifest?storerkey=eq.${sk}&or=(tracking_no.ilike.${numPat},outbound_no.ilike.${pat})&order=upload_date.desc&limit=50`
        ).catch(() => [])
      ]);

      const logList = Array.isArray(logs) ? logs : [];
      const csList = Array.isArray(csRows) ? csRows : [];
      const hjList = Array.isArray(hjRows) ? hjRows : [];

      // 검색 결과에 포함된 롤테이너 상태(적재 중/마감) 일괄 조회
      const cids = Array.from(new Set(logList.map((r) => String(r.container_id || '').trim()).filter(Boolean)));
      const contMap = new Map();
      if (cids.length > 0) {
        const inList = cids.slice(0, 80).map((c) => encodeURIComponent(c)).join(',');
        const cRows = await window.sceFetch(
          `return_containers?storerkey=eq.${sk}&container_id=in.(${inList})`
        ).catch(() => []);
        (Array.isArray(cRows) ? cRows : []).forEach((c) => {
          contMap.set(String(c.container_id || '').toUpperCase(), c);
        });
      }

      // 미입고 한진 리스트 또는 대기 중 CS Check 참고 배너 표시
      if (extraBox) {
        const scannedSet = new Set(logList.map((r) => RC().normalizeTracking(r.tracking_no)));
        const unarrivedCs = csList.filter((c) => !scannedSet.has(RC().normalizeTracking(c.tracking_no)));
        const unarrivedHj = hjList.filter((h) => !scannedSet.has(RC().normalizeTracking(h.tracking_no)));
        let notes = [];
        if (unarrivedCs.length > 0) {
          notes.push(`<div style="padding:7px 10px;border-radius:5px;background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;font-size:12px;font-weight:700;">
            CS Check 등록됨 (아직 미입고) ${unarrivedCs.length}건 — ${unarrivedCs.slice(0, 3).map((c) => `${esc(c.tracking_no)}${c.order_no ? ` / ${esc(c.order_no)}` : ''}${c.memo ? ` (${esc(c.memo)})` : ''}`).join(', ')}
          </div>`);
        }
        if (unarrivedHj.length > 0) {
          notes.push(`<div style="padding:7px 10px;border-radius:5px;background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;font-size:12px;font-weight:700;">
            한진 반품 리스트 존재 (아직 미입고) ${unarrivedHj.length}건 — ${unarrivedHj.slice(0, 3).map((h) => `${esc(h.tracking_no)} [${esc(h.brand)}] (업로드 ${esc(h.upload_date)})`).join(', ')}
          </div>`);
        }
        extraBox.innerHTML = notes.join('<div style="height:5px;"></div>');
      }

      if (!logList.length) {
        resBox.innerHTML = `<div style="padding:32px;text-align:center;color:var(--text-sub);background:#F8FAFC;border:1px solid var(--border);border-radius:6px;">
          <strong>"${esc(raw)}"</strong>에 해당하는 입고 스캔 이력이 전체 일자에서 발견되지 않았습니다.
        </div>`;
        return;
      }

      const tableRows = logList.map((row) => {
        const cid = String(row.container_id || '').trim().toUpperCase();
        const cInfo = cid ? contMap.get(cid) : null;
        const cStatus = cInfo ? String(cInfo.status || 'OPEN').toUpperCase() : '';
        return Object.assign({}, row, {
          _rdtTxt: isRdtDoneStatus(row.rdt_status) ? '완료' : '지연',
          _contStatus: cStatus
        });
      });

      if (window.MWMS_TABLE) {
        window.MWMS_TABLE.render('ret-gsearch-result', {
          tableId: 'ret_global_search_tbl',
          maxHeight: '56vh',
          emptyText: '검색 결과가 없습니다.',
          toolbarLeftHtml: `<strong style="color:var(--ms-navy);">검색 결과: "${esc(raw)}" (${logList.length.toLocaleString()}건${logList.length >= 300 ? ' · 최대 300건 표시' : ''})</strong>`,
          rows: tableRows,
          columns: [
            { key: 'scan_date', label: '입고일자', width: 96, renderHtml: (r) => `<strong style="color:var(--ms-navy);">${esc(r.scan_date)}</strong>` },
            { key: 'scanned_at', label: '스캔 시각', width: 84, getValue: (r) => RC().formatHMS(r.scanned_at), renderHtml: (r) => `<span style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${RC().formatHMS(r.scanned_at)}</span>` },
            {
              key: 'tracking_no', label: '송장번호', width: 158,
              renderHtml: (r) => {
                const seqBadge = Number(r.parcel_seq) > 1
                  ? ` <span class="ret-chip ret-chip-blue" style="font-size:10px;padding:1px 5px;">${Number(r.parcel_seq)}차</span>`
                  : '';
                return `<strong style="font-family:Consolas,monospace;">${esc(r.tracking_no)}</strong>${seqBadge}`;
              }
            },
            { key: 'brand', label: '브랜드', width: 76, renderHtml: (r) => brandChipHtml(r.brand) },
            {
              key: 'container_id', label: '롤테이너', width: 175,
              getValue: (r) => r.container_id || '-',
              renderHtml: (r) => {
                if (!r.container_id) return '<span style="color:var(--text-muted);">-</span>';
                const stTag = r._contStatus === 'CLOSED'
                  ? ' <span class="ret-chip" style="background:#E2E8F0;color:#475569;font-size:10px;padding:1px 5px;">마감</span>'
                  : (r._contStatus === 'OPEN'
                      ? ' <span class="ret-chip ret-chip-ok" style="font-size:10px;padding:1px 5px;">적재 중</span>'
                      : '');
                return `<span class="ret-container-chip">${esc(r.container_id)}</span>${stTag}`;
              }
            },
            { key: 'carrier', label: '택배사', width: 64, getValue: (r) => r.carrier || '-' },
            {
              key: 'is_cs_check', label: 'CS Check', width: 86,
              getValue: (r) => r.is_cs_check ? 'CS Check' : '',
              renderHtml: (r) => r.is_cs_check ? '<span class="ret-chip ret-chip-cs">CS Check</span>' : '-'
            },
            { key: 'cs_order_no', label: '주문번호', width: 120, getValue: (r) => r.cs_order_no || '-' },
            { key: 'cs_memo', label: 'CS 전달내용', width: 170, getValue: (r) => r.cs_memo || '-', renderHtml: (r) => `<span style="font-size:11.5px;color:${r.is_cs_check ? '#B91C1C' : 'var(--text-muted)'};font-weight:${r.is_cs_check ? '700' : '400'};">${esc(r.cs_memo || '-')}</span>` },
            { key: 'worker_name', label: '작업자', width: 92, getValue: (r) => r.worker_name || r.worker_id },
            { key: '_rdtTxt', label: 'RDT 상태', width: 76, renderHtml: (r) => rdtStatusChipHtml(r.rdt_status, r.rdt_message) }
          ]
        });
      }
    } catch (err) {
      resBox.innerHTML = `<div style="padding:24px;text-align:center;color:var(--danger);">검색 실패: ${esc(err.message)}</div>`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '전체 일자 검색'; }
    }
  }

  // ================= 모달 2-D: 롤테이너 A4 QR 출력 (설정 외부 전용 모달) =================
  function ensureQrPrintModal() {
    if (document.getElementById('modal-ret-qr-print')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-qr-print';
    div.innerHTML = `
      <div class="modal" style="max-width:740px;width:95vw;">
        <div class="modal-hd">
          <span>롤테이너 QR 출력 (A4)</span>
          <button class="modal-close" onclick="closeModal('modal-ret-qr-print')">&times;</button>
        </div>
        <div class="modal-bd" id="ret-qr-print-bd" style="max-height:80vh;"></div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ret-qr-print')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openQrPrintModal() {
    ensureQrPrintModal();
    renderQrPrintModalBody();
    window.openModal('modal-ret-qr-print');
  }

  function renderQrPrintModalBody() {
    const bd = document.getElementById('ret-qr-print-bd');
    if (!bd) return;
    const c = RC().normalizeContainerConfig(S.containerCfg);
    const dc = c.default_counts;
    const today = RC().todayYMD();
    const seqMap = getQrNextSeqMap(today);
    const brands = [
      { id: 'HM',  label: 'HM',  color: '#DC2626' },
      { id: 'COS', label: 'COS', color: '#0F172A' },
      { id: 'ARK', label: 'ARK', color: '#15803D' },
      { id: 'AOS', label: 'AOS', color: '#7C3AED' }
    ];

    bd.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <div style="font-size:12px;color:var(--text-sub);">
          출력할 브랜드만 선택해 인쇄하며, 추가 필요 시 직전 번호 다음부터 자동 이어찍기됩니다.
        </div>
        <button type="button" class="btn btn-outline btn-sm" onclick="window._retIn.resetQrNextSeqForDate()">시작 번호 1로 초기화</button>
      </div>

      <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:12px;">
        <div>
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">출력 일자</label>
          <input type="date" id="ret-qr-date" class="form-control" value="${esc(today)}" onchange="window._retIn.onQrPrintDateChange(this.value)" style="height:32px;width:140px;">
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">A4 용지 배치</label>
          <select id="ret-qr-perpage" class="form-control" style="height:32px;width:185px;">
            <option value="2" ${Number(c.per_page) !== 1 ? 'selected' : ''}>A4 2분할 (1장 2개)</option>
            <option value="1" ${Number(c.per_page) === 1 ? 'selected' : ''}>A4 1장 1개 (초대형)</option>
          </select>
        </div>
        <button class="btn btn-navy" onclick="window._retIn.printRolltainerA4Qr()">선택 브랜드 A4 QR 출력</button>
      </div>

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:12px;">
        ${brands.map((b) => `
          <div style="border:1.5px solid ${b.color};border-radius:6px;padding:8px;background:#fff;">
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:900;color:${b.color};cursor:pointer;margin-bottom:6px;">
              <input type="checkbox" id="ret-qr-chk-${b.id}" ${Number(dc[b.id]) > 0 ? 'checked' : ''} style="width:15px;height:15px;">
              <span>${b.label}</span>
            </label>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text-sub);margin-bottom:2px;">시작번호</div>
                <input type="number" id="ret-qr-start-${b.id}" class="form-control" min="1" max="999" value="${seqMap[b.id] || 1}" style="height:28px;font-size:12px;padding:0 6px;">
              </div>
              <div>
                <div style="font-size:10px;font-weight:700;color:var(--text-sub);margin-bottom:2px;">개수</div>
                <input type="number" id="ret-qr-cnt-${b.id}" class="form-control" min="0" max="200" value="${Number(dc[b.id])}" style="height:28px;font-size:12px;padding:0 6px;">
              </div>
            </div>
          </div>
        `).join('')}
      </div>

      <div style="border:1.5px dashed #94A3B8;border-radius:6px;padding:10px 16px;background:#F8FAFC;display:flex;align-items:center;justify-content:space-between;gap:14px;">
        <div style="display:flex;align-items:center;gap:14px;">
          <span style="display:inline-block;background:#000;color:#fff;font-size:20px;font-weight:900;padding:6px 14px;border-radius:4px;letter-spacing:1px;">HM</span>
          <div>
            <div style="font-size:14px;font-weight:800;color:#334155;">${esc(today)}</div>
            <div style="font-size:30px;font-weight:900;color:#000;line-height:1.0;">001</div>
          </div>
        </div>
        <div style="text-align:center;">
          <div style="width:54px;height:54px;border:2px solid #0F172A;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;color:#0F172A;background:#fff;">QR</div>
          <div style="font-size:10px;color:#64748B;font-family:Consolas,monospace;margin-top:2px;">RT-HM-${esc(today)}-001</div>
        </div>
      </div>
    `;
  }

  // ================= 모달 3: 설정 (대역대·계약번호 / 브랜드 퀵 바코드 75x50·65x30 / 시스템) =================
  function ensureSettingsModal() {
    if (document.getElementById('modal-ret-settings')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-settings';
    div.innerHTML = `
      <div class="modal" style="max-width:780px;width:95vw;">
        <div class="modal-hd">
          <span>입고 Scan 설정</span>
          <button class="modal-close" onclick="closeModal('modal-ret-settings')">&times;</button>
        </div>
        <div class="modal-bd" style="max-height:78vh;">
          <div style="display:flex;gap:6px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px;flex-wrap:wrap;">
            <button id="ret-st-RULES" class="btn btn-navy btn-sm" onclick="window._retIn.switchSettingsTab('RULES')">대역대 · 계약번호</button>
            <button id="ret-st-CS_CFG" class="btn btn-outline btn-sm" onclick="window._retIn.switchSettingsTab('CS_CFG')">CS Check</button>
            <button id="ret-st-CONTAINER" class="btn btn-outline btn-sm" onclick="window._retIn.switchSettingsTab('CONTAINER')">롤테이너 QR</button>
            <button id="ret-st-BARCODE" class="btn btn-outline btn-sm" onclick="window._retIn.switchSettingsTab('BARCODE')">브랜드 바코드 출력</button>
            <button id="ret-st-LEGACY" class="btn btn-outline btn-sm" onclick="window._retIn.switchSettingsTab('LEGACY')">기존 엑셀 이관</button>
            <button id="ret-st-SYS" class="btn btn-outline btn-sm" onclick="window._retIn.switchSettingsTab('SYS')">RDT 접속 · 용량 관리</button>
          </div>
          <div id="ret-settings-body"></div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ret-settings')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  async function openSettings(tab) {
    if (!canManage()) return;
    ensureSettingsModal();
    await loadMasters();
    window.openModal('modal-ret-settings');
    switchSettingsTab(tab || 'RULES');
  }

  function switchSettingsTab(tab) {
    S.settingsTab = tab;
    S.editingCsPresetIdx = -1;
    ['RULES', 'CS_CFG', 'CONTAINER', 'BARCODE', 'LEGACY', 'SYS'].forEach((t) => {
      const b = document.getElementById('ret-st-' + t);
      if (b) b.className = 'btn btn-sm ' + (t === tab ? 'btn-navy' : 'btn-outline');
    });
    if (tab === 'RULES') renderSettingsRules();
    else if (tab === 'CS_CFG') renderSettingsCsCfg();
    else if (tab === 'CONTAINER') renderSettingsContainer();
    else if (tab === 'BARCODE') renderSettingsBarcode();
    else if (tab === 'LEGACY') renderSettingsLegacy();
    else renderSettingsSys();
  }

  async function saveCsRemarkPresetsToDb(nextList) {
    const clean = (Array.isArray(nextList) ? nextList : [])
      .map((x) => String(x == null ? '' : x).trim())
      .filter(Boolean);
    const u = getUser();
    await window.sceFetch('oso_ui_configs', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        config_key: 'RETURN_CS_REMARK_PRESETS',
        config_value: clean,
        updated_by: u.login_id || '',
        updated_at: new Date().toISOString()
      })
    });
    S.csRemarkPresets = clean;
  }

  function renderSettingsCsCfg() {
    const body = document.getElementById('ret-settings-body');
    if (!body) return;

    const list = S.csRemarkPresets || [];
    const rowsHtml = list.length
      ? list.map((txt, idx) => {
          if (S.editingCsPresetIdx === idx) {
            return `<tr>
              <td style="text-align:center;color:var(--text-muted);">${idx + 1}</td>
              <td>
                <input type="text" id="ret-csp-edit-inp" class="form-control" style="height:28px;font-size:12px;" value="${esc(txt)}" onkeydown="if(event.key==='Enter'){event.preventDefault();window._retIn.saveCsPresetEdit(${idx});}">
              </td>
              <td>
                <div style="display:flex;gap:4px;">
                  <button type="button" class="btn btn-primary btn-sm" onclick="window._retIn.saveCsPresetEdit(${idx})">저장</button>
                  <button type="button" class="btn btn-outline btn-sm" onclick="window._retIn.cancelCsPresetEdit()">취소</button>
                </div>
              </td>
            </tr>`;
          }
          return `<tr>
            <td style="text-align:center;color:var(--text-muted);">${idx + 1}</td>
            <td><span class="ret-qchip" style="cursor:default;pointer-events:none;">+ ${esc(txt)}</span></td>
            <td>
              <div style="display:flex;gap:4px;">
                <button type="button" class="btn btn-outline btn-sm" onclick="window._retIn.startCsPresetEdit(${idx})">수정</button>
                <button type="button" class="btn btn-danger-outline btn-sm" onclick="window._retIn.deleteCsPreset(${idx})">삭제</button>
              </div>
            </td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="3" class="empty-row">등록된 퀵 칩이 없습니다. 위 입력창에서 자주 쓰는 Remark 문구를 추가해 보세요.</td></tr>';

    body.innerHTML = `
      <div style="margin-bottom:16px;">
        <div style="font-size:13px;font-weight:900;color:var(--ms-navy);margin-bottom:6px;">1. 자주 쓰는 Remark 퀵 칩 관리</div>
        <div style="font-size:11.5px;color:var(--text-sub);margin-bottom:8px;">
          CS Check 등록 및 수정 팝업의 Remark 상단에 버튼으로 표시됩니다.
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <input type="text" id="ret-csp-new" class="form-control" style="height:32px;flex:1;" placeholder="추가할 Remark 문구 입력 (예: 별도 보관, 사진 촬영, 불량 확인)" onkeydown="if(event.key==='Enter'){event.preventDefault();window._retIn.addCsPreset();}">
          <button type="button" class="btn btn-primary" onclick="window._retIn.addCsPreset()">추가</button>
        </div>
        <div class="table-card">
          <div class="table-scroll" style="max-height:210px;">
            <table>
              <thead><tr><th style="width:46px;text-align:center;">#</th><th>Remark 퀵 칩 문구</th><th style="width:122px;">관리</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>

      <hr style="margin:16px 0;border:none;border-top:1px solid var(--border-light);">

      <div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <div style="font-size:13px;font-weight:900;color:var(--ms-navy);">2. CS Check 일괄 등록 · Scan check 엑셀 업로드</div>
            <div style="font-size:11.5px;color:var(--text-sub);margin-top:2px;">여러 건을 한 번에 등록하거나 기존 Scan check 시트를 올릴 때 사용합니다.</div>
          </div>
          <div>
            <input type="file" id="ret-cs-file" accept=".xlsx,.xls,.csv" style="display:none;" onchange="window._retIn.onCsFileSelected(event)">
            <button type="button" class="btn btn-navy btn-sm" onclick="document.getElementById('ret-cs-file').click()">Scan check 엑셀 업로드</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 120px;gap:8px;align-items:stretch;">
          <textarea id="ret-cs-paste" class="form-control" style="height:82px;padding:8px 10px;font-family:Consolas,monospace;font-size:12px;line-height:1.45;resize:vertical;" placeholder="간편 입력: 송장번호 [탭] 전달내용 (또는 송장번호 [탭] 주문번호 [탭] 전달내용)&#10;또는 엑셀 Scan check 행을 그대로 복사·붙여넣기 가능"></textarea>
          <button type="button" class="btn btn-primary" style="height:auto;font-size:13px;" onclick="window._retIn.submitCsBulk()">일괄 등록</button>
        </div>
      </div>
    `;

    if (S.editingCsPresetIdx >= 0) {
      setTimeout(() => {
        const inp = document.getElementById('ret-csp-edit-inp');
        if (inp) { inp.focus(); inp.select(); }
      }, 40);
    }
  }

  async function addCsPreset() {
    const inp = document.getElementById('ret-csp-new');
    const val = (inp ? inp.value : '').trim();
    if (!val) { toast('추가할 문구를 입력해 주세요.', 'err'); return; }
    if (S.csRemarkPresets.includes(val)) {
      toast('이미 등록된 문구입니다.', 'err');
      return;
    }
    try {
      await saveCsRemarkPresetsToDb(S.csRemarkPresets.concat([val]));
      renderSettingsCsCfg();
      toast('Remark 퀵 칩이 추가되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  function startCsPresetEdit(idx) {
    S.editingCsPresetIdx = idx;
    renderSettingsCsCfg();
  }

  function cancelCsPresetEdit() {
    S.editingCsPresetIdx = -1;
    renderSettingsCsCfg();
  }

  async function saveCsPresetEdit(idx) {
    const inp = document.getElementById('ret-csp-edit-inp');
    const val = (inp ? inp.value : '').trim();
    if (!val) { toast('문구를 입력해 주세요.', 'err'); return; }
    const dup = S.csRemarkPresets.some((x, i) => i !== idx && x === val);
    if (dup) { toast('이미 동일한 문구가 있습니다.', 'err'); return; }
    const next = S.csRemarkPresets.slice();
    next[idx] = val;
    try {
      await saveCsRemarkPresetsToDb(next);
      S.editingCsPresetIdx = -1;
      renderSettingsCsCfg();
      toast('수정되었습니다.');
    } catch (err) {
      toast('수정 실패: ' + err.message, 'err');
    }
  }

  async function deleteCsPreset(idx) {
    const target = S.csRemarkPresets[idx];
    if (target === undefined) return;
    if (!confirm(`[${target}] 퀵 칩을 삭제하시겠습니까?`)) return;
    const next = S.csRemarkPresets.filter((_, i) => i !== idx);
    try {
      await saveCsRemarkPresetsToDb(next);
      S.editingCsPresetIdx = -1;
      renderSettingsCsCfg();
      toast('삭제되었습니다.');
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  }

  function renderSettingsRules() {
    const body = document.getElementById('ret-settings-body');
    const rowsHtml = S.brandRules.map((r) => `
      <tr>
        <td>${r.rule_type === 'RANGE' ? '대역대' : '계약번호'}</td>
        <td>${esc(r.carrier)}</td>
        <td>${brandChipHtml(r.brand)}</td>
        <td style="font-family:Consolas,monospace;font-size:12px;">
          ${r.rule_type === 'RANGE' ? `${esc(r.range_start)} ~ ${esc(r.range_end)}` : esc(r.contract_no || '-')}
        </td>
        <td style="font-size:11.5px;color:var(--text-sub);">${esc(r.note || '-')}</td>
        <td style="text-align:center;"><input type="checkbox" ${r.is_active ? 'checked' : ''} onchange="window._retIn.toggleRuleActive(${r.id}, this.checked)"></td>
        <td><button class="btn btn-danger-outline btn-sm" onclick="window._retIn.deleteRule(${r.id})">삭제</button></td>
      </tr>
    `).join('') || '<tr><td colspan="7" class="empty-row">등록된 규칙이 없습니다.</td></tr>';

    body.innerHTML = `
      <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;background:#F8FAFC;padding:10px;border:1px solid var(--border);border-radius:5px;">
        <div>
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">유형</label>
          <select id="ret-rl-type" class="form-control" style="height:32px;width:96px;" onchange="window._retIn.onRuleTypeChange()">
            <option value="RANGE">대역대</option>
            <option value="CONTRACT">계약번호</option>
          </select>
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">택배사</label>
          <input type="text" id="ret-rl-carrier" class="form-control" style="height:32px;width:82px;" value="롯데">
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">브랜드</label>
          <select id="ret-rl-brand" class="form-control" style="height:32px;width:84px;">
            <option value="HM">HM</option><option value="COS">COS</option><option value="ARK">ARK</option><option value="AOS">AOS</option>
          </select>
        </div>
        <div id="ret-rl-range-wrap" style="display:flex;gap:6px;">
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">시작 번호</label>
            <input type="text" id="ret-rl-start" class="form-control" style="height:32px;width:130px;font-family:Consolas,monospace;" placeholder="410000543024">
          </div>
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">종료 번호</label>
            <input type="text" id="ret-rl-end" class="form-control" style="height:32px;width:130px;font-family:Consolas,monospace;" placeholder="410009543016">
          </div>
        </div>
        <div id="ret-rl-contract-wrap" style="display:none;">
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">계약번호</label>
          <input type="text" id="ret-rl-contract" class="form-control" style="height:32px;width:130px;font-family:Consolas,monospace;" placeholder="6479331">
        </div>
        <div style="flex:1;min-width:110px;">
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">비고</label>
          <input type="text" id="ret-rl-note" class="form-control" style="height:32px;" placeholder="비고">
        </div>
        <button class="btn btn-primary" onclick="window._retIn.addRule()">추가</button>
      </div>

      <div class="table-card">
        <div class="table-scroll" style="max-height:330px;">
          <table>
            <thead><tr><th>유형</th><th>택배사</th><th>브랜드</th><th>범위 / 계약번호</th><th>비고</th><th style="width:54px;">사용</th><th style="width:72px;">관리</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  const QR_SEQ_MEM_KEY = 'DC11_RET_QR_NEXT_SEQ_V1';

  function getQrNextSeqMap(dateStr) {
    try {
      const raw = localStorage.getItem(QR_SEQ_MEM_KEY);
      if (!raw) return { HM: 1, COS: 1, ARK: 1, AOS: 1 };
      const all = JSON.parse(raw);
      const day = all && all[dateStr];
      if (!day) return { HM: 1, COS: 1, ARK: 1, AOS: 1 };
      return {
        HM: Math.max(1, parseInt(day.HM, 10) || 1),
        COS: Math.max(1, parseInt(day.COS, 10) || 1),
        ARK: Math.max(1, parseInt(day.ARK, 10) || 1),
        AOS: Math.max(1, parseInt(day.AOS, 10) || 1)
      };
    } catch (e) {
      return { HM: 1, COS: 1, ARK: 1, AOS: 1 };
    }
  }

  function saveQrNextSeqMap(dateStr, dayMap) {
    try {
      const raw = localStorage.getItem(QR_SEQ_MEM_KEY);
      const all = raw ? JSON.parse(raw) : {};
      all[dateStr] = dayMap;
      // 최근 14일 키만 보관
      const keys = Object.keys(all).sort().reverse().slice(0, 14);
      const pruned = {};
      keys.forEach((k) => { pruned[k] = all[k]; });
      localStorage.setItem(QR_SEQ_MEM_KEY, JSON.stringify(pruned));
    } catch (e) {}
  }

  function resetQrNextSeqForDate() {
    const dateStr = (document.getElementById('ret-qr-date')?.value || RC().todayYMD()).trim();
    saveQrNextSeqMap(dateStr, { HM: 1, COS: 1, ARK: 1, AOS: 1 });
    ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
      const el = document.getElementById('ret-qr-start-' + b);
      if (el) el.value = 1;
    });
    toast(`${dateStr} 시작 번호가 모두 1번으로 초기화되었습니다.`);
  }

  function onQrPrintDateChange(dateStr) {
    const seqMap = getQrNextSeqMap(dateStr || RC().todayYMD());
    ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
      const el = document.getElementById('ret-qr-start-' + b);
      if (el) el.value = seqMap[b] || 1;
    });
  }

  function renderSettingsContainer() {
    const body = document.getElementById('ret-settings-body');
    const c = RC().normalizeContainerConfig(S.containerCfg);
    const dc = c.default_counts;
    const brands = [
      { id: 'HM',  label: 'HM',  color: '#DC2626' },
      { id: 'COS', label: 'COS', color: '#0F172A' },
      { id: 'ARK', label: 'ARK', color: '#15803D' },
      { id: 'AOS', label: 'AOS', color: '#7C3AED' }
    ];

    body.innerHTML = `
      <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:6px;padding:14px 16px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <div>
            <div style="font-size:14px;font-weight:900;color:var(--ms-navy);">롤테이너 QR 추적 모드 (브랜드별 슬롯 · 재스캔 마감)</div>
            <div style="font-size:12px;color:var(--text-sub);margin-top:3px;line-height:1.45;">
              활성화하면 <strong>입고 스캔</strong> 화면에 <strong>[롤테이너 QR 출력]</strong> 버튼이 표시되며, PDA에서 브랜드 QR(<code>RT-HM-날짜-001</code>) 지정 및 재스캔 마감이 동작합니다.
            </div>
          </div>
          <label style="display:inline-flex;align-items:center;gap:7px;padding:7px 14px;border-radius:6px;background:${c.enabled ? '#ECFDF5' : '#F1F5F9'};border:1.5px solid ${c.enabled ? '#10B981' : '#CBD5E1'};cursor:pointer;font-size:13px;font-weight:900;color:${c.enabled ? '#047857' : '#475569'};">
            <input type="checkbox" id="ret-cont-enabled" ${c.enabled ? 'checked' : ''} style="width:16px;height:16px;">
            <span>${c.enabled ? '활성화 (ON)' : '비활성화 (OFF)'}</span>
          </label>
        </div>

        <div style="font-size:12px;font-weight:800;color:var(--ms-navy);margin-bottom:6px;">브랜드별 기본 출력 개수 및 A4 배치</div>
        <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">
          ${brands.map((b) => `
            <div>
              <label style="display:block;font-size:11px;font-weight:800;color:${b.color};margin-bottom:3px;">${b.label} 기본</label>
              <input type="number" id="ret-cont-def-${b.id}" class="form-control" min="0" max="200" value="${Number(dc[b.id])}" style="height:32px;width:76px;">
            </div>
          `).join('')}
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">A4 기본 배치</label>
            <select id="ret-cont-def-pp" class="form-control" style="height:32px;width:185px;">
              <option value="2" ${Number(c.per_page) !== 1 ? 'selected' : ''}>A4 2분할 (1장 2개 · 권장)</option>
              <option value="1" ${Number(c.per_page) === 1 ? 'selected' : ''}>A4 1장 1개 (초대형)</option>
            </select>
          </div>
          <button class="btn btn-primary" onclick="window._retIn.saveContainerConfig()">설정 저장</button>
        </div>
      </div>
    `;
  }

  async function saveContainerConfig() {
    const enabled = !!document.getElementById('ret-cont-enabled')?.checked;
    const perPage = parseInt(document.getElementById('ret-cont-def-pp')?.value || '2', 10) === 1 ? 1 : 2;
    const readCnt = (b) => {
      const v = parseInt(document.getElementById('ret-cont-def-' + b)?.value ?? '10', 10);
      return (!isNaN(v) && v >= 0 && v <= 200) ? v : 10;
    };
    const nextCfg = {
      enabled,
      per_page: perPage,
      default_counts: {
        HM: readCnt('HM'),
        COS: readCnt('COS'),
        ARK: readCnt('ARK'),
        AOS: readCnt('AOS')
      }
    };

    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'RETURN_CONTAINER_CFG',
          config_value: nextCfg,
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      S.containerCfg = nextCfg;
      renderSettingsContainer();
      if (S.currentTab === 'SCAN') renderScanTab();
      toast(`롤테이너 QR 모드 [${enabled ? 'ON' : 'OFF'}] 저장 완료`);
    } catch (err) {
      toast('설정 저장 실패: ' + err.message, 'err');
    }
  }

  function printRolltainerA4Qr() {
    const dateStr = (document.getElementById('ret-qr-date')?.value || RC().todayYMD()).trim();
    const perPage = parseInt(document.getElementById('ret-qr-perpage')?.value || '2', 10) === 1 ? 1 : 2;
    const nextSeqMap = getQrNextSeqMap(dateStr);
    const items = [];
    const summaryParts = [];

    ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
      const checked = !!document.getElementById('ret-qr-chk-' + b)?.checked;
      if (!checked) return;
      const startNum = Math.max(1, parseInt(document.getElementById('ret-qr-start-' + b)?.value || '1', 10) || 1);
      const count = Math.max(0, Math.min(200, parseInt(document.getElementById('ret-qr-cnt-' + b)?.value || '0', 10) || 0));
      if (count <= 0) return;
      for (let i = 0; i < count; i++) {
        const seqNo = String(startNum + i).padStart(3, '0');
        items.push({
          brand: b,
          dateStr,
          seqNo,
          code: `RT-${b}-${dateStr}-${seqNo}`
        });
      }
      summaryParts.push(`${b} ${String(startNum).padStart(3, '0')}~${String(startNum + count - 1).padStart(3, '0')}`);
      nextSeqMap[b] = startNum + count;
    });

    if (!items.length) {
      toast('출력할 브랜드와 개수를 1개 이상 선택해 주세요.', 'err');
      return;
    }

    // 이어찍기용 다음 시작 번호 자동 저장 및 입력칸 갱신
    saveQrNextSeqMap(dateStr, nextSeqMap);
    ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
      const el = document.getElementById('ret-qr-start-' + b);
      if (el) el.value = nextSeqMap[b];
    });

    const pages = [];
    for (let i = 0; i < items.length; i += perPage) {
      pages.push(items.slice(i, i + perPage));
    }

    const win = window.open('', '_blank', 'width=940,height=760');
    if (!win) { toast('팝업이 차단되었습니다.', 'err'); return; }

    const isTwoUp = (perPage === 2);
    const pageHtml = pages.map((grp, pIdx) => {
      const cardsHtml = grp.map((it, cIdx) => {
        const idx = pIdx * perPage + cIdx;
        return `
          <div class="rt-card">
            <div class="rt-left">
              <div class="rt-top-row">
                <span class="rt-brand-box">${esc(it.brand)}</span>
                <span class="rt-date">${esc(it.dateStr)}</span>
              </div>
              <div class="rt-seq">${esc(it.seqNo)}</div>
            </div>
            <div class="rt-right">
              <div id="qr-${idx}" class="rt-qr-box"></div>
              <div class="rt-code">${esc(it.code)}</div>
            </div>
          </div>`;
      }).join('');
      return `<div class="a4-page">${cardsHtml}</div>`;
    }).join('');

    win.document.open();
    win.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">
<title>롤테이너 QR 출력 (${dateStr} · ${items.length}개)</title>
<script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js"><\/script>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Malgun Gothic', Arial, sans-serif; background: #E2E8F0; padding: 16px; color: #000; }
  .ctrl { background: #fff; padding: 12px 16px; border-radius: 8px; display: flex; align-items: center; justify-content: space-between; gap: 10px; max-width: 210mm; margin: 0 auto 16px; }
  .btn-pr { background: #00243D; color: #fff; border: none; padding: 10px 22px; font-size: 14px; font-weight: 800; border-radius: 6px; cursor: pointer; }
  .a4-page {
    width: ${isTwoUp ? '210mm' : '297mm'};
    height: ${isTwoUp ? '297mm' : '210mm'};
    background: #fff;
    margin: 0 auto 14px;
    padding: 8mm;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
    gap: 6mm;
    box-shadow: 0 2px 10px rgba(0,0,0,0.12);
  }
  .rt-card {
    height: ${isTwoUp ? 'calc(50% - 3mm)' : '100%'};
    border: 2.5px solid #000;
    border-radius: 4mm;
    padding: ${isTwoUp ? '8mm 10mm' : '14mm 16mm'};
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8mm;
    position: relative;
  }
  ${isTwoUp ? '.rt-card:first-child::after { content: ""; position: absolute; left: -4mm; right: -4mm; bottom: -3.5mm; border-bottom: 1.5px dashed #64748B; }' : ''}
  .rt-left {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
  }
  .rt-top-row {
    display: flex;
    align-items: center;
    gap: ${isTwoUp ? '5mm' : '8mm'};
    margin-bottom: ${isTwoUp ? '4mm' : '8mm'};
    flex-wrap: wrap;
  }
  .rt-brand-box {
    display: inline-block;
    background: #000;
    color: #fff;
    font-size: ${isTwoUp ? '36pt' : '54pt'};
    font-weight: 900;
    line-height: 1;
    padding: ${isTwoUp ? '3mm 7mm' : '5mm 11mm'};
    border-radius: 3mm;
    letter-spacing: 1px;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .rt-date {
    font-size: ${isTwoUp ? '24pt' : '36pt'};
    font-weight: 900;
    color: #111;
    font-variant-numeric: tabular-nums;
  }
  .rt-seq {
    font-size: ${isTwoUp ? '96pt' : '148pt'};
    font-weight: 900;
    color: #000;
    line-height: 0.92;
    letter-spacing: -2px;
    font-variant-numeric: tabular-nums;
  }
  .rt-right {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .rt-qr-box {
    width: ${isTwoUp ? '46mm' : '62mm'};
    height: ${isTwoUp ? '46mm' : '62mm'};
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid #CBD5E1;
    padding: 2mm;
    background: #fff;
  }
  .rt-qr-box svg { width: 100%; height: 100%; display: block; }
  .rt-code {
    margin-top: 2.5mm;
    font-family: Consolas, monospace;
    font-size: ${isTwoUp ? '10.5pt' : '13.5pt'};
    font-weight: 900;
    letter-spacing: 0.2px;
  }
  @media print {
    body { background: #fff; padding: 0; }
    .ctrl { display: none; }
    .a4-page { margin: 0; box-shadow: none; page-break-after: always; }
    .a4-page:last-child { page-break-after: auto; }
    @page { size: ${isTwoUp ? 'A4 portrait' : 'A4 landscape'}; margin: 0; }
  }
</style></head><body>
<div class="ctrl">
  <div style="font-size:12.5px;font-weight:800;">
    ${esc(dateStr)} · ${esc(summaryParts.join(' / '))} (총 ${items.length}개 · A4 ${pages.length}장)
  </div>
  <button class="btn-pr" onclick="window.print()">A4 인쇄하기 (Ctrl + P)</button>
</div>
${pageHtml}
<script>
  window.onload = function() {
    var list = ${JSON.stringify(items)};
    if (typeof qrcode !== 'undefined') {
      list.forEach(function(it, idx) {
        var qr = qrcode(0, 'M');
        qr.addData(it.code);
        qr.make();
        var el = document.getElementById('qr-' + idx);
        if (el) el.innerHTML = qr.createSvgTag({ scalable: true, margin: 0 });
      });
    }
    setTimeout(function() { window.print(); }, 450);
  };
<\/script></body></html>`);
    win.document.close();
  }

  function renderSettingsBarcode() {
    const body = document.getElementById('ret-settings-body');
    const items = [
      { code: 'BRAND_HM',  label: 'HM',  sub: '에이치엠', color: '#DC2626' },
      { code: 'BRAND_COS', label: 'COS', sub: '코스',     color: '#0F172A' },
      { code: 'BRAND_ARK', label: 'ARK', sub: '아르켓',   color: '#15803D' },
      { code: 'BRAND_AOS', label: 'AOS', sub: '앤아더',   color: '#7C3AED' }
    ];

    body.innerHTML = `
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:#F8FAFC;border:1px solid var(--border);border-radius:5px;padding:12px;">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
            <strong style="font-size:12.5px;color:var(--ms-navy);">라벨 규격 선택</strong>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ret-bc-size" value="75x50" ${S.barcodeSize === '75x50' ? 'checked' : ''} onchange="window._retIn.setBarcodeSize('75x50')">
              <span>75 × 50 mm</span>
            </label>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ret-bc-size" value="65x30" ${S.barcodeSize === '65x30' ? 'checked' : ''} onchange="window._retIn.setBarcodeSize('65x30')">
              <span>65 × 30 mm</span>
            </label>
          </div>
          <button class="btn btn-navy" onclick="window._retIn.printQuickBrandBarcodes()">브랜드 라벨 출력 (4장)</button>
        </div>

        <div class="ret-bc-preview-grid">
          ${items.map((it) => `
            <div class="ret-bc-preview-card" style="border-color:${it.color};">
              <div style="font-size:22px;font-weight:900;color:${it.color};">${it.label}</div>
              <div style="font-size:11.5px;font-weight:700;color:var(--text-sub);margin:2px 0 6px;">${it.sub}</div>
              <div style="font-family:Consolas,monospace;font-size:11.5px;font-weight:800;background:#F1F5F9;padding:3px 6px;border-radius:4px;">${it.code}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function printQuickBrandBarcodes() {
    const isSmall = S.barcodeSize === '65x30';
    const w = isSmall ? 65 : 75;
    const h = isSmall ? 30 : 50;
    const titlePx = isSmall ? 18 : 26;
    const subPx = isSmall ? 10 : 12;
    const bcH = isSmall ? 34 : 58;
    const bcW = isSmall ? 1.5 : 1.9;
    const bcFont = isSmall ? 10 : 12;

    const win = window.open('', '_blank', 'width=820,height=620');
    if (!win) { toast('팝업이 차단되었습니다.', 'err'); return; }

    const items = [
      { code: 'BRAND_HM',  label: 'HM',  sub: '에이치엠' },
      { code: 'BRAND_COS', label: 'COS', sub: '코스' },
      { code: 'BRAND_ARK', label: 'ARK', sub: '아르켓' },
      { code: 'BRAND_AOS', label: 'AOS', sub: '앤아더' }
    ];

    win.document.open();
    win.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">
<title>Return 브랜드 바코드 (${w}x${h}mm)</title>
<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.0/dist/JsBarcode.all.min.js"><\/script>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Malgun Gothic', Arial, sans-serif; background: #E2E8F0; padding: 18px; }
  .ctrl { background: #fff; padding: 14px; border-radius: 8px; text-align: center; margin-bottom: 18px; }
  .btn-pr { background: #00243D; color: #fff; border: none; padding: 10px 22px; font-size: 15px; font-weight: 800; border-radius: 6px; cursor: pointer; }
  .grid { display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; }
  .lbl {
    width: ${w}mm; height: ${h}mm; background: #fff; color: #000;
    border: 1px solid #000; padding: ${isSmall ? '1.5mm 2mm' : '3mm 3mm'};
    display: flex; flex-direction: column; align-items: center; justify-content: space-between;
    overflow: hidden;
  }
  .hd {
    width: 100%; display: flex; align-items: baseline; justify-content: space-between;
    border-bottom: 1.5px solid #000; padding-bottom: ${isSmall ? '0.6mm' : '1.2mm'};
  }
  .brand { font-size: ${titlePx}px; font-weight: 900; line-height: 1; }
  .sub { font-size: ${subPx}px; font-weight: 800; color: #111; }
  .bc-wrap { flex: 1; width: 100%; display: flex; align-items: center; justify-content: center; }
  .bc-wrap svg { max-width: 100%; max-height: 100%; display: block; }
  @media print {
    body { background: #fff; padding: 0; }
    .ctrl { display: none; }
    .grid { display: block; }
    .lbl { margin: 0; border: none; page-break-after: always; }
    @page { size: ${w}mm ${h}mm; margin: 0; }
  }
</style></head><body>
<div class="ctrl">
  <button class="btn-pr" onclick="window.print()">인쇄하기 (Ctrl + P) — ${w}×${h}mm (4장)</button>
</div>
<div class="grid">
${items.map((it, i) => `
  <div class="lbl">
    <div class="hd"><span class="brand">${it.label}</span><span class="sub">${it.sub}</span></div>
    <div class="bc-wrap"><svg id="bc-${i}"></svg></div>
  </div>`).join('')}
</div>
<script>
  window.onload = function() {
    var list = ${JSON.stringify(items)};
    list.forEach(function(it, i) {
      JsBarcode('#bc-' + i, it.code, {
        format: 'CODE128',
        width: ${bcW},
        height: ${bcH},
        fontSize: ${bcFont},
        margin: 0,
        displayValue: true
      });
    });
    setTimeout(function() { window.print(); }, 400);
  };
<\/script></body></html>`);
    win.document.close();
  }

  // ================= 설정 탭: 기존 엑셀 이력 일괄 이관 =================
  function parseExcelDateYMD(val) {
    if (val === null || val === undefined || val === '') return '';
    if (val instanceof Date && !isNaN(val.getTime())) {
      const p = (n) => String(n).padStart(2, '0');
      return `${val.getFullYear()}-${p(val.getMonth() + 1)}-${p(val.getDate())}`;
    }
    if (typeof val === 'number' && val > 25000 && val < 80000) {
      const ms = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
      const d = new Date(ms);
      if (!isNaN(d.getTime())) {
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
      }
    }
    const s = String(val).trim();
    // YYYY-MM-DD / YYYY.M.D / YYYY/M/D
    let m = s.match(/^(\d{4})[\-\.\/](\d{1,2})[\-\.\/](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    // MM-DD-YYYY / M/D/YYYY (예: 11-26-2026, 12-3-2026)
    m = s.match(/^(\d{1,2})[\-\.\/](\d{1,2})[\-\.\/](\d{4})$/);
    if (m) {
      const mo = parseInt(m[1], 10), da = parseInt(m[2], 10);
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
        return `${m[3]}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
      }
    }
    // YYYYMMDD
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    // YY-MM-DD
    m = s.match(/^(\d{2})[\-\.\/](\d{1,2})[\-\.\/](\d{1,2})/);
    if (m) return `20${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return '';
  }

  function normalizeLegacyBrand(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!s || s === 'ERROR' || s === '#N/A' || s === '#REF!' || s === '#VALUE!' || s === 'ERR' || s === '미인식' || s === '-') {
      return '';
    }
    if (s === 'HM' || s === 'H&M' || s === '에이치엠') return 'HM';
    if (s === 'COS' || s === '코스') return 'COS';
    if (s === 'ARK' || s === 'ARKET' || s === '아르켓') return 'ARK';
    if (s === 'AOS' || s === '&OTHER' || s === '&OTHERSTORIES' || s === 'ANDOTHER' || s === '앤아더' || s === '앤아더스토리즈') return 'AOS';
    return '';
  }

  function inferLegacyCarrier(brand, trackingNo) {
    const cls = RC().classifyTracking(trackingNo, S.hanjinMap, S.brandRules);
    if (cls.matched) return cls.carrier;
    if (brand === 'ARK' || brand === 'AOS') return '한진';
    if (brand === 'HM' || brand === 'COS') return '롯데';
    return '미확인';
  }

  function parseLegacySheet(wb, sheetName) {
    const ws = wb.Sheets[sheetName];
    if (!ws) return [];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });
    if (!aoa || !aoa.length) return [];

    // 1) 헤더 행 탐색 (상위 5행 내에서 '날짜/일자' + '송장/반송장' 탐색)
    let startDataRow = 1;
    let colDate = -1, colTrack = -1, colCheck = -1, colFallbackBrand = -1, colBrand = -1;
    const normH = (x) => String(x == null ? '' : x).trim().toLowerCase().replace(/\s+/g, '');

    for (let r = 0; r < Math.min(5, aoa.length); r++) {
      const row = aoa[r] || [];
      let dIdx = -1, dAlt = -1, tIdx = -1, cIdx = -1, fbIdx = -1, bIdx = -1;
      for (let c = 0; c < row.length; c++) {
        const h = normH(row[c]);
        if (!h) continue;
        if (dIdx === -1 && (h === '날짜' || h === '입고일자' || h === '일자' || h === 'scan_date')) dIdx = c;
        else if (dAlt === -1 && h === 'date') dAlt = c;
        if (tIdx === -1 && (h === '반송장' || h === '송장번호' || h === '운송장번호' || h === '송장' || h === 'tracking_no')) tIdx = c;
        if (cIdx === -1 && (h === '체크' || h === 'check')) cIdx = c;
        if (fbIdx === -1 && (h === '미인식브랜드' || h.includes('미인식'))) fbIdx = c;
        if (bIdx === -1 && (h === '브랜드명' || h === '브랜드' || h === 'brand')) bIdx = c;
      }
      if (tIdx !== -1 && (dIdx !== -1 || dAlt !== -1)) {
        startDataRow = r + 1;
        colDate = dIdx !== -1 ? dIdx : dAlt;
        colTrack = tIdx;
        colCheck = cIdx;
        colFallbackBrand = fbIdx;
        colBrand = bIdx;
        break;
      }
    }

    // 2) 헤더 미발견 시: 첫 행이 바로 데이터(헤더 없는 3열 '일자, 송장, 브랜드' 등)인지 자동 판별
    if (colDate === -1 || colTrack === -1) {
      const r0 = aoa[0] || [];
      const firstIsData = !!parseExcelDateYMD(r0[0]) && String(r0[1] || '').replace(/\D/g, '').length >= 6;
      startDataRow = firstIsData ? 0 : 1;
      const sample = aoa[startDataRow] || r0;
      colDate = 0;
      colTrack = 1;
      if (sample.length <= 3) {
        // 3열 간편 양식 (A:일자, B:송장, C:브랜드) 또는 2열 (A:일자, B:송장)
        colCheck = -1;
        colFallbackBrand = -1;
        colBrand = sample.length >= 3 ? 2 : -1;
      } else {
        // 원본 5열+ 양식 (A:날짜, B:반송장, C:체크, D:미인식 브랜드, E:브랜드 명)
        colCheck = 2;
        colFallbackBrand = 3;
        colBrand = 4;
      }
    }

    const parsed = [];
    for (let r = startDataRow; r < aoa.length; r++) {
      const row = aoa[r];
      if (!row || !row.length) continue;
      const scanDate = parseExcelDateYMD(row[colDate]);
      const rawTrack = row[colTrack];
      let trackStr = '';
      if (typeof rawTrack === 'number') {
        trackStr = Math.round(rawTrack).toString();
      } else {
        trackStr = RC().normalizeTracking(rawTrack);
      }
      if (!scanDate || !trackStr || trackStr.length < 6) continue;

      const rawBrand = colBrand >= 0 ? String(row[colBrand] == null ? '' : row[colBrand]).trim() : '';
      const rawFallback = colFallbackBrand >= 0 ? String(row[colFallbackBrand] == null ? '' : row[colFallbackBrand]).trim() : '';
      const checkVal = colCheck >= 0 ? String(row[colCheck] == null ? '' : row[colCheck]).trim() : '';

      // 1) 브랜드 명 -> 2) 미인식 브랜드 수동 기입 -> 3) ERROR 여부 판정
      let brand = normalizeLegacyBrand(rawBrand) || normalizeLegacyBrand(rawFallback);
      const isErrText = /^(ERROR|#N\/A|#REF!|#VALUE!|ERR)$/i.test(rawBrand.trim());
      let isError = false;

      if (!brand) {
        if (isErrText) {
          isError = true;
          brand = '미분류';
        } else {
          const cls = RC().classifyTracking(trackStr, S.hanjinMap, S.brandRules);
          brand = cls.matched ? cls.brand : '미분류';
        }
      }

      parsed.push({
        scan_date: scanDate,
        tracking_no: trackStr,
        brand,
        carrier: inferLegacyCarrier(brand, trackStr),
        isError,
        checkVal
      });
    }
    return parsed;
  }

  function computeLegacyFilteredList() {
    const L = S.legacy;
    const fromD = L.filterFrom || '';
    const toD = L.filterTo || '';
    const seen = new Set();
    const out = [];
    let errExcluded = 0;
    let dupExcluded = 0;
    let dateExcluded = 0;
    const counts = { HM: 0, COS: 0, ARK: 0, AOS: 0, 미분류: 0 };

    for (let i = 0; i < L.rawRows.length; i++) {
      const r = L.rawRows[i];
      if ((fromD && r.scan_date < fromD) || (toD && r.scan_date > toD)) {
        dateExcluded++;
        continue;
      }
      if (L.excludeError && r.isError) {
        errExcluded++;
        continue;
      }
      if (L.dedupFile) {
        const key = `${r.scan_date}||${r.tracking_no}`;
        if (seen.has(key)) {
          dupExcluded++;
          continue;
        }
        seen.add(key);
      }
      out.push(r);
      if (counts[r.brand] !== undefined) counts[r.brand]++;
      else counts['미분류']++;
    }
    return { rows: out, counts, errExcluded, dupExcluded, dateExcluded };
  }

  async function onLegacyFileSelected(e) {
    const file = e && e.target && e.target.files ? e.target.files[0] : (e && e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null);
    if (e && e.target) e.target.value = '';
    if (!file) return;
    if (typeof XLSX === 'undefined') {
      toast('엑셀 파서(XLSX)가 로드되지 않았습니다.', 'err');
      return;
    }

    const body = document.getElementById('ret-settings-body');
    if (body) {
      body.innerHTML = `<div style="padding:36px 20px;text-align:center;color:var(--ms-navy);font-weight:800;">
        "${esc(file.name)}" 파일을 분석하는 중입니다...<br>
        <span style="font-size:12px;font-weight:600;color:var(--text-sub);display:inline-block;margin-top:6px;">용량이 큰 엑셀 파일은 5~15초 정도 걸릴 수 있습니다.</span>
      </div>`;
    }

    // 브라우저 UI 페인트 직후 무거운 파싱 수행
    setTimeout(async () => {
      try {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, {
          type: 'array',
          cellStyles: false,
          cellFormula: false,
          cellHTML: false,
          cellNF: false
        });
        const names = wb.SheetNames || [];
        if (!names.length) throw new Error('시트가 없는 파일입니다.');

        // 우선순위: 통합 스캔 시트 원본 -> 통합 스캔 시트 -> '스캔' 포함 -> 첫 번째 시트
        const preferred =
          names.find((n) => n.trim() === '통합 스캔 시트 원본') ||
          names.find((n) => n.trim() === '통합 스캔 시트') ||
          names.find((n) => n.includes('스캔')) ||
          names[0];

        S.legacy.fileName = file.name;
        S.legacy.workbook = wb;
        S.legacy.sheetNames = names;
        S.legacy.lastResult = null;
        selectLegacySheet(preferred);
      } catch (err) {
        toast('파일 읽기 실패: ' + err.message, 'err');
        renderSettingsLegacy();
      }
    }, 60);
  }

  function selectLegacySheet(sheetName) {
    const L = S.legacy;
    if (!L.workbook) return;
    L.selectedSheet = sheetName;
    L.rawRows = parseLegacySheet(L.workbook, sheetName);
    L.lastResult = null;

    let minD = '', maxD = '';
    for (let i = 0; i < L.rawRows.length; i++) {
      const d = L.rawRows[i].scan_date;
      if (!minD || d < minD) minD = d;
      if (!maxD || d > maxD) maxD = d;
    }
    L.minDate = minD;
    L.maxDate = maxD;
    L.filterFrom = minD;
    L.filterTo = maxD;
    renderSettingsLegacy();
  }

  function updateLegacyOption(key, val) {
    const L = S.legacy;
    if (key === 'from') L.filterFrom = val;
    else if (key === 'to') L.filterTo = val;
    else if (key === 'excludeError') L.excludeError = !!val;
    else if (key === 'dedupFile') L.dedupFile = !!val;
    else if (key === 'skipDbExisting') L.skipDbExisting = !!val;
    renderSettingsLegacy();
  }

  function clearLegacyState() {
    S.legacy.fileName = '';
    S.legacy.workbook = null;
    S.legacy.sheetNames = [];
    S.legacy.selectedSheet = '';
    S.legacy.rawRows = [];
    S.legacy.minDate = '';
    S.legacy.maxDate = '';
    S.legacy.filterFrom = '';
    S.legacy.filterTo = '';
    S.legacy.lastResult = null;
    renderSettingsLegacy();
  }

  async function runLegacyImport() {
    const L = S.legacy;
    if (L.uploading) return;
    const prep = computeLegacyFilteredList();
    if (!prep.rows.length) {
      toast('이관할 대상 행이 없습니다.', 'err');
      return;
    }

    const datesArr = Array.from(new Set(prep.rows.map((r) => r.scan_date))).sort();
    const ok = confirm(
      `총 ${prep.rows.length.toLocaleString()}건 (${datesArr[0]} ~ ${datesArr[datesArr.length - 1]}, ${datesArr.length}일치)을 DB로 이관합니다.\n\n` +
      `- RDT 재전송 안 함(완료 처리)\n` +
      `- 작업자 생산성 통계에서 자동 제외\n` +
      `- 일별 현황 자동 재집계\n\n진행하시겠습니까?`
    );
    if (!ok) return;

    L.uploading = true;
    L.progressDone = 0;
    L.progressTotal = prep.rows.length;
    L.lastResult = null;
    renderSettingsLegacy();

    const BATCH_SIZE = 500;
    let totalInserted = 0;
    let totalSkipped = 0;

    try {
      for (let i = 0; i < prep.rows.length; i += BATCH_SIZE) {
        const chunk = prep.rows.slice(i, i + BATCH_SIZE).map((r) => ({
          scan_date: r.scan_date,
          tracking_no: r.tracking_no,
          brand: r.brand,
          carrier: r.carrier
        }));
        const res = await window.sceFetch('rpc/return_import_legacy_batch', {
          method: 'POST',
          body: JSON.stringify({
            p_storerkey: S.storerkey,
            p_rows: chunk,
            p_skip_existing: !!L.skipDbExisting
          })
        });
        totalInserted += Number(res && res.inserted) || 0;
        totalSkipped += Number(res && res.skipped) || 0;
        L.progressDone = Math.min(prep.rows.length, i + chunk.length);
        const barEl = document.getElementById('ret-leg-prog-fill');
        const txtEl = document.getElementById('ret-leg-prog-txt');
        if (barEl) barEl.style.width = Math.round((L.progressDone / L.progressTotal) * 100) + '%';
        if (txtEl) txtEl.textContent = `업로드 중... ${L.progressDone.toLocaleString()} / ${L.progressTotal.toLocaleString()}건 (신규 ${totalInserted.toLocaleString()} · 중복 ${totalSkipped.toLocaleString()})`;
      }

      const txtEl = document.getElementById('ret-leg-prog-txt');
      if (txtEl) txtEl.textContent = `일별 현황(${datesArr.length}일) 재집계 중...`;

      await window.sceFetch('rpc/return_rebuild_daily_summary', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_dates: datesArr
        })
      });

      L.uploading = false;
      L.lastResult = {
        inserted: totalInserted,
        skipped: totalSkipped,
        datesCount: datesArr.length,
        rangeText: `${datesArr[0]} ~ ${datesArr[datesArr.length - 1]}`
      };
      // 메모리 절약 위해 워크북 해제
      L.workbook = null;
      L.rawRows = [];
      renderSettingsLegacy();
      toast(`기존 내역 이관 완료 (신규 ${totalInserted.toLocaleString()}건 / 중복 건너뜀 ${totalSkipped.toLocaleString()}건)`);
      await loadTodayLogs(false);
    } catch (err) {
      L.uploading = false;
      renderSettingsLegacy();
      toast('기존 내역 이관 실패: ' + err.message, 'err');
    }
  }

  function renderSettingsLegacy() {
    const body = document.getElementById('ret-settings-body');
    if (!body) return;
    const L = S.legacy;

    if (L.uploading) {
      const pct = L.progressTotal > 0 ? Math.round((L.progressDone / L.progressTotal) * 100) : 0;
      body.innerHTML = `
        <div style="padding:26px 16px;text-align:center;background:#F8FAFC;border:1px solid var(--border);border-radius:6px;">
          <div style="font-size:14px;font-weight:900;color:var(--ms-navy);margin-bottom:10px;">기존 엑셀 내역 DB 이관 진행 중</div>
          <div style="width:100%;height:12px;background:#E2E8F0;border-radius:99px;overflow:hidden;margin-bottom:8px;">
            <div id="ret-leg-prog-fill" style="height:100%;width:${pct}%;background:linear-gradient(90deg,#0284C7,#10B981);transition:width 0.15s;"></div>
          </div>
          <div id="ret-leg-prog-txt" style="font-size:12.5px;font-weight:700;color:var(--text-sub);">
            업로드 중... ${L.progressDone.toLocaleString()} / ${L.progressTotal.toLocaleString()}건
          </div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:8px;">완료될 때까지 창을 닫지 마세요.</div>
        </div>
      `;
      return;
    }

    let resultHtml = '';
    if (L.lastResult) {
      const r = L.lastResult;
      resultHtml = `
        <div style="padding:12px 14px;border-radius:6px;background:#ECFDF5;border:1.5px solid #10B981;color:#065F46;margin-bottom:12px;font-size:12.5px;line-height:1.55;">
          <strong>이관 완료!</strong> (${esc(r.rangeText)} · ${r.datesCount}일치)<br>
          신규 등록: <strong>${r.inserted.toLocaleString()}건</strong> · 기존 중복 건너뜀: <strong>${r.skipped.toLocaleString()}건</strong><br>
          <span style="font-size:11.5px;color:#047857;">[송장 검색] 및 [일별 현황] 탭에서 바로 조회할 수 있습니다.</span>
        </div>
      `;
    }

    if (!L.workbook) {
      body.innerHTML = `
        ${resultHtml}
        <div id="ret-leg-drop" class="ret-dropzone" onclick="document.getElementById('ret-leg-file').click()" style="padding:22px 16px;">
          <input type="file" id="ret-leg-file" accept=".xlsx,.xls,.csv" style="display:none;" onchange="window._retIn.onLegacyFileSelected(event)">
          <div style="font-size:14.5px;font-weight:900;color:var(--ms-navy);margin-bottom:4px;">기존 반품 스캔 엑셀(.xlsx / .csv) 선택 또는 드래그</div>
          <div style="font-size:12px;color:var(--text-sub);line-height:1.5;">
            <strong>일자 · 송장 · 브랜드</strong> 3열만 만든 파일(헤더 유/무 무관) 또는 <strong>통합 스캔 시트 원본</strong>을 모두 자동 인식합니다.<br>
            <span style="color:#0369A1;">※ 새 엑셀에 <code>일자 / 송장 / 브랜드</code> 3열만 값 붙여넣기(또는 CSV 저장)해서 올리면 가장 빠릅니다.</span>
          </div>
        </div>

        <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:6px;padding:10px 12px;font-size:12px;color:var(--text-sub);line-height:1.6;">
          <strong style="color:var(--ms-navy);">이관 시 자동 안전 처리</strong><br>
          • <strong>RDT 미전송:</strong> 과거 이력은 <code>SKIPPED(완료)</code>로 저장되어 RDT로 중복 전송되지 않습니다.<br>
          • <strong>생산성 보호:</strong> 작업자가 <code>기존이관(LEGACY)</code>으로 구분되어 실제 작업자 UPH에 섞이지 않습니다.<br>
          • <strong>일별 집계 동기화:</strong> 이관 완료 시 해당 일자의 <code>일별 현황</code> 및 추이 차트가 자동 재계산됩니다.
        </div>
      `;
      const dz = document.getElementById('ret-leg-drop');
      if (dz) {
        dz.ondragover = (ev) => { ev.preventDefault(); dz.classList.add('dragover'); };
        dz.ondragleave = () => dz.classList.remove('dragover');
        dz.ondrop = (ev) => {
          ev.preventDefault();
          dz.classList.remove('dragover');
          onLegacyFileSelected(ev);
        };
      }
      return;
    }

    const prep = computeLegacyFilteredList();
    const sheetOpts = L.sheetNames.map((n) => `<option value="${esc(n)}" ${n === L.selectedSheet ? 'selected' : ''}>${esc(n)}</option>`).join('');
    const totalErrInRaw = L.rawRows.filter((r) => r.isError).length;

    body.innerHTML = `
      ${resultHtml}
      <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:6px;padding:12px 14px;margin-bottom:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div style="font-size:13px;font-weight:900;color:var(--ms-navy);">
            파일: ${esc(L.fileName)} <span style="font-weight:700;color:var(--text-sub);">(원본 인식 ${L.rawRows.length.toLocaleString()}행)</span>
          </div>
          <button type="button" class="btn btn-outline btn-sm" onclick="window._retIn.clearLegacyState()">다른 파일 선택</button>
        </div>

        <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:10px;">
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">대상 시트</label>
            <select class="form-control" style="height:32px;min-width:170px;" onchange="window._retIn.selectLegacySheet(this.value)">${sheetOpts}</select>
          </div>
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">이관 시작일</label>
            <input type="date" class="form-control" style="height:32px;width:136px;" value="${esc(L.filterFrom)}" onchange="window._retIn.updateLegacyOption('from', this.value)">
          </div>
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">이관 종료일</label>
            <input type="date" class="form-control" style="height:32px;width:136px;" value="${esc(L.filterTo)}" onchange="window._retIn.updateLegacyOption('to', this.value)">
          </div>
        </div>

        <div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;font-weight:700;color:var(--text-main);">
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
            <input type="checkbox" ${L.excludeError ? 'checked' : ''} onchange="window._retIn.updateLegacyOption('excludeError', this.checked)">
            <span>브랜드 'ERROR' 행 제외 (${totalErrInRaw.toLocaleString()}건)</span>
          </label>
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
            <input type="checkbox" ${L.dedupFile ? 'checked' : ''} onchange="window._retIn.updateLegacyOption('dedupFile', this.checked)">
            <span>파일 내 (일자+송장) 중복 제거</span>
          </label>
          <label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
            <input type="checkbox" ${L.skipDbExisting ? 'checked' : ''} onchange="window._retIn.updateLegacyOption('skipDbExisting', this.checked)">
            <span>DB 기등록 (일자+송장) 건너뛰기</span>
          </label>
        </div>
      </div>

      <div style="background:#FFFFFF;border:1.5px solid #BFDBFE;border-radius:6px;padding:12px 14px;margin-bottom:10px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <strong style="font-size:13.5px;color:#0369A1;">이관 예정: 총 ${prep.rows.length.toLocaleString()}건</strong>
          <span style="font-size:11.5px;color:var(--text-sub);">
            제외됨 — ERROR ${prep.errExcluded.toLocaleString()} · 파일중복 ${prep.dupExcluded.toLocaleString()}${prep.dateExcluded > 0 ? ` · 기간외 ${prep.dateExcluded.toLocaleString()}` : ''}
          </span>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12.5px;font-weight:800;margin-bottom:12px;">
          <span style="color:#991B1B;">HM: ${prep.counts.HM.toLocaleString()}</span>
          <span style="color:#0F172A;">COS: ${prep.counts.COS.toLocaleString()}</span>
          <span style="color:#14532D;">ARK: ${prep.counts.ARK.toLocaleString()}</span>
          <span style="color:#5B21B6;">AOS: ${prep.counts.AOS.toLocaleString()}</span>
          <span style="color:#64748B;">미분류: ${prep.counts['미분류'].toLocaleString()}</span>
        </div>
        <button class="btn btn-primary" style="width:100%;height:38px;font-size:13.5px;" ${prep.rows.length === 0 ? 'disabled' : ''} onclick="window._retIn.runLegacyImport()">
          ${prep.rows.length.toLocaleString()}건 DB 이관 실행
        </button>
      </div>
    `;
  }

  function renderSettingsSys() {
    const body = document.getElementById('ret-settings-body');
    body.innerHTML = `
      <div style="max-width:480px;">
        <div style="font-size:13px;font-weight:800;color:var(--ms-navy);margin-bottom:8px;">Return RDT 서버 접속 정보</div>
        <div style="display:grid;grid-template-columns:1fr 110px;gap:8px;margin-bottom:10px;">
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">Host / IP</label>
            <input type="text" id="ret-cfg-host" class="form-control" value="${esc(S.rdtConnCfg.host)}">
          </div>
          <div>
            <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">Port</label>
            <input type="text" id="ret-cfg-port" class="form-control" value="${esc(S.rdtConnCfg.port)}">
          </div>
        </div>
        <button class="btn btn-primary" onclick="window._retIn.saveRdtConnConfig()">저장</button>

        <hr style="margin:18px 0;border:none;border-top:1px solid var(--border-light);">

        <div style="font-size:13px;font-weight:800;color:var(--ms-navy);margin-bottom:6px;">Supabase 용량 정리</div>
        <p style="font-size:12px;color:var(--text-sub);line-height:1.5;margin-bottom:10px;">
          180일 경과 입고 원본 로그 및 90일 경과 한진 리스트를 정리합니다. (일별 현황·생산성 아카이브 보존)
        </p>
        <button class="btn btn-danger-outline" onclick="window._retIn.runManualCleanup()">오래된 원본 정리</button>
      </div>
    `;
  }

  async function addRule() {
    const rule_type = document.getElementById('ret-rl-type').value;
    const carrier = (document.getElementById('ret-rl-carrier').value || '').trim() || (rule_type === 'RANGE' ? '롯데' : '한진');
    const brand = document.getElementById('ret-rl-brand').value;
    const note = (document.getElementById('ret-rl-note').value || '').trim();

    const payload = { storerkey: S.storerkey, rule_type, carrier, brand, is_active: true, note };
    if (rule_type === 'RANGE') {
      const s = (document.getElementById('ret-rl-start').value || '').trim().replace(/\D/g, '');
      const e = (document.getElementById('ret-rl-end').value || '').trim().replace(/\D/g, '');
      if (!s || !e || Number(s) > Number(e)) { toast('시작/종료 번호를 확인해 주세요.', 'err'); return; }
      payload.range_start = Number(s);
      payload.range_end = Number(e);
    } else {
      const cno = (document.getElementById('ret-rl-contract').value || '').trim();
      if (!cno) { toast('계약번호를 입력해 주세요.', 'err'); return; }
      payload.contract_no = cno;
    }

    try {
      await window.sceFetch('return_brand_rules', {
        method: 'POST',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify(payload)
      });
      await loadMasters();
      renderSettingsRules();
      toast('규칙이 추가되었습니다.');
    } catch (err) {
      toast('추가 실패: ' + err.message, 'err');
    }
  }

  async function toggleRuleActive(id, active) {
    try {
      await window.sceFetch(`return_brand_rules?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ is_active: !!active, updated_at: new Date().toISOString() })
      });
      await loadMasters();
      toast('저장되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function deleteRule(id) {
    if (!confirm('이 규칙을 삭제하시겠습니까?')) return;
    try {
      await window.sceFetch(`return_brand_rules?id=eq.${id}`, { method: 'DELETE' });
      await loadMasters();
      renderSettingsRules();
      toast('삭제되었습니다.');
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  }

  async function saveRdtConnConfig() {
    const host = (document.getElementById('ret-cfg-host')?.value || '').trim();
    const port = (document.getElementById('ret-cfg-port')?.value || '').trim();
    if (!host || !port) { toast('Host와 Port를 입력해 주세요.', 'err'); return; }
    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'RETURN_RDT_CONN',
          config_value: { host, port },
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      S.rdtConnCfg = { host, port };
      toast('저장되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function runManualCleanup() {
    if (!confirm('180일 경과 입고 로그 및 90일 경과 한진 리스트를 정리하시겠습니까?')) return;
    try {
      const res = await window.sceFetch('rpc/return_cleanup_old_data', {
        method: 'POST',
        body: JSON.stringify({ p_storerkey: S.storerkey, p_keep_logs_days: 180, p_keep_manifest_days: 90 })
      });
      toast(`정리 완료 (입고로그 ${res?.deleted_logs || 0}건, 한진리스트 ${res?.deleted_manifest || 0}건)`);
    } catch (err) {
      toast('정리 실패: ' + err.message, 'err');
    }
  }

  // ================= 엑셀 다운로드 =================
  function exportTodayExcel() {
    if (!window.MWMS_TABLE) return;
    const s = S.todaySummary;
    const sh1 = [[S.scanDate, s.hm, s.cos, s.ark, s.aos, s.unclass, s.total, s.cs]];
    const sh2 = S.todayLogs.map((r) => [
      r.scan_date, RC().formatDT(r.scanned_at), String(r.tracking_no || ''), Number(r.parcel_seq) || 1,
      String(r.brand || ''), String(r.container_id || ''),
      String(r.carrier || ''), classifySourceLabel(r.classify_source),
      r.is_cs_check ? 'Y' : '', String(r.cs_order_no || ''), String(r.cs_memo || ''),
      String(r.worker_id || ''), String(r.worker_name || ''),
      isRdtDoneStatus(r.rdt_status) ? '완료' : '지연', RC().formatDT(r.rdt_processed_at)
    ]);
    const fname = `Return_입고스캔_${S.scanDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_일별_브랜드집계',
        headers: ['입고일자', 'HM', 'COS', 'ARK', 'AOS', '미분류', '합계', 'CS Check'],
        rows: sh1, textCols: [0], colWidths: [13, 10, 10, 10, 10, 10, 12, 11]
      },
      {
        name: '2_입고_상세내역',
        headers: ['입고일자', '스캔일시', '송장번호', '차수', '브랜드', '롤테이너', '택배사', '분류기준', 'CS Check', 'CS 주문번호', 'CS 전달내용', '작업자ID', '작업자명', 'RDT상태', 'RDT처리시각'],
        rows: sh2, textCols: [0, 1, 2, 5, 9, 11], colWidths: [12, 20, 16, 6, 9, 20, 9, 11, 10, 16, 26, 12, 12, 10, 20]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  function exportDailyExcel() {
    if (!window.MWMS_TABLE || !S.dailyRows.length) { toast('다운로드할 데이터가 없습니다.', 'err'); return; }
    const sh1 = S.dailyRows.map((r) => [
      r.scan_date, Number(r.hm_qty) || 0, Number(r.cos_qty) || 0, Number(r.ark_qty) || 0,
      Number(r.aos_qty) || 0, Number(r.unclass_qty) || 0, Number(r.total_qty) || 0, Number(r.cs_check_qty) || 0
    ]);
    const fname = `Return_일별현황_${S.dailyStartDate}_${S.dailyEndDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '일별_브랜드현황',
        headers: ['입고일자', 'HM', 'COS', 'ARK', 'AOS', '미분류', '합계', 'CS Check'],
        rows: sh1, textCols: [0], colWidths: [13, 10, 10, 10, 10, 10, 12, 11]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  // ================= 공개 핸들러 =================
  window._retIn = {
    checkBridge: async () => {
      await refreshBridgeAndSessions();
      toast(S.bridgeOnline ? '동기화 연결 정상' : '현재 비동기화 상태입니다.', S.bridgeOnline ? 'ok' : 'err');
    },
    reloadAll: async () => {
      await Promise.all([loadMasters(), refreshBridgeAndSessions()]);
      if (S.currentTab === 'SCAN') await loadTodayLogs(true);
      else if (S.currentTab === 'DAILY') { await loadAndRenderDailyTab(); toast('최신 현황을 불러왔습니다.'); }
      else if (S.currentTab === 'PROD') { await loadAndRenderProdTab(); toast('최신 현황을 불러왔습니다.'); }
      else { renderTabs(); renderCsTab(); toast('최신 현황을 불러왔습니다.'); }
    },
    switchTab: (tab) => {
      S.currentTab = tab;
      renderTabs();
      renderCurrentTabBody();
    },
    onScanDateChange: async (val) => {
      if (!val) return;
      S.scanDate = val;
      S.dupOnlyFilter = false;
      await loadTodayLogs(false);
    },
    toggleDupOnlyFilter,
    changeLogBrand,
    deleteInboundLog,
    reassignPendingToMe,
    exportTodayExcel,

    // 일별 현황 & 차트
    applyDailyRange: () => {
      const s = document.getElementById('ret-d-from')?.value || RC().todayYMD();
      const e = document.getElementById('ret-d-to')?.value || s;
      S.dailyStartDate = s <= e ? s : e;
      S.dailyEndDate = s <= e ? e : s;
      loadAndRenderDailyTab();
    },
    setDailyPreset: (preset) => {
      const today = RC().todayYMD();
      if (preset === '7D') { S.dailyStartDate = RC().shiftYMD(-6); S.dailyEndDate = today; }
      else if (preset === '14D') { S.dailyStartDate = RC().shiftYMD(-13); S.dailyEndDate = today; }
      else { S.dailyStartDate = firstOfMonthYMD(); S.dailyEndDate = today; }
      loadAndRenderDailyTab();
    },
    openDailyChartModal,
    setChartMode: (mode) => {
      S.chartMode = mode;
      if (mode === 'TOTAL') S.chartFocusBrand = null;
      renderDailyChartModalBody();
    },
    toggleChartBrand: (brand) => {
      if (!brand) S.chartFocusBrand = null;
      else S.chartFocusBrand = (S.chartFocusBrand === brand) ? null : brand;
      renderDailyLineChart();
    },
    exportDailyExcel,

    // 생산성 현황
    applyProdRange: () => {
      const s = document.getElementById('ret-pr-from')?.value || RC().todayYMD();
      const e = document.getElementById('ret-pr-to')?.value || s;
      S.prodStartDate = s <= e ? s : e;
      S.prodEndDate = s <= e ? e : s;
      loadAndRenderProdTab();
    },
    setProdPreset: (preset) => {
      const today = RC().todayYMD();
      if (preset === 'WEEK') { S.prodStartDate = RC().shiftYMD(-6); S.prodEndDate = today; }
      else if (preset === 'MONTH') { S.prodStartDate = firstOfMonthYMD(); S.prodEndDate = today; }
      else { S.prodStartDate = today; S.prodEndDate = today; }
      loadAndRenderProdTab();
    },
    exportProdExcel,

    // CS Check
    openCsAddModal,
    onCsAddTrackingInput,
    onCsAddBrandChange,
    onCsAddStatusChange,
    applyCsRemarkPreset,
    saveCsAdd,
    addCsPreset,
    startCsPresetEdit,
    cancelCsPresetEdit,
    saveCsPresetEdit,
    deleteCsPreset,
    submitCsBulk,
    setCsFilter: (k, v) => {
      if (k === 'status') S.csStatusFilter = v;
      else if (k === 'q') S.csQuery = v;
      renderCsTab();
    },
    onCsFileSelected,
    openCsEditModal,
    saveCsEdit,
    editCsNote,
    markCsCompleted,
    deleteCsHold,
    exportCsExcel,

    // 한진 리스트 모달
    openHanjinModal,
    onHanjinFileSelected: (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) uploadHanjinExcelFile(f);
    },
    setHanjinFilter: (k, v) => {
      if (k === 'date') S.hanjinDateFilter = v;
      else if (k === 'status') S.hanjinStatusFilter = v;
      else if (k === 'q') S.hanjinQuery = v;
      renderHanjinModalBody();
    },

    // RDT 모니터 & 설정
    openRdtReconnectModal,
    closeRdtMonitor,
    setRdtMonitorMode,
    focusRdtMonitorWorker,
    selectRdtMonitorWorker,
    submitRdtReconnect,
    disconnectAndDeleteRdtSession,
    purgeOfflineRdtSessions,
    refreshRdtMonitorNow: async () => { await refreshBridgeAndSessions(); renderRdtMonitorBody(); },
    sendRdtKey,
    sendRdtCustomText,
    openSettings,
    switchSettingsTab,
    setBarcodeSize: (sz) => { S.barcodeSize = sz; },
    printQuickBrandBarcodes,
    onRuleTypeChange: () => {
      const t = document.getElementById('ret-rl-type').value;
      document.getElementById('ret-rl-range-wrap').style.display = t === 'RANGE' ? 'flex' : 'none';
      document.getElementById('ret-rl-contract-wrap').style.display = t === 'CONTRACT' ? 'block' : 'none';
      document.getElementById('ret-rl-carrier').value = t === 'RANGE' ? '롯데' : '한진';
    },
    addRule,
    toggleRuleActive,
    deleteRule,
    openGlobalSearchModal,
    runGlobalTrackingSearch,
    openQrPrintModal,
    toggleContainerFilter,
    openContainerStatusModal,
    selectContainerDetail,
    exportContainerExcel,
    saveContainerConfig,
    printRolltainerA4Qr,
    onQrPrintDateChange,
    resetQrNextSeqForDate,
    onLegacyFileSelected,
    selectLegacySheet,
    updateLegacyOption,
    clearLegacyState,
    runLegacyImport,
    saveRdtConnConfig,
    runManualCleanup
  };
})();
