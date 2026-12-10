// =========================================================
// DC11 MWMS - Outbound > Retail > Shipping Check (b2b_ship.js v1.0.0)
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
    storeSummaries: [],
    totes: [],
    incidents: [],
    logs: [],

    // Filters
    storeQuery: '',
    storeStatusFilter: 'ALL',
    storeOnlyWaybill: false,

    toteStoreFilter: 'ALL',
    toteStatusFilter: 'ALL',
    toteTypeFilter: 'ALL',
    toteQuery: '',
    totePage: 1,
    totePageSize: 200,

    logResultFilter: 'ALL',
    logQuery: '',
    logPage: 1,
    logPageSize: 200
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

      .bs-kpi-grid {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 10px; margin-bottom: 12px;
      }
      .bs-kpi {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 11px 14px; border-top: 3px solid var(--ms-topbar);
      }
      .bs-kpi .k { font-size: 11px; color: var(--text-sub); font-weight: 600; margin-bottom: 3px; }
      .bs-kpi .v { font-size: 18px; font-weight: 800; color: var(--ms-navy); font-variant-numeric: tabular-nums; }
      .bs-kpi .s { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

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

  // ================= 송장 필수 매장 설정 로드 =================
  async function loadWaybillStores() {
    try {
      const rows = await window.sceFetch("oso_ui_configs?config_key=eq.B2B_SHIP_WAYBILL_STORES&limit=1");
      if (rows && rows.length && Array.isArray(rows[0].config_value)) {
        const cleaned = rows[0].config_value
          .map((x) => String(x || '').trim().toUpperCase())
          .filter(Boolean);
        S.waybillStores = cleaned;
        return;
      }
    } catch (e) {}
    S.waybillStores = ['KR0060'];
  }

  function isWaybillStore(storeCode) {
    return S.waybillStores.includes(String(storeCode || '').trim().toUpperCase());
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
      <div id="bs-kpis" class="bs-kpi-grid"></div>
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

      S.storeSummaries = Array.isArray(summaries) ? summaries : [];
      S.totes = Array.isArray(totes) ? totes : [];
      S.incidents = Array.isArray(incidents) ? incidents : [];
      S.logs = Array.isArray(logs) ? logs : [];
      S.syncMeta = (metas && metas.length) ? metas[0] : null;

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

  // ================= 메타 / KPI / 탭 렌더링 =================
  function renderMetaAndKpis() {
    const metaEl = document.getElementById('bs-sync-meta');
    if (metaEl) {
      if (S.syncMeta && S.syncMeta.synced_at) {
        const by = S.syncMeta.synced_by ? ` (${S.syncMeta.synced_by})` : '';
        metaEl.innerHTML = `최종 갱신: <strong>${esc(formatHMS(S.syncMeta.synced_at))}</strong>${esc(by)} · 송장 필수: <strong>${esc(S.waybillStores.join(', ') || '-')}</strong>`;
      } else {
        metaEl.innerHTML = `최종 갱신: <strong>미조회</strong> · 송장 필수: <strong>${esc(S.waybillStores.join(', ') || '-')}</strong>`;
      }
    }

    const totalStores = S.storeSummaries.length;
    let doneStores = 0;
    let totalTotes = 0, checkedTotes = 0;
    let toteTypeTot = 0, toteTypeChk = 0;
    let hangTypeTot = 0, hangTypeChk = 0;
    let mismatchCnt = 0;

    S.storeSummaries.forEach((st) => {
      const t = Number(st.total_totes) || 0;
      const c = Number(st.checked_totes) || 0;
      totalTotes += t;
      checkedTotes += c;
      toteTypeTot += Number(st.tote_total) || 0;
      toteTypeChk += Number(st.tote_checked) || 0;
      hangTypeTot += Number(st.hang_total) || 0;
      hangTypeChk += Number(st.hang_checked) || 0;
      mismatchCnt += Number(st.mismatch_count) || 0;
      if (t > 0 && c >= t) doneStores++;
    });

    const pct = totalTotes > 0 ? Math.min(100, Math.round((checkedTotes / totalTotes) * 100)) : 0;
    const incCnt = S.incidents.length;

    const kpiEl = document.getElementById('bs-kpis');
    if (!kpiEl) return;
    kpiEl.innerHTML = `
      <div class="bs-kpi">
        <div class="k">출고 매장 (완료 / 전체)</div>
        <div class="v">${doneStores} / ${totalStores}</div>
        <div class="s">당일 스케줄 기준</div>
      </div>
      <div class="bs-kpi" style="border-top-color:#10B981;">
        <div class="k">검수 진행률</div>
        <div class="v" style="color:#059669;">${checkedTotes.toLocaleString()} / ${totalTotes.toLocaleString()} (${pct}%)</div>
        <div class="s">TOTE ${toteTypeChk}/${toteTypeTot} · Hang ${hangTypeChk}/${hangTypeTot}</div>
      </div>
      <div class="bs-kpi" style="border-top-color:#EA580C;">
        <div class="k">인시던스 (DropID ≠ CaseID)</div>
        <div class="v" style="color:${incCnt > 0 ? '#EA580C' : '#64748B'};">${incCnt.toLocaleString()}건</div>
        <div class="s">${incCnt > 0 ? '별도 확인 필요' : '이상 없음'}</div>
      </div>
      <div class="bs-kpi" style="border-top-color:#DC2626;">
        <div class="k">매장 불일치 적발</div>
        <div class="v" style="color:${mismatchCnt > 0 ? '#DC2626' : '#64748B'};">${mismatchCnt.toLocaleString()}건</div>
        <div class="s">타 매장 혼입 스캔</div>
      </div>
    `;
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
    el.innerHTML = tabs.map((t) =>
      `<button class="bs-tab ${S.currentTab === t.id ? 'active' : ''}" onclick="window._b2bShip.switchTab('${t.id}')">${esc(t.label)}</button>`
    ).join('');
  }

  function renderCurrentTabBody() {
    if (S.currentTab === 'STORES') renderStoresTab();
    else if (S.currentTab === 'TOTES') renderTotesTab();
    else if (S.currentTab === 'INCIDENTS') renderIncidentsTab();
    else renderLogsTab();
  }

  // ================= 탭 1: 매장별 현황 =================
  function getStoreStatusCode(st) {
    const t = Number(st.total_totes) || 0;
    const c = Number(st.checked_totes) || 0;
    if (t === 0) return 'EMPTY';
    if (c === 0) return 'WAIT';
    if (c >= t) return 'DONE';
    return 'RUN';
  }

  function renderStoresTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const q = S.storeQuery.trim().toLowerCase();
    const rows = S.storeSummaries.filter((st) => {
      if (q && !`${st.store_code} ${st.mbolkeys || ''} ${st.externmbolkeys || ''}`.toLowerCase().includes(q)) return false;
      if (S.storeOnlyWaybill && !isWaybillStore(st.store_code)) return false;
      const code = getStoreStatusCode(st);
      if (S.storeStatusFilter === 'WAIT' && code !== 'WAIT') return false;
      if (S.storeStatusFilter === 'RUN' && code !== 'RUN') return false;
      if (S.storeStatusFilter === 'DONE' && code !== 'DONE') return false;
      if (S.storeStatusFilter === 'UNFINISHED' && (code === 'DONE' || code === 'EMPTY')) return false;
      return true;
    });

    const tbodyHtml = rows.map((st) => {
      const t = Number(st.total_totes) || 0;
      const c = Number(st.checked_totes) || 0;
      const pct = t > 0 ? Math.min(100, Math.round((c / t) * 100)) : 0;
      const code = getStoreStatusCode(st);
      const badge = code === 'DONE'
        ? '<span class="bs-chip bs-chip-ok">완료</span>'
        : (code === 'RUN'
            ? '<span class="bs-chip bs-chip-run">진행 중</span>'
            : (code === 'WAIT'
                ? '<span class="bs-chip bs-chip-wait">대기</span>'
                : '<span class="bs-chip bs-chip-wait">미패킹</span>'));
      const wbTag = isWaybillStore(st.store_code) ? '<span class="bs-chip bs-chip-wb">송장필수</span>' : '';
      const incHtml = st.incident_count > 0
        ? `<span class="bs-chip bs-chip-inc">${st.incident_count}건</span>`
        : '<span style="color:var(--text-muted);">-</span>';
      const misHtml = st.mismatch_count > 0
        ? `<span class="bs-chip bs-chip-err">${st.mismatch_count}건</span>`
        : '<span style="color:var(--text-muted);">-</span>';
      const lastInfo = st.last_checked_at
        ? `${esc(st.last_worker_name || '-')} · ${formatHMS(st.last_checked_at)}`
        : '-';

      return `<tr class="bs-store-row" onclick="window._b2bShip.openStoreTotes('${esc(st.store_code)}')">
        <td><span class="bs-store-link">${esc(st.store_code)}</span>${wbTag}</td>
        <td style="font-family:Consolas,monospace;font-size:12px;">${esc(st.mbolkeys || '-')}</td>
        <td><strong>${st.tote_checked}</strong> / ${st.tote_total}</td>
        <td><strong>${st.hang_checked}</strong> / ${st.hang_total}</td>
        <td><strong>${c}</strong> / ${t}</td>
        <td>
          <div class="bs-pbar-wrap">
            <div class="bs-pbar-txt"><span>${c}/${t}</span><span>${pct}%</span></div>
            <div class="bs-pbar"><div class="bs-pfill ${code === 'DONE' ? 'done' : ''}" style="width:${pct}%"></div></div>
          </div>
        </td>
        <td>${(Number(st.total_qty) || 0).toLocaleString()}</td>
        <td>${incHtml}</td>
        <td>${misHtml}</td>
        <td>${badge}</td>
        <td style="font-size:11.5px;color:var(--text-sub);">${lastInfo}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="11" class="empty-row">조회된 출고 매장 데이터가 없습니다. [현황 갱신]을 눌러 주세요.</td></tr>';

    body.innerHTML = `
      <div class="bs-filter-bar">
        <input type="text" value="${esc(S.storeQuery)}" placeholder="매장코드 / MBOL 검색" style="width:200px;" oninput="window._b2bShip.setStoreFilter('q', this.value)">
        <select onchange="window._b2bShip.setStoreFilter('status', this.value)">
          <option value="ALL" ${S.storeStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
          <option value="UNFINISHED" ${S.storeStatusFilter === 'UNFINISHED' ? 'selected' : ''}>미완료 (대기+진행)</option>
          <option value="WAIT" ${S.storeStatusFilter === 'WAIT' ? 'selected' : ''}>대기</option>
          <option value="RUN" ${S.storeStatusFilter === 'RUN' ? 'selected' : ''}>진행 중</option>
          <option value="DONE" ${S.storeStatusFilter === 'DONE' ? 'selected' : ''}>완료</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;cursor:pointer;">
          <input type="checkbox" ${S.storeOnlyWaybill ? 'checked' : ''} onchange="window._b2bShip.setStoreFilter('wb', this.checked)"> 송장 필수 매장만
        </label>
        <span style="margin-left:auto;font-size:11.5px;color:var(--text-muted);">매장 클릭 시 토트 상세로 이동</span>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span>표시 매장 ${rows.length}개</span>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>매장코드</th>
                <th>MBOL</th>
                <th>TOTE</th>
                <th>Hang</th>
                <th>합계</th>
                <th>진행률</th>
                <th>총 수량</th>
                <th>인시던스</th>
                <th>불일치</th>
                <th>상태</th>
                <th>최종 검수</th>
              </tr>
            </thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ================= 탭 2: 토트 상세 =================
  function renderTotesTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const q = S.toteQuery.trim().toLowerCase();
    const filtered = S.totes.filter((t) => {
      if (S.toteStoreFilter !== 'ALL' && t.store_code !== S.toteStoreFilter) return false;
      if (S.toteStatusFilter === 'UNCHECKED' && t.is_checked) return false;
      if (S.toteStatusFilter === 'CHECKED' && !t.is_checked) return false;
      if (S.toteTypeFilter !== 'ALL' && String(t.ctn_type || '').toUpperCase() !== S.toteTypeFilter) return false;
      if (q && !`${t.store_code} ${t.mbolkey} ${t.dropid} ${t.waybill_no} ${t.checked_by}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / S.totePageSize));
    if (S.totePage > totalPages) S.totePage = totalPages;
    const start = (S.totePage - 1) * S.totePageSize;
    const slice = filtered.slice(start, start + S.totePageSize);
    const manage = canManage();

    const storeOptions = Array.from(new Set(S.storeSummaries.map((x) => x.store_code).concat(S.totes.map((x) => x.store_code))))
      .filter(Boolean).sort()
      .map((sc) => `<option value="${esc(sc)}" ${S.toteStoreFilter === sc ? 'selected' : ''}>${esc(sc)}${isWaybillStore(sc) ? ' (송장필수)' : ''}</option>`)
      .join('');

    const tbodyHtml = slice.map((t) => {
      const typeChip = String(t.ctn_type || '').toUpperCase() === 'HANG'
        ? '<span class="bs-chip bs-chip-hang">Hang</span>'
        : '<span class="bs-chip bs-chip-tote">TOTE</span>';
      const stChip = t.is_checked
        ? '<span class="bs-chip bs-chip-ok">완료</span>'
        : '<span class="bs-chip bs-chip-wait">미스캔</span>';
      const resetTd = manage
        ? `<td>${t.is_checked ? `<button class="btn btn-danger-outline btn-sm" onclick="window._b2bShip.resetTote(${t.id}, '${esc(t.dropid)}')">초기화</button>` : '-'}</td>`
        : '';

      return `<tr>
        <td><strong>${esc(t.store_code)}</strong>${isWaybillStore(t.store_code) ? '<span class="bs-chip bs-chip-wb">송장</span>' : ''}</td>
        <td style="font-family:Consolas,monospace;font-size:12px;">${esc(t.mbolkey || '-')}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;">${esc(t.dropid)}</td>
        <td>${typeChip}</td>
        <td>${esc(t.ordergroup || '-')}</td>
        <td>${(Number(t.qty) || 0).toLocaleString()}</td>
        <td>${stChip}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;color:#0369A1;">${esc(t.waybill_no || '-')}</td>
        <td>${esc(t.checked_by || '-')}</td>
        <td style="font-size:11.5px;color:var(--text-sub);">${formatDT(t.checked_at)}</td>
        ${resetTd}
      </tr>`;
    }).join('') || `<tr><td colspan="${manage ? 11 : 10}" class="empty-row">조건에 맞는 토트가 없습니다.</td></tr>`;

    const pagerHtml = totalPages > 1
      ? `<button class="btn btn-outline btn-sm" ${S.totePage <= 1 ? 'disabled' : ''} onclick="window._b2bShip.goTotePage(${S.totePage - 1})">이전</button>
         <span style="font-size:12px;font-weight:700;">${S.totePage} / ${totalPages}</span>
         <button class="btn btn-outline btn-sm" ${S.totePage >= totalPages ? 'disabled' : ''} onclick="window._b2bShip.goTotePage(${S.totePage + 1})">다음</button>`
      : '';

    body.innerHTML = `
      <div class="bs-filter-bar">
        <select onchange="window._b2bShip.setToteFilter('store', this.value)">
          <option value="ALL">전체 매장</option>
          ${storeOptions}
        </select>
        <select onchange="window._b2bShip.setToteFilter('status', this.value)">
          <option value="ALL" ${S.toteStatusFilter === 'ALL' ? 'selected' : ''}>전체 상태</option>
          <option value="UNCHECKED" ${S.toteStatusFilter === 'UNCHECKED' ? 'selected' : ''}>미스캔</option>
          <option value="CHECKED" ${S.toteStatusFilter === 'CHECKED' ? 'selected' : ''}>검수 완료</option>
        </select>
        <select onchange="window._b2bShip.setToteFilter('type', this.value)">
          <option value="ALL" ${S.toteTypeFilter === 'ALL' ? 'selected' : ''}>전체 유형</option>
          <option value="TOTE" ${S.toteTypeFilter === 'TOTE' ? 'selected' : ''}>TOTE</option>
          <option value="HANG" ${S.toteTypeFilter === 'HANG' ? 'selected' : ''}>Hang</option>
        </select>
        <input type="text" value="${esc(S.toteQuery)}" placeholder="DropID / 송장번호 / 작업자 검색" style="width:230px;" oninput="window._b2bShip.setToteFilter('q', this.value)">
        <button class="btn btn-outline btn-sm" onclick="window._b2bShip.resetToteFilters()">필터 초기화</button>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span>검색 결과 ${filtered.length.toLocaleString()}건 (페이지 ${S.totePage} / ${totalPages})</span>
          <div class="bs-pager">${pagerHtml}</div>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>매장코드</th>
                <th>MBOL</th>
                <th>DropID</th>
                <th>유형</th>
                <th>OrderGroup</th>
                <th>수량</th>
                <th>상태</th>
                <th>송장 번호</th>
                <th>검수자</th>
                <th>검수 일시</th>
                ${manage ? '<th style="width:76px;">관리</th>' : ''}
              </tr>
            </thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ================= 탭 3: 인시던스 =================
  function renderIncidentsTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const tbodyHtml = S.incidents.map((inc, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(inc.store_code || '-')}</strong></td>
        <td style="font-family:Consolas,monospace;">${esc(inc.mbolkey || '-')}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;color:#B91C1C;">${esc(inc.dropid || '(공백)')}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;color:#B45309;">${esc(inc.caseid || '(공백)')}</td>
        <td>${esc(inc.ctn_type || '-')}</td>
        <td>${esc(inc.ordergroup || '-')}</td>
        <td>${esc(inc.status_code || '-')}</td>
        <td>${(Number(inc.qty) || 0).toLocaleString()}</td>
        <td><span class="bs-chip bs-chip-inc">${inc.reason === 'EMPTY_DROPID' ? 'DropID 공백' : 'DropID ≠ CaseID'}</span></td>
      </tr>
    `).join('') || '<tr><td colspan="10" class="empty-row">인시던스 케이스가 없습니다.</td></tr>';

    body.innerHTML = `
      <div class="table-card">
        <div class="table-toolbar">
          <span>인시던스 목록 (${S.incidents.length}건) — DropID와 CaseID가 불일치하여 정상 검수 대상에서 분리된 항목</span>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th style="width:50px;">No.</th>
                <th>매장코드</th>
                <th>MBOL</th>
                <th>DropID</th>
                <th>CaseID</th>
                <th>유형</th>
                <th>OrderGroup</th>
                <th>Status</th>
                <th>수량</th>
                <th>사유</th>
              </tr>
            </thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ================= 탭 4: 검수 이력 (증빙 로그) =================
  function resultBadgeHtml(res) {
    if (res === 'OK') return '<span class="bs-chip bs-chip-ok">정상</span>';
    if (res === 'MISMATCH') return '<span class="bs-chip bs-chip-err">불일치</span>';
    if (res === 'DUPLICATE') return '<span class="bs-chip bs-chip-warn">중복</span>';
    if (res === 'NOT_FOUND') return '<span class="bs-chip bs-chip-err">미출고</span>';
    if (res === 'INCIDENT') return '<span class="bs-chip bs-chip-inc">인시던스</span>';
    if (res === 'RESET') return '<span class="bs-chip bs-chip-wait">초기화</span>';
    return `<span class="bs-chip bs-chip-wait">${esc(res)}</span>`;
  }

  function resultLabelPlain(res) {
    if (res === 'OK') return '정상';
    if (res === 'MISMATCH') return '불일치';
    if (res === 'DUPLICATE') return '중복';
    if (res === 'NOT_FOUND') return '미출고';
    if (res === 'INCIDENT') return '인시던스';
    if (res === 'RESET') return '초기화';
    return String(res || '');
  }

  function renderLogsTab() {
    const body = document.getElementById('bs-tab-body');
    if (!body) return;

    const q = S.logQuery.trim().toLowerCase();
    const filtered = S.logs.filter((l) => {
      if (S.logResultFilter !== 'ALL' && l.result !== S.logResultFilter) return false;
      if (q && !`${l.worker_name} ${l.worker_id} ${l.target_store} ${l.actual_store} ${l.tote_id} ${l.waybill_no} ${l.detail}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / S.logPageSize));
    if (S.logPage > totalPages) S.logPage = totalPages;
    const start = (S.logPage - 1) * S.logPageSize;
    const slice = filtered.slice(start, start + S.logPageSize);

    const tbodyHtml = slice.map((l) => `
      <tr>
        <td style="font-size:11.5px;color:var(--text-sub);white-space:nowrap;">${formatDT(l.scanned_at)}</td>
        <td><strong>${esc(l.worker_name || l.worker_id || '-')}</strong></td>
        <td><strong>${esc(l.target_store || '-')}</strong></td>
        <td style="font-family:Consolas,monospace;font-weight:700;">${esc(l.tote_id || '-')}</td>
        <td style="font-weight:700;color:${l.result === 'MISMATCH' ? '#DC2626' : 'var(--text-main)'};">${esc(l.actual_store || '-')}</td>
        <td>${esc(l.ctn_type || '-')}</td>
        <td style="font-family:Consolas,monospace;color:#0369A1;font-weight:700;">${esc(l.waybill_no || '-')}</td>
        <td>${resultBadgeHtml(l.result)}</td>
        <td style="font-size:11.5px;color:var(--text-sub);">${esc(l.detail || '-')}</td>
      </tr>
    `).join('') || '<tr><td colspan="9" class="empty-row">검수 이력이 없습니다.</td></tr>';

    const pagerHtml = totalPages > 1
      ? `<button class="btn btn-outline btn-sm" ${S.logPage <= 1 ? 'disabled' : ''} onclick="window._b2bShip.goLogPage(${S.logPage - 1})">이전</button>
         <span style="font-size:12px;font-weight:700;">${S.logPage} / ${totalPages}</span>
         <button class="btn btn-outline btn-sm" ${S.logPage >= totalPages ? 'disabled' : ''} onclick="window._b2bShip.goLogPage(${S.logPage + 1})">다음</button>`
      : '';

    body.innerHTML = `
      <div class="bs-filter-bar">
        <select onchange="window._b2bShip.setLogFilter('result', this.value)">
          <option value="ALL" ${S.logResultFilter === 'ALL' ? 'selected' : ''}>전체 결과</option>
          <option value="OK" ${S.logResultFilter === 'OK' ? 'selected' : ''}>정상</option>
          <option value="MISMATCH" ${S.logResultFilter === 'MISMATCH' ? 'selected' : ''}>불일치</option>
          <option value="DUPLICATE" ${S.logResultFilter === 'DUPLICATE' ? 'selected' : ''}>중복</option>
          <option value="NOT_FOUND" ${S.logResultFilter === 'NOT_FOUND' ? 'selected' : ''}>미출고</option>
          <option value="INCIDENT" ${S.logResultFilter === 'INCIDENT' ? 'selected' : ''}>인시던스</option>
          <option value="RESET" ${S.logResultFilter === 'RESET' ? 'selected' : ''}>초기화</option>
        </select>
        <input type="text" value="${esc(S.logQuery)}" placeholder="작업자 / 매장 / DropID / 송장 검색" style="width:250px;" oninput="window._b2bShip.setLogFilter('q', this.value)">
        <button class="btn btn-outline btn-sm" onclick="window._b2bShip.resetLogFilters()">필터 초기화</button>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span>검수 이력 ${filtered.length.toLocaleString()}건 (페이지 ${S.logPage} / ${totalPages})</span>
          <div class="bs-pager">${pagerHtml}</div>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>검수 일시</th>
                <th>작업자</th>
                <th>작업 매장</th>
                <th>스캔 토트</th>
                <th>실제 매장</th>
                <th>유형</th>
                <th>송장 번호</th>
                <th>결과</th>
                <th>상세</th>
              </tr>
            </thead>
            <tbody>${tbodyHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ================= 개별 토트 초기화 (ADMIN / MANAGER) =================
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
      '출고일자', '매장코드', '송장필수', 'MBOL', 'TOTE 완료', 'TOTE 전체',
      'Hang 완료', 'Hang 전체', '합계 완료', '합계 전체', '진행률(%)',
      '총 수량', '인시던스', '불일치', '최종 검수자', '최종 검수시각'
    ]];
    S.storeSummaries.forEach((st) => {
      const t = Number(st.total_totes) || 0;
      const c = Number(st.checked_totes) || 0;
      const pct = t > 0 ? Math.round((c / t) * 100) : 0;
      aoaStores.push([
        S.shipDate,
        String(st.store_code || ''),
        isWaybillStore(st.store_code) ? 'Y' : '',
        String(st.mbolkeys || ''),
        Number(st.tote_checked) || 0,
        Number(st.tote_total) || 0,
        Number(st.hang_checked) || 0,
        Number(st.hang_total) || 0,
        c,
        t,
        pct,
        Number(st.total_qty) || 0,
        Number(st.incident_count) || 0,
        Number(st.mismatch_count) || 0,
        String(st.last_worker_name || ''),
        st.last_checked_at ? formatDT(st.last_checked_at) : ''
      ]);
    });
    const ws1 = XLSX.utils.aoa_to_sheet(aoaStores);
    applyTextCols(ws1, new Set([0, 1, 3]));
    ws1['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 9 }, { wch: 16 }, { wch: 10 }, { wch: 10 },
      { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 10 },
      { wch: 10 }, { wch: 9 }, { wch: 9 }, { wch: 12 }, { wch: 20 }
    ];
    XLSX.utils.book_append_sheet(wb, ws1, '매장별 현황');

    // Sheet 2: 토트 및 송장 내역
    const aoaTotes = [[
      '출고일자', '매장코드', 'MBOL', 'DropID', 'CaseID', '유형',
      'OrderGroup', '수량', '검수상태', '송장번호', '검수자', '검수일시'
    ]];
    S.totes.forEach((t) => {
      aoaTotes.push([
        S.shipDate,
        String(t.store_code || ''),
        String(t.mbolkey || ''),
        String(t.dropid || ''),
        String(t.caseid || ''),
        String(t.ctn_type || ''),
        String(t.ordergroup || ''),
        Number(t.qty) || 0,
        t.is_checked ? '완료' : '미스캔',
        String(t.waybill_no || ''),
        String(t.checked_by || ''),
        t.checked_at ? formatDT(t.checked_at) : ''
      ]);
    });
    const ws2 = XLSX.utils.aoa_to_sheet(aoaTotes);
    applyTextCols(ws2, new Set([0, 1, 2, 3, 4, 9]));
    ws2['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 8 },
      { wch: 14 }, { wch: 8 }, { wch: 9 }, { wch: 22 }, { wch: 12 }, { wch: 20 }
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
      '출고일자', '매장코드', 'MBOL', 'DropID', 'CaseID', '유형', 'OrderGroup', 'Status', '수량', '사유'
    ]];
    S.incidents.forEach((i) => {
      aoaInc.push([
        S.shipDate,
        String(i.store_code || ''),
        String(i.mbolkey || ''),
        String(i.dropid || ''),
        String(i.caseid || ''),
        String(i.ctn_type || ''),
        String(i.ordergroup || ''),
        String(i.status_code || ''),
        Number(i.qty) || 0,
        i.reason === 'EMPTY_DROPID' ? 'DropID 공백' : 'DropID ≠ CaseID'
      ]);
    });
    const ws4 = XLSX.utils.aoa_to_sheet(aoaInc);
    applyTextCols(ws4, new Set([0, 1, 2, 3, 4]));
    ws4['!cols'] = [
      { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 22 }, { wch: 22 },
      { wch: 8 }, { wch: 12 }, { wch: 8 }, { wch: 8 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(wb, ws4, '인시던스');

    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}`;
    const fname = `Shipping_Check_${S.shipDate}_${stamp}.xlsx`;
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
          <div style="font-size:12.5px;font-weight:700;color:var(--ms-navy);margin-bottom:6px;">송장 스캔 필수 매장</div>
          <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;line-height:1.45;">
            등록된 매장은 PDA에서 토트 스캔 후 택배 송장(10자리 이상)을 이어서 스캔합니다.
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

  async function openSettings() {
    if (!canManage()) return;
    ensureSettingsModal();
    await loadWaybillStores();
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
      S.currentTab = tab;
      renderTabs();
      renderCurrentTabBody();
    },
    setStoreFilter: (field, val) => {
      if (field === 'q') S.storeQuery = val;
      else if (field === 'status') S.storeStatusFilter = val;
      else if (field === 'wb') S.storeOnlyWaybill = !!val;
      renderStoresTab();
    },
    openStoreTotes: (storeCode) => {
      S.toteStoreFilter = storeCode;
      S.toteStatusFilter = 'ALL';
      S.toteTypeFilter = 'ALL';
      S.toteQuery = '';
      S.totePage = 1;
      S.currentTab = 'TOTES';
      renderTabs();
      renderTotesTab();
    },
    setToteFilter: (field, val) => {
      if (field === 'store') S.toteStoreFilter = val;
      else if (field === 'status') S.toteStatusFilter = val;
      else if (field === 'type') S.toteTypeFilter = val;
      else if (field === 'q') S.toteQuery = val;
      S.totePage = 1;
      renderTotesTab();
    },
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
      if (field === 'result') S.logResultFilter = val;
      else if (field === 'q') S.logQuery = val;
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
    exportExcel,
    openSettings,
    addWaybillStore,
    removeWaybillStore
  };
})();
