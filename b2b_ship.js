// =========================================================
// DC11 MWMS - Outbound > Retail > Shipping Check (b2b_ship.js v1.5.2 - 기출고(status 9) 미검수 자동 제외 · 생산성 현황 관리자 전용 제한)
// - TodayMbol 기준 당일 출고 매장별 Pack Confirm 토트 검수 현황
// - 현황 갱신(원격 SQL 브릿지 B2B_SHIP_SYNC) / 인시던스 분리 / 검수 이력
// - 송장 필수 매장 설정(기본 KR0060) / 고객 증빙용 4시트 엑셀(.xlsx) 다운로드
// =========================================================
(function () {
  'use strict';

  const esc = (s) => (window.escHtml
    ? window.escHtml(s)
    : String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const toast = (msg, type) => (window.showToast ? window.showToast(msg, type) : alert(msg));

  const S = {
    mounted: false,
    storerkey: 'HMOMNI',
    shipDate: '',
    currentTab: 'STORES', // 'STORES' | 'TOTES' | 'INCIDENTS' | 'LOGS'

    // Bridge & job state
    bridgeOnline: false,
    bridgeHost: '',
    busy: false,
    activeJobTimer: null,

    // Data caches
    syncMeta: null,
    waybillStores: ['KR0060'],
    activeOrderGroups: ['ALLO', 'AREPL', 'MREPL'],
    allOrderGroupOptions: ['ALLO', 'AREPL', 'MREPL', 'NCG'],
    activeTrack: 'REGULAR', // 'REGULAR' | 'NCG'
    regionMap: {},
    rawStoreSummaries: [],
    rawTotes: [],
    rawIncidents: [],
    rawLogs: [],
    trackBuckets: {
      REGULAR: { totes: [], incidents: [], storeSummaries: [], logs: [], checked: 0, total: 0, extra: 0, pct: 0, ogList: [] },
      NCG: { totes: [], incidents: [], storeSummaries: [], logs: [], checked: 0, total: 0, extra: 0, pct: 0, ogList: [] }
    },
    storeSummaries: [],
    totes: [],
    incidents: [],
    logs: [],

    // Filters
    storeQuery: '',
    storeStatusFilter: 'ALL',
    storeRegionFilter: 'ALL',
    storeOgFilter: 'ALL',
    storeOnlyWaybill: false,

    toteStoreFilter: 'ALL',
    toteRegionFilter: 'ALL',
    toteOgFilter: 'ALL',
    toteStatusFilter: 'ALL',
    toteTypeFilter: 'ALL',
    toteQuery: '',
    totePage: 1,
    totePageSize: 200,

    logResultFilter: 'ALL',
    logQuery: '',
    logPage: 1,
    logPageSize: 200,

    // 2단계: 생산성 현황 & 휴게시간
    breakTimes: [
      { label: '오전 휴게', start: '10:40', end: '10:55', enabled: true },
      { label: '점심 시간', start: '12:00', end: '13:10', enabled: true },
      { label: '오후 휴게', start: '15:20', end: '15:40', enabled: true }
    ],
    prodStartDate: '',
    prodEndDate: '',
    prodGroups: [],
    prodWorkers: [],
    prodDaily: []
  };

  function todayYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function formatDT(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function formatHMS(iso) {
    if (!iso) return '미조회';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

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

  async function sceFetchAll(restPath) {
    const pageSize = 1000;
    let all = [];
    for (let from = 0; from < 50000; from += pageSize) {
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
    if (document.getElementById('b2b-ship-style')) return;
    const style = document.createElement('style');
    style.id = 'b2b-ship-style';
    style.textContent = `
      .bs-bridge-pill {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 700; border: 1px solid var(--border);
        background: #fff; color: var(--text-sub); cursor: pointer;
      }
      .bs-bridge-pill:hover { filter: brightness(0.96); }
      .bs-bridge-pill.online { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
      .bs-bridge-pill.offline { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
      .bs-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }

      .bs-bar {
        background: #fff; border: 1px solid var(--border); border-radius: 4px;
        padding: 10px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .bs-bar-left, .bs-bar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .bs-date {
        height: 32px; padding: 0 9px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12.5px; font-weight: 600; color: var(--text-main); background: #fff;
      }

      .bs-job-banner {
        display: none; padding: 9px 14px; border-radius: 5px; margin-bottom: 10px;
        font-size: 12.5px; font-weight: 600; align-items: center; justify-content: space-between; gap: 10px;
      }
      .bs-job-banner.running { display: flex; background: #FEF3C7; border: 1px solid #FDE68A; color: #92400E; }
      .bs-job-banner.done { display: flex; background: #DCFCE7; border: 1px solid #BBF7D0; color: #166534; }
      .bs-job-banner.error { display: flex; background: #FEE2E2; border: 1px solid #FECACA; color: #991B1B; }

      .bs-track-bar {
        display: flex; align-items: center; gap: 6px; margin-bottom: 10px;
        background: #EEF2F6; border: 1px solid var(--border); border-radius: 6px;
        padding: 4px; width: fit-content; max-width: 100%; flex-wrap: wrap;
      }
      .bs-track-btn {
        display: inline-flex; align-items: center; gap: 8px;
        height: 34px; padding: 0 14px; border: 1px solid transparent; border-radius: 5px;
        background: transparent; color: var(--text-sub); font-size: 13px; font-weight: 800;
        cursor: pointer; transition: background-color 0.14s, color 0.14s, box-shadow 0.14s;
        white-space: nowrap;
      }
      .bs-track-btn:hover { color: var(--ms-navy); background: rgba(255,255,255,0.6); }
      .bs-track-btn.active {
        background: #FFFFFF; color: var(--ms-navy); border-color: #CBD5E1;
        box-shadow: 0 1px 4px rgba(0, 36, 61, 0.1);
      }
      .bs-track-btn.ncg.active {
        color: #5B21B6; border-color: #C4B5FD;
        box-shadow: 0 1px 4px rgba(91, 33, 182, 0.14);
      }
      .bs-track-og { font-size: 11px; font-weight: 600; color: var(--text-muted); }
      .bs-track-cnt {
        display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 99px;
        font-size: 11px; font-weight: 800; font-variant-numeric: tabular-nums;
        background: #DCE4EC; color: #334155;
      }
      .bs-track-btn.active .bs-track-cnt { background: #E0F2FE; color: #0369A1; }
      .bs-track-btn.ncg.active .bs-track-cnt { background: #EDE9FE; color: #6D28D9; }
      .bs-track-cnt.done { background: #DCFCE7 !important; color: #166534 !important; }
      .bs-track-cnt.off { background: #F1F5F9 !important; color: #94A3B8 !important; }
      .bs-chip-ncg { background: #EDE9FE; color: #6D28D9; border: 1px solid #DDD6FE; }
      .bs-ncg-notice {
        background: #FAF5FF; border: 1px solid #DDD6FE; color: #5B21B6;
        border-radius: 5px; padding: 9px 12px; margin-bottom: 10px;
        font-size: 12px; font-weight: 700; display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }

      .bs-kpi-grid {
        display: grid; grid-template-columns: repeat(3, minmax(250px, 1fr));
        gap: 10px; margin-bottom: 12px;
      }
      @media (max-width: 960px) {
        .bs-kpi-grid { grid-template-columns: 1fr; }
      }
      .bs-wave-card {
        background: #fff; border: 1px solid var(--border); border-radius: 6px;
        padding: 12px 14px; border-top: 4px solid #CBD5E1;
        cursor: pointer; transition: box-shadow 0.15s, border-color 0.15s, background-color 0.15s;
        display: flex; flex-direction: column; gap: 7px;
      }
      .bs-wave-card:hover { box-shadow: 0 4px 12px rgba(0, 36, 61, 0.1); }
      .bs-wave-card.active-filter { box-shadow: 0 0 0 2px #0284C7; }
      .bs-wave-card.wave-active { border-top-color: #0284C7; }
      .bs-wave-card.wave-done { border-top-color: #10B981; background: #F0FDF4; }
      .bs-wc-hd { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .bs-wc-title { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 800; color: var(--ms-navy); }
      .bs-wc-main { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
      .bs-wc-val { font-size: 19px; font-weight: 800; color: var(--ms-navy); font-variant-numeric: tabular-nums; }
      .bs-wc-rem { font-size: 12px; font-weight: 800; }
      .bs-wc-sub { font-size: 11.5px; color: var(--text-sub); display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
      .bs-wc-actions { display: flex; align-items: center; gap: 6px; padding-top: 6px; border-top: 1px solid rgba(148, 163, 184, 0.25); }
      .bs-wc-btn {
        flex: 1; height: 27px; padding: 0 8px; font-size: 11.5px; font-weight: 700;
        border-radius: 4px; border: 1px solid #CBD5E1; background: #fff; color: var(--ms-navy);
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      }
      .bs-wc-btn:hover { background: #F1F5F9; border-color: #94A3B8; }
      .bs-wc-btn.primary { background: #00243D; border-color: #00243D; color: #fff; }
      .bs-wc-btn.primary:hover { background: #0C3B5E; }
      .bs-unreg-bar {
        display: none; align-items: center; justify-content: space-between; gap: 8px;
        background: #FEF3C7; border: 1px solid #F59E0B; border-radius: 5px;
        padding: 7px 12px; margin-bottom: 10px; font-size: 12px; font-weight: 700; color: #92400E;
      }

      .bs-tabs {
        display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 2px solid var(--border);
        margin-bottom: 12px;
      }
      .bs-tab {
        padding: 8px 14px; background: #EEF2F6; border: 1px solid var(--border);
        border-bottom: none; border-radius: 5px 5px 0 0; font-size: 12.5px; font-weight: 700;
        color: var(--text-sub); cursor: pointer; margin-bottom: -2px;
      }
      .bs-tab:hover { background: #E2ECF5; color: var(--ms-navy); }
      .bs-tab.active {
        background: #fff; color: var(--ms-navy); border-color: var(--border);
        border-top: 3px solid var(--ms-topbar); padding-bottom: 10px;
      }

      .bs-filter-bar {
        background: #FAFBFD; border: 1px solid var(--border); border-radius: 4px;
        padding: 9px 12px; margin-bottom: 10px;
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .bs-filter-bar input[type="text"], .bs-filter-bar select {
        height: 30px; padding: 0 9px; border: 1px solid var(--border); border-radius: 4px;
        font-size: 12px; background: #fff; color: var(--text-main);
      }

      .bs-store-row { cursor: pointer; }
      .bs-store-row:hover td { background: #EDF6FB !important; }
      .bs-store-link { color: #0284C7; font-weight: 800; font-size: 13px; }

      .bs-pbar-wrap { min-width: 110px; }
      .bs-pbar-txt { font-size: 11px; font-weight: 700; display: flex; justify-content: space-between; margin-bottom: 3px; }
      .bs-pbar { width: 100%; height: 6px; background: #E2E8F0; border-radius: 99px; overflow: hidden; }
      .bs-pfill { height: 100%; background: #0284C7; border-radius: 99px; transition: width 0.2s; }
      .bs-pfill.done { background: #10B981; }

      .bs-chip {
        display: inline-block; padding: 2px 7px; border-radius: 3px; font-size: 11px; font-weight: 700; white-space: nowrap;
      }
      .bs-chip-ok { background: #DCFCE7; color: #166534; }
      .bs-chip-run { background: #DBEAFE; color: #1D4ED8; }
      .bs-chip-wait { background: #F1F5F9; color: #475569; }
      .bs-chip-err { background: #FEE2E2; color: #B91C1C; }
      .bs-chip-warn { background: #FEF3C7; color: #92400E; }
      .bs-chip-inc { background: #FFEDD5; color: #9A3412; }
      .bs-chip-wb { background: #FEF3C7; color: #B45309; border: 1px solid #FDE68A; margin-left: 5px; font-size: 10px; padding: 1px 5px; }
      .bs-chip-hang { background: #F3E8FF; color: #6B21A8; }
      .bs-chip-tote { background: #E0F2FE; color: #0369A1; }
      .bs-chip-reg-metro { background: #EFF6FF; color: #1D4ED8; border: 1px solid #BFDBFE; }
      .bs-chip-reg-local { background: #F0FDF4; color: #15803D; border: 1px solid #BBF7D0; }
      .bs-chip-reg-jeju { background: #FFF7ED; color: #C2410C; border: 1px solid #FED7AA; }
      .bs-chip-reg-none { background: #F1F5F9; color: #64748B; }
      .bs-wb-tag { background: #FEF3C7; color: #B45309; border: 1px solid #FDE68A; margin-left: 5px; font-size: 10px; padding: 1px 5px; border-radius: 3px; font-weight: 700; }

      .bs-pager { display: flex; align-items: center; gap: 6px; }
    `;
    document.head.appendChild(style);
  }

  // ================= 정리 =================
  function cleanupB2bShipTimers() {
    S.mounted = false;
    if (S.activeJobTimer) {
      clearInterval(S.activeJobTimer);
      S.activeJobTimer = null;
    }
  }
  window.cleanupB2bShipTimers = cleanupB2bShipTimers;

  // ================= 진입점 =================
  async function renderB2bShipPage() {
    ensureStyles();
    cleanupB2bShipTimers();

    S.mounted = true;
    S.storerkey = resolveStorer();
    if (!S.shipDate) S.shipDate = todayYMD();
    S.currentTab = 'STORES';

    renderShell();
    await Promise.all([checkBridgeStatus(), loadWaybillStores(), loadAllData(false)]);
  }
  window.renderB2bShipPage = renderB2bShipPage;

  // ================= 브릿지 상태 =================
  async function checkBridgeStatus() {
    try {
      const rows = await window.sceFetch('bridge_heartbeats?order=last_seen_at.desc&limit=1');
      if (rows && rows.length) {
        const hb = rows[0];
        const ageSec = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
        S.bridgeOnline = ageSec >= -30 && ageSec <= 150;
        S.bridgeHost = hb.host_name || hb.bridge_id || '';
      } else {
        S.bridgeOnline = false;
      }
    } catch (e) {
      S.bridgeOnline = false;
    }
    updateBridgePillUI();
  }

  function updateBridgePillUI() {
    const el = document.getElementById('bs-bridge-pill');
    if (!el) return;
    if (S.bridgeOnline) {
      el.className = 'bs-bridge-pill online';
      el.title = (S.bridgeHost ? `동기화 (${S.bridgeHost})` : '동기화') + ' — 클릭하여 상태 재확인';
      el.innerHTML = '<span class="bs-dot"></span><span>동기화</span>';
    } else {
      el.className = 'bs-bridge-pill offline';
      el.title = '비동기화 — 클릭하여 상태 재확인';
      el.innerHTML = '<span class="bs-dot"></span><span>비동기화</span>';
    }
  }

  // ================= 송장 필수 매장 · OrderGroup · 권역 설정 로드 =================
  async function loadWaybillStores() {
    try {
      const [cfgRows, regRows] = await Promise.all([
        window.sceFetch("oso_ui_configs?config_key=in.(B2B_SHIP_WAYBILL_STORES,B2B_SHIP_ACTIVE_ORDERGROUPS,OSO_BREAK_TIMES)").catch(() => []),
        window.sceFetch("oso_store_regions?select=store_code,region&order=store_code.asc").catch(() => [])
      ]);

      S.regionMap = {};
      (regRows || []).forEach((r) => {
        const sc = String(r.store_code || '').trim().toUpperCase();
        if (sc) S.regionMap[sc] = String(r.region || '').trim() || '미등록';
      });

      let foundWb = false;
      let foundOg = false;
      (cfgRows || []).forEach((r) => {
        if (r.config_key === 'B2B_SHIP_WAYBILL_STORES' && Array.isArray(r.config_value)) {
          S.waybillStores = r.config_value.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean);
          foundWb = true;
        }
        if (r.config_key === 'B2B_SHIP_ACTIVE_ORDERGROUPS' && Array.isArray(r.config_value)) {
          S.activeOrderGroups = r.config_value.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean);
          foundOg = true;
        }
        if (r.config_key === 'OSO_BREAK_TIMES' && Array.isArray(r.config_value)) {
          S.breakTimes = r.config_value;
        }
      });
      if (!foundWb) S.waybillStores = ['KR0060'];
      if (!foundOg) S.activeOrderGroups = ['ALLO', 'AREPL', 'MREPL'];
      return;
    } catch (e) {}
    S.waybillStores = ['KR0060'];
    S.activeOrderGroups = ['ALLO', 'AREPL', 'MREPL'];
  }

  function isOrderGroupActive(og) {
    const k = String(og || '').trim().toUpperCase();
    if (!k) return true;
    return k.split(',').some((part) => S.activeOrderGroups.includes(part.trim()));
  }

  function isNcgEnabled() {
    return S.activeOrderGroups.includes('NCG');
  }

  function getTrackOfOrderGroup(og) {
    const parts = String(og || '').trim().toUpperCase().split(',').map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return S.activeOrderGroups.some((x) => x !== 'NCG') ? 'REGULAR' : null;
    const activeParts = parts.filter((p) => S.activeOrderGroups.includes(p));
    if (!activeParts.length) return null;
    return activeParts.every((p) => p === 'NCG') ? 'NCG' : 'REGULAR';
  }

  function getTrackLabel(track) {
    return track === 'NCG' ? 'NCG' : '일반';
  }

  function getTrackActiveOgs(track) {
    if (track === 'NCG') return isNcgEnabled() ? ['NCG'] : [];
    return S.activeOrderGroups.filter((og) => og !== 'NCG');
  }

  function buildTrackBucket(track, totes, incidents, logs) {
    const incMap = {};
    incidents.forEach((i) => {
      const sc = String(i.store_code || '').trim().toUpperCase();
      if (sc) incMap[sc] = (incMap[sc] || 0) + 1;
    });

    const mismatchMap = {};
    logs.forEach((l) => {
      if (l.result === 'MISMATCH' && l._track === track) {
        const sc = String(l.target_store || '').trim().toUpperCase();
        if (sc) mismatchMap[sc] = (mismatchMap[sc] || 0) + 1;
      }
    });

    const map = new Map();
    const ensure = (sc) => {
      if (!map.has(sc)) {
        map.set(sc, {
          store_code: sc,
          mbolSet: new Set(),
          ogSet: new Set(),
          waybillSet: new Set(),
          total_totes: 0,
          checked_totes: 0,
          extra_totes: 0,
          tote_total: 0,
          tote_checked: 0,
          hang_total: 0,
          hang_checked: 0,
          incident_count: incMap[sc] || 0,
          mismatch_count: mismatchMap[sc] || 0,
          last_worker_name: '',
          last_checked_at: null
        });
      }
      return map.get(sc);
    };

    let checked = 0;
    let extra = 0;
    totes.forEach((t) => {
      const sc = String(t.store_code || '').trim().toUpperCase();
      if (!sc) return;
      const rec = ensure(sc);
      if (t.mbolkey) rec.mbolSet.add(t.mbolkey);
      if (t.ordergroup) {
        String(t.ordergroup).trim().toUpperCase().split(',').forEach((p) => {
          const clean = p.trim();
          if (clean && S.activeOrderGroups.includes(clean)) {
            if (track === 'NCG' ? clean === 'NCG' : clean !== 'NCG') rec.ogSet.add(clean);
          }
        });
      }
      const wb = String(t.waybill_no || '').trim();
      if (wb) rec.waybillSet.add(wb);
      const ex = Math.max(0, Number(t.extra_qty) || 0);
      if (ex > 0) {
        extra += ex;
        rec.extra_totes += ex;
      }
      rec.total_totes += 1;
      const isHang = String(t.ctn_type || '').toUpperCase() === 'HANG';
      if (isHang) rec.hang_total += 1;
      else rec.tote_total += 1;
      if (t.is_checked) {
        checked += 1;
        rec.checked_totes += 1;
        if (isHang) rec.hang_checked += 1;
        else rec.tote_checked += 1;
        if (t.checked_at && (!rec.last_checked_at || t.checked_at > rec.last_checked_at)) {
          rec.last_checked_at = t.checked_at;
          rec.last_worker_name = t.checked_by || '';
        }
      }
    });

    const storeSummaries = Array.from(map.values()).map((r) => ({
      store_code: r.store_code,
      mbolkeys: Array.from(r.mbolSet).sort().join(', '),
      ordergroups: Array.from(r.ogSet).sort().join(', '),
      og_list: Array.from(r.ogSet).sort(),
      total_totes: r.total_totes,
      checked_totes: r.checked_totes,
      extra_totes: r.extra_totes,
      waybill_count: r.waybillSet.size,
      tote_total: r.tote_total,
      tote_checked: r.tote_checked,
      hang_total: r.hang_total,
      hang_checked: r.hang_checked,
      incident_count: r.incident_count,
      mismatch_count: r.mismatch_count,
      last_worker_name: r.last_worker_name,
      last_checked_at: r.last_checked_at
    })).sort((a, b) => a.store_code.localeCompare(b.store_code));

    const total = totes.length;
    const pct = total > 0 ? Math.min(100, Math.round((checked / total) * 100)) : 0;
    return { totes, incidents, storeSummaries, logs, checked, total, extra, pct, ogList: getTrackActiveOgs(track) };
  }

  function applyActiveTrackDatasets() {
    const bk = S.trackBuckets[S.activeTrack] || S.trackBuckets.REGULAR;
    S.totes = bk.totes;
    S.incidents = bk.incidents;
    S.storeSummaries = bk.storeSummaries;
    S.logs = bk.logs;
  }

  function isShippedStatusOnly(statusStr) {
    const parts = String(statusStr || '').split(',').map((p) => p.trim()).filter(Boolean);
    return parts.length > 0 && parts.every((p) => p === '9');
  }

  function isExcludedShippedTote(t) {
    return !t.is_checked && isShippedStatusOnly(t.status_codes);
  }

  function rebuildActiveDatasets() {
    const regTotes = [], ncgTotes = [];
    const regIncs = [], ncgIncs = [];
    const toteTrackMap = new Map();

    (S.rawTotes || []).forEach((t) => {
      if (isExcludedShippedTote(t)) return;
      const tr = getTrackOfOrderGroup(t.ordergroup);
      const id = String(t.dropid || '').trim().toUpperCase();
      if (id) toteTrackMap.set(id, tr || 'INACTIVE');
      if (tr === 'NCG') ncgTotes.push(t);
      else if (tr === 'REGULAR') regTotes.push(t);
    });

    (S.rawIncidents || []).forEach((i) => {
      if (isShippedStatusOnly(i.status_code)) return;
      const tr = getTrackOfOrderGroup(i.ordergroup);
      const dId = String(i.dropid || '').trim().toUpperCase();
      const cId = String(i.caseid || '').trim().toUpperCase();
      if (dId && !toteTrackMap.has(dId)) toteTrackMap.set(dId, tr || 'INACTIVE');
      if (cId && !toteTrackMap.has(cId)) toteTrackMap.set(cId, tr || 'INACTIVE');
      if (tr === 'NCG') ncgIncs.push(i);
      else if (tr === 'REGULAR') regIncs.push(i);
    });

    const regLogs = [], ncgLogs = [];
    (S.rawLogs || []).forEach((l) => {
      let tr = 'UNMAPPED';
      if (l.ordergroup) {
        tr = getTrackOfOrderGroup(l.ordergroup) || 'INACTIVE';
      } else {
        const tid = String(l.tote_id || '').trim().toUpperCase();
        if (tid && toteTrackMap.has(tid)) tr = toteTrackMap.get(tid);
      }
      const tagged = Object.assign({}, l, { _track: tr });
      if (tr === 'REGULAR') regLogs.push(tagged);
      else if (tr === 'NCG') ncgLogs.push(tagged);
      else if (tr === 'UNMAPPED') {
        regLogs.push(tagged);
        ncgLogs.push(tagged);
      }
    });

    S.trackBuckets = {
      REGULAR: buildTrackBucket('REGULAR', regTotes, regIncs, regLogs),
      NCG: buildTrackBucket('NCG', ncgTotes, ncgIncs, ncgLogs)
    };
    applyActiveTrackDatasets();
  }

  function isWaybillStore(storeCode) {
    return S.waybillStores.includes(String(storeCode || '').trim().toUpperCase());
  }

  function getRegion(storeCode) {
    const k = String(storeCode || '').trim().toUpperCase();
    return S.regionMap[k] || '미등록';
  }

  function regionChipHtml(reg) {
    if (reg === '수도권') return '<span class="bs-chip bs-chip-reg-metro">수도권</span>';
    if (reg === '지방') return '<span class="bs-chip bs-chip-reg-local">지방</span>';
    if (reg === '제주도') return '<span class="bs-chip bs-chip-reg-jeju">제주도</span>';
    return `<span class="bs-chip bs-chip-reg-none">${esc(reg || '미등록')}</span>`;
  }

  // ================= 셸 렌더링 =================
  function renderShell() {
    const manage = canManage();
    document.getElementById('workspace').innerHTML = `
      <div class="breadcrumb">
        <span>Home</span><span class="sep">&gt;</span><span>Outbound</span><span class="sep">&gt;</span><span>Retail</span><span class="sep">&gt;</span><strong>Shipping Check</strong>
      </div>

      <div class="page-header">
        <div class="page-title-row">
          <h2 class="page-title">Shipping Check (${esc(S.storerkey)})</h2>
          <span id="bs-bridge-pill" class="bs-bridge-pill" onclick="window._b2bShip.checkBridge()" title="클릭하여 동기화 상태 확인">
            <span class="bs-dot"></span><span>확인 중</span>
          </span>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          <button class="btn btn-primary" style="background:#10B981;" onclick="window._b2bShip.exportExcel()">엑셀(.xlsx)</button>
          ${manage ? '<button class="btn btn-outline" onclick="window._b2bShip.openSettings()">설정</button>' : ''}
        </div>
      </div>

      <div class="bs-bar">
        <div class="bs-bar-left">
          <label for="bs-date" style="font-size:12px;font-weight:700;color:var(--text-sub);">조회일</label>
          <input type="date" id="bs-date" class="bs-date" value="${esc(S.shipDate)}" onchange="window._b2bShip.onDateChange(this.value)">
          <button id="bs-btn-sync" class="btn btn-primary" onclick="window._b2bShip.requestSync()">현황 갱신</button>
          <button id="bs-btn-reload" class="btn btn-outline" onclick="window._b2bShip.reload(true)">새로고침</button>
        </div>
        <div class="bs-bar-right" id="bs-sync-meta" style="font-size:11.5px;color:var(--text-sub);">
          최종 갱신: -
        </div>
      </div>

      <div id="bs-job-banner" class="bs-job-banner"></div>
      <div id="bs-track-bar" class="bs-track-bar"></div>
      <div id="bs-track-notice"></div>
      <div id="bs-kpis" class="bs-kpi-grid"></div>
      <div id="bs-unreg-bar" class="bs-unreg-bar"></div>
      <div id="bs-tabs" class="bs-tabs"></div>
      <div id="bs-tab-body"></div>
    `;
    updateBridgePillUI();
  }

  function setJobBanner(mode, html) {
    const el = document.getElementById('bs-job-banner');
    if (!el) return;
    if (!mode) { el.className = 'bs-job-banner'; el.innerHTML = ''; return; }
    el.className = 'bs-job-banner ' + mode;
    el.innerHTML = html;
  }

  // ================= Supabase 데이터 전체 조회 =================
  async function loadAllData(showNotify) {
    const sk = encodeURIComponent(S.storerkey);
    const sd = encodeURIComponent(S.shipDate);

    try {
      const [summaries, totes, incidents, logs, metas] = await Promise.all([
        window.sceFetch('rpc/b2b_ship_get_store_summary', {
          method: 'POST',
          body: JSON.stringify({ p_storerkey: S.storerkey, p_ship_date: S.shipDate })
        }),
        sceFetchAll(`b2b_ship_totes?storerkey=eq.${sk}&ship_date=eq.${sd}&order=store_code.asc,dropid.asc`),
        sceFetchAll(`b2b_ship_incidents?storerkey=eq.${sk}&ship_date=eq.${sd}&order=id.asc`),
        sceFetchAll(`b2b_ship_logs?storerkey=eq.${sk}&ship_date=eq.${sd}&order=id.desc`),
        window.sceFetch(`b2b_ship_sync_meta?storerkey=eq.${sk}&ship_date=eq.${sd}&limit=1`).catch(() => [])
      ]);

      S.rawStoreSummaries = Array.isArray(summaries) ? summaries : [];
      S.rawTotes = Array.isArray(totes) ? totes : [];
      S.rawIncidents = Array.isArray(incidents) ? incidents : [];
      S.rawLogs = Array.isArray(logs) ? logs : [];
      S.syncMeta = (metas && metas.length) ? metas[0] : null;
      rebuildActiveDatasets();

      renderMetaAndKpis();
      renderTabs();
      renderCurrentTabBody();
      if (showNotify) toast('최신 현황을 불러왔습니다.');
    } catch (err) {
      toast('데이터 조회 실패: ' + err.message, 'err');
    }
  }

  // ================= 원격 SQL 현황 갱신 (bridge_jobs: B2B_SHIP_SYNC) =================
  async function requestSync() {
    if (S.busy) return;
    const today = todayYMD();
    if (S.shipDate !== today) {
      const ok = confirm(`현황 갱신은 당일(${today}) 기준으로 조회됩니다.\n조회일을 오늘(${today})로 변경하고 갱신하시겠습니까?`);
      if (!ok) return;
      S.shipDate = today;
      const dEl = document.getElementById('bs-date');
      if (dEl) dEl.value = today;
    }

    await checkBridgeStatus();
    if (!S.bridgeOnline) {
      if (!confirm('현재 비동기화 상태입니다. 그래도 현황 갱신을 요청하시겠습니까?')) return;
    }

    S.busy = true;
    const btn = document.getElementById('bs-btn-sync');
    if (btn) btn.disabled = true;

    try {
      const u = getUser();
      const created = await window.sceFetch('bridge_jobs', {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({
          storerkey: S.storerkey,
          job_type: 'B2B_SHIP_SYNC',
          payload: {
            storerkey: S.storerkey,
            ship_date: S.shipDate,
            requested_by: u.login_id || ''
          },
          status: 'PENDING',
          requested_by: u.login_id || ''
        })
      });
      const job = Array.isArray(created) ? created[0] : created;
      setJobBanner('running', '<span>현황 갱신 요청 중...</span>');

      if (S.activeJobTimer) clearInterval(S.activeJobTimer);
      const startedAt = Date.now();

      S.activeJobTimer = setInterval(async () => {
        try {
          const rows = await window.sceFetch(`bridge_jobs?id=eq.${job.id}&limit=1`);
          if (!rows || !rows.length) return;
          const j = rows[0];
          const sec = Math.round((Date.now() - startedAt) / 1000);

          if (j.status === 'PENDING' || j.status === 'RUNNING') {
            setJobBanner('running', `<span>현황 갱신 중 (${sec}초)</span>`);
          } else if (j.status === 'DONE') {
            clearInterval(S.activeJobTimer);
            S.activeJobTimer = null;
            S.busy = false;
            if (btn) btn.disabled = false;
            const r = j.result || {};
            setJobBanner(
              'done',
              `<span>현황 갱신 완료 · 스케줄 <strong>${(r.schedule_count || 0).toLocaleString()}건</strong> · 토트 <strong>${(r.tote_count || 0).toLocaleString()}건</strong>${(r.incident_count || 0) > 0 ? ` · 인시던스 <strong style="color:#B91C1C;">${r.incident_count}건</strong>` : ''}</span>` +
              `<button class="btn btn-outline btn-sm" onclick="document.getElementById('bs-job-banner').className='bs-job-banner'">닫기</button>`
            );
            toast(`현황 갱신 완료 (토트 ${r.tote_count || 0}건)`);
            await loadAllData(false);
          } else if (j.status === 'ERROR') {
            clearInterval(S.activeJobTimer);
            S.activeJobTimer = null;
            S.busy = false;
            if (btn) btn.disabled = false;
            setJobBanner(
              'error',
              `<span>현황 갱신 실패: ${esc(j.error_message || '오류')}</span>` +
              `<button class="btn btn-outline btn-sm" onclick="document.getElementById('bs-job-banner').className='bs-job-banner'">닫기</button>`
            );
            toast('현황 갱신 실패: ' + (j.error_message || ''), 'err');
          }
        } catch (pollErr) {}
      }, 1200);
    } catch (err) {
      S.busy = false;
      if (btn) btn.disabled = false;
      toast('요청 등록 실패: ' + err.message, 'err');
    }
  }

  // ================= 차수(권역)별 집계 · 팀즈 보고(이미지/텍스트) =================
  function matchesRegionFilter(reg, filterVal) {
    if (!filterVal || filterVal === 'ALL') return true;
    if (filterVal === 'LOCAL_GROUP') return reg === '지방' || reg === '제주도';
    return reg === filterVal;
  }

  function makeWaveBucket() {
    return {
      stores: [],
      storeTotal: 0,
      storeDone: 0,
      toteTotal: 0,
      toteChecked: 0,
      extraCnt: 0,
      waybillBoxCnt: 0,
      remain: 0,
      pct: 0,
      toteTypeTot: 0,
      toteTypeChk: 0,
      hangTypeTot: 0,
      hangTypeChk: 0,
      incidentCnt: 0,
      mismatchCnt: 0,
      isDone: false
    };
  }

  function pushToBucket(bk, st, reg) {
    const t = Number(st.total_totes) || 0;
    const c = Number(st.checked_totes) || 0;
    const done = (t > 0 && c >= t);
    bk.stores.push(Object.assign({}, st, { _region: reg }));
    bk.storeTotal += 1;
    if (done) bk.storeDone += 1;
    bk.toteTotal += t;
    bk.toteChecked += c;
    bk.extraCnt += Number(st.extra_totes) || 0;
    bk.waybillBoxCnt += Number(st.waybill_count) || 0;
    bk.toteTypeTot += Number(st.tote_total) || 0;
    bk.toteTypeChk += Number(st.tote_checked) || 0;
    bk.hangTypeTot += Number(st.hang_total) || 0;
    bk.hangTypeChk += Number(st.hang_checked) || 0;
    bk.incidentCnt += Number(st.incident_count) || 0;
    bk.mismatchCnt += Number(st.mismatch_count) || 0;
  }

  function finalizeBucket(bk) {
    bk.remain = Math.max(0, bk.toteTotal - bk.toteChecked);
    bk.pct = bk.toteTotal > 0 ? Math.min(100, Math.round((bk.toteChecked / bk.toteTotal) * 100)) : 0;
    bk.isDone = (bk.toteTotal > 0 && bk.remain === 0);
    const regOrd = { '지방': 1, '제주도': 2, '수도권': 3, '미등록': 4 };
    bk.stores.sort((a, b) => (regOrd[a._region] || 9) - (regOrd[b._region] || 9) || a.store_code.localeCompare(b.store_code));
    return bk;
  }

  function computeWaveMetrics() {
    const local = makeWaveBucket();
    const metro = makeWaveBucket();
    const all = makeWaveBucket();
    const unreg = makeWaveBucket();
    let jejuStoreCnt = 0;

    S.storeSummaries.forEach((st) => {
      const reg = getRegion(st.store_code);
      pushToBucket(all, st, reg);
      if (reg === '지방' || reg === '제주도') {
        pushToBucket(local, st, reg);
        if (reg === '제주도') jejuStoreCnt += 1;
      } else if (reg === '수도권') {
        pushToBucket(metro, st, reg);
      } else {
        pushToBucket(unreg, st, reg);
      }
    });

    // 매장에 묶이지 않은 인시던스 보정
    all.incidentCnt = S.incidents.length;
    local.incidentCnt = S.incidents.filter((i) => {
      const reg = getRegion(i.store_code);
      return reg === '지방' || reg === '제주도';
    }).length;
    metro.incidentCnt = S.incidents.filter((i) => getRegion(i.store_code) === '수도권').length;

    finalizeBucket(local);
    finalizeBucket(metro);
    finalizeBucket(all);
    finalizeBucket(unreg);

    return {
      hasJeju: jejuStoreCnt > 0,
      jejuStoreCnt,
      localLabel: jejuStoreCnt > 0 ? '지방(제주 포함)' : '지방',
      LOCAL: local,
      METRO: metro,
      ALL: all,
      UNREG: unreg
    };
  }

  function getScopeLabel(scope, wm) {
    const base = scope === 'LOCAL' ? wm.localLabel : (scope === 'METRO' ? '수도권' : '전체');
    return S.activeTrack === 'NCG' ? `NCG ${base}` : base;
  }

  function confirmReportIfIncomplete(scope, wm) {
    const bk = wm[scope];
    if (!bk || bk.toteTotal === 0) {
      toast('복사할 출고 데이터가 없습니다.', 'err');
      return false;
    }
    if (bk.remain > 0 || bk.incidentCnt > 0) {
      const remStores = bk.stores.filter((st) => (Number(st.total_totes) || 0) > (Number(st.checked_totes) || 0));
      const remList = remStores
        .slice(0, 6)
        .map((st) => `${st.store_code}(잔여 ${(Number(st.total_totes) || 0) - (Number(st.checked_totes) || 0)}건)`);
      const parts = [];
      if (bk.remain > 0) parts.push(`미스캔 ${bk.remain}건${remList.length ? ' [' + remList.join(', ') + (remStores.length > 6 ? ' 등' : '') + ']' : ''}`);
      if (bk.incidentCnt > 0) parts.push(`인시던스 ${bk.incidentCnt}건`);
      return confirm(`[${getScopeLabel(scope, wm)}] 아직 ${parts.join(' · ')}이(가) 남아 있습니다.\n그래도 팀즈 공유용 이미지를 복사하시겠습니까?`);
    }
    return true;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function buildReportCanvas(scope, wm) {
    const bk = wm[scope];
    const stores = bk.stores || [];
    const md = S.shipDate ? S.shipDate.slice(5).replace('-', '/') : '';
    const lbl = getScopeLabel(scope, wm);
    const isNcg = S.activeTrack === 'NCG';
    const title = scope === 'ALL'
      ? (bk.isDone
          ? (isNcg ? `[${md}] NCG 금일 모든 매장 쉬핑체크 완료` : `[${md}] 금일 모든 매장 쉬핑체크 완료`)
          : (isNcg ? `[${md}] NCG 전체 쉬핑체크 현황` : `[${md}] 전체 쉬핑체크 현황`))
      : `[${md}] ${lbl} 쉬핑체크 ${bk.isDone ? '완료' : '현황'}`;

    const now = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const stampTxt = `${S.shipDate} ${p2(now.getHours())}:${p2(now.getMinutes())}`;

    const useTwoCols = stores.length >= 6;
    const colsCount = useTwoCols ? 2 : 1;
    const rowsPerCol = Math.ceil(stores.length / colsCount);

    const W = useTwoCols ? 880 : 600;
    const PAD = 18;
    const HDR_H = 54;
    const SUM_H = 62;
    const TBL_HDR_H = 30;
    const ROW_H = 34;
    const FOOT_H = 30;
    const H = HDR_H + 14 + SUM_H + 14 + TBL_HDR_H + (Math.max(1, rowsPerCol) * ROW_H) + 12 + FOOT_H;

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = W * scale;
    canvas.height = H * scale;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // Background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Maersk Navy Header
    ctx.fillStyle = '#00243D';
    ctx.fillRect(0, 0, W, HDR_H - 4);
    ctx.fillStyle = '#42B0D5';
    ctx.fillRect(0, HDR_H - 4, W, 4);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 18px "Malgun Gothic", "Noto Sans KR", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(title, PAD, (HDR_H - 4) / 2, W - PAD * 2 - 150);

    ctx.fillStyle = '#BAE6FD';
    ctx.font = 'bold 12px "Malgun Gothic", "Noto Sans KR", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(`기준 ${stampTxt}`, W - PAD, (HDR_H - 4) / 2);

    // Summary Strip
    const sumY = HDR_H + 14;
    drawRoundedRect(ctx, PAD, sumY, W - PAD * 2, SUM_H, 8);
    ctx.fillStyle = bk.isDone ? '#F0FDF4' : '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = bk.isDone ? '#86EFAC' : '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Status pill on right of summary strip (dynamic width)
    const pillTxt = bk.isDone ? '전량 일치 ✓' : `미스캔 ${bk.remain.toLocaleString()}건`;
    ctx.font = 'bold 13px "Malgun Gothic", "Noto Sans KR", sans-serif';
    const pillW = Math.max(108, Math.ceil(ctx.measureText(pillTxt).width) + 28);
    const pillX = W - PAD - 14 - pillW;
    drawRoundedRect(ctx, pillX, sumY + 15, pillW, 32, 16);
    ctx.fillStyle = bk.isDone ? '#16A34A' : '#EA580C';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(pillTxt, pillX + pillW / 2, sumY + 31);

    // Summary left metrics (clamped so it never overlaps right pill)
    const sumLeftMaxW = Math.max(180, pillX - (PAD + 28));
    ctx.textAlign = 'left';
    ctx.fillStyle = '#00243D';
    ctx.font = 'bold 17px "Malgun Gothic", "Noto Sans KR", sans-serif';
    ctx.fillText(
      `토트 ${bk.toteChecked.toLocaleString()} / ${bk.toteTotal.toLocaleString()} (${bk.pct}%)`,
      PAD + 16, sumY + 23, sumLeftMaxW
    );

    ctx.fillStyle = '#475569';
    ctx.font = 'bold 12px "Malgun Gothic", "Noto Sans KR", sans-serif';
    const subParts = [
      `매장 ${bk.storeDone}/${bk.storeTotal}`,
      `TOTE ${bk.toteTypeChk}/${bk.toteTypeTot}`,
      `Hang ${bk.hangTypeChk}/${bk.hangTypeTot}`
    ];
    if (bk.extraCnt > 0) {
      subParts.push(`중복실물 +${bk.extraCnt} (실물 ${(bk.toteChecked + bk.extraCnt).toLocaleString()})`);
    }
    if (scope === 'ALL') {
      if (wm.LOCAL.toteTotal > 0) subParts.push(`${wm.localLabel} ${wm.LOCAL.toteChecked}/${wm.LOCAL.toteTotal}`);
      if (wm.METRO.toteTotal > 0) subParts.push(`수도권 ${wm.METRO.toteChecked}/${wm.METRO.toteTotal}`);
    }
    ctx.fillText(subParts.join('  ·  '), PAD + 16, sumY + 45, sumLeftMaxW);

    // Store Table(s)
    const tblY = sumY + SUM_H + 14;
    const colGap = 14;
    const colW = useTwoCols ? (W - PAD * 2 - colGap) / 2 : (W - PAD * 2);

    for (let cIdx = 0; cIdx < colsCount; cIdx++) {
      const cx = PAD + cIdx * (colW + colGap);
      const slice = stores.slice(cIdx * rowsPerCol, (cIdx + 1) * rowsPerCol);

      // Table border box
      const boxH = TBL_HDR_H + Math.max(1, rowsPerCol) * ROW_H;
      drawRoundedRect(ctx, cx, tblY, colW, boxH, 6);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Table header bg
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(cx + 1, tblY + 1, colW - 2, TBL_HDR_H - 1);
      ctx.beginPath();
      ctx.moveTo(cx, tblY + TBL_HDR_H);
      ctx.lineTo(cx + colW, tblY + TBL_HDR_H);
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.font = 'bold 11.5px "Malgun Gothic", "Noto Sans KR", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('매장', cx + 12, tblY + TBL_HDR_H / 2);
      ctx.textAlign = 'right';
      ctx.fillText('스캔 / 지시', cx + colW - 146, tblY + TBL_HDR_H / 2);
      ctx.textAlign = 'center';
      ctx.fillText('진행', cx + colW - 102, tblY + TBL_HDR_H / 2);
      ctx.fillText('상태', cx + colW - 38, tblY + TBL_HDR_H / 2);

      // Rows
      slice.forEach((st, rIdx) => {
        const ry = tblY + TBL_HDR_H + rIdx * ROW_H;
        const t = Number(st.total_totes) || 0;
        const c = Number(st.checked_totes) || 0;
        const rem = Math.max(0, t - c);
        const pct = t > 0 ? Math.min(100, Math.round((c / t) * 100)) : 0;
        const done = (t > 0 && rem === 0);

        if (rIdx % 2 === 1) {
          ctx.fillStyle = '#FAFBFD';
          ctx.fillRect(cx + 1, ry, colW - 2, ROW_H);
        }
        if (rIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(cx + 1, ry);
          ctx.lineTo(cx + colW - 1, ry);
          ctx.strokeStyle = '#E2E8F0';
          ctx.stroke();
        }

        const midY = ry + ROW_H / 2;

        // Store code
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 13px Consolas, "Malgun Gothic", monospace';
        ctx.fillText(st.store_code, cx + 12, midY);

        // Optional region chip (Jeju tag in LOCAL, or region tag in ALL)
        let tagTxt = '';
        let tagBg = '#F1F5F9', tagFg = '#475569';
        if (scope === 'LOCAL' && st._region === '제주도') {
          tagTxt = '제주'; tagBg = '#FFF7ED'; tagFg = '#C2410C';
        } else if (scope === 'ALL') {
          tagTxt = st._region === '제주도' ? '제주' : st._region;
          if (st._region === '수도권') { tagBg = '#EFF6FF'; tagFg = '#1D4ED8'; }
          else if (st._region === '지방') { tagBg = '#F0FDF4'; tagFg = '#15803D'; }
          else if (st._region === '제주도') { tagBg = '#FFF7ED'; tagFg = '#C2410C'; }
        }
        if (tagTxt) {
          const tx = cx + 74;
          const tw = tagTxt.length >= 3 ? 42 : 32;
          drawRoundedRect(ctx, tx, midY - 9, tw, 18, 4);
          ctx.fillStyle = tagBg;
          ctx.fill();
          ctx.fillStyle = tagFg;
          ctx.font = 'bold 10px "Malgun Gothic", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(tagTxt, tx + tw / 2, midY);
        }

        // Checked / Total count (+extra physical if any)
        const ex = Number(st.extra_totes) || 0;
        ctx.textAlign = 'right';
        ctx.fillStyle = ex > 0 ? '#B45309' : (done ? '#047857' : '#0F172A');
        ctx.font = ex > 0 ? 'bold 12px Consolas, "Malgun Gothic", monospace' : 'bold 13px Consolas, "Malgun Gothic", monospace';
        ctx.fillText(ex > 0 ? `${c}/${t}(+${ex})` : `${c} / ${t}`, cx + colW - 146, midY);

        // Mini progress bar
        const barW = 52;
        const barX = cx + colW - 128;
        drawRoundedRect(ctx, barX, midY - 4, barW, 8, 4);
        ctx.fillStyle = '#E2E8F0';
        ctx.fill();
        if (pct > 0) {
          drawRoundedRect(ctx, barX, midY - 4, Math.max(6, Math.round((barW * pct) / 100)), 8, 4);
          ctx.fillStyle = done ? '#10B981' : '#0284C7';
          ctx.fill();
        }

        // Match status badge
        const bx = cx + colW - 66;
        const bw = 56;
        drawRoundedRect(ctx, bx, midY - 10, bw, 20, 4);
        ctx.fillStyle = done ? '#DCFCE7' : (c > 0 ? '#FEF3C7' : '#FEE2E2');
        ctx.fill();
        ctx.fillStyle = done ? '#166534' : (c > 0 ? '#92400E' : '#B91C1C');
        ctx.font = 'bold 11px "Malgun Gothic", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(done ? '일치 ✓' : `잔여 ${rem}`, bx + bw / 2, midY, bw - 4);
      });
    }

    // Footer
    ctx.fillStyle = '#64748B';
    ctx.font = '11px "Malgun Gothic", sans-serif';
    ctx.textAlign = 'left';
    const footerOgs = getTrackActiveOgs(S.activeTrack).join(', ') || '-';
    ctx.fillText(`DC11 MWMS · Shipping Check (${S.storerkey}) · ${getTrackLabel(S.activeTrack)} (${footerOgs})`, PAD, H - FOOT_H / 2, W - PAD * 2 - 165);
    ctx.textAlign = 'right';
    const footRight = bk.extraCnt > 0
      ? `실물추가 +${bk.extraCnt} · 인시던스 ${bk.incidentCnt} · 불일치 ${bk.mismatchCnt}`
      : `인시던스 ${bk.incidentCnt}건 · 불일치 ${bk.mismatchCnt}건`;
    ctx.fillText(footRight, W - PAD, H - FOOT_H / 2);

    return canvas;
  }

  async function copyTeamsImage(scope) {
    const wm = computeWaveMetrics();
    if (!confirmReportIfIncomplete(scope, wm)) return;

    try {
      const canvas = buildReportCanvas(scope, wm);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('이미지 생성 실패');

      if (navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
        try {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          toast('검수 완료 공유 이미지가 복사되었습니다. 팀즈에 Ctrl+V로 붙여넣으세요!');
          return;
        } catch (clipErr) {}
      }

      // 클립보드 이미지 미지원/권한 차단 환경 -> PNG 자동 다운로드 폴백
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ShippingCheck_${S.activeTrack}_${scope}_${S.shipDate}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('이미지가 파일(.png)로 저장되었습니다.');
    } catch (err) {
      toast('이미지 복사 실패: ' + err.message, 'err');
    }
  }

  function focusWaveFilter(filterVal) {
    S.storeRegionFilter = filterVal;
    S.toteRegionFilter = filterVal;
    S.totePage = 1;
    if (S.currentTab !== 'STORES' && S.currentTab !== 'TOTES') {
      S.currentTab = 'STORES';
    }
    renderMetaAndKpis();
    renderTabs();
    renderCurrentTabBody();
  }

  function waveCardStateClass(bk) {
    if (!bk || bk.toteTotal === 0) return '';
    if (bk.isDone) return 'wave-done';
    if (bk.toteChecked > 0) return 'wave-active';
    return '';
  }

  function waveStatusChipHtml(bk) {
    if (bk.toteTotal === 0) return '<span class="bs-chip bs-chip-wait">물량 없음</span>';
    if (bk.isDone) return '<span class="bs-chip bs-chip-ok">완료 ✓</span>';
    if (bk.toteChecked > 0) return '<span class="bs-chip bs-chip-tote">진행 중</span>';
    return '<span class="bs-chip bs-chip-wait">대기</span>';
  }

  // ================= 메타 / 트랙 전환 / 3단 차수 현황판 / 탭 렌더링 =================
  function renderTrackBar() {
    const bar = document.getElementById('bs-track-bar');
    if (bar) {
      const regBk = S.trackBuckets.REGULAR || { checked: 0, total: 0, pct: 0, ogList: [] };
      const ncgBk = S.trackBuckets.NCG || { checked: 0, total: 0, pct: 0, ogList: [] };
      const regDone = regBk.total > 0 && regBk.checked >= regBk.total;
      const ncgDone = ncgBk.total > 0 && ncgBk.checked >= ncgBk.total;
      const ncgOn = isNcgEnabled();
      const regOgTxt = regBk.ogList.length ? regBk.ogList.join('·') : '비활성';

      bar.innerHTML = `
        <button type="button" class="bs-track-btn ${S.activeTrack === 'REGULAR' ? 'active' : ''}" onclick="window._b2bShip.switchTrack('REGULAR')">
          <span>일반</span>
          <span class="bs-track-og">${esc(regOgTxt)}</span>
          <span class="bs-track-cnt ${regDone ? 'done' : ''}">${regBk.checked.toLocaleString()} / ${regBk.total.toLocaleString()}${regBk.extra > 0 ? ` (+${regBk.extra})` : ''}</span>
        </button>
        <button type="button" class="bs-track-btn ncg ${S.activeTrack === 'NCG' ? 'active' : ''}" onclick="window._b2bShip.switchTrack('NCG')">
          <span>NCG</span>
          <span class="bs-track-cnt ${!ncgOn ? 'off' : (ncgDone ? 'done' : '')}">${!ncgOn ? '비활성' : `${ncgBk.checked.toLocaleString()} / ${ncgBk.total.toLocaleString()}${ncgBk.extra > 0 ? ` (+${ncgBk.extra})` : ''}`}</span>
        </button>
      `;
    }

    const noticeEl = document.getElementById('bs-track-notice');
    if (noticeEl) {
      if (S.activeTrack === 'NCG' && !isNcgEnabled()) {
        noticeEl.innerHTML = `
          <div class="bs-ncg-notice">
            <span>현재 설정에서 NCG OrderGroup이 비활성화되어 있습니다.</span>
            ${canManage() ? '<button type="button" class="btn btn-outline btn-sm" onclick="window._b2bShip.openSettings()">설정 열기</button>' : ''}
          </div>`;
      } else if (S.activeTrack === 'REGULAR' && !getTrackActiveOgs('REGULAR').length) {
        noticeEl.innerHTML = `
          <div class="bs-ncg-notice">
            <span>현재 설정에서 일반 OrderGroup(ALLO/AREPL/MREPL)이 비활성화되어 있습니다.</span>
            ${canManage() ? '<button type="button" class="btn btn-outline btn-sm" onclick="window._b2bShip.openSettings()">설정 열기</button>' : ''}
          </div>`;
      } else {
        noticeEl.innerHTML = '';
      }
    }
  }

  function switchTrack(track) {
    const next = track === 'NCG' ? 'NCG' : 'REGULAR';
    if (S.activeTrack === next) return;
    S.activeTrack = next;
    S.storeOgFilter = 'ALL';
    S.storeRegionFilter = 'ALL';
    S.toteOgFilter = 'ALL';
    S.toteRegionFilter = 'ALL';
    S.toteStoreFilter = 'ALL';
    S.totePage = 1;
    S.logPage = 1;
    applyActiveTrackDatasets();
    renderMetaAndKpis();
    renderTabs();
    renderCurrentTabBody();
  }

  function renderMetaAndKpis() {
    renderTrackBar();
    const metaEl = document.getElementById('bs-sync-meta');
    if (metaEl) {
      const curOgs = getTrackActiveOgs(S.activeTrack).join(', ') || '-';
      if (S.syncMeta && S.syncMeta.synced_at) {
        const by = S.syncMeta.synced_by ? ` (${S.syncMeta.synced_by})` : '';
        metaEl.innerHTML = `최종 갱신: <strong>${esc(formatHMS(S.syncMeta.synced_at))}</strong>${esc(by)} · ${esc(getTrackLabel(S.activeTrack))}: <strong>${esc(curOgs)}</strong> · 송장 필수: <strong>${esc(S.waybillStores.join(', ') || '-')}</strong>`;
      } else {
        metaEl.innerHTML = `최종 갱신: <strong>미조회</strong> · ${esc(getTrackLabel(S.activeTrack))}: <strong>${esc(curOgs)}</strong> · 송장 필수: <strong>${esc(S.waybillStores.join(', ') || '-')}</strong>`;
      }
    }

    const wm = computeWaveMetrics();
    const curReg = S.currentTab === 'TOTES' ? S.toteRegionFilter : S.storeRegionFilter;
    const isLocalActive = curReg === 'LOCAL_GROUP' || curReg === '지방' || curReg === '제주도';
    const isMetroActive = curReg === '수도권';
    const ncgBadge = S.activeTrack === 'NCG' ? '<span class="bs-chip bs-chip-ncg">NCG</span>' : '';

    const local = wm.LOCAL;
    const metro = wm.METRO;
    const all = wm.ALL;

    const kpiEl = document.getElementById('bs-kpis');
    if (kpiEl) {
      kpiEl.innerHTML = `
        <div class="bs-wave-card ${waveCardStateClass(local)} ${isLocalActive ? 'active-filter' : ''}" onclick="window._b2bShip.focusWaveFilter('LOCAL_GROUP')">
          <div class="bs-wc-hd">
            <div class="bs-wc-title">
              <span>1차 · 지방</span>
              ${ncgBadge}
              ${wm.hasJeju ? `<span class="bs-chip bs-chip-reg-jeju">제주 ${wm.jejuStoreCnt}포함</span>` : ''}
            </div>
            ${waveStatusChipHtml(local)}
          </div>
          <div class="bs-wc-main">
            <span class="bs-wc-val" style="color:${local.isDone ? '#059669' : 'var(--ms-navy)'};">${local.toteChecked.toLocaleString()} / ${local.toteTotal.toLocaleString()} (${local.pct}%)</span>
            <span class="bs-wc-rem" style="color:${local.remain > 0 ? '#EA580C' : '#059669'};">${local.toteTotal === 0 ? '-' : (local.remain > 0 ? `잔여 ${local.remain}` : '전량 일치')}</span>
          </div>
          <div class="bs-pbar"><div class="bs-pfill ${local.isDone ? 'done' : ''}" style="width:${local.pct}%"></div></div>
          <div class="bs-wc-sub">
            <span>매장 <strong>${local.storeDone}/${local.storeTotal}</strong>${local.extraCnt > 0 ? ` · <strong style="color:#B45309;">실물 +${local.extraCnt}</strong>` : ''}</span>
            <span>TOTE ${local.toteTypeChk}/${local.toteTypeTot} · Hang ${local.hangTypeChk}/${local.hangTypeTot}</span>
          </div>
          <div class="bs-wc-actions" onclick="event.stopPropagation()">
            <button type="button" class="bs-wc-btn primary" onclick="window._b2bShip.copyTeamsImage('LOCAL')">검수 완료 공유</button>
          </div>
        </div>

        <div class="bs-wave-card ${waveCardStateClass(metro)} ${isMetroActive ? 'active-filter' : ''}" onclick="window._b2bShip.focusWaveFilter('수도권')">
          <div class="bs-wc-hd">
            <div class="bs-wc-title"><span>2차 · 수도권</span>${ncgBadge}</div>
            ${waveStatusChipHtml(metro)}
          </div>
          <div class="bs-wc-main">
            <span class="bs-wc-val" style="color:${metro.isDone ? '#059669' : 'var(--ms-navy)'};">${metro.toteChecked.toLocaleString()} / ${metro.toteTotal.toLocaleString()} (${metro.pct}%)</span>
            <span class="bs-wc-rem" style="color:${metro.remain > 0 ? '#2563EB' : '#059669'};">${metro.toteTotal === 0 ? '-' : (metro.remain > 0 ? `잔여 ${metro.remain}` : '전량 일치')}</span>
          </div>
          <div class="bs-pbar"><div class="bs-pfill ${metro.isDone ? 'done' : ''}" style="width:${metro.pct}%"></div></div>
          <div class="bs-wc-sub">
            <span>매장 <strong>${metro.storeDone}/${metro.storeTotal}</strong>${metro.extraCnt > 0 ? ` · <strong style="color:#B45309;">실물 +${metro.extraCnt}</strong>` : ''}</span>
            <span>TOTE ${metro.toteTypeChk}/${metro.toteTypeTot} · Hang ${metro.hangTypeChk}/${metro.hangTypeTot}</span>
          </div>
          <div class="bs-wc-actions" onclick="event.stopPropagation()">
            <button type="button" class="bs-wc-btn primary" onclick="window._b2bShip.copyTeamsImage('METRO')">검수 완료 공유</button>
          </div>
        </div>

        <div class="bs-wave-card ${waveCardStateClass(all)}" onclick="window._b2bShip.focusWaveFilter('ALL')">
          <div class="bs-wc-hd">
            <div class="bs-wc-title"><span>최종 · 전체 마감</span>${ncgBadge}</div>
            ${waveStatusChipHtml(all)}
          </div>
          <div class="bs-wc-main">
            <span class="bs-wc-val" style="color:${all.isDone ? '#059669' : 'var(--ms-navy)'};">${all.toteChecked.toLocaleString()} / ${all.toteTotal.toLocaleString()} (${all.pct}%)</span>
            <span class="bs-wc-rem" style="color:${all.remain > 0 ? '#0F172A' : '#059669'};">${all.toteTotal === 0 ? '-' : (all.remain > 0 ? `잔여 ${all.remain}` : '전체 완료')}</span>
          </div>
          <div class="bs-pbar"><div class="bs-pfill ${all.isDone ? 'done' : ''}" style="width:${all.pct}%"></div></div>
          <div class="bs-wc-sub">
            <span>매장 <strong>${all.storeDone}/${all.storeTotal}</strong>${all.extraCnt > 0 ? ` · <strong style="color:#B45309;">실물 +${all.extraCnt}</strong>` : ''}</span>
            <span>
              인시던스 <strong style="color:${all.incidentCnt > 0 ? '#EA580C' : 'var(--text-muted)'};">${all.incidentCnt}</strong> ·
              불일치 <strong style="color:${all.mismatchCnt > 0 ? '#DC2626' : 'var(--text-muted)'};">${all.mismatchCnt}</strong>
            </span>
          </div>
          <div class="bs-wc-actions" onclick="event.stopPropagation()">
            <button type="button" class="bs-wc-btn primary" onclick="window._b2bShip.copyTeamsImage('ALL')">검수 완료 공유</button>
          </div>
        </div>
      `;
    }

    const unregEl = document.getElementById('bs-unreg-bar');
    if (unregEl) {
      if (wm.UNREG.storeTotal > 0) {
        const codes = wm.UNREG.stores.map((x) => x.store_code).join(', ');
        unregEl.style.display = 'flex';
        unregEl.innerHTML = `
          <span>권역 미등록 매장 ${wm.UNREG.storeTotal}개 (${wm.UNREG.toteTotal}토트): ${esc(codes)} — 차수별 집계(지방/수도권)에 포함하려면 OSO 설정에서 권역을 등록하세요.</span>
          <button type="button" class="btn btn-outline btn-sm" onclick="window._b2bShip.focusWaveFilter('미등록')">미등록만 보기</button>
        `;
      } else {
        unregEl.style.display = 'none';
        unregEl.innerHTML = '';
      }
    }
  }

  function renderTabs() {
    const el = document.getElementById('bs-tabs');
    if (!el) return;
    const tabs = [
      { id: 'STORES', label: `매장별 현황 (${S.storeSummaries.length})` },
      { id: 'TOTES', label: `토트 상세 (${S.totes.length.toLocaleString()})` },
      { id: 'INCIDENTS', label: `인시던스 (${S.incidents.length})` },
      { id: 'LOGS', label: `검수 이력 (${S.logs.length.toLocaleString()})` }
    ];
    if (canManage()) {
      tabs.push({ id: 'PROD', label: '생산성 현황' });
    }
    el.innerHTML = tabs.map((t) =>
      `<button class="bs-tab ${S.currentTab === t.id ? 'active' : ''}" onclick="window._b2bShip.switchTab('${t.id}')">${esc(t.label)}</button>`
    ).join('');
  }

  function renderCurrentTabBody() {
    if (S.currentTab === 'PROD' && !canManage()) {
      S.currentTab = 'STORES';
      renderTabs();
    }
    if (S.currentTab === 'STORES') renderStoresTab();
    else if (S.currentTab === 'TOTES') renderTotesTab();
    else if (S.currentTab === 'INCIDENTS') renderIncidentsTab();
    else if (S.currentTab === 'PROD') loadAndRenderProdTab();
    else renderLogsTab();
  }

  // ================= 탭 1: 매장별 현황 =================
  function getStoreStatusCode(st) {
    const t = Number(st.total_totes) || 0;
    const c = Number(st.checked_totes) || 0;
    if (t === 0) return 'WAIT';
    if (c === 0) return 'WAIT';
    if (c >= t) return 'DONE';
    return 'IN_PROG';
  }

  function renderStoresTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const trackOgs = getTrackActiveOgs(S.activeTrack);
    const ogFilterHtml = S.activeTrack === 'NCG'
      ? '<span class="bs-chip bs-chip-ncg" style="padding:5px 10px;">NCG 전용</span>'
      : `<select onchange="window._b2bShip.setStoreOgFilter(this.value)">
          <option value="ALL" ${S.storeOgFilter === 'ALL' ? 'selected' : ''}>전체 OrderGroup</option>
          ${trackOgs.map((og) => `<option value="${esc(og)}" ${S.storeOgFilter === og ? 'selected' : ''}>${esc(og)}</option>`).join('')}
        </select>`;
    const wm = computeWaveMetrics();

    body.innerHTML = `
      <div class="bs-filter-bar">
        ${ogFilterHtml}
        <select onchange="window._b2bShip.setStoreRegionFilter(this.value)">
          <option value="ALL" ${S.storeRegionFilter === 'ALL' ? 'selected' : ''}>전체 권역</option>
          <option value="LOCAL_GROUP" ${S.storeRegionFilter === 'LOCAL_GROUP' ? 'selected' : ''}>1차 · ${esc(wm.localLabel)}</option>
          <option value="수도권" ${S.storeRegionFilter === '수도권' ? 'selected' : ''}>2차 · 수도권</option>
          ${wm.hasJeju ? `<option value="지방" ${S.storeRegionFilter === '지방' ? 'selected' : ''}>지방만</option><option value="제주도" ${S.storeRegionFilter === '제주도' ? 'selected' : ''}>제주도만</option>` : ''}
          <option value="미등록" ${S.storeRegionFilter === '미등록' ? 'selected' : ''}>미등록</option>
        </select>
        <select onchange="window._b2bShip.setStoreStatusFilter(this.value)">
          <option value="ALL" ${S.storeStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
          <option value="WAIT" ${S.storeStatusFilter === 'WAIT' ? 'selected' : ''}>대기</option>
          <option value="IN_PROG" ${S.storeStatusFilter === 'IN_PROG' ? 'selected' : ''}>진행 중</option>
          <option value="DONE" ${S.storeStatusFilter === 'DONE' ? 'selected' : ''}>완료</option>
        </select>
        <input type="text" id="bs-store-q" value="${esc(S.storeQuery)}" placeholder="매장코드 / 권역 / MBOL / 검수자 검색" style="width:240px;" oninput="window._b2bShip.setStoreQuery(this.value)">
        <span style="font-size:11.5px;color:var(--text-muted);">※ 헤더 클릭: 필터·정렬 / 경계 드래그: 너비 조정</span>
      </div>
      <div id="bs-mt-stores"></div>
    `;

    renderStoresTableOnly();
  }

  function renderStoresTableOnly() {
    if (!document.getElementById('bs-mt-stores')) return;
    const q = S.storeQuery.trim().toLowerCase();
    const filtered = S.storeSummaries.filter((st) => {
      const code = getStoreStatusCode(st);
      const reg = getRegion(st.store_code);
      if (S.storeStatusFilter !== 'ALL' && code !== S.storeStatusFilter) return false;
      if (!matchesRegionFilter(reg, S.storeRegionFilter)) return false;
      if (S.storeOgFilter !== 'ALL' && !(st.og_list || []).includes(S.storeOgFilter)) return false;
      if (q && !`${st.store_code} ${reg} ${st.ordergroups || ''} ${st.mbolkeys} ${st.last_worker_name}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((st) => {
      const total = Number(st.total_totes) || 0;
      const checked = Number(st.checked_totes) || 0;
      const pct = total > 0 ? Math.min(100, Math.round((checked / total) * 100)) : 0;
      const statusCode = getStoreStatusCode(st);
      const reg = getRegion(st.store_code);
      return Object.assign({}, st, {
        _region: reg,
        _wb: isWaybillStore(st.store_code) ? 'Y' : '',
        _toteRatio: `${st.tote_checked || 0} / ${st.tote_total || 0}`,
        _hangRatio: `${st.hang_checked || 0} / ${st.hang_total || 0}`,
        _sumRatio: `${checked} / ${total}`,
        _pct: pct,
        _statusTxt: statusCode === 'DONE' ? '완료' : (statusCode === 'IN_PROG' ? '진행 중' : '대기'),
        _statusCode: statusCode
      });
    });

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('bs-mt-stores', {
        tableId: 'b2b_ship_stores',
        maxHeight: '60vh',
        emptyText: '표시할 매장 데이터가 없습니다. [현황 갱신]을 눌러 당일 출고 데이터를 불러오세요.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">매장별 검수 현황 (${filtered.length}개 매장)</strong>`,
        rows: filtered,
        columns: [
          {
            key: 'store_code', label: '매장코드', width: 132,
            renderHtml: (st) => `<button class="bs-store-link" style="background:none;border:none;padding:0;cursor:pointer;" onclick="window._b2bShip.jumpToStoreTotes('${esc(st.store_code)}')">${esc(st.store_code)}</button>${st._wb ? '<span class="bs-wb-tag">송장필수</span>' : ''}`
          },
          { key: '_region', label: '권역', width: 78, renderHtml: (st) => regionChipHtml(st._region) },
          { key: 'ordergroups', label: 'OrderGroup', width: 120, renderHtml: (st) => `<span style="font-size:11.5px;font-weight:700;color:var(--ms-navy);">${esc(st.ordergroups || '-')}</span>` },
          { key: 'mbolkeys', label: 'MBOL', width: 140, renderHtml: (st) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(st.mbolkeys || '-')}</span>` },
          { key: '_toteRatio', label: 'TOTE', width: 84, sortType: 'num', getValue: (st) => st.tote_checked || 0, renderHtml: (st) => esc(st._toteRatio) },
          { key: '_hangRatio', label: 'Hang', width: 84, sortType: 'num', getValue: (st) => st.hang_checked || 0, renderHtml: (st) => esc(st._hangRatio) },
          {
            key: '_sumRatio', label: '합계', width: 108, sortType: 'num', getValue: (st) => st.checked_totes || 0,
            renderHtml: (st) => `<strong>${esc(st._sumRatio)}</strong>${(Number(st.extra_totes) || 0) > 0 ? ` <span class="bs-chip bs-chip-warn">+${Number(st.extra_totes)}</span>` : ''}`
          },
          {
            key: 'waybill_count', label: '송장박스', width: 78, sortType: 'num', getValue: (st) => st.waybill_count || 0,
            renderHtml: (st) => (Number(st.waybill_count) || 0) > 0 ? `<span class="bs-chip bs-chip-tote">${st.waybill_count}박스</span>` : '-'
          },
          {
            key: '_pct', label: '진행률', width: 120, sortType: 'num',
            renderHtml: (st) => `<div style="display:flex;align-items:center;gap:6px;"><div class="bs-pbar"><div class="bs-pfill ${st._statusCode === 'DONE' ? 'done' : ''}" style="width:${st._pct}%"></div></div><strong style="font-size:11.5px;">${st._pct}%</strong></div>`
          },
          { key: 'incident_count', label: '인시던스', width: 78, sortType: 'num', renderHtml: (st) => st.incident_count > 0 ? `<span class="bs-chip bs-chip-inc">${st.incident_count}</span>` : '-' },
          { key: 'mismatch_count', label: '불일치', width: 76, sortType: 'num', renderHtml: (st) => st.mismatch_count > 0 ? `<span class="bs-chip bs-chip-err">${st.mismatch_count}</span>` : '-' },
          { key: 'last_worker_name', label: '최종 검수자', width: 105, getValue: (st) => st.last_worker_name || '-' },
          { key: 'last_checked_at', label: '최종 시각', width: 132, getValue: (st) => formatDT(st.last_checked_at), renderHtml: (st) => `<span style="font-size:11.5px;color:var(--text-sub);">${formatDT(st.last_checked_at)}</span>` },
          {
            key: '_statusTxt', label: '상태', width: 82,
            renderHtml: (st) => st._statusCode === 'DONE'
              ? '<span class="bs-chip bs-chip-ok">완료</span>'
              : (st._statusCode === 'IN_PROG' ? '<span class="bs-chip bs-chip-tote">진행 중</span>' : '<span class="bs-chip bs-chip-wait">대기</span>')
          }
        ]
      });
    }
  }

  function renderTotesTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const trackOgs = getTrackActiveOgs(S.activeTrack);
    const ogFilterHtml = S.activeTrack === 'NCG'
      ? '<span class="bs-chip bs-chip-ncg" style="padding:5px 10px;">NCG 전용</span>'
      : `<select onchange="window._b2bShip.setToteOgFilter(this.value)">
          <option value="ALL" ${S.toteOgFilter === 'ALL' ? 'selected' : ''}>전체 OrderGroup</option>
          ${trackOgs.map((og) => `<option value="${esc(og)}" ${S.toteOgFilter === og ? 'selected' : ''}>${esc(og)}</option>`).join('')}
        </select>`;
    const wm = computeWaveMetrics();
    const storeOptions = Array.from(new Set(S.storeSummaries.map((x) => x.store_code).concat(S.totes.map((x) => x.store_code))))
      .filter(Boolean).sort()
      .map((sc) => `<option value="${esc(sc)}" ${S.toteStoreFilter === sc ? 'selected' : ''}>${esc(sc)}${isWaybillStore(sc) ? ' (송장필수)' : ''}</option>`)
      .join('');

    body.innerHTML = `
      <div class="bs-filter-bar">
        ${ogFilterHtml}
        <select onchange="window._b2bShip.setToteRegionFilter(this.value)">
          <option value="ALL" ${S.toteRegionFilter === 'ALL' ? 'selected' : ''}>전체 권역</option>
          <option value="LOCAL_GROUP" ${S.toteRegionFilter === 'LOCAL_GROUP' ? 'selected' : ''}>1차 · ${esc(wm.localLabel)}</option>
          <option value="수도권" ${S.toteRegionFilter === '수도권' ? 'selected' : ''}>2차 · 수도권</option>
          ${wm.hasJeju ? `<option value="지방" ${S.toteRegionFilter === '지방' ? 'selected' : ''}>지방만</option><option value="제주도" ${S.toteRegionFilter === '제주도' ? 'selected' : ''}>제주도만</option>` : ''}
          <option value="미등록" ${S.toteRegionFilter === '미등록' ? 'selected' : ''}>미등록</option>
        </select>
        <select onchange="window._b2bShip.setToteStoreFilter(this.value)">
          <option value="ALL">전체 매장</option>
          ${storeOptions}
        </select>
        <select onchange="window._b2bShip.setToteStatusFilter(this.value)">
          <option value="ALL" ${S.toteStatusFilter === 'ALL' ? 'selected' : ''}>전체 검수상태</option>
          <option value="UNCHECKED" ${S.toteStatusFilter === 'UNCHECKED' ? 'selected' : ''}>미스캔만</option>
          <option value="CHECKED" ${S.toteStatusFilter === 'CHECKED' ? 'selected' : ''}>완료만</option>
        </select>
        <select onchange="window._b2bShip.setToteTypeFilter(this.value)">
          <option value="ALL" ${S.toteTypeFilter === 'ALL' ? 'selected' : ''}>TOTE + Hang</option>
          <option value="TOTE" ${S.toteTypeFilter === 'TOTE' ? 'selected' : ''}>TOTE만</option>
          <option value="HANG" ${S.toteTypeFilter === 'HANG' ? 'selected' : ''}>Hang만</option>
        </select>
        <input type="text" id="bs-tote-q" value="${esc(S.toteQuery)}" placeholder="DropID / 송장번호 / 검수자 검색" style="width:230px;" oninput="window._b2bShip.setToteQuery(this.value)">
      </div>
      <div id="bs-mt-totes"></div>
    `;

    renderTotesTableOnly();
  }

  function renderTotesTableOnly() {
    if (!document.getElementById('bs-mt-totes')) return;
    const q = S.toteQuery.trim().toLowerCase();
    const filtered = S.totes.filter((t) => {
      const reg = getRegion(t.store_code);
      const ogParts = String(t.ordergroup || '').trim().toUpperCase().split(',').map((p) => p.trim()).filter(Boolean);
      if (S.toteOgFilter !== 'ALL' && !ogParts.includes(S.toteOgFilter)) return false;
      if (!matchesRegionFilter(reg, S.toteRegionFilter)) return false;
      if (S.toteStoreFilter !== 'ALL' && t.store_code !== S.toteStoreFilter) return false;
      if (S.toteStatusFilter === 'UNCHECKED' && t.is_checked) return false;
      if (S.toteStatusFilter === 'CHECKED' && !t.is_checked) return false;
      if (S.toteTypeFilter !== 'ALL' && String(t.ctn_type || '').toUpperCase() !== S.toteTypeFilter) return false;
      if (q && !`${t.store_code} ${reg} ${t.mbolkey} ${t.dropid} ${t.waybill_no} ${t.checked_by}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((t) => Object.assign({}, t, {
      _region: getRegion(t.store_code),
      _stTxt: t.is_checked ? '완료' : '미스캔',
      _typeTxt: String(t.ctn_type || '').toUpperCase() === 'HANG' ? 'Hang' : 'TOTE',
      _extraQty: Math.max(0, Number(t.extra_qty) || 0)
    }));

    const manage = canManage();

    if (window.MWMS_TABLE) {
      const cols = [
        { key: 'store_code', label: '매장', width: 92, renderHtml: (t) => `<strong>${esc(t.store_code)}</strong>` },
        { key: '_region', label: '권역', width: 78, renderHtml: (t) => regionChipHtml(t._region) },
        { key: 'mbolkey', label: 'MBOL', width: 120, renderHtml: (t) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(t.mbolkey || '-')}</span>` },
        { key: 'dropid', label: 'DropID (토트)', width: 165, renderHtml: (t) => `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(t.dropid)}</span>` },
        {
          key: '_typeTxt', label: '유형', width: 74,
          renderHtml: (t) => t._typeTxt === 'Hang' ? '<span class="bs-chip bs-chip-hang">Hang</span>' : '<span class="bs-chip bs-chip-tote">TOTE</span>'
        },
        { key: 'ordergroup', label: 'OrderGroup', width: 110, renderHtml: (t) => `<span style="font-size:11.5px;">${esc(t.ordergroup || '-')}</span>` },
        {
          key: '_stTxt', label: '상태', width: 78,
          renderHtml: (t) => t.is_checked ? '<span class="bs-chip bs-chip-ok">완료</span>' : '<span class="bs-chip bs-chip-wait">미스캔</span>'
        },
        {
          key: '_extraQty', label: '추가실물', width: 74, sortType: 'num',
          renderHtml: (t) => t._extraQty > 0 ? `<span class="bs-chip bs-chip-warn">+${t._extraQty}</span>` : '-'
        },
        { key: 'waybill_no', label: '송장번호', width: 160, renderHtml: (t) => `<span style="font-family:Consolas,monospace;color:#0369A1;font-weight:700;">${esc(t.waybill_no || '-')}</span>` },
        { key: 'checked_by', label: '검수자', width: 100, getValue: (t) => t.checked_by || '-' },
        { key: 'checked_at', label: '검수일시', width: 132, getValue: (t) => formatDT(t.checked_at), renderHtml: (t) => `<span style="font-size:11.5px;color:var(--text-sub);">${formatDT(t.checked_at)}</span>` }
      ];
      if (manage) {
        cols.push({
          key: '_reset', label: '관리', width: 132, filterable: false, getValue: () => '',
          renderHtml: (t) => {
            if (!t.is_checked) return '-';
            const undoBtn = t._extraQty > 0
              ? `<button class="btn btn-outline btn-sm" style="margin-right:4px;border-color:#F59E0B;color:#B45309;" onclick="window._b2bShip.undoExtraTote(${t.id},'${esc(t.dropid)}')">실물-1</button>`
              : '';
            return `${undoBtn}<button class="btn btn-danger-outline btn-sm" onclick="window._b2bShip.resetTote(${t.id},'${esc(t.dropid)}')">초기화</button>`;
          }
        });
      }

      window.MWMS_TABLE.render('bs-mt-totes', {
        tableId: 'b2b_ship_totes',
        maxHeight: '60vh',
        emptyText: '조건에 맞는 토트가 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">토트 및 송장 상세 (${filtered.length.toLocaleString()}건)</strong>`,
        rows: filtered,
        columns: cols
      });
    }
  }

  function renderIncidentsTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const list = (S.incidents || []).map((inc) => Object.assign({}, inc, {
      _region: getRegion(inc.store_code),
      _reasonTxt: inc.reason === 'EMPTY_DROPID' ? 'DropID 공백' : 'DropID ≠ CaseID'
    }));

    body.innerHTML = `<div id="bs-mt-incidents"></div>`;

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('bs-mt-incidents', {
        tableId: 'b2b_ship_incidents',
        maxHeight: '60vh',
        emptyText: '당일 인시던스(DropID ≠ CaseID) 케이스가 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">인시던스 케이스 (${list.length}건)</strong>`,
        toolbarRightHtml: '<span style="font-size:11.5px;color:var(--text-muted);">WMS에서 DropID와 CaseID가 불일치하거나 공백인 행</span>',
        rows: list,
        columns: [
          { key: 'store_code', label: '매장', width: 92, renderHtml: (i) => `<strong>${esc(i.store_code || '-')}</strong>` },
          { key: '_region', label: '권역', width: 78, renderHtml: (i) => regionChipHtml(i._region) },
          { key: 'mbolkey', label: 'MBOL', width: 120, renderHtml: (i) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(i.mbolkey || '-')}</span>` },
          { key: 'dropid', label: 'DropID', width: 165, renderHtml: (i) => `<span style="font-family:Consolas,monospace;font-weight:700;color:#DC2626;">${esc(i.dropid || '(공백)')}</span>` },
          { key: 'caseid', label: 'CaseID', width: 165, renderHtml: (i) => `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(i.caseid || '(공백)')}</span>` },
          { key: 'ctn_type', label: '유형', width: 76, getValue: (i) => i.ctn_type || '-' },
          { key: 'ordergroup', label: 'OrderGroup', width: 108, getValue: (i) => i.ordergroup || '-' },
          { key: 'status_code', label: 'Status', width: 72, getValue: (i) => i.status_code || '-' },
          { key: '_reasonTxt', label: '사유', width: 130, renderHtml: (i) => `<span class="bs-chip bs-chip-inc">${esc(i._reasonTxt)}</span>` }
        ]
      });
    }
  }

  function resultBadgeHtml(res) {
    if (res === 'OK') return '<span class="bs-chip bs-chip-ok">정상</span>';
    if (res === 'MISMATCH') return '<span class="bs-chip bs-chip-err">불일치</span>';
    if (res === 'DUPLICATE') return '<span class="bs-chip bs-chip-warn">중복</span>';
    if (res === 'EXTRA_PHYSICAL') return '<span class="bs-chip bs-chip-warn">실물추가</span>';
    if (res === 'EXTRA_UNDO') return '<span class="bs-chip bs-chip-wait">실물취소</span>';
    if (res === 'NOT_FOUND') return '<span class="bs-chip bs-chip-err">미출고</span>';
    if (res === 'INCIDENT') return '<span class="bs-chip bs-chip-inc">인시던스</span>';
    if (res === 'RESET') return '<span class="bs-chip bs-chip-wait">초기화</span>';
    return `<span class="bs-chip bs-chip-wait">${esc(res)}</span>`;
  }

  function resultLabelPlain(res) {
    if (res === 'OK') return '정상';
    if (res === 'MISMATCH') return '불일치';
    if (res === 'DUPLICATE') return '중복';
    if (res === 'EXTRA_PHYSICAL') return '실물추가';
    if (res === 'EXTRA_UNDO') return '실물취소';
    if (res === 'NOT_FOUND') return '미출고';
    if (res === 'INCIDENT') return '인시던스';
    if (res === 'RESET') return '초기화';
    return String(res || '');
  }

  function renderLogsTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    body.innerHTML = `
      <div class="bs-filter-bar">
        <select onchange="window._b2bShip.setLogResultFilter(this.value)">
          <option value="ALL" ${S.logResultFilter === 'ALL' ? 'selected' : ''}>전체 결과</option>
          <option value="OK" ${S.logResultFilter === 'OK' ? 'selected' : ''}>정상만</option>
          <option value="MISMATCH" ${S.logResultFilter === 'MISMATCH' ? 'selected' : ''}>불일치만</option>
          <option value="DUPLICATE" ${S.logResultFilter === 'DUPLICATE' ? 'selected' : ''}>중복만</option>
          <option value="EXTRA_PHYSICAL" ${S.logResultFilter === 'EXTRA_PHYSICAL' ? 'selected' : ''}>실물추가만</option>
          <option value="EXTRA_UNDO" ${S.logResultFilter === 'EXTRA_UNDO' ? 'selected' : ''}>실물취소만</option>
          <option value="NOT_FOUND" ${S.logResultFilter === 'NOT_FOUND' ? 'selected' : ''}>미출고만</option>
          <option value="INCIDENT" ${S.logResultFilter === 'INCIDENT' ? 'selected' : ''}>인시던스만</option>
          <option value="RESET" ${S.logResultFilter === 'RESET' ? 'selected' : ''}>초기화만</option>
        </select>
        <input type="text" id="bs-log-q" value="${esc(S.logQuery)}" placeholder="작업자 / 매장 / 토트 / 송장 검색" style="width:240px;" oninput="window._b2bShip.setLogQuery(this.value)">
      </div>
      <div id="bs-mt-logs"></div>
    `;

    renderLogsTableOnly();
  }

  function renderLogsTableOnly() {
    if (!document.getElementById('bs-mt-logs')) return;
    const q = S.logQuery.trim().toLowerCase();
    const filtered = S.logs.filter((l) => {
      if (S.logResultFilter !== 'ALL' && l.result !== S.logResultFilter) return false;
      if (q && !`${l.worker_name} ${l.worker_id} ${l.target_store} ${l.actual_store} ${l.tote_id} ${l.waybill_no} ${l.detail}`.toLowerCase().includes(q)) return false;
      return true;
    }).map((l) => Object.assign({}, l, {
      _resTxt: resultLabelPlain(l.result),
      _workerTxt: l.worker_name || l.worker_id || '-'
    }));

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('bs-mt-logs', {
        tableId: 'b2b_ship_logs',
        maxHeight: '60vh',
        emptyText: '검수 이력이 없습니다.',
        toolbarLeftHtml: `<strong style="color:var(--ms-navy);">검수 이력 (${filtered.length.toLocaleString()}건)</strong>`,
        rows: filtered,
        columns: [
          { key: 'scanned_at', label: '시각', width: 132, getValue: (l) => formatDT(l.scanned_at), renderHtml: (l) => `<span style="font-size:11.5px;color:var(--text-sub);">${formatDT(l.scanned_at)}</span>` },
          { key: '_workerTxt', label: '작업자', width: 105, renderHtml: (l) => `<strong>${esc(l._workerTxt)}</strong>` },
          { key: 'target_store', label: '작업매장', width: 88, renderHtml: (l) => `<strong>${esc(l.target_store || '-')}</strong>` },
          { key: 'tote_id', label: '스캔토트', width: 160, renderHtml: (l) => `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(l.tote_id || '-')}</span>` },
          { key: 'actual_store', label: '실제매장', width: 88, renderHtml: (l) => `<span style="font-weight:700;color:${l.result === 'MISMATCH' ? '#DC2626' : 'var(--text-main)'};">${esc(l.actual_store || '-')}</span>` },
          { key: 'ctn_type', label: '유형', width: 72, getValue: (l) => l.ctn_type || '-' },
          { key: 'waybill_no', label: '송장번호', width: 155, renderHtml: (l) => `<span style="font-family:Consolas,monospace;color:#0369A1;font-weight:700;">${esc(l.waybill_no || '-')}</span>` },
          { key: '_resTxt', label: '결과', width: 82, renderHtml: (l) => resultBadgeHtml(l.result) },
          { key: 'detail', label: '상세', width: 190, renderHtml: (l) => `<span style="font-size:11.5px;color:var(--text-sub);">${esc(l.detail || '-')}</span>` }
        ]
      });
    }
  }

  // ================= 5번째 탭: 출하검수 3계층 생산성 =================
  function bsShiftYMD(delta) {
    const d = new Date();
    d.setDate(d.getDate() + delta);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function bsFirstMonthYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  }

  function bsFormatHM(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function bsFmtMins(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60), r = m % 60;
    return h > 0 ? `${h}시간 ${r}분` : `${r}분`;
  }

  function bsCalcBreakMin(startIso, endIso) {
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

  function calcBsGroupMetrics(g) {
    const workers = Array.isArray(g.workers) ? g.workers : [];
    const activeW = workers.filter((w) => (Number(w.net_qty) || 0) > 0);
    const workerCount = activeW.length;
    const checkedTotes = Number(g.checked_totes) || 0;
    const totalTotes = Number(g.total_totes) || 0;
    const pct = totalTotes > 0 ? Math.min(100, Math.round((checkedTotes / totalTotes) * 100)) : 0;

    const rawEl = (g.first_scan_at && g.last_scan_at)
      ? Math.max(1, Math.round((new Date(g.last_scan_at) - new Date(g.first_scan_at)) / 60000))
      : 0;
    const elBrk = bsCalcBreakMin(g.first_scan_at, g.last_scan_at);
    const pureEl = rawEl > 0 ? Math.max(1, rawEl - elBrk) : 0;

    let totalManMin = 0;
    activeW.forEach((w) => {
      if (w.first_at && w.last_at) {
        const wt = Math.max(1, Math.round((new Date(w.last_at) - new Date(w.first_at)) / 60000));
        const wb = bsCalcBreakMin(w.first_at, w.last_at);
        totalManMin += Math.max(1, wt - wb);
      }
    });
    const lineTph = pureEl > 0 ? Math.round((checkedTotes / pureEl) * 60) : 0;
    const perTph = totalManMin > 0 ? Math.round((checkedTotes / totalManMin) * 60) : 0;
    return {
      workerCount,
      workerNames: activeW.map((w) => `${w.worker_name}(${w.net_qty})`).join(', '),
      checkedTotes,
      totalTotes,
      pct,
      pureEl,
      totalManMin,
      lineTph,
      perTph
    };
  }

  function calcBsWorkerMetrics(w) {
    const totalMin = (w.start_at && w.end_at)
      ? Math.max(1, Math.round((new Date(w.end_at) - new Date(w.start_at)) / 60000))
      : 0;
    const breakMin = bsCalcBreakMin(w.start_at, w.end_at);
    const pureMin = totalMin > 0 ? Math.max(1, totalMin - breakMin) : 0;
    const okTotes = Number(w.ok_totes) || 0;
    const okPcs = Number(w.ok_pcs) || 0;
    const toteUph = pureMin > 0 ? Math.round((okTotes / pureMin) * 60) : 0;
    const pcsUph = pureMin > 0 ? Math.round((okPcs / pureMin) * 60) : 0;
    return { totalMin, breakMin, pureMin, okTotes, okPcs, toteUph, pcsUph };
  }

  function buildBsDailyStats() {
    const dayMap = new Map();
    const ensure = (d) => {
      if (!dayMap.has(d)) {
        dayMap.set(d, {
          work_date: d,
          store_count: 0,
          done_stores: 0,
          checked_totes: 0,
          tote_checked: 0,
          hang_checked: 0,
          checked_pcs: 0,
          workerSet: new Set(),
          total_man_min: 0
        });
      }
      return dayMap.get(d);
    };

    (S.prodGroups || []).forEach((g) => {
      const rec = ensure(g.work_date);
      rec.store_count += 1;
      if (g.status === 'DONE') rec.done_stores += 1;
      rec.tote_checked += Number(g.tote_checked) || 0;
      rec.hang_checked += Number(g.hang_checked) || 0;
    });

    (S.prodWorkers || []).forEach((w) => {
      const m = calcBsWorkerMetrics(w);
      if (m.okTotes <= 0) return;
      const rec = ensure(w.work_date);
      rec.checked_totes += m.okTotes;
      rec.checked_pcs += m.okPcs;
      rec.total_man_min += m.pureMin;
      rec.workerSet.add(String(w.worker_id || w.worker_name));
    });

    const list = Array.from(dayMap.values()).map((r) => ({
      work_date: r.work_date,
      store_count: r.store_count,
      done_stores: r.done_stores,
      checked_totes: r.checked_totes,
      tote_checked: r.tote_checked,
      hang_checked: r.hang_checked,
      checked_pcs: r.checked_pcs,
      worker_count: r.workerSet.size,
      total_man_min: r.total_man_min,
      overall_tote_uph: r.total_man_min > 0 ? Math.round((r.checked_totes / r.total_man_min) * 60) : 0,
      overall_pcs_uph: r.total_man_min > 0 ? Math.round((r.checked_pcs / r.total_man_min) * 60) : 0
    }));
    list.sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)));
    S.prodDaily = list;
    return list;
  }

  async function loadAndRenderProdTab() {
    if (!canManage()) return;
    const body = document.getElementById('bs-tab-body');
    if (!body) return;
    if (!S.prodStartDate) S.prodStartDate = S.shipDate || todayYMD();
    if (!S.prodEndDate) S.prodEndDate = S.prodStartDate;

    body.innerHTML = '<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">출하검수 3계층 생산성을 집계하는 중입니다...</div>';

    try {
      const res = await window.sceFetch('rpc/b2b_ship_get_productivity_report', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: S.storerkey,
          p_start_date: S.prodStartDate,
          p_end_date: S.prodEndDate
        })
      });
      S.prodGroups = (res && Array.isArray(res.groups)) ? res.groups : [];
      S.prodWorkers = (res && Array.isArray(res.workers)) ? res.workers : [];
      buildBsDailyStats();
      renderProdTabUI();
    } catch (err) {
      body.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">생산성 조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderProdTabUI() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const sumTotes = S.prodDaily.reduce((a, r) => a + r.checked_totes, 0);
    const sumMan = S.prodDaily.reduce((a, r) => a + r.total_man_min, 0);
    const uniqW = new Set((S.prodWorkers || []).map((w) => String(w.worker_id || w.worker_name))).size;
    const periodTph = sumMan > 0 ? Math.round((sumTotes / sumMan) * 60) : 0;

    body.innerHTML = `
      <div class="bs-filter-bar" style="justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <strong style="font-size:12.5px;color:var(--ms-navy);">생산성 조회 기간</strong>
          <input type="date" id="bs-pr-from" value="${esc(S.prodStartDate)}" style="height:30px;padding:0 7px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
          <span style="color:var(--text-muted);font-weight:700;">~</span>
          <input type="date" id="bs-pr-to" value="${esc(S.prodEndDate)}" style="height:30px;padding:0 7px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
          <button class="btn btn-primary btn-sm" onclick="window._b2bShip.applyProdRange()">조회</button>
          <button class="btn btn-outline btn-sm" onclick="window._b2bShip.setProdPreset('TODAY')">오늘</button>
          <button class="btn btn-outline btn-sm" onclick="window._b2bShip.setProdPreset('WEEK')">최근 7일</button>
          <button class="btn btn-outline btn-sm" onclick="window._b2bShip.setProdPreset('MONTH')">이번 달</button>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--text-sub);">
            기간 합계: <strong style="color:var(--ms-navy);">${sumTotes.toLocaleString()}토트</strong> · 실투입 ${uniqW}명 ·
            <strong style="color:#047857;">전체 ${periodTph.toLocaleString()} 토트/h</strong>
          </span>
          <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._b2bShip.exportProdExcel()">생산성 엑셀(.xlsx)</button>
        </div>
      </div>

      <div id="bs-tbl-prod-daily" style="margin-bottom:14px;"></div>
      <div id="bs-tbl-prod-group" style="margin-bottom:14px;"></div>
      <div id="bs-tbl-prod-worker"></div>
    `;

    if (!window.MWMS_TABLE) return;

    window.MWMS_TABLE.render('bs-tbl-prod-daily', {
      tableId: 'b2b_ship_prod_daily',
      maxHeight: '260px',
      emptyText: '해당 기간의 일별 출하검수 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">1. 일별 전체 출하검수 생산성</strong>',
      toolbarRightHtml: '<span style="font-size:11px;color:var(--text-muted);">※ 휴게 차감 · 90일 경과 데이터 장기 아카이브 자동 병합</span>',
      rows: S.prodDaily,
      columns: [
        { key: 'work_date', label: '출고일자', width: 112, renderHtml: (r) => `<strong>${esc(r.work_date)}</strong>` },
        { key: 'store_count', label: '검수 매장', width: 100, sortType: 'num', renderHtml: (r) => `<strong>${r.store_count}개</strong> <span style="font-size:11px;color:var(--text-muted);">(완료 ${r.done_stores})</span>` },
        { key: 'checked_totes', label: '검수 토트', width: 130, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;">${r.checked_totes.toLocaleString()}</strong> <span style="font-size:11px;color:var(--text-muted);">(T:${r.tote_checked}/H:${r.hang_checked})</span>` },
        { key: 'worker_count', label: '실투입 인원', width: 92, sortType: 'num', renderHtml: (r) => `<strong>${r.worker_count}명</strong>` },
        { key: 'total_man_min', label: '총 투입 공수', width: 108, sortType: 'num', renderHtml: (r) => r.total_man_min > 0 ? bsFmtMins(r.total_man_min) : '-' },
        { key: 'overall_tote_uph', label: '전체 토트/h', width: 120, sortType: 'num', renderHtml: (r) => `<span class="bs-chip bs-chip-ok" style="font-size:12px;">${r.overall_tote_uph.toLocaleString()} /h</span>` }
      ]
    });

    const grpRows = (S.prodGroups || []).map((g) => {
      const m = calcBsGroupMetrics(g);
      return Object.assign({}, g, {
        _workerCount: m.workerCount,
        _workerNames: m.workerNames,
        _pct: m.pct,
        _pureEl: m.pureEl,
        _totalManMin: m.totalManMin,
        _lineTph: m.lineTph,
        _perTph: m.perTph,
        _timeRange: `${bsFormatHM(g.first_scan_at)} ~ ${bsFormatHM(g.last_scan_at)}`
      });
    });

    window.MWMS_TABLE.render('bs-tbl-prod-group', {
      tableId: 'b2b_ship_prod_group',
      maxHeight: '320px',
      emptyText: '해당 기간의 매장별 출하검수 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">2. 매장별 출하검수 생산성 (그룹별)</strong>',
      rows: grpRows,
      columns: [
        { key: 'work_date', label: '일자', width: 102 },
        { key: 'store_code', label: '매장코드', width: 98, renderHtml: (r) => `<strong>${esc(r.store_code)}</strong>` },
        { key: 'mbolkeys', label: 'MBOL', width: 120, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-size:11px;">${esc(r.mbolkeys || '-')}</span>` },
        { key: 'checked_totes', label: '검수 / 전체 토트', width: 128, sortType: 'num', renderHtml: (r) => `<strong>${r.checked_totes}</strong> / ${r.total_totes} (${r._pct}%)` },
        { key: '_workerCount', label: '실투입 인원', width: 160, sortType: 'num', getTitle: (r) => r._workerNames || '-', renderHtml: (r) => `<strong>${r._workerCount}명</strong>${r._workerNames ? ` <span style="font-size:10.5px;color:var(--text-muted);">${esc(r._workerNames)}</span>` : ''}` },
        { key: '_timeRange', label: '검수 시간대', width: 110 },
        { key: '_pureEl', label: '순수 경과', width: 88, sortType: 'num', renderHtml: (r) => r._pureEl > 0 ? bsFmtMins(r._pureEl) : '-' },
        { key: '_lineTph', label: '매장 전체 토트/h', width: 120, sortType: 'num', renderHtml: (r) => `<span class="bs-chip bs-chip-ok">${r._lineTph.toLocaleString()} /h</span>` },
        { key: '_perTph', label: '인당 토트/h', width: 112, sortType: 'num', renderHtml: (r) => `<span class="bs-chip bs-chip-tote">${r._perTph.toLocaleString()} /h</span>` }
      ]
    });

    const wRows = (S.prodWorkers || []).map((w) => {
      const m = calcBsWorkerMetrics(w);
      return Object.assign({}, w, {
        _storeCnt: (w.stores || []).length,
        _storesTxt: (w.stores || []).join(', ') || '-',
        _startHM: bsFormatHM(w.start_at),
        _endHM: bsFormatHM(w.end_at),
        _totalMin: m.totalMin,
        _breakMin: m.breakMin,
        _pureMin: m.pureMin,
        _toteUph: m.toteUph,
        _pcsUph: m.pcsUph
      });
    });

    window.MWMS_TABLE.render('bs-tbl-prod-worker', {
      tableId: 'b2b_ship_prod_worker',
      maxHeight: '340px',
      emptyText: '해당 기간의 작업자별 출하검수 실적이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">3. 작업자별 출하검수 생산성 (개별)</strong>',
      rows: wRows,
      columns: [
        { key: 'work_date', label: '일자', width: 102 },
        { key: 'worker_name', label: '작업자', width: 145, getValue: (r) => `${r.worker_name} (${r.worker_id})`, renderHtml: (r) => `<strong>${esc(r.worker_name)}</strong> <span style="font-size:11px;color:var(--text-muted);">(${esc(r.worker_id)})</span>` },
        { key: '_storeCnt', label: '담당 매장', width: 92, sortType: 'num', getTitle: (r) => r._storesTxt, renderHtml: (r) => `${r._storeCnt}개` },
        { key: 'ok_totes', label: '검수 토트', width: 125, sortType: 'num', renderHtml: (r) => `<strong>${r.ok_totes.toLocaleString()}</strong> <span style="font-size:11px;color:var(--text-muted);">(T:${r.tote_cnt}/H:${r.hang_cnt})</span>` },
        { key: 'err_cnt', label: '오스캔/불일치', width: 96, sortType: 'num', renderHtml: (r) => r.err_cnt > 0 ? `<span class="bs-chip bs-chip-err">${r.err_cnt}</span>` : '0' },
        { key: '_startHM', label: '시작', width: 70 },
        { key: '_endHM', label: '종료', width: 70 },
        { key: '_breakMin', label: '휴게 차감', width: 82, sortType: 'num', renderHtml: (r) => `<span style="color:var(--text-sub);">${r._breakMin > 0 ? `-${r._breakMin}분` : '0분'}</span>` },
        { key: '_pureMin', label: '순수시간', width: 88, sortType: 'num', renderHtml: (r) => `<strong>${bsFmtMins(r._pureMin)}</strong>` },
        { key: '_toteUph', label: '개인 토트/h', width: 105, sortType: 'num', renderHtml: (r) => `<span class="bs-chip bs-chip-ok">${r._toteUph.toLocaleString()} /h</span>` }
      ]
    });
  }

  function exportProdExcel() {
    if (!canManage()) return;
    if (!window.MWMS_TABLE) return;
    if (!S.prodDaily.length && !S.prodGroups.length && !S.prodWorkers.length) {
      toast('다운로드할 출하검수 생산성 데이터가 없습니다.', 'err');
      return;
    }
    const sh1 = S.prodDaily.map((d) => [
      d.work_date, d.store_count, d.done_stores, d.checked_totes, d.tote_checked, d.hang_checked,
      d.worker_count, d.total_man_min, d.overall_tote_uph
    ]);
    const sh2 = (S.prodGroups || []).map((g) => {
      const m = calcBsGroupMetrics(g);
      return [
        g.work_date, String(g.store_code || ''), String(g.mbolkeys || ''), g.status,
        m.checkedTotes, m.totalTotes, m.pct,
        m.workerCount, m.workerNames, bsFormatHM(g.first_scan_at), bsFormatHM(g.last_scan_at),
        m.pureEl, m.totalManMin, m.lineTph, m.perTph
      ];
    });
    const sh3 = (S.prodWorkers || []).map((w) => {
      const m = calcBsWorkerMetrics(w);
      return [
        w.work_date, String(w.worker_id || ''), String(w.worker_name || ''),
        (w.stores || []).length, (w.stores || []).join(', '),
        m.okTotes, Number(w.tote_cnt) || 0, Number(w.hang_cnt) || 0, Number(w.err_cnt) || 0,
        bsFormatHM(w.start_at), bsFormatHM(w.end_at), m.totalMin, m.breakMin, m.pureMin, m.toteUph
      ];
    });
    const fname = `ShippingCheck_생산성_${S.prodStartDate}_${S.prodEndDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_일별_전체생산성',
        headers: ['출고일자', '검수매장', '완료매장', '검수토트', 'TOTE', 'Hang', '실투입인원', '총공수(분)', '전체 토트/h'],
        rows: sh1, textCols: [0], colWidths: [12, 10, 10, 10, 8, 8, 11, 11, 12]
      },
      {
        name: '2_매장별_생산성',
        headers: ['출고일자', '매장코드', 'MBOL', '상태', '검수토트', '전체토트', '진행률(%)', '실투입인원', '참여작업자', '시작시각', '종료시각', '순수경과(분)', '총공수(분)', '매장 전체 토트/h', '인당 토트/h'],
        rows: sh2, textCols: [0, 1, 2], colWidths: [12, 10, 14, 10, 10, 10, 10, 11, 26, 10, 10, 12, 11, 15, 12]
      },
      {
        name: '3_작업자별_생산성',
        headers: ['출고일자', '작업자ID', '작업자명', '담당매장수', '담당매장', '검수토트', 'TOTE', 'Hang', '오스캔/불일치', '시작시각', '종료시각', '총경과(분)', '휴게차감(분)', '순수시간(분)', '개인 토트/h'],
        rows: sh3, textCols: [0, 1], colWidths: [12, 12, 12, 11, 24, 10, 8, 8, 12, 10, 10, 11, 12, 12, 12]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  async function resetTote(totePk, dropid) {
    if (!canManage()) return;
    if (!confirm(`[${dropid}] 토트의 검수 기록(및 송장 정보)을 초기화하시겠습니까?\n초기화 이력은 검수 이력에 기록됩니다.`)) return;
    try {
      const u = getUser();
      const res = await window.sceFetch('rpc/b2b_ship_reset_tote', {
        method: 'POST',
        body: JSON.stringify({
          p_tote_pk: totePk,
          p_actor_id: u.login_id || '',
          p_actor_name: u.display_name || u.login_id || ''
        })
      });
      if (!res || !res.ok) {
        toast((res && res.message) || '초기화 실패', 'err');
        return;
      }
      toast(`[${dropid}] 검수 초기화 완료`);
      await loadAllData(false);
    } catch (err) {
      toast('초기화 실패: ' + err.message, 'err');
    }
  }

  async function undoExtraTote(totePk, dropid) {
    if (!canManage()) return;
    if (!confirm(`[${dropid}] 토트의 중복 라벨 추가 실물 수량을 1건 취소(-1)하시겠습니까?`)) return;
    try {
      const u = getUser();
      const res = await window.sceFetch('rpc/b2b_ship_undo_extra_tote', {
        method: 'POST',
        body: JSON.stringify({
          p_tote_pk: totePk,
          p_actor_id: u.login_id || '',
          p_actor_name: u.display_name || u.login_id || ''
        })
      });
      if (!res || !res.ok) {
        toast((res && res.message) || '추가 실물 취소 실패', 'err');
        return;
      }
      toast(`[${dropid}] 추가 실물 -1 취소 완료 (잔여 +${res.extra_qty || 0})`);
      await loadAllData(false);
    } catch (err) {
      toast('추가 실물 취소 실패: ' + err.message, 'err');
    }
  }

  // ================= 엑셀(.xlsx) 4시트 다운로드 (고객 증빙용) =================
  function applyTextCols(ws, textCols) {
    if (!ws || !ws['!ref']) return;
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let R = 1; R <= range.e.r; R++) {
      for (const C of textCols) {
        const addr = XLSX.utils.encode_cell({ r: R, c: C });
        if (ws[addr]) {
          ws[addr].t = 's';
          ws[addr].z = '@';
        }
      }
    }
  }

  function exportExcel() {
    if (typeof XLSX === 'undefined') {
      toast('엑셀 라이브러리가 로드되지 않았습니다.', 'err');
      return;
    }
    if (!S.storeSummaries.length && !S.totes.length && !S.logs.length) {
      toast('다운로드할 데이터가 없습니다.', 'err');
      return;
    }

    const wb = XLSX.utils.book_new();

    // Sheet 1: 매장별 현황
    const aoaStores = [[
      '출고일자', '매장코드', '권역', '송장필수', 'MBOL', 'TOTE 완료', 'TOTE 전체',
      'Hang 완료', 'Hang 전체', '합계 완료', '합계 전체', '추가실물', '실물합계', '송장박스', '진행률(%)',
      '인시던스', '불일치', '최종 검수자', '최종 검수시각'
    ]];
    S.storeSummaries.forEach((st) => {
      const t = Number(st.total_totes) || 0;
      const c = Number(st.checked_totes) || 0;
      const ex = Number(st.extra_totes) || 0;
      const wbCnt = Number(st.waybill_count) || 0;
      const pct = t > 0 ? Math.round((c / t) * 100) : 0;
      aoaStores.push([
        S.shipDate,
        String(st.store_code || ''),
        getRegion(st.store_code),
        isWaybillStore(st.store_code) ? 'Y' : '',
        String(st.mbolkeys || ''),
        Number(st.tote_checked) || 0,
        Number(st.tote_total) || 0,
        Number(st.hang_checked) || 0,
        Number(st.hang_total) || 0,
        c,
        t,
        ex,
        c + ex,
        wbCnt,
        pct,
        Number(st.incident_count) || 0,
        Number(st.mismatch_count) || 0,
        String(st.last_worker_name || ''),
        st.last_checked_at ? formatDT(st.last_checked_at) : ''
      ]);
    });
    const ws1 = XLSX.utils.aoa_to_sheet(aoaStores);
    applyTextCols(ws1, new Set([0, 1, 4]));
    ws1['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 9 }, { wch: 9 }, { wch: 16 }, { wch: 10 }, { wch: 10 },
      { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 10 },
      { wch: 9 }, { wch: 9 }, { wch: 12 }, { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, ws1, '매장별 현황');

    // Sheet 2: 토트 및 송장 내역
    const aoaTotes = [[
      '출고일자', '매장코드', '권역', 'MBOL', 'DropID', 'CaseID', '유형',
      'OrderGroup', '검수상태', '추가실물', '송장번호', '검수자', '검수일시'
    ]];
    S.totes.forEach((t) => {
      aoaTotes.push([
        S.shipDate,
        String(t.store_code || ''),
        getRegion(t.store_code),
        String(t.mbolkey || ''),
        String(t.dropid || ''),
        String(t.caseid || ''),
        String(t.ctn_type || ''),
        String(t.ordergroup || ''),
        t.is_checked ? '완료' : '미스캔',
        Math.max(0, Number(t.extra_qty) || 0),
        String(t.waybill_no || ''),
        String(t.checked_by || ''),
        t.checked_at ? formatDT(t.checked_at) : ''
      ]);
    });
    const ws2 = XLSX.utils.aoa_to_sheet(aoaTotes);
    applyTextCols(ws2, new Set([0, 1, 3, 4, 5, 10]));
    ws2['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 9 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 8 },
      { wch: 14 }, { wch: 9 }, { wch: 9 }, { wch: 22 }, { wch: 12 }, { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, ws2, '토트 및 송장 내역');

    // Sheet 3: 검수 이력
    const aoaLogs = [[
      '검수일시', '작업자ID', '작업자명', '작업매장', '스캔토트',
      '실제매장', 'MBOL', '유형', '송장번호', '결과', '상세'
    ]];
    S.logs.forEach((l) => {
      aoaLogs.push([
        l.scanned_at ? formatDT(l.scanned_at) : '',
        String(l.worker_id || ''),
        String(l.worker_name || ''),
        String(l.target_store || ''),
        String(l.tote_id || ''),
        String(l.actual_store || ''),
        String(l.mbolkey || ''),
        String(l.ctn_type || ''),
        String(l.waybill_no || ''),
        resultLabelPlain(l.result),
        String(l.detail || '')
      ]);
    });
    const ws3 = XLSX.utils.aoa_to_sheet(aoaLogs);
    applyTextCols(ws3, new Set([0, 1, 3, 4, 5, 6, 8]));
    ws3['!cols'] = [
      { wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 22 },
      { wch: 10 }, { wch: 14 }, { wch: 8 }, { wch: 22 }, { wch: 10 }, { wch: 30 }
    ];
    XLSX.utils.book_append_sheet(wb, ws3, '검수 이력');

    // Sheet 4: 인시던스
    const aoaInc = [[
      '출고일자', '매장코드', '권역', 'MBOL', 'DropID', 'CaseID', '유형', 'OrderGroup', 'Status', '사유'
    ]];
    S.incidents.forEach((i) => {
      aoaInc.push([
        S.shipDate,
        String(i.store_code || ''),
        getRegion(i.store_code),
        String(i.mbolkey || ''),
        String(i.dropid || ''),
        String(i.caseid || ''),
        String(i.ctn_type || ''),
        String(i.ordergroup || ''),
        String(i.status_code || ''),
        i.reason === 'EMPTY_DROPID' ? 'DropID 공백' : 'DropID ≠ CaseID'
      ]);
    });
    const ws4 = XLSX.utils.aoa_to_sheet(aoaInc);
    applyTextCols(ws4, new Set([0, 1, 3, 4, 5]));
    ws4['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 9 }, { wch: 14 }, { wch: 22 }, { wch: 22 },
      { wch: 8 }, { wch: 12 }, { wch: 8 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(wb, ws4, '인시던스');

    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}`;
    const fname = `Shipping_Check_${getTrackLabel(S.activeTrack)}_${S.shipDate}_${stamp}.xlsx`;
    XLSX.writeFile(wb, fname);
    toast(`${fname} 다운로드 완료`);
  }

  // ================= 설정 모달 (송장 필수 매장 관리) =================
  function ensureSettingsModal() {
    if (document.getElementById('modal-b2b-ship-settings')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-b2b-ship-settings';
    div.innerHTML = `
      <div class="modal" style="max-width:460px;">
        <div class="modal-hd">
          <span>Shipping Check 설정</span>
          <button class="modal-close" onclick="closeModal('modal-b2b-ship-settings')">&times;</button>
        </div>
        <div class="modal-bd">
          <div style="font-size:12.5px;font-weight:700;color:var(--ms-navy);margin-bottom:6px;">활성 OrderGroup (검수 대상)</div>
          <p style="font-size:12px;color:var(--text-sub);margin-bottom:8px;line-height:1.45;">
            체크된 OrderGroup만 검수 대상에 포함되며, <strong>NCG</strong>는 별도 NCG 탭·3단 카드로 분리 표시됩니다.
          </p>
          <div id="bs-og-box" style="display:flex;gap:12px;flex-wrap:wrap;padding:9px 11px;background:#F8FAFC;border:1px solid var(--border);border-radius:4px;margin-bottom:16px;"></div>

          <div style="font-size:12.5px;font-weight:700;color:var(--ms-navy);margin-bottom:6px;">송장 스캔 필수 매장</div>
          <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;line-height:1.45;">
            등록된 매장은 PDA에서 토트 스캔 후 택배 송장(10자리 이상)을 이어서 스캔합니다. (동일 매장 내 합포장 송장 재사용 허용)
          </p>
          <div style="display:flex;gap:6px;margin-bottom:10px;">
            <input type="text" id="bs-wb-inp" class="form-control" style="height:32px;text-transform:uppercase;" placeholder="예: KR0060" onkeydown="if(event.key==='Enter'){event.preventDefault();window._b2bShip.addWaybillStore();}">
            <button class="btn btn-primary" onclick="window._b2bShip.addWaybillStore()">추가</button>
          </div>
          <div class="table-card">
            <div class="table-scroll" style="max-height:220px;">
              <table>
                <thead><tr><th>매장코드</th><th style="width:80px;">관리</th></tr></thead>
                <tbody id="bs-wb-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-b2b-ship-settings')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function renderOrderGroupSettings() {
    const box = document.getElementById('bs-og-box');
    if (!box) return;
    const allOgs = Array.from(new Set(S.allOrderGroupOptions.concat(S.activeOrderGroups)));
    box.innerHTML = allOgs.map((og) => {
      const checked = S.activeOrderGroups.includes(og) ? 'checked' : '';
      return `<label style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:700;color:var(--ms-navy);cursor:pointer;">
        <input type="checkbox" value="${esc(og)}" ${checked} onchange="window._b2bShip.toggleOrderGroup('${esc(og)}', this.checked)">
        <span>${esc(og)}</span>
      </label>`;
    }).join('');
  }

  async function toggleOrderGroup(og, enabled) {
    const code = String(og || '').trim().toUpperCase();
    let next = S.activeOrderGroups.slice();
    if (enabled) {
      if (!next.includes(code)) next.push(code);
    } else {
      next = next.filter((x) => x !== code);
    }
    if (!next.length) {
      toast('최소 1개 이상의 OrderGroup은 활성화되어야 합니다.', 'err');
      renderOrderGroupSettings();
      return;
    }
    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'B2B_SHIP_ACTIVE_ORDERGROUPS',
          config_value: next,
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      S.activeOrderGroups = next;
      if (S.storeOgFilter !== 'ALL' && !next.includes(S.storeOgFilter)) S.storeOgFilter = 'ALL';
      if (S.toteOgFilter !== 'ALL' && !next.includes(S.toteOgFilter)) S.toteOgFilter = 'ALL';
      rebuildActiveDatasets();
      renderOrderGroupSettings();
      renderMetaAndKpis();
      renderTabs();
      renderCurrentTabBody();
      toast(`활성 OrderGroup 저장됨 (${next.join(', ')})`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
      renderOrderGroupSettings();
    }
  }

  async function openSettings() {
    if (!canManage()) return;
    ensureSettingsModal();
    await loadWaybillStores();
    renderOrderGroupSettings();
    renderWaybillTable();
    window.openModal('modal-b2b-ship-settings');
  }

  function renderWaybillTable() {
    const tbody = document.getElementById('bs-wb-tbody');
    if (!tbody) return;
    if (!S.waybillStores.length) {
      tbody.innerHTML = '<tr><td colspan="2" class="empty-row" style="padding:16px !important;">등록된 매장이 없습니다.</td></tr>';
      return;
    }
    tbody.innerHTML = S.waybillStores.map((sc) => `
      <tr>
        <td><strong>${esc(sc)}</strong></td>
        <td><button class="btn btn-danger-outline btn-sm" onclick="window._b2bShip.removeWaybillStore('${esc(sc)}')">삭제</button></td>
      </tr>
    `).join('');
  }

  async function saveWaybillStores(nextList) {
    const u = getUser();
    await window.sceFetch('oso_ui_configs', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        config_key: 'B2B_SHIP_WAYBILL_STORES',
        config_value: nextList,
        updated_by: u.login_id || '',
        updated_at: new Date().toISOString()
      })
    });
    S.waybillStores = nextList;
    renderWaybillTable();
    renderMetaAndKpis();
    renderCurrentTabBody();
  }

  async function addWaybillStore() {
    const inp = document.getElementById('bs-wb-inp');
    const code = (inp ? inp.value : '').trim().toUpperCase();
    if (!/^KR\d{4}$/.test(code)) {
      toast('매장코드는 KR + 숫자 4자리 형식으로 입력해 주세요. (예: KR0060)', 'err');
      return;
    }
    if (S.waybillStores.includes(code)) {
      toast('이미 등록된 매장입니다.', 'err');
      return;
    }
    try {
      const next = S.waybillStores.concat([code]).sort();
      await saveWaybillStores(next);
      if (inp) inp.value = '';
      toast(`${code} 송장 필수 매장에 추가되었습니다.`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function removeWaybillStore(code) {
    try {
      const next = S.waybillStores.filter((x) => x !== code);
      await saveWaybillStores(next);
      toast(`${code} 해제되었습니다.`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  // ================= 공개 핸들러 =================
  window._b2bShip = {
    checkBridge: async () => {
      await checkBridgeStatus();
      toast(S.bridgeOnline ? '동기화 연결 정상' : '현재 비동기화 상태입니다.', S.bridgeOnline ? 'ok' : 'err');
    },
    onDateChange: async (val) => {
      if (!val) return;
      S.shipDate = val;
      S.totePage = 1;
      S.logPage = 1;
      await loadAllData(false);
    },
    requestSync,
    reload: (notify) => loadAllData(notify),
    switchTab: (tab) => {
      if (tab === 'PROD' && !canManage()) return;
      S.currentTab = tab;
      renderMetaAndKpis();
      renderTabs();
      renderCurrentTabBody();
    },
    switchTrack,
    focusWaveFilter,
    copyTeamsImage,
    setStoreOgFilter: (val) => { S.storeOgFilter = val; renderStoresTableOnly(); },
    setStoreRegionFilter: (val) => { S.storeRegionFilter = val; renderMetaAndKpis(); renderStoresTableOnly(); },
    setStoreStatusFilter: (val) => { S.storeStatusFilter = val; renderStoresTableOnly(); },
    setStoreQuery: (val) => { S.storeQuery = val; renderStoresTableOnly(); },
    setStoreFilter: (field, val) => {
      if (field === 'q') { S.storeQuery = val; renderStoresTableOnly(); return; }
      else if (field === 'status') S.storeStatusFilter = val;
      else if (field === 'region') S.storeRegionFilter = val;
      else if (field === 'wb') S.storeOnlyWaybill = !!val;
      renderStoresTab();
    },
    jumpToStoreTotes: (storeCode) => {
      S.toteRegionFilter = 'ALL';
      S.toteStoreFilter = storeCode;
      S.toteStatusFilter = 'ALL';
      S.toteTypeFilter = 'ALL';
      S.toteQuery = '';
      S.totePage = 1;
      S.currentTab = 'TOTES';
      renderMetaAndKpis();
      renderTabs();
      renderTotesTab();
    },
    openStoreTotes: (storeCode) => { window._b2bShip.jumpToStoreTotes(storeCode); },
    setToteOgFilter: (val) => { S.toteOgFilter = val; S.totePage = 1; renderTotesTableOnly(); },
    setToteRegionFilter: (val) => { S.toteRegionFilter = val; S.totePage = 1; renderMetaAndKpis(); renderTotesTableOnly(); },
    setToteStoreFilter: (val) => { S.toteStoreFilter = val; S.totePage = 1; renderTotesTableOnly(); },
    setToteStatusFilter: (val) => { S.toteStatusFilter = val; S.totePage = 1; renderTotesTableOnly(); },
    setToteTypeFilter: (val) => { S.toteTypeFilter = val; S.totePage = 1; renderTotesTableOnly(); },
    setToteQuery: (val) => { S.toteQuery = val; S.totePage = 1; renderTotesTableOnly(); },
    setToteFilter: (field, val) => {
      if (field === 'q') { S.toteQuery = val; S.totePage = 1; renderTotesTableOnly(); return; }
      if (field === 'region') S.toteRegionFilter = val;
      else if (field === 'store') S.toteStoreFilter = val;
      else if (field === 'status') S.toteStatusFilter = val;
      else if (field === 'type') S.toteTypeFilter = val;
      S.totePage = 1;
      renderTotesTab();
    },
    setLogResultFilter: (val) => { S.logResultFilter = val; S.logPage = 1; renderLogsTableOnly(); },
    setLogQuery: (val) => { S.logQuery = val; S.logPage = 1; renderLogsTableOnly(); },
    resetToteFilters: () => {
      S.toteStoreFilter = 'ALL';
      S.toteStatusFilter = 'ALL';
      S.toteTypeFilter = 'ALL';
      S.toteQuery = '';
      S.totePage = 1;
      renderTotesTab();
    },
    goTotePage: (p) => { S.totePage = p; renderTotesTab(); },
    setLogFilter: (field, val) => {
      if (field === 'q') { S.logQuery = val; S.logPage = 1; renderLogsTableOnly(); return; }
      if (field === 'result') S.logResultFilter = val;
      S.logPage = 1;
      renderLogsTab();
    },
    resetLogFilters: () => {
      S.logResultFilter = 'ALL';
      S.logQuery = '';
      S.logPage = 1;
      renderLogsTab();
    },
    goLogPage: (p) => { S.logPage = p; renderLogsTab(); },
    resetTote,
    undoExtraTote,
    exportExcel,
    exportProdExcel,
    applyProdRange: () => {
      const s = document.getElementById('bs-pr-from')?.value || todayYMD();
      const e = document.getElementById('bs-pr-to')?.value || s;
      S.prodStartDate = s <= e ? s : e;
      S.prodEndDate = s <= e ? e : s;
      loadAndRenderProdTab();
    },
    setProdPreset: (preset) => {
      const today = todayYMD();
      if (preset === 'WEEK') { S.prodStartDate = bsShiftYMD(-6); S.prodEndDate = today; }
      else if (preset === 'MONTH') { S.prodStartDate = bsFirstMonthYMD(); S.prodEndDate = today; }
      else { S.prodStartDate = today; S.prodEndDate = today; }
      loadAndRenderProdTab();
    },
    openSettings,
    toggleOrderGroup,
    addWaybillStore,
    removeWaybillStore
  };
})();
