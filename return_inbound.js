// =========================================================
// DC11 MWMS - Return > 입고 Scan PC Module (return_inbound.js v1.0.1)
// - 반품 입고 스캔 (증빙 + 브랜드 자동 분류 + CS Check + RDT Get Digital RET 큐 적재)
// - 일별·브랜드별 입고량 데일리 리포트 집계/복사/엑셀(.xlsx)
// - 한진 원본 엑셀 업로드 & 최근 스캔 기준 미입고 표시 + 미분류 자동 소급 보정
// - CS Check 일괄 등록(엑셀 붙여넣기) & 입고 확인/인계 완료 관리
// - 작업자별 1:1 RDT 세션 관제 / 재연결 / 대기·오류 일괄 대리 전송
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

  const S = {
    mounted: false,
    storerkey: 'HMOMNI',
    currentTab: 'SCAN', // 'SCAN' | 'HANJIN' | 'CS_CHECK' | 'HISTORY'
    scanDate: '',
    ttsEnabled: true,

    // Bridge & RDT session state
    bridgeOnline: false,
    bridgeHost: '',
    myRdtSession: null,
    allRdtSessions: [],
    pollTimer: null,
    autoConnectAttempted: false,

    // Master caches
    brandRules: [],
    hanjinRows: [],
    hanjinMap: new Map(), // tracking_no -> manifest row
    csHolds: [],
    csMap: new Map(),     // tracking_no -> cs_hold row

    // Scan tab state
    todayLogs: [],
    todaySummary: { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 },
    rdtCounts: { done: 0, dup: 0, pending: 0, error: 0 },
    lastResult: null,
    isScanning: false,
    lockedModal: false,
    pendingUnclassTracking: '',

    // Hanjin tab filter
    hanjinStatusFilter: 'ALL', // 'ALL' | 'UNSCANNED' | 'SCANNED' | 'MISMATCH'
    hanjinQuery: '',
    hanjinDateFilter: 'ALL',

    // CS tab filter
    csStatusFilter: 'ALL',
    csQuery: '',

    // History tab state
    histStartDate: '',
    histEndDate: '',
    histDailyRows: [],
    histLogRows: [],
    histBrandFilter: 'ALL',
    histRdtFilter: 'ALL',
    histQuery: '',

    // Settings modal state
    settingsTab: 'RULES',
    rdtConnCfg: { host: '10.157.43.142', port: '8029' }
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
    if (document.getElementById('return-inbound-style')) return;
    const st = document.createElement('style');
    st.id = 'return-inbound-style';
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

      /* Daily Brand Report Strip */
      .ret-summary-card {
        background: #fff; border: 1px solid var(--border); border-radius: 6px;
        padding: 12px 14px; margin-bottom: 12px;
      }
      .ret-summary-hd {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        flex-wrap: wrap; margin-bottom: 10px; padding-bottom: 8px;
        border-bottom: 1px solid var(--border-light);
      }
      .ret-kpi-grid {
        display: grid; grid-template-columns: repeat(7, minmax(105px, 1fr)); gap: 8px;
      }
      @media (max-width: 1100px) {
        .ret-kpi-grid { grid-template-columns: repeat(4, 1fr); }
      }
      .ret-kpi {
        background: #F8FAFC; border: 1px solid var(--border-light); border-top: 3px solid var(--ms-topbar);
        border-radius: 5px; padding: 8px 10px; text-align: center;
      }
      .ret-kpi .k { font-size: 11px; font-weight: 800; color: var(--text-sub); margin-bottom: 3px; }
      .ret-kpi .v { font-size: 20px; font-weight: 900; color: var(--ms-navy); font-variant-numeric: tabular-nums; }
      .ret-kpi.k-total { background: #EFF6FF; border-color: #BFDBFE; border-top-color: #00243D; }
      .ret-kpi.k-cs { background: #FFFBEB; border-color: #FDE68A; border-top-color: #D97706; }

      .ret-rdt-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
        margin-top: 10px; padding-top: 9px; border-top: 1px dashed var(--border);
        font-size: 12px; color: var(--text-sub);
      }
      .ret-rdt-metrics { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

      /* Scan Panel */
      .ret-scan-panel {
        background: #fff; border: 2px solid var(--ms-topbar); border-radius: 6px;
        padding: 14px 16px; margin-bottom: 12px;
        display: grid; grid-template-columns: 360px 1fr; gap: 16px; align-items: center;
      }
      @media (max-width: 960px) {
        .ret-scan-panel { grid-template-columns: 1fr; }
      }
      .ret-scan-input {
        width: 100%; height: 46px; padding: 0 12px; border: 2px solid var(--ms-navy);
        border-radius: 5px; font-size: 17px; font-weight: 800; color: var(--ms-navy);
        background: #F8FAFC; font-family: Consolas, monospace;
      }
      .ret-scan-input:focus { outline: none; border-color: #0284C7; background: #fff; box-shadow: 0 0 0 3px rgba(2,132,199,0.16); }

      .ret-hero {
        display: flex; align-items: center; gap: 16px; padding: 12px 16px;
        border-radius: 6px; background: #F8FAFC; border: 2px solid var(--border); min-height: 86px;
      }
      .ret-hero.err { background: #FEF2F2; border-color: #DC2626; }
      .ret-hero.dup { background: #FEF3C7; border-color: #D97706; }
      .ret-hero.cs { background: #FFF7ED; border-color: #EA580C; }
      .ret-hero-badge {
        min-width: 112px; padding: 12px 14px; border-radius: 8px; text-align: center;
        font-size: 28px; font-weight: 900; line-height: 1; letter-spacing: 0.5px;
        border: 2px solid transparent; flex-shrink: 0;
      }

      /* Brand & Status Chips */
      .ret-chip {
        display: inline-block; padding: 2px 7px; border-radius: 3px;
        font-size: 11px; font-weight: 800; white-space: nowrap;
      }
      .ret-chip-ok { background: #DCFCE7; color: #166534; }
      .ret-chip-wait { background: #F1F5F9; color: #475569; }
      .ret-chip-warn { background: #FEF3C7; color: #92400E; }
      .ret-chip-err { background: #FEE2E2; color: #B91C1C; }
      .ret-chip-blue { background: #DBEAFE; color: #1D4ED8; }
      .ret-chip-cs { background: #DC2626; color: #FFFFFF; }

      /* Dropzone for Hanjin Excel */
      .ret-dropzone {
        background: #F8FAFC; border: 2px dashed #3196C4; border-radius: 6px;
        padding: 20px; text-align: center; cursor: pointer; margin-bottom: 12px;
        transition: background 0.15s, border-color 0.15s;
      }
      .ret-dropzone:hover, .ret-dropzone.dragover {
        background: #E0F2FE; border-color: #00243D;
      }

      .ret-filter-bar {
        background: #FAFBFD; border: 1px solid var(--border); border-radius: 4px;
        padding: 9px 12px; margin-bottom: 10px;
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .ret-filter-bar input[type="text"], .ret-filter-bar input[type="date"], .ret-filter-bar select {
        height: 30px; padding: 0 9px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12px; background: #fff; color: var(--text-main);
      }

      /* Unclassified Brand Pick Buttons */
      .ret-brand-pick-grid {
        display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 12px 0;
      }
      .ret-brand-pick-btn {
        height: 68px; border-radius: 8px; border: 3px solid transparent;
        font-size: 24px; font-weight: 900; cursor: pointer; transition: transform 0.1s;
      }
      .ret-brand-pick-btn:hover { filter: brightness(0.95); }
      .ret-brand-pick-btn:active { transform: scale(0.98); }

      /* CS Check Alert Modal */
      .ret-cs-modal {
        border: 4px solid #DC2626 !important; max-width: 480px !important;
      }
      .ret-cs-modal .modal-hd {
        background: #DC2626 !important;
      }
      .ret-cs-memo-box {
        background: #FEF2F2; border: 2px solid #FCA5A5; border-radius: 6px;
        padding: 12px 14px; font-size: 14px; font-weight: 800; color: #7F1D1D;
        white-space: pre-wrap; word-break: break-word; line-height: 1.5; margin: 10px 0;
      }

      .ret-sessions-strip {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
        background: #F8FAFC; border: 1px solid var(--border); border-radius: 5px;
        padding: 7px 12px; margin-bottom: 12px; font-size: 11.5px;
      }
      .ret-sess-chip {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 3px 8px; border-radius: 4px; font-weight: 700; border: 1px solid #CBD5E1; background: #fff;
      }
    `;
    document.head.appendChild(st);
  }

  // ================= 타이머 정리 =================
  function cleanupReturnInboundTimers() {
    S.mounted = false;
    if (S.pollTimer) { clearInterval(S.pollTimer); S.pollTimer = null; }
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
    if (!S.histStartDate) S.histStartDate = RC().shiftYMD(-6);
    if (!S.histEndDate) S.histEndDate = S.scanDate;
    S.currentTab = 'SCAN';
    S.autoConnectAttempted = false;

    renderShell();
    await Promise.all([
      loadMasters(),
      refreshBridgeAndSessions(),
      loadTodayLogs(false)
    ]);
    await tryAutoConnectMyRdt();

    // 4초 간격으로 RDT 세션 및 당일 큐 상태 경량 갱신
    S.pollTimer = setInterval(async () => {
      if (!S.mounted) return;
      await refreshBridgeAndSessions();
      if (S.currentTab === 'SCAN' && !S.isScanning && !S.lockedModal) {
        await refreshTodayRdtQueueQuiet();
      }
    }, 4000);
  }
  window.renderReturnInboundPage = renderReturnInboundPage;

  // ================= 마스터 로드 (규칙, 한진 최근 30일, CS Check) =================
  async function loadMasters() {
    const sk = encodeURIComponent(S.storerkey);
    const sinceDate = RC().shiftYMD(-30);
    try {
      const [rules, hanjin, csRows, connCfg] = await Promise.all([
        window.sceFetch(`return_brand_rules?storerkey=eq.${sk}&order=rule_type.asc,brand.asc,id.asc`).catch(() => []),
        sceFetchAll(`return_hanjin_manifest?storerkey=eq.${sk}&upload_date=gte.${sinceDate}&order=upload_date.desc,tracking_no.asc`, 20000).catch(() => []),
        sceFetchAll(`return_cs_holds?storerkey=eq.${sk}&order=created_at.desc`, 5000).catch(() => []),
        window.sceFetch("oso_ui_configs?config_key=in.(RETURN_RDT_CONN,OSO_RDT_CONN)").catch(() => [])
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

      if (Array.isArray(connCfg) && connCfg.length) {
        const picked = connCfg.find((x) => x.config_key === 'RETURN_RDT_CONN') || connCfg.find((x) => x.config_key === 'OSO_RDT_CONN');
        if (picked && picked.config_value) {
          S.rdtConnCfg = {
            host: String(picked.config_value.host || '10.157.43.142'),
            port: String(picked.config_value.port || '8029')
          };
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
      renderSessionsStripOnly();
    } catch (e) {}
  }

  async function tryAutoConnectMyRdt() {
    if (S.autoConnectAttempted) return;
    S.autoConnectAttempted = true;
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    const savedPw = RC().getRdtPassword();
    if (!myId || !savedPw) return;

    const curSt = S.myRdtSession ? String(S.myRdtSession.status || '').toUpperCase() : 'OFFLINE';
    if (curSt === 'READY' || curSt === 'BUSY' || curSt === 'CONNECTING' || curSt === 'RECONNECTING') return;

    try {
      await RC().requestRdtSessionConnect(S.storerkey, myId, u.display_name || myId, savedPw);
      await refreshBridgeAndSessions();
    } catch (e) {}
  }

  function updateHeaderPills() {
    const brEl = document.getElementById('ret-bridge-pill');
    if (brEl) {
      brEl.className = 'ret-pill ' + (S.bridgeOnline ? 'online' : 'offline');
      brEl.title = (S.bridgeOnline ? `동기화 (${S.bridgeHost || 'Return RDT'})` : '비동기화 — 서버에서 return_rdt_bridge.js 실행 확인') + ' (클릭하여 재확인)';
      brEl.innerHTML = `<span class="ret-dot"></span><span>${S.bridgeOnline ? '동기화' : '비동기화'}</span>`;
    }

    const rdtEl = document.getElementById('ret-my-rdt-pill');
    if (rdtEl) {
      const meta = RC().getRdtStatusMeta(S.myRdtSession ? S.myRdtSession.status : 'OFFLINE');
      const msg = (S.myRdtSession && S.myRdtSession.status_message) ? S.myRdtSession.status_message : '클릭하여 RDT 재연결';
      rdtEl.className = 'ret-pill ' + meta.cls;
      rdtEl.title = msg;
      rdtEl.innerHTML = `<span class="ret-dot"></span><span>${esc(meta.label)}</span>`;
    }
  }

  function renderSessionsStripOnly() {
    const el = document.getElementById('ret-sessions-strip');
    if (!el) return;
    if (!S.allRdtSessions.length) {
      el.innerHTML = '<strong style="color:var(--ms-navy);">작업자 RDT 세션:</strong> <span style="color:var(--text-muted);">연결된 RDT 세션이 없습니다. 상단 [RDT 재연결]로 접속하세요.</span>';
      return;
    }
    const chips = S.allRdtSessions.map((s) => {
      const meta = RC().getRdtStatusMeta(s.status);
      return `<span class="ret-sess-chip" style="border-color:${meta.border};background:${meta.bg};color:${meta.color};" title="${esc(s.status_message || '')}">
        <span class="ret-dot"></span>
        <span>${esc(s.worker_name || s.worker_id)} (${esc(s.worker_id)})</span>
        <span>· ${esc(meta.label.replace('RDT ', ''))}</span>
      </span>`;
    }).join('');
    el.innerHTML = `<strong style="color:var(--ms-navy);">활성 RDT 세션:</strong> ${chips}`;
  }

  // ================= 당일 입고 로그 로드 & 집계 =================
  async function loadTodayLogs(showNotify) {
    const sk = encodeURIComponent(S.storerkey);
    const sd = encodeURIComponent(S.scanDate);
    try {
      const rows = await sceFetchAll(
        `return_inbound_logs?storerkey=eq.${sk}&scan_date=eq.${sd}&order=id.desc`,
        10000
      );
      S.todayLogs = Array.isArray(rows) ? rows : [];
      recomputeTodayMetrics();
      renderTabs();
      renderCurrentTabBody();
      if (showNotify) toast('최신 현황을 불러왔습니다.');
    } catch (err) {
      toast('입고 현황 조회 실패: ' + err.message, 'err');
    }
  }

  async function refreshTodayRdtQueueQuiet() {
    const sk = encodeURIComponent(S.storerkey);
    const sd = encodeURIComponent(S.scanDate);
    try {
      const rows = await sceFetchAll(
        `return_inbound_logs?storerkey=eq.${sk}&scan_date=eq.${sd}&order=id.desc`,
        10000
      );
      if (!Array.isArray(rows)) return;
      const prevSig = `${S.todayLogs.length}|${S.rdtCounts.done}|${S.rdtCounts.dup}|${S.rdtCounts.pending}|${S.rdtCounts.error}`;
      S.todayLogs = rows;
      recomputeTodayMetrics();
      const nextSig = `${S.todayLogs.length}|${S.rdtCounts.done}|${S.rdtCounts.dup}|${S.rdtCounts.pending}|${S.rdtCounts.error}`;
      if (prevSig !== nextSig) {
        updateScanTabSummaryAndTable();
      }
    } catch (e) {}
  }

  function recomputeTodayMetrics() {
    const sum = { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 };
    const rdt = { done: 0, dup: 0, pending: 0, error: 0 };
    for (const r of S.todayLogs) {
      sum.total++;
      if (r.is_cs_check) sum.cs++;
      const b = String(r.brand || '').toUpperCase();
      if (b === 'HM') sum.hm++;
      else if (b === 'COS') sum.cos++;
      else if (b === 'ARK') sum.ark++;
      else if (b === 'AOS') sum.aos++;
      else sum.unclass++;

      const rs = String(r.rdt_status || '').toUpperCase();
      if (rs === 'DONE') rdt.done++;
      else if (rs === 'DUPLICATE') rdt.dup++;
      else if (rs === 'ERROR') rdt.error++;
      else if (rs === 'PENDING' || rs === 'PROCESSING') rdt.pending++;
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
          <span id="ret-bridge-pill" class="ret-pill" onclick="window._retIn.checkBridge()" title="Return RDT 브릿지 상태 확인">
            <span class="ret-dot"></span><span>확인 중</span>
          </span>
          <span id="ret-my-rdt-pill" class="ret-pill" onclick="window._retIn.openRdtReconnectModal()" title="내 RDT 세션 상태 (클릭하여 재연결)">
            <span class="ret-dot"></span><span>RDT 확인 중</span>
          </span>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button class="btn btn-navy" onclick="window._retIn.openRdtReconnectModal()">RDT 재연결</button>
          <button class="btn btn-outline" onclick="window._retIn.printQuickBrandBarcodes()">브랜드 퀵 바코드</button>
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
      { id: 'HANJIN', label: `한진 리스트 업로드 (${S.hanjinRows.length.toLocaleString()})` },
      { id: 'CS_CHECK', label: `CS Check (${waitCsCnt > 0 ? `대기 ${waitCsCnt}` : S.csHolds.length})` },
      { id: 'HISTORY', label: '이력 / 데일리 리포트' }
    ];
    el.innerHTML = tabs.map((t) =>
      `<button class="ret-tab ${S.currentTab === t.id ? 'active' : ''}" onclick="window._retIn.switchTab('${t.id}')">${esc(t.label)}</button>`
    ).join('');
  }

  function renderCurrentTabBody() {
    if (S.currentTab === 'SCAN') renderScanTab();
    else if (S.currentTab === 'HANJIN') renderHanjinTab();
    else if (S.currentTab === 'CS_CHECK') renderCsTab();
    else loadAndRenderHistoryTab();
  }

  // ================= 배지 헬퍼 =================
  function brandChipHtml(brand) {
    const m = RC().getBrandMeta(brand);
    return `<span class="ret-chip" style="background:${m.bg};color:${m.text};border:1px solid ${m.border};">${esc(m.label)}</span>`;
  }

  function rdtStatusChipHtml(status, msg) {
    const s = String(status || '').toUpperCase();
    const titleAttr = msg ? ` title="${esc(msg)}"` : '';
    if (s === 'DONE') return `<span class="ret-chip ret-chip-ok"${titleAttr}>완료</span>`;
    if (s === 'DUPLICATE') return `<span class="ret-chip ret-chip-warn"${titleAttr}>기등록</span>`;
    if (s === 'PROCESSING') return `<span class="ret-chip ret-chip-blue"${titleAttr}>전송 중</span>`;
    if (s === 'PENDING') return `<span class="ret-chip ret-chip-wait"${titleAttr}>대기</span>`;
    if (s === 'ERROR') return `<span class="ret-chip ret-chip-err"${titleAttr}>오류</span>`;
    return `<span class="ret-chip ret-chip-wait"${titleAttr}>${esc(s)}</span>`;
  }

  function classifySourceLabel(src) {
    if (src === 'HANJIN_LIST') return '한진 리스트';
    if (src === 'RANGE') return '대역대';
    if (src === 'MANUAL') return '수동 분류';
    if (src === 'BACKFILL') return '자동 보정';
    return '미분류';
  }

  // ================= 탭 1: 입고 스캔 =================
  function renderScanSummaryInnerHtml() {
    const s = S.todaySummary;
    const r = S.rdtCounts;
    return `
      <div class="ret-summary-hd">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:13.5px;color:var(--ms-navy);">일별 · 브랜드별 입고 현황</strong>
          <input type="date" id="ret-scan-date" value="${esc(S.scanDate)}" style="height:28px;padding:0 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;" onchange="window._retIn.onScanDateChange(this.value)">
          ${S.scanDate !== RC().todayYMD() ? '<span class="ret-chip ret-chip-warn">과거 일자 조회 중</span>' : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" onclick="window._retIn.copyTodayDailyReport()">데일리 리포트 복사</button>
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportTodayExcel()">엑셀(.xlsx)</button>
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

      <div class="ret-rdt-bar">
        <div class="ret-rdt-metrics">
          <strong style="color:var(--ms-navy);">RDT Get Digital RET 현황:</strong>
          <span>완료 <strong style="color:#059669;">${r.done.toLocaleString()}</strong></span>
          <span>기등록 <strong style="color:#B45309;">${r.dup.toLocaleString()}</strong></span>
          <span>대기 <strong style="color:${r.pending > 0 ? '#0284C7' : '#64748B'};">${r.pending.toLocaleString()}</strong></span>
          <span>오류 <strong style="color:${r.error > 0 ? '#DC2626' : '#64748B'};">${r.error.toLocaleString()}</strong></span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${r.error > 0 ? `<button class="btn btn-danger-outline btn-sm" onclick="window._retIn.retryTodayRdtErrors()">RDT 오류 재전송 (${r.error})</button>` : ''}
          ${(r.pending + r.error) > 0 ? `<button class="btn btn-outline btn-sm" onclick="window._retIn.reassignPendingToMe()" title="미처리·오류 큐를 현재 로그인한 내 RDT 세션으로 일괄 배정하여 즉시 전송합니다">미처리 내 RDT로 일괄 전송 (${r.pending + r.error})</button>` : ''}
        </div>
      </div>
    `;
  }

  function renderScanHeroInnerHtml() {
    const r = S.lastResult;
    if (!r) {
      return `
        <div class="ret-hero-badge" style="background:#E2E8F0;color:#475569;">대기</div>
        <div>
          <div style="font-size:15px;font-weight:800;color:var(--ms-navy);">반품 택배 송장 바코드를 스캔해 주세요.</div>
          <div style="font-size:12px;color:var(--text-sub);margin-top:3px;">1회 스캔으로 입고 증빙 · 브랜드 분류 · CS Check · RDT 리시빙 큐 적재가 동시에 실행됩니다.</div>
        </div>
      `;
    }
    if (r.kind === 'OK') {
      const m = RC().getBrandMeta(r.brand);
      return `
        <div class="ret-hero-badge" style="background:${m.bg};border-color:${m.border};color:${m.text};">${esc(m.label)}</div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <strong style="font-size:17px;font-family:Consolas,monospace;color:var(--ms-navy);">${esc(r.trackingNo)}</strong>
            <span class="ret-chip ret-chip-blue">${esc(r.carrier)}</span>
            <span class="ret-chip ret-chip-ok">${esc(classifySourceLabel(r.source))}</span>
            ${r.isCsCheck ? '<span class="ret-chip ret-chip-cs">CS Check 적중</span>' : ''}
          </div>
          <div style="font-size:12.5px;font-weight:700;color:#065F46;">
            입고 등록 및 RDT 전송 대기 완료${r.csMemo ? ` · 전달: ${esc(r.csMemo)}` : ''}
          </div>
        </div>
      `;
    }
    if (r.kind === 'DUP') {
      return `
        <div class="ret-hero-badge" style="background:#FEF3C7;border-color:#D97706;color:#92400E;font-size:20px;">중복</div>
        <div style="flex:1;">
          <div style="font-size:15px;font-weight:800;color:#92400E;">${esc(r.trackingNo)} — 이미 입고 스캔된 송장</div>
          <div style="font-size:12px;color:#78350F;margin-top:3px;">${esc(r.detail || '')}</div>
        </div>
      `;
    }
    return `
      <div class="ret-hero-badge" style="background:#FEE2E2;border-color:#DC2626;color:#B91C1C;font-size:20px;">오스캔</div>
      <div style="flex:1;">
        <div style="font-size:15px;font-weight:800;color:#B91C1C;">${esc(r.message || '반품 송장이 아닙니다.')}</div>
        <div style="font-size:12px;color:#7F1D1D;margin-top:3px;">반품 박스 위의 택배 송장 바코드(10~12자리 숫자)를 정확히 스캔해 주세요.</div>
      </div>
    `;
  }

  function renderScanTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const heroCls = !S.lastResult ? '' : (S.lastResult.kind === 'ERR' ? ' err' : (S.lastResult.kind === 'DUP' ? ' dup' : (S.lastResult.isCsCheck ? ' cs' : '')));

    body.innerHTML = `
      <div id="ret-summary-card" class="ret-summary-card">${renderScanSummaryInnerHtml()}</div>

      <div id="ret-sessions-strip" class="ret-sessions-strip"></div>

      <div class="ret-scan-panel">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13px;color:var(--ms-navy);">반품 송장 스캔 입력</strong>
            <button id="ret-tts-btn" class="btn btn-outline btn-sm" onclick="window._retIn.toggleTts()">
              ${S.ttsEnabled ? '🔊 브랜드 음성 ON' : '🔇 브랜드 음성 OFF'}
            </button>
          </div>
          <input type="text" id="ret-pc-scan-input" class="ret-scan-input" placeholder="송장 바코드 스캔 후 Enter" autocomplete="off" onkeydown="if(event.key==='Enter'){event.preventDefault();window._retIn.handlePcScan();}">
          <div style="font-size:11px;color:var(--text-muted);margin-top:5px;">
            ※ 10~12자리 숫자 송장 외 바코드 스캔 시 대형 경고음으로 자동 차단됩니다.
          </div>
        </div>
        <div id="ret-scan-hero" class="ret-hero${heroCls}">${renderScanHeroInnerHtml()}</div>
      </div>

      <div id="ret-mt-today-logs"></div>
    `;

    renderSessionsStripOnly();
    renderTodayLogsTable();

    setTimeout(() => {
      const inp = document.getElementById('ret-pc-scan-input');
      if (inp && !S.lockedModal && !document.querySelector('.modal-backdrop.open')) inp.focus();
    }, 60);
  }

  function updateScanTabSummaryAndTable() {
    const sumEl = document.getElementById('ret-summary-card');
    if (sumEl) sumEl.innerHTML = renderScanSummaryInnerHtml();
    const heroEl = document.getElementById('ret-scan-hero');
    if (heroEl) {
      const heroCls = !S.lastResult ? '' : (S.lastResult.kind === 'ERR' ? ' err' : (S.lastResult.kind === 'DUP' ? ' dup' : (S.lastResult.isCsCheck ? ' cs' : '')));
      heroEl.className = 'ret-hero' + heroCls;
      heroEl.innerHTML = renderScanHeroInnerHtml();
    }
    renderTabs();
    renderTodayLogsTable();
  }

  function renderTodayLogsTable() {
    if (!window.MWMS_TABLE || !document.getElementById('ret-mt-today-logs')) return;
    window.MWMS_TABLE.render('ret-mt-today-logs', {
      tableId: 'ret_today_inbound_logs',
      maxHeight: '50vh',
      emptyText: '해당 일자에 입고 스캔된 내역이 없습니다.',
      toolbarLeftHtml: `<strong style="color:var(--ms-navy);">입고 스캔 실시간 내역 (${esc(S.scanDate)})</strong>`,
      toolbarRightHtml: '<span style="font-size:11px;color:var(--text-muted);">※ 브랜드 변경 버튼으로 오분류·미분류 즉시 보정 가능</span>',
      rows: S.todayLogs,
      columns: [
        { key: 'scanned_at', label: '스캔 시각', width: 92, getValue: (r) => RC().formatHMS(r.scanned_at), renderHtml: (r) => `<span style="font-variant-numeric:tabular-nums;color:var(--text-sub);">${RC().formatHMS(r.scanned_at)}</span>` },
        { key: 'tracking_no', label: '송장번호', width: 142, renderHtml: (r) => `<strong style="font-family:Consolas,monospace;">${esc(r.tracking_no)}</strong>` },
        { key: 'brand', label: '브랜드', width: 82, renderHtml: (r) => brandChipHtml(r.brand) },
        { key: 'carrier', label: '택배사', width: 72, getValue: (r) => r.carrier || '-' },
        { key: 'classify_source', label: '분류 기준', width: 92, getValue: (r) => classifySourceLabel(r.classify_source) },
        {
          key: 'is_cs_check', label: 'CS Check', width: 92,
          getValue: (r) => r.is_cs_check ? 'CS Check' : '',
          renderHtml: (r) => r.is_cs_check ? `<span class="ret-chip ret-chip-cs" title="${esc(r.cs_memo || '')}">CS Check</span>` : '-'
        },
        { key: 'cs_memo', label: 'CS 전달내용', width: 170, getValue: (r) => r.cs_memo || '-', renderHtml: (r) => `<span style="font-size:11.5px;color:${r.is_cs_check ? '#B91C1C' : 'var(--text-muted)'};font-weight:${r.is_cs_check ? '700' : '400'};">${esc(r.cs_memo || '-')}</span>` },
        { key: 'worker_name', label: '작업자', width: 98, getValue: (r) => r.worker_name || r.worker_id },
        { key: 'rdt_status', label: 'RDT 상태', width: 86, renderHtml: (r) => rdtStatusChipHtml(r.rdt_status, r.rdt_message) },
        { key: 'rdt_message', label: 'RDT 결과', width: 165, getValue: (r) => r.rdt_message || '-', renderHtml: (r) => `<span style="font-size:11px;color:var(--text-sub);">${esc(r.rdt_message || '-')}</span>` },
        {
          key: '_edit', label: '브랜드 변경', width: 94, filterable: false, getValue: () => '',
          renderHtml: (r) => `<select style="height:24px;font-size:11px;border:1px solid var(--border);border-radius:3px;" onchange="window._retIn.changeLogBrand(${r.id}, this.value)">
            ${['HM','COS','ARK','AOS','미분류'].map((b) => `<option value="${b}" ${r.brand === b ? 'selected' : ''}>${b}</option>`).join('')}
          </select>`
        }
      ]
    });
  }

  // ================= PC 송장 스캔 처리 =================
  async function handlePcScan() {
    if (S.isScanning || S.lockedModal) return;
    const inp = document.getElementById('ret-pc-scan-input');
    if (!inp) return;
    const raw = inp.value.trim();
    inp.value = '';
    if (!raw) return;

    // 날짜가 오늘이 아닌 경우 오늘로 자동 전환
    const today = RC().todayYMD();
    if (S.scanDate !== today) {
      S.scanDate = today;
      await loadTodayLogs(false);
    }

    // 1. 송장 형식 검증 (오스캔 강력 차단)
    const val = RC().validateTracking(raw);
    if (!val.ok) {
      RC().stopTTS();
      RC().playMisscanSiren();
      S.lastResult = { kind: 'ERR', message: val.message };
      updateScanTabSummaryAndTable();
      inp.focus();
      return;
    }

    const trackingNo = val.trackingNo;

    // 2. 브랜드 자동 판별 (한진 리스트 -> 롯데 대역대)
    const cls = RC().classifyTracking(trackingNo, S.hanjinMap, S.brandRules);
    if (!cls.matched) {
      // 미분류 -> 즉시 브랜드 선택 팝업 (4개 버튼 + 퀵 바코드)
      openUnclassifiedBrandModal(trackingNo);
      return;
    }

    await commitInboundScan(trackingNo, cls.carrier, cls.brand, cls.source);
  }

  async function commitInboundScan(trackingNo, carrier, brand, source) {
    S.isScanning = true;
    try {
      const u = getUser();
      const res = await window.sceFetch('rpc/return_scan_inbound', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_tracking_no: trackingNo,
          p_carrier: carrier,
          p_brand: brand,
          p_classify_source: source,
          p_worker_id: u.login_id || 'PC',
          p_worker_name: u.display_name || u.login_id || 'PC'
        })
      });

      S.isScanning = false;

      if (res && res.ok) {
        S.lastResult = {
          kind: 'OK',
          trackingNo: res.tracking_no,
          carrier: res.carrier,
          brand: res.brand,
          source: res.classify_source,
          isCsCheck: !!res.is_cs_check,
          csOrderNo: res.cs_order_no || '',
          csMemo: res.cs_memo || ''
        };

        // 로컬 리스트 선반영
        S.todayLogs.unshift({
          id: res.id,
          scan_date: res.scan_date,
          tracking_no: res.tracking_no,
          carrier: res.carrier,
          brand: res.brand,
          classify_source: res.classify_source,
          is_cs_check: !!res.is_cs_check,
          cs_order_no: res.cs_order_no || '',
          cs_memo: res.cs_memo || '',
          worker_id: u.login_id || 'PC',
          worker_name: u.display_name || u.login_id || 'PC',
          scanned_at: new Date().toISOString(),
          rdt_status: 'PENDING',
          rdt_worker_id: u.login_id || 'PC',
          rdt_message: ''
        });
        recomputeTodayMetrics();
        updateScanTabSummaryAndTable();

        if (res.is_cs_check) {
          RC().playCsCheckAlarm();
          RC().speakText('씨에스 체크 건입니다. 별도 보관하세요.', S.ttsEnabled, 1.15);
          openCsCheckLockModal(res);
          // CS 상태 캐시 동기화
          const cachedCs = S.csMap.get(res.tracking_no);
          if (cachedCs && cachedCs.status === 'WAITING') {
            cachedCs.status = 'ARRIVED';
            cachedCs.arrived_at = new Date().toISOString();
            cachedCs.arrived_worker = u.display_name || u.login_id || 'PC';
          }
          return;
        }

        RC().playOkBeep();
        RC().speakBrand(res.brand, S.ttsEnabled);
      } else if (res && res.code === 'DUPLICATE') {
        RC().stopTTS();
        RC().playDupBeep();
        const ex = res.existing || {};
        const detail = `최초 스캔: ${ex.scan_date || ''} ${RC().formatHMS(ex.scanned_at)} · 작업자: ${ex.worker_name || ex.worker_id || '-'} · 브랜드: ${ex.brand || '-'}`;
        S.lastResult = { kind: 'DUP', trackingNo, detail };
        updateScanTabSummaryAndTable();
      } else {
        RC().playMisscanSiren();
        S.lastResult = { kind: 'ERR', message: (res && res.message) ? res.message : '스캔 처리 실패' };
        updateScanTabSummaryAndTable();
      }
    } catch (err) {
      S.isScanning = false;
      RC().playMisscanSiren();
      S.lastResult = { kind: 'ERR', message: '통신 오류: ' + err.message };
      updateScanTabSummaryAndTable();
    }

    if (!S.lockedModal) {
      const inp = document.getElementById('ret-pc-scan-input');
      if (inp) inp.focus();
    }
  }

  // ================= 미분류 브랜드 즉시 선택 모달 =================
  function ensureUnclassModal() {
    if (document.getElementById('modal-ret-unclass')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-unclass';
    div.innerHTML = `
      <div class="modal" style="max-width:440px;">
        <div class="modal-hd">
          <span>미분류 송장 — 브랜드 선택</span>
          <button class="modal-close" onclick="window._retIn.cancelUnclassModal()">&times;</button>
        </div>
        <div class="modal-bd">
          <div style="text-align:center;margin-bottom:8px;">
            <div style="font-size:12px;color:var(--text-sub);margin-bottom:3px;">송장번호</div>
            <div id="ret-unc-tracking" style="font-size:20px;font-weight:900;font-family:Consolas,monospace;color:var(--ms-navy);">-</div>
            <div style="font-size:12px;color:#B45309;font-weight:700;margin-top:4px;">실물 브랜드를 선택하거나 브랜드 퀵 바코드를 스캔하세요.</div>
          </div>

          <input type="text" id="ret-unc-quick-inp" class="form-control" style="text-align:center;font-family:Consolas,monospace;font-weight:800;margin-bottom:8px;" placeholder="브랜드 퀵 바코드 스캔 (BRAND_HM / COS / ARK / AOS)" onkeydown="if(event.key==='Enter'){event.preventDefault();window._retIn.handleUnclassQuickScan();}">

          <div class="ret-brand-pick-grid">
            <button class="ret-brand-pick-btn" style="background:#FEE2E2;border-color:#DC2626;color:#991B1B;" onclick="window._retIn.selectUnclassBrand('HM')">HM</button>
            <button class="ret-brand-pick-btn" style="background:#E2E8F0;border-color:#0F172A;color:#0F172A;" onclick="window._retIn.selectUnclassBrand('COS')">COS</button>
            <button class="ret-brand-pick-btn" style="background:#DCFCE7;border-color:#15803D;color:#14532D;" onclick="window._retIn.selectUnclassBrand('ARK')">ARK</button>
            <button class="ret-brand-pick-btn" style="background:#EDE9FE;border-color:#7C3AED;color:#5B21B6;" onclick="window._retIn.selectUnclassBrand('AOS')">AOS</button>
          </div>
        </div>
        <div class="modal-ft" style="justify-content:space-between;">
          <button class="btn btn-outline" onclick="window._retIn.selectUnclassBrand('미분류')">미분류 보류</button>
          <button class="btn btn-danger-outline" onclick="window._retIn.cancelUnclassModal()">취소</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openUnclassifiedBrandModal(trackingNo) {
    ensureUnclassModal();
    S.lockedModal = true;
    S.pendingUnclassTracking = trackingNo;
    document.getElementById('ret-unc-tracking').textContent = trackingNo;
    const qInp = document.getElementById('ret-unc-quick-inp');
    if (qInp) qInp.value = '';
    RC().playPromptTone();
    RC().speakText('브랜드를 선택하세요', S.ttsEnabled, 1.2);
    window.openModal('modal-ret-unclass');
    setTimeout(() => { if (qInp) qInp.focus(); }, 60);
  }

  function handleUnclassQuickScan() {
    const qInp = document.getElementById('ret-unc-quick-inp');
    if (!qInp) return;
    const val = qInp.value.trim();
    qInp.value = '';
    const brand = RC().parseQuickBrandBarcode(val);
    if (brand) {
      selectUnclassBrand(brand);
    } else {
      RC().playMisscanSiren();
      toast('유효한 브랜드 퀵 바코드가 아닙니다. (BRAND_HM / COS / ARK / AOS)', 'err');
    }
  }

  async function selectUnclassBrand(brand) {
    const tn = S.pendingUnclassTracking;
    S.pendingUnclassTracking = '';
    S.lockedModal = false;
    window.closeModal('modal-ret-unclass');
    if (!tn) return;
    const isManual = brand !== '미분류';
    const carrier = (brand === 'ARK' || brand === 'AOS') ? '한진' : ((brand === 'HM' || brand === 'COS') ? '롯데' : '미확인');
    await commitInboundScan(tn, carrier, brand, isManual ? 'MANUAL' : 'UNCLASSIFIED');
  }

  function cancelUnclassModal() {
    S.pendingUnclassTracking = '';
    S.lockedModal = false;
    window.closeModal('modal-ret-unclass');
    const inp = document.getElementById('ret-pc-scan-input');
    if (inp) inp.focus();
  }

  // ================= CS Check 강제 잠금 팝업 =================
  function ensureCsLockModal() {
    if (document.getElementById('modal-ret-cs-lock')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-cs-lock';
    div.innerHTML = `
      <div class="modal ret-cs-modal">
        <div class="modal-hd">
          <span>CS Check — 별도 보관 대상</span>
        </div>
        <div class="modal-bd">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span id="ret-csl-brand"></span>
            <span class="ret-chip ret-chip-ok">입고 증빙 · RDT 전송 대기 완료</span>
          </div>
          <div style="font-size:13px;color:var(--text-sub);">송장번호: <strong id="ret-csl-tracking" style="font-family:Consolas,monospace;font-size:16px;color:var(--ms-navy);"></strong></div>
          <div style="font-size:13px;color:var(--text-sub);margin-top:4px;">주문번호: <strong id="ret-csl-order" style="font-family:Consolas,monospace;color:var(--ms-navy);"></strong></div>
          <div style="font-size:12px;font-weight:800;color:#DC2626;margin-top:10px;">CS 전달 내용</div>
          <div id="ret-csl-memo" class="ret-cs-memo-box">-</div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-primary" style="width:100%;height:42px;background:#DC2626;font-size:15px;" onclick="window._retIn.closeCsLockModal()">확인 및 별도 보관 완료</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openCsCheckLockModal(res) {
    ensureCsLockModal();
    S.lockedModal = true;
    document.getElementById('ret-csl-brand').innerHTML = brandChipHtml(res.brand);
    document.getElementById('ret-csl-tracking').textContent = res.tracking_no || '-';
    document.getElementById('ret-csl-order').textContent = res.cs_order_no || '-';
    document.getElementById('ret-csl-memo').textContent = res.cs_memo || '별도 보관 요청 건입니다.';
    window.openModal('modal-ret-cs-lock');
  }

  function closeCsLockModal() {
    S.lockedModal = false;
    window.closeModal('modal-ret-cs-lock');
    const inp = document.getElementById('ret-pc-scan-input');
    if (inp) inp.focus();
  }

  // ================= 브랜드 수동 변경 / RDT 재전송 / 일괄 대리 전송 =================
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
        if (S.currentTab === 'SCAN') await loadTodayLogs(false);
        else await loadAndRenderHistoryTab();
      }
    } catch (err) {
      toast('브랜드 변경 실패: ' + err.message, 'err');
    }
  }

  async function retryTodayRdtErrors(targetDate) {
    const dt = targetDate || S.scanDate;
    const u = getUser();
    try {
      const cnt = await window.sceFetch('rpc/return_retry_rdt_errors', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_scan_date: dt,
          p_assign_worker_id: u.login_id || null
        })
      });
      toast(`RDT 오류 ${cnt || 0}건 재전송 대기열에 등록되었습니다.`);
      if (S.currentTab === 'SCAN') await loadTodayLogs(false);
      else await loadAndRenderHistoryTab();
    } catch (err) {
      toast('재전송 실패: ' + err.message, 'err');
    }
  }

  async function reassignPendingToMe() {
    const u = getUser();
    const myId = String(u.login_id || '').trim().toUpperCase();
    if (!myId) return;
    if (!confirm(`[${S.scanDate}]의 모든 RDT 대기·오류 건을 현재 내 RDT 세션(${myId})으로 배정해 일괄 전송하시겠습니까?`)) return;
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

  // ================= 탭 2: 한진 리스트 업로드 =================
  async function renderHanjinTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    // 최근 30일 스캔된 송장 매핑 맵 구성 (미입고 표시용)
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
        _stLabel: !hit ? '미입고' : (isMismatch ? `브랜드 불일치(${hit.brand})` : '입고 완료'),
        _scanAt: hit ? RC().formatDT(hit.scanned_at) : '-',
        _scanWorker: hit ? (hit.worker_name || '-') : '-'
      });
    }).filter((row) => {
      if (S.hanjinDateFilter !== 'ALL' && row.upload_date !== S.hanjinDateFilter) return false;
      if (S.hanjinStatusFilter !== 'ALL' && row._stCode !== S.hanjinStatusFilter) return false;
      if (q && !`${row.tracking_no} ${row.brand} ${row.contract_no} ${row.delivery_date} ${row.outbound_no} ${row.reservation_no}`.toLowerCase().includes(q)) return false;
      return true;
    });

    body.innerHTML = `
      <div id="ret-hj-drop" class="ret-dropzone" onclick="document.getElementById('ret-hj-file').click()">
        <input type="file" id="ret-hj-file" accept=".xlsx,.xls" style="display:none;" onchange="window._retIn.onHanjinFileSelected(event)">
        <div style="font-size:15px;font-weight:900;color:var(--ms-navy);margin-bottom:4px;">한진 반품 리스트 엑셀(.xlsx) 업로드</div>
        <div style="font-size:12px;color:var(--text-sub);">
          원본 파일(<code>YYYYMMDD_H&M 반품리스트.xlsx</code>)을 클릭하거나 이곳으로 드래그&amp;드롭하세요. (별도 가공 불필요 · 계약번호 기준 AOS/ARK 자동 매핑 · 미분류 자동 보정)
        </div>
      </div>

      <div class="ret-filter-bar" style="justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <select onchange="window._retIn.setHanjinFilter('date', this.value)">
            <option value="ALL" ${S.hanjinDateFilter === 'ALL' ? 'selected' : ''}>전체 업로드일 (최근 30일)</option>
            ${dateOpts}
          </select>
          <select onchange="window._retIn.setHanjinFilter('status', this.value)">
            <option value="ALL" ${S.hanjinStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
            <option value="UNSCANNED" ${S.hanjinStatusFilter === 'UNSCANNED' ? 'selected' : ''}>미입고만</option>
            <option value="SCANNED" ${S.hanjinStatusFilter === 'SCANNED' ? 'selected' : ''}>입고 완료만</option>
            <option value="MISMATCH" ${S.hanjinStatusFilter === 'MISMATCH' ? 'selected' : ''}>브랜드 불일치만</option>
          </select>
          <input type="text" value="${esc(S.hanjinQuery)}" placeholder="송장번호 / 계약번호 / 출고번호 검색" style="width:240px;" oninput="window._retIn.setHanjinFilter('q', this.value)">
        </div>
        <div style="font-size:12px;font-weight:700;color:var(--text-sub);">
          입고 완료 <strong style="color:#059669;">${scannedCnt.toLocaleString()}</strong> ·
          미입고 <strong style="color:${unscannedCnt > 0 ? '#DC2626' : '#64748B'};">${unscannedCnt.toLocaleString()}</strong>
          ${mismatchCnt > 0 ? ` · 불일치 <strong style="color:#D97706;">${mismatchCnt}</strong>` : ''}
        </div>
      </div>

      <div id="ret-mt-hanjin"></div>
    `;

    // Drag & Drop 바인딩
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
      window.MWMS_TABLE.render('ret-mt-hanjin', {
        tableId: 'ret_hanjin_manifest',
        maxHeight: '54vh',
        emptyText: '업로드된 한진 반품 리스트가 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">한진 반품 리스트 (${enriched.length.toLocaleString()}건)</strong>`,
        rows: enriched,
        columns: [
          {
            key: '_stLabel', label: '입고 여부', width: 112,
            renderHtml: (r) => r._stCode === 'UNSCANNED'
              ? '<span class="ret-chip ret-chip-err">미입고</span>'
              : (r._stCode === 'MISMATCH' ? `<span class="ret-chip ret-chip-warn">${esc(r._stLabel)}</span>` : '<span class="ret-chip ret-chip-ok">입고 완료</span>')
          },
          { key: 'tracking_no', label: '운송장번호', width: 138, renderHtml: (r) => `<strong style="font-family:Consolas,monospace;">${esc(r.tracking_no)}</strong>` },
          { key: 'brand', label: '브랜드', width: 76, renderHtml: (r) => brandChipHtml(r.brand) },
          { key: 'contract_no', label: '계약번호', width: 92 },
          { key: 'delivery_date', label: '배송일자', width: 96 },
          { key: 'pickup_date', label: '집하일자', width: 96 },
          { key: 'reservation_no', label: '예약번호', width: 112, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(r.reservation_no || '-')}</span>` },
          { key: 'outbound_no', label: '출고번호', width: 190, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-size:11px;">${esc(r.outbound_no || '-')}</span>` },
          { key: 'upload_date', label: '업로드일', width: 96 },
          { key: '_scanAt', label: '입고 시각', width: 136, renderHtml: (r) => `<span style="font-size:11.5px;color:var(--text-sub);">${esc(r._scanAt)}</span>` },
          { key: '_scanWorker', label: '작업자', width: 90 }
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
      if (!rawRows.length) {
        toast('엑셀 파일에 데이터가 없습니다.', 'err');
        return;
      }

      // 계약번호 -> 브랜드 규칙 맵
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
        toast('유효한 운송장번호를 찾을 수 없습니다. 컬럼명(운송장번호, 수하인 계약번호)을 확인해 주세요.', 'err');
        return;
      }

      for (let i = 0; i < items.length; i += 300) {
        await window.sceFetch('return_hanjin_manifest?on_conflict=storerkey,tracking_no', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(items.slice(i, i + 300))
        });
      }

      // 기존 미분류 스캔 건 자동 소급 보정
      const bf = await window.sceFetch('rpc/return_backfill_from_hanjin', {
        method: 'POST',
        body: JSON.stringify({ p_storerkey: S.storerkey, p_days_back: 14 })
      }).catch(() => null);

      await Promise.all([loadMasters(), loadTodayLogs(false)]);
      const aosCnt = items.filter((x) => x.brand === 'AOS').length;
      const arkCnt = items.filter((x) => x.brand === 'ARK').length;
      const bfMsg = (bf && bf.backfilled_count > 0) ? ` · 미분류 ${bf.backfilled_count}건 자동 보정` : '';
      toast(`한진 리스트 ${items.length}건 업로드 완료 (AOS ${aosCnt} / ARK ${arkCnt}${bfMsg})`);
      renderHanjinTab();
    } catch (err) {
      toast('한진 엑셀 업로드 실패: ' + err.message, 'err');
    }
  }

  // ================= 탭 3: CS Check 관리 =================
  function renderCsTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const q = S.csQuery.trim().toLowerCase();
    const filtered = S.csHolds.filter((c) => {
      if (S.csStatusFilter !== 'ALL' && c.status !== S.csStatusFilter) return false;
      if (q && !`${c.tracking_no} ${c.order_no} ${c.memo} ${c.brand} ${c.arrived_worker}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((c) => Object.assign({}, c, {
      _stLabel: c.status === 'WAITING' ? '입고 대기' : (c.status === 'ARRIVED' ? '입고 확인' : '인계 완료')
    }));

    body.innerHTML = `
      <div class="ret-summary-card" style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
          <strong style="font-size:13px;color:var(--ms-navy);">CS Check 별도 보관 건 등록</strong>
          <span style="font-size:11.5px;color:var(--text-muted);">엑셀에서 [송장번호 / 주문번호 / 전달내용] 열을 복사해 그대로 붙여넣으세요. (하이픈 자동 제거)</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 160px;gap:10px;align-items:stretch;">
          <textarea id="ret-cs-paste" class="form-control" style="height:84px;padding:8px 10px;font-family:Consolas,monospace;font-size:12px;line-height:1.45;resize:vertical;" placeholder="410001234567&#9;ORD12345&#9;CS 확인 요청 - 별도 보관&#10;560082857132&#9;ORD67890&#9;파손 사진 촬영 필요"></textarea>
          <button class="btn btn-primary" style="height:auto;font-size:13.5px;" onclick="window._retIn.submitCsBulk()">CS Check<br>일괄 등록</button>
        </div>
      </div>

      <div class="ret-filter-bar">
        <select onchange="window._retIn.setCsFilter('status', this.value)">
          <option value="ALL" ${S.csStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
          <option value="WAITING" ${S.csStatusFilter === 'WAITING' ? 'selected' : ''}>입고 대기만</option>
          <option value="ARRIVED" ${S.csStatusFilter === 'ARRIVED' ? 'selected' : ''}>입고 확인만</option>
          <option value="COMPLETED" ${S.csStatusFilter === 'COMPLETED' ? 'selected' : ''}>인계 완료만</option>
        </select>
        <input type="text" value="${esc(S.csQuery)}" placeholder="송장번호 / 주문번호 / 전달내용 검색" style="width:260px;" oninput="window._retIn.setCsFilter('q', this.value)">
      </div>

      <div id="ret-mt-cs"></div>
    `;

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('ret-mt-cs', {
        tableId: 'ret_cs_holds',
        maxHeight: '52vh',
        emptyText: '등록된 CS Check 항목이 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">CS Check 목록 (${filtered.length}건)</strong>`,
        rows: filtered,
        columns: [
          {
            key: '_stLabel', label: '상태', width: 92,
            renderHtml: (c) => c.status === 'WAITING'
              ? '<span class="ret-chip ret-chip-warn">입고 대기</span>'
              : (c.status === 'ARRIVED' ? '<span class="ret-chip ret-chip-cs">입고 확인</span>' : '<span class="ret-chip ret-chip-ok">인계 완료</span>')
          },
          { key: 'tracking_no', label: '송장번호', width: 140, renderHtml: (c) => `<strong style="font-family:Consolas,monospace;">${esc(c.tracking_no)}</strong>` },
          { key: 'brand', label: '브랜드', width: 78, renderHtml: (c) => c.brand ? brandChipHtml(c.brand) : '-' },
          { key: 'order_no', label: '주문번호', width: 130, renderHtml: (c) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(c.order_no || '-')}</span>` },
          { key: 'memo', label: '전달내용', width: 240, renderHtml: (c) => `<span style="font-weight:700;color:#991B1B;">${esc(c.memo || '-')}</span>` },
          { key: 'created_at', label: '등록일시', width: 132, getValue: (c) => RC().formatDT(c.created_at), renderHtml: (c) => `<span style="font-size:11.5px;color:var(--text-sub);">${RC().formatDT(c.created_at)}</span>` },
          { key: 'arrived_at', label: '입고 확인 시각', width: 132, getValue: (c) => RC().formatDT(c.arrived_at), renderHtml: (c) => `<span style="font-size:11.5px;color:#0369A1;font-weight:700;">${RC().formatDT(c.arrived_at)}</span>` },
          { key: 'arrived_worker', label: '확인 작업자', width: 96, getValue: (c) => c.arrived_worker || '-' },
          {
            key: '_act', label: '관리', width: 145, filterable: false, getValue: () => '',
            renderHtml: (c) => `<div style="display:flex;gap:4px;">
              ${c.status !== 'COMPLETED' ? `<button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.markCsCompleted(${c.id})">인계 완료</button>` : ''}
              <button class="btn btn-danger-outline btn-sm" onclick="window._retIn.deleteCsHold(${c.id})">삭제</button>
            </div>`
          }
        ]
      });
    }
  }

  async function submitCsBulk() {
    const ta = document.getElementById('ret-cs-paste');
    const raw = (ta ? ta.value : '').trim();
    if (!raw) {
      toast('등록할 CS Check 내역을 입력해 주세요.', 'err');
      return;
    }

    const lines = raw.split(/\r?\n/);
    const u = getUser();
    const dedup = new Map();

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.includes('\t') ? trimmed.split('\t') : trimmed.split(',');
      const rawTn = (parts[0] || '').trim();
      if (/^(송장|운송장|tracking)/i.test(rawTn)) continue;

      const tn = RC().normalizeTracking(rawTn);
      if (!tn || tn.length < 6) continue;

      const orderNo = (parts[1] || '').trim();
      const memo = parts.slice(2).join(' ').trim();
      const cls = RC().classifyTracking(tn, S.hanjinMap, S.brandRules);

      dedup.set(tn, {
        storerkey: S.storerkey,
        tracking_no: tn,
        order_no: orderNo,
        memo,
        brand: cls.matched ? cls.brand : '',
        status: 'WAITING',
        created_by: u.login_id || ''
      });
    }

    const rows = Array.from(dedup.values());
    if (!rows.length) {
      toast('유효한 송장번호가 인식되지 않았습니다.', 'err');
      return;
    }

    try {
      for (let i = 0; i < rows.length; i += 200) {
        await window.sceFetch('return_cs_holds?on_conflict=storerkey,tracking_no', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(rows.slice(i, i + 200))
        });
      }
      if (ta) ta.value = '';
      await loadMasters();
      renderTabs();
      renderCsTab();
      toast(`CS Check ${rows.length}건이 등록되었습니다.`);
    } catch (err) {
      toast('CS Check 등록 실패: ' + err.message, 'err');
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
      toast('CS Check 인계 완료 처리되었습니다.');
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

  // ================= 탭 4: 이력 / 데일리 리포트 =================
  async function loadAndRenderHistoryTab() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;
    body.innerHTML = '<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">일별 리포트 및 입고 이력을 조회 중입니다...</div>';

    const sk = encodeURIComponent(S.storerkey);
    try {
      const [daily, logs] = await Promise.all([
        window.sceFetch('rpc/return_get_daily_summary', {
          method: 'POST',
          body: JSON.stringify({
            p_storerkey: S.storerkey,
            p_start_date: S.histStartDate,
            p_end_date: S.histEndDate
          })
        }),
        sceFetchAll(
          `return_inbound_logs?storerkey=eq.${sk}&scan_date=gte.${S.histStartDate}&scan_date=lte.${S.histEndDate}&order=id.desc`,
          20000
        )
      ]);
      S.histDailyRows = Array.isArray(daily) ? daily : [];
      S.histLogRows = Array.isArray(logs) ? logs : [];
      renderHistoryTabUI();
    } catch (err) {
      body.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderHistoryTabUI() {
    const body = document.getElementById('ret-tab-body');
    if (!body) return;

    const sumAll = S.histDailyRows.reduce((acc, r) => {
      acc.hm += Number(r.hm_qty) || 0;
      acc.cos += Number(r.cos_qty) || 0;
      acc.ark += Number(r.ark_qty) || 0;
      acc.aos += Number(r.aos_qty) || 0;
      acc.unclass += Number(r.unclass_qty) || 0;
      acc.total += Number(r.total_qty) || 0;
      acc.cs += Number(r.cs_check_qty) || 0;
      return acc;
    }, { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 });

    const q = S.histQuery.trim().toLowerCase();
    const filteredLogs = S.histLogRows.filter((r) => {
      if (S.histBrandFilter !== 'ALL' && r.brand !== S.histBrandFilter) return false;
      if (S.histRdtFilter !== 'ALL' && r.rdt_status !== S.histRdtFilter) return false;
      if (q && !`${r.tracking_no} ${r.brand} ${r.carrier} ${r.worker_name} ${r.worker_id} ${r.cs_memo} ${r.rdt_message}`.toLowerCase().includes(q)) return false;
      return true;
    });

    body.innerHTML = `
      <div class="ret-filter-bar" style="justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong style="font-size:12.5px;color:var(--ms-navy);">조회 기간</strong>
          <input type="date" id="ret-h-from" value="${esc(S.histStartDate)}">
          <span>~</span>
          <input type="date" id="ret-h-to" value="${esc(S.histEndDate)}">
          <button class="btn btn-primary btn-sm" onclick="window._retIn.applyHistRange()">조회</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setHistPreset('TODAY')">오늘</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setHistPreset('WEEK')">최근 7일</button>
          <button class="btn btn-outline btn-sm" onclick="window._retIn.setHistPreset('MONTH')">이번 달</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-navy btn-sm" onclick="window._retIn.copyPeriodDailyReport()">기간 데일리 리포트 복사</button>
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._retIn.exportPeriodExcel()">엑셀(.xlsx) 다운로드</button>
        </div>
      </div>

      <div id="ret-mt-hist-daily" style="margin-bottom:14px;"></div>

      <div class="ret-filter-bar">
        <select onchange="window._retIn.setHistFilter('brand', this.value)">
          <option value="ALL" ${S.histBrandFilter === 'ALL' ? 'selected' : ''}>전체 브랜드</option>
          ${['HM','COS','ARK','AOS','미분류'].map((b) => `<option value="${b}" ${S.histBrandFilter === b ? 'selected' : ''}>${b}</option>`).join('')}
        </select>
        <select onchange="window._retIn.setHistFilter('rdt', this.value)">
          <option value="ALL" ${S.histRdtFilter === 'ALL' ? 'selected' : ''}>전체 RDT 상태</option>
          <option value="DONE" ${S.histRdtFilter === 'DONE' ? 'selected' : ''}>완료</option>
          <option value="DUPLICATE" ${S.histRdtFilter === 'DUPLICATE' ? 'selected' : ''}>기등록</option>
          <option value="PENDING" ${S.histRdtFilter === 'PENDING' ? 'selected' : ''}>대기</option>
          <option value="ERROR" ${S.histRdtFilter === 'ERROR' ? 'selected' : ''}>오류</option>
        </select>
        <input type="text" value="${esc(S.histQuery)}" placeholder="송장번호 / 작업자 / CS 메모 검색" style="width:240px;" oninput="window._retIn.setHistFilter('q', this.value)">
      </div>

      <div id="ret-mt-hist-logs"></div>
    `;

    if (!window.MWMS_TABLE) return;

    window.MWMS_TABLE.render('ret-mt-hist-daily', {
      tableId: 'ret_hist_daily_summary',
      maxHeight: '260px',
      emptyText: '해당 기간의 일별 브랜드 입고 집계 데이터가 없습니다.',
      toolbarLeftHtml: `<strong style="color:var(--ms-navy);">1. 일별 · 브랜드별 입고량 (고객사 데일리 리포트용 — 영구 보관)</strong>`,
      toolbarRightHtml: `<span style="font-size:11.5px;font-weight:700;color:var(--ms-navy);">기간 합계: HM ${sumAll.hm.toLocaleString()} · COS ${sumAll.cos.toLocaleString()} · ARK ${sumAll.ark.toLocaleString()} · AOS ${sumAll.aos.toLocaleString()} · 총 ${sumAll.total.toLocaleString()}건</span>`,
      rows: S.histDailyRows,
      columns: [
        { key: 'scan_date', label: '입고일자', width: 112, renderHtml: (r) => `<strong>${esc(r.scan_date)}</strong>` },
        { key: 'hm_qty', label: 'HM', width: 92, sortType: 'num', renderHtml: (r) => `<strong style="color:#991B1B;">${Number(r.hm_qty || 0).toLocaleString()}</strong>` },
        { key: 'cos_qty', label: 'COS', width: 92, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.cos_qty || 0).toLocaleString()}</strong>` },
        { key: 'ark_qty', label: 'ARK', width: 92, sortType: 'num', renderHtml: (r) => `<strong style="color:#14532D;">${Number(r.ark_qty || 0).toLocaleString()}</strong>` },
        { key: 'aos_qty', label: 'AOS', width: 92, sortType: 'num', renderHtml: (r) => `<strong style="color:#5B21B6;">${Number(r.aos_qty || 0).toLocaleString()}</strong>` },
        { key: 'unclass_qty', label: '미분류', width: 82, sortType: 'num', renderHtml: (r) => `<span style="color:${r.unclass_qty > 0 ? '#D97706' : 'var(--text-muted)'};font-weight:700;">${Number(r.unclass_qty || 0).toLocaleString()}</span>` },
        { key: 'total_qty', label: '합계', width: 105, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;font-size:13.5px;">${Number(r.total_qty || 0).toLocaleString()}</strong>` },
        { key: 'cs_check_qty', label: 'CS Check', width: 92, sortType: 'num', renderHtml: (r) => `<span style="color:${r.cs_check_qty > 0 ? '#DC2626' : 'var(--text-muted)'};font-weight:800;">${Number(r.cs_check_qty || 0).toLocaleString()}</span>` }
      ]
    });

    window.MWMS_TABLE.render('ret-mt-hist-logs', {
      tableId: 'ret_hist_inbound_logs',
      maxHeight: '46vh',
      emptyText: '조건에 맞는 입고 상세 이력이 없습니다.',
      toolbarLeftHtml: `<strong style="color:var(--ms-navy);">2. 반품 입고 증빙 상세 이력 (${filteredLogs.length.toLocaleString()}건)</strong>`,
      rows: filteredLogs,
      columns: [
        { key: 'scan_date', label: '일자', width: 96 },
        { key: 'scanned_at', label: '스캔 일시', width: 136, getValue: (r) => RC().formatDT(r.scanned_at), renderHtml: (r) => `<span style="font-size:11.5px;color:var(--text-sub);">${RC().formatDT(r.scanned_at)}</span>` },
        { key: 'tracking_no', label: '송장번호', width: 140, renderHtml: (r) => `<strong style="font-family:Consolas,monospace;">${esc(r.tracking_no)}</strong>` },
        { key: 'brand', label: '브랜드', width: 82, renderHtml: (r) => brandChipHtml(r.brand) },
        { key: 'carrier', label: '택배사', width: 72 },
        { key: 'classify_source', label: '분류 기준', width: 90, getValue: (r) => classifySourceLabel(r.classify_source) },
        { key: 'is_cs_check', label: 'CS Check', width: 88, getValue: (r) => r.is_cs_check ? 'Y' : '', renderHtml: (r) => r.is_cs_check ? '<span class="ret-chip ret-chip-cs">CS Check</span>' : '-' },
        { key: 'cs_memo', label: 'CS 전달내용', width: 165, getValue: (r) => r.cs_memo || '-' },
        { key: 'worker_name', label: '작업자', width: 96, getValue: (r) => r.worker_name || r.worker_id },
        { key: 'rdt_status', label: 'RDT 상태', width: 84, renderHtml: (r) => rdtStatusChipHtml(r.rdt_status, r.rdt_message) },
        { key: 'rdt_message', label: 'RDT 결과', width: 155, getValue: (r) => r.rdt_message || '-' },
        {
          key: '_edit', label: '브랜드 변경', width: 92, filterable: false, getValue: () => '',
          renderHtml: (r) => `<select style="height:24px;font-size:11px;border:1px solid var(--border);border-radius:3px;" onchange="window._retIn.changeLogBrand(${r.id}, this.value)">
            ${['HM','COS','ARK','AOS','미분류'].map((b) => `<option value="${b}" ${r.brand === b ? 'selected' : ''}>${b}</option>`).join('')}
          </select>`
        }
      ]
    });
  }

  // ================= 데일리 리포트 복사 & 엑셀 다운로드 =================
  async function copyText(text, okMsg) {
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
      toast(okMsg);
    } catch (e) {
      toast('클립보드 복사에 실패했습니다.', 'err');
    }
  }

  function copyTodayDailyReport() {
    const s = S.todaySummary;
    const lines = [
      ['입고일자', 'HM', 'COS', 'ARK', 'AOS', '미분류', '합계', 'CS Check'].join('\t'),
      [S.scanDate, s.hm, s.cos, s.ark, s.aos, s.unclass, s.total, s.cs].join('\t')
    ];
    copyText(lines.join('\r\n'), `[${S.scanDate}] 일별 브랜드 입고 리포트가 복사되었습니다.`);
  }

  function copyPeriodDailyReport() {
    if (!S.histDailyRows.length) { toast('복사할 데이터가 없습니다.', 'err'); return; }
    const lines = [['입고일자', 'HM', 'COS', 'ARK', 'AOS', '미분류', '합계', 'CS Check'].join('\t')];
    S.histDailyRows.forEach((r) => {
      lines.push([r.scan_date, r.hm_qty, r.cos_qty, r.ark_qty, r.aos_qty, r.unclass_qty, r.total_qty, r.cs_check_qty].join('\t'));
    });
    copyText(lines.join('\r\n'), `${S.histStartDate}~${S.histEndDate} 데일리 리포트가 복사되었습니다.`);
  }

  function exportExcelInternal(dailyRows, logRows, filename) {
    if (!window.MWMS_TABLE) return;
    const sh1 = dailyRows.map((r) => [
      r.scan_date, Number(r.hm_qty) || 0, Number(r.cos_qty) || 0, Number(r.ark_qty) || 0,
      Number(r.aos_qty) || 0, Number(r.unclass_qty) || 0, Number(r.total_qty) || 0, Number(r.cs_check_qty) || 0
    ]);
    const sh2 = logRows.map((r) => [
      r.scan_date, RC().formatDT(r.scanned_at), String(r.tracking_no || ''), String(r.brand || ''),
      String(r.carrier || ''), classifySourceLabel(r.classify_source),
      r.is_cs_check ? 'Y' : '', String(r.cs_order_no || ''), String(r.cs_memo || ''),
      String(r.worker_id || ''), String(r.worker_name || ''),
      String(r.rdt_status || ''), String(r.rdt_message || ''), RC().formatDT(r.rdt_processed_at)
    ]);
    const sh3 = S.csHolds.map((c) => [
      c.status === 'WAITING' ? '입고 대기' : (c.status === 'ARRIVED' ? '입고 확인' : '인계 완료'),
      String(c.tracking_no || ''), String(c.brand || ''), String(c.order_no || ''), String(c.memo || ''),
      RC().formatDT(c.created_at), RC().formatDT(c.arrived_at), String(c.arrived_worker || '')
    ]);

    const ok = window.MWMS_TABLE.exportSheetsXlsx(filename, [
      {
        name: '1_일별_브랜드집계',
        headers: ['입고일자', 'HM', 'COS', 'ARK', 'AOS', '미분류', '합계', 'CS Check'],
        rows: sh1, textCols: [0], colWidths: [13, 10, 10, 10, 10, 10, 12, 11]
      },
      {
        name: '2_입고_상세내역',
        headers: ['입고일자', '스캔일시', '송장번호', '브랜드', '택배사', '분류기준', 'CS Check', 'CS 주문번호', 'CS 전달내용', '작업자ID', '작업자명', 'RDT상태', 'RDT결과', 'RDT처리시각'],
        rows: sh2, textCols: [0, 1, 2, 7, 9], colWidths: [12, 20, 16, 9, 9, 11, 10, 16, 26, 12, 12, 11, 22, 20]
      },
      {
        name: '3_CS_Check',
        headers: ['상태', '송장번호', '브랜드', '주문번호', '전달내용', '등록일시', '입고확인시각', '확인작업자'],
        rows: sh3, textCols: [1, 3], colWidths: [11, 16, 9, 16, 28, 20, 20, 12]
      }
    ]);
    if (ok) toast(`${filename} 다운로드 완료`);
  }

  function exportTodayExcel() {
    const s = S.todaySummary;
    const daily = [{
      scan_date: S.scanDate,
      hm_qty: s.hm, cos_qty: s.cos, ark_qty: s.ark, aos_qty: s.aos,
      unclass_qty: s.unclass, total_qty: s.total, cs_check_qty: s.cs
    }];
    exportExcelInternal(daily, S.todayLogs, `Return_Inbound_${S.scanDate}.xlsx`);
  }

  function exportPeriodExcel() {
    exportExcelInternal(S.histDailyRows, S.histLogRows, `Return_Inbound_${S.histStartDate}_${S.histEndDate}.xlsx`);
  }

  // ================= RDT 재연결 모달 =================
  function ensureRdtReconnectModal() {
    if (document.getElementById('modal-ret-rdt')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ret-rdt';
    div.innerHTML = `
      <div class="modal" style="max-width:420px;">
        <div class="modal-hd">
          <span>RDT 세션 연결 / 재연결</span>
          <button class="modal-close" onclick="closeModal('modal-ret-rdt')">&times;</button>
        </div>
        <form onsubmit="window._retIn.submitRdtReconnect(event)">
          <div class="modal-bd">
            <div id="ret-rdt-modal-info" style="background:#F8FAFC;border:1px solid var(--border-light);border-radius:5px;padding:10px 12px;margin-bottom:12px;font-size:12px;line-height:1.6;"></div>
            <div class="form-group" style="margin-bottom:6px;">
              <label>RDT 비밀번호 (미입력 시 브릿지 캐시 비밀번호로 재접속 시도)</label>
              <input type="password" id="ret-rdt-pw-inp" class="form-control" placeholder="RDT 비밀번호 입력" autocomplete="current-password">
            </div>
            <div style="font-size:11px;color:var(--text-muted);line-height:1.45;">
              ※ 입력된 비밀번호는 RDT 로그인 직후 DB에서 즉시 삭제됩니다.<br>
              ※ 연결이 끊긴 상태에서도 입고 스캔은 큐에 정상 적재되며, 재연결 시 자동으로 순차 처리됩니다.
            </div>
          </div>
          <div class="modal-ft">
            <button type="button" class="btn btn-outline" onclick="closeModal('modal-ret-rdt')">닫기</button>
            <button type="submit" class="btn btn-primary">RDT 연결 / 재연결</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openRdtReconnectModal() {
    ensureRdtReconnectModal();
    const u = getUser();
    const meta = RC().getRdtStatusMeta(S.myRdtSession ? S.myRdtSession.status : 'OFFLINE');
    const msg = (S.myRdtSession && S.myRdtSession.status_message) ? S.myRdtSession.status_message : '아직 연결되지 않았습니다.';
    document.getElementById('ret-rdt-modal-info').innerHTML =
      `작업자 ID: <strong>${esc(u.login_id)}</strong> (${esc(u.display_name)})<br>` +
      `현재 상태: <strong style="color:${meta.color};">${esc(meta.label)}</strong><br>` +
      `상태 메시지: ${esc(msg)}`;
    const pwInp = document.getElementById('ret-rdt-pw-inp');
    if (pwInp) pwInp.value = RC().getRdtPassword() || '';
    window.openModal('modal-ret-rdt');
  }

  async function submitRdtReconnect(e) {
    e.preventDefault();
    const u = getUser();
    const pw = (document.getElementById('ret-rdt-pw-inp')?.value || '').trim();
    try {
      await RC().requestRdtSessionConnect(S.storerkey, u.login_id, u.display_name || u.login_id, pw || null);
      window.closeModal('modal-ret-rdt');
      toast('RDT 재연결 요청을 전송했습니다. 잠시 후 상태를 확인하세요.');
      await refreshBridgeAndSessions();
    } catch (err) {
      toast('RDT 재연결 요청 실패: ' + err.message, 'err');
    }
  }

  // ================= 브랜드 퀵 바코드 인쇄 =================
  function printQuickBrandBarcodes() {
    const win = window.open('', '_blank', 'width=760,height=560');
    if (!win) { toast('팝업이 차단되었습니다. 팝업 허용 후 다시 시도해 주세요.', 'err'); return; }
    const items = [
      { code: 'BRAND_HM',  label: 'HM',  sub: '에이치엠', color: '#DC2626' },
      { code: 'BRAND_COS', label: 'COS', sub: '코스',     color: '#0F172A' },
      { code: 'BRAND_ARK', label: 'ARK', sub: '아르켓',   color: '#15803D' },
      { code: 'BRAND_AOS', label: 'AOS', sub: '앤아더',   color: '#7C3AED' }
    ];
    win.document.open();
    win.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>Return 브랜드 퀵 바코드</title>
<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.0/dist/JsBarcode.all.min.js"><\/script>
<style>
  body { font-family: 'Malgun Gothic', sans-serif; padding: 20px; background: #F1F5F9; text-align: center; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; max-width: 680px; margin: 16px auto; }
  .card { background: #fff; border: 3px solid #000; border-radius: 8px; padding: 14px; }
  .ttl { font-size: 32px; font-weight: 900; margin-bottom: 4px; }
  .sub { font-size: 13px; font-weight: 700; color: #475569; margin-bottom: 10px; }
  @media print { body { background: #fff; padding: 0; } .no-pr { display: none; } }
</style></head><body>
<div class="no-pr"><button onclick="window.print()" style="padding:10px 24px;font-size:15px;font-weight:800;background:#00243D;color:#fff;border:none;border-radius:6px;cursor:pointer;">인쇄하기 (Ctrl+P)</button>
<p style="font-size:12.5px;color:#475569;">미분류 송장 팝업이 떴을 때 화면 터치 대신 아래 바코드를 스캔하면 즉시 브랜드가 확정됩니다.</p></div>
<div class="grid">
${items.map((it, i) => `<div class="card" style="border-color:${it.color};"><div class="ttl" style="color:${it.color};">${it.label}</div><div class="sub">${it.sub} (${it.code})</div><svg id="bc-${i}"></svg></div>`).join('')}
</div>
<script>
  window.onload = function() {
    var list = ${JSON.stringify(items)};
    list.forEach(function(it, i) { JsBarcode('#bc-' + i, it.code, { format: 'CODE128', width: 2.2, height: 55, displayValue: true }); });
  };
<\/script></body></html>`);
    win.document.close();
  }

  // ================= 설정 모달 (대역대/계약번호 마스터 + RDT 서버/용량 관리) =================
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
          <div style="display:flex;gap:6px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:8px;">
            <button id="ret-st-RULES" class="btn btn-navy btn-sm" onclick="window._retIn.switchSettingsTab('RULES')">대역대 · 계약번호 규칙</button>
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
    ['RULES', 'SYS'].forEach((t) => {
      const b = document.getElementById('ret-st-' + t);
      if (b) b.className = 'btn btn-sm ' + (t === tab ? 'btn-navy' : 'btn-outline');
    });
    if (tab === 'RULES') renderSettingsRules();
    else renderSettingsSys();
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
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">수하인 계약번호</label>
          <input type="text" id="ret-rl-contract" class="form-control" style="height:32px;width:140px;font-family:Consolas,monospace;" placeholder="6479331">
        </div>
        <div style="flex:1;min-width:110px;">
          <label style="display:block;font-size:11px;font-weight:700;margin-bottom:3px;">비고</label>
          <input type="text" id="ret-rl-note" class="form-control" style="height:32px;" placeholder="신규 대역대 등">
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

  function renderSettingsSys() {
    const body = document.getElementById('ret-settings-body');
    body.innerHTML = `
      <div style="max-width:480px;">
        <div style="font-size:13px;font-weight:800;color:var(--ms-navy);margin-bottom:8px;">Return RDT 서버 접속 정보 (RETURN_RDT_CONN)</div>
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
        <button class="btn btn-primary" onclick="window._retIn.saveRdtConnConfig()">RDT 접속 정보 저장</button>

        <hr style="margin:18px 0;border:none;border-top:1px solid var(--border-light);">

        <div style="font-size:13px;font-weight:800;color:var(--ms-navy);margin-bottom:6px;">Supabase 용량 정리 (일별 브랜드 집계는 영구 보존)</div>
        <p style="font-size:12px;color:var(--text-sub);line-height:1.5;margin-bottom:10px;">
          180일 경과 입고 원본 로그 및 90일 경과 한진 반품 리스트를 정리합니다. 고객사 데일리 리포트용 <strong>일별·브랜드별 입고 집계</strong>는 삭제되지 않고 영구 보관됩니다.
        </p>
        <button class="btn btn-danger-outline" onclick="window._retIn.runManualCleanup()">오래된 원본 데이터 정리 실행</button>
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
      if (!s || !e || Number(s) > Number(e)) {
        toast('시작 번호와 종료 번호를 올바르게 입력해 주세요.', 'err');
        return;
      }
      payload.range_start = Number(s);
      payload.range_end = Number(e);
    } else {
      const cno = (document.getElementById('ret-rl-contract').value || '').trim();
      if (!cno) { toast('수하인 계약번호를 입력해 주세요.', 'err'); return; }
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
      toast('브랜드 규칙이 추가되었습니다.');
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
      toast('규칙 상태가 저장되었습니다.');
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
      toast('Return RDT 서버 정보가 저장되었습니다. 다음 재연결부터 적용됩니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function runManualCleanup() {
    if (!confirm('180일 경과 입고 원본 로그 및 90일 경과 한진 리스트를 정리하시겠습니까?\n(일별 브랜드 집계는 영구 보존됩니다.)')) return;
    try {
      const res = await window.sceFetch('rpc/return_cleanup_old_data', {
        method: 'POST',
        body: JSON.stringify({ p_storerkey: S.storerkey, p_keep_logs_days: 180, p_keep_manifest_days: 90 })
      });
      toast(`정리 완료 (입고로그 ${res?.deleted_logs || 0}건, 한진리스트 ${res?.deleted_manifest || 0}건 삭제)`);
    } catch (err) {
      toast('정리 실패: ' + err.message, 'err');
    }
  }

  // ================= 공개 핸들러 =================
  window._retIn = {
    checkBridge: async () => {
      await refreshBridgeAndSessions();
      toast(S.bridgeOnline ? 'Return RDT 브릿지 동기화 정상' : '현재 비동기화 상태입니다. 서버에서 return_rdt_bridge.js 실행을 확인하세요.', S.bridgeOnline ? 'ok' : 'err');
    },
    reloadAll: async () => {
      await Promise.all([loadMasters(), refreshBridgeAndSessions(), loadTodayLogs(true)]);
    },
    switchTab: (tab) => {
      S.currentTab = tab;
      renderTabs();
      renderCurrentTabBody();
    },
    onScanDateChange: async (val) => {
      if (!val) return;
      S.scanDate = val;
      await loadTodayLogs(false);
    },
    toggleTts: () => {
      S.ttsEnabled = !S.ttsEnabled;
      if (S.ttsEnabled) RC().unlockTTS();
      else RC().stopTTS();
      const btn = document.getElementById('ret-tts-btn');
      if (btn) btn.textContent = S.ttsEnabled ? '🔊 브랜드 음성 ON' : '🔇 브랜드 음성 OFF';
    },
    handlePcScan,
    handleUnclassQuickScan,
    selectUnclassBrand,
    cancelUnclassModal,
    closeCsLockModal,
    changeLogBrand,
    retryTodayRdtErrors,
    reassignPendingToMe,
    copyTodayDailyReport,
    exportTodayExcel,
    onHanjinFileSelected: (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (f) uploadHanjinExcelFile(f);
    },
    setHanjinFilter: (k, v) => {
      if (k === 'date') S.hanjinDateFilter = v;
      else if (k === 'status') S.hanjinStatusFilter = v;
      else if (k === 'q') S.hanjinQuery = v;
      renderHanjinTab();
    },
    submitCsBulk,
    setCsFilter: (k, v) => {
      if (k === 'status') S.csStatusFilter = v;
      else if (k === 'q') S.csQuery = v;
      renderCsTab();
    },
    markCsCompleted,
    deleteCsHold,
    applyHistRange: () => {
      const s = document.getElementById('ret-h-from')?.value || RC().todayYMD();
      const e = document.getElementById('ret-h-to')?.value || s;
      S.histStartDate = s <= e ? s : e;
      S.histEndDate = s <= e ? e : s;
      loadAndRenderHistoryTab();
    },
    setHistPreset: (preset) => {
      const today = RC().todayYMD();
      if (preset === 'WEEK') { S.histStartDate = RC().shiftYMD(-6); S.histEndDate = today; }
      else if (preset === 'MONTH') { S.histStartDate = firstOfMonthYMD(); S.histEndDate = today; }
      else { S.histStartDate = today; S.histEndDate = today; }
      loadAndRenderHistoryTab();
    },
    setHistFilter: (k, v) => {
      if (k === 'brand') S.histBrandFilter = v;
      else if (k === 'rdt') S.histRdtFilter = v;
      else if (k === 'q') S.histQuery = v;
      renderHistoryTabUI();
    },
    copyPeriodDailyReport,
    exportPeriodExcel,
    openRdtReconnectModal,
    submitRdtReconnect,
    printQuickBrandBarcodes,
    openSettings,
    switchSettingsTab,
    onRuleTypeChange: () => {
      const t = document.getElementById('ret-rl-type').value;
      document.getElementById('ret-rl-range-wrap').style.display = t === 'RANGE' ? 'flex' : 'none';
      document.getElementById('ret-rl-contract-wrap').style.display = t === 'CONTRACT' ? 'block' : 'none';
      document.getElementById('ret-rl-carrier').value = t === 'RANGE' ? '롯데' : '한진';
    },
    addRule,
    toggleRuleActive,
    deleteRule,
    saveRdtConnConfig,
    runManualCleanup
  };
})();
