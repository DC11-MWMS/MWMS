// =========================================================
// DC11 MWMS - Return > 입고 Scan PDA Module (return_pda.js v1.2.0)
// - Zebra PDA / 모바일 화이트톤(Light Mode) 전용 고속 연속 스캔
// - 1회 스캔: 입고 증빙 + 브랜드 자동 분류 + CS Check + RDT Get Digital RET 큐 적재
// - 미분류 송장 즉시 선택 모달 (4개 브랜드 대형 버튼 + 퀵 바코드 스캔 + 보류)
// - CS Check 강제 잠금 경고 모달 (전달내용 확인 후 분리)
// - PDA 내 RDT 세션 상태 실시간 표시 (완료/지연) + [RDT재연결]
// =========================================================
(function (global) {
  'use strict';

  const RC = () => global.RETURN_CORE;
  const esc = (s) => (global.escHtml
    ? global.escHtml(s)
    : String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));

  const R = {
    active: false,
    storerkey: 'HMOMNI',
    scanDate: '',
    ttsEnabled: true,
    isScanning: false,
    locked: false,
    pendingUnclassTracking: '',

    brandRules: [],
    hanjinMap: new Map(),
    todaySummary: { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 },
    rdtDoneCount: 0,
    rdtDelayCount: 0,

    bridgeOnline: false,
    myRdtSession: null,
    pollTimer: null,
    scanTimer: null,
    quickScanTimer: null,
    flashTimer: null,
    bound: false
  };

  function getAuthUser() {
    return global.authUser || null;
  }

  function getWorkerName() {
    const u = getAuthUser();
    return (global.worker || (u ? (u.display_name || u.login_id) : '') || '').trim();
  }

  function getScanInput() { return document.getElementById('retPdaScanInput'); }
  function getQuickInput() { return document.getElementById('retPdaQuickInput'); }

  function focusScanInput() {
    if (!R.active || R.locked || R.isScanning) return;
    const inp = getScanInput();
    if (inp && document.activeElement !== inp) {
      setTimeout(() => {
        if (R.active && !R.locked && !R.isScanning) inp.focus();
      }, 60);
    }
  }

  function bindInputsOnce() {
    if (R.bound) return;
    R.bound = true;

    const inp = getScanInput();
    if (inp) {
      inp.addEventListener('input', () => {
        if (R.locked || R.isScanning) { inp.value = ''; return; }
        if (inp.getAttribute('inputmode') === 'none') {
          clearTimeout(R.scanTimer);
          R.scanTimer = setTimeout(() => {
            if (!R.locked && !R.isScanning && inp.value.trim().length >= 6) {
              processPdaScan();
            }
          }, 230);
        }
      });
      inp.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(R.scanTimer);
          if (R.locked || R.isScanning) { inp.value = ''; return; }
          processPdaScan();
        }
      });
    }

    const qInp = getQuickInput();
    if (qInp) {
      qInp.addEventListener('input', () => {
        if (!R.pendingUnclassTracking) { qInp.value = ''; return; }
        if (qInp.getAttribute('inputmode') === 'none') {
          clearTimeout(R.quickScanTimer);
          R.quickScanTimer = setTimeout(() => {
            if (R.pendingUnclassTracking && qInp.value.trim().length >= 2) {
              processQuickBrandInput();
            }
          }, 220);
        }
      });
      qInp.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(R.quickScanTimer);
          processQuickBrandInput();
        }
      });
    }
  }

  async function sceFetchAll(restPath, limitMax) {
    const pageSize = 1000;
    let all = [];
    for (let from = 0; from < (limitMax || 15000); from += pageSize) {
      const chunk = await global.sceFetch(restPath, {
        headers: { 'Range-Unit': 'items', 'Range': `${from}-${from + pageSize - 1}` }
      });
      if (!Array.isArray(chunk) || !chunk.length) break;
      all = all.concat(chunk);
      if (chunk.length < pageSize) break;
    }
    return all;
  }

  // ================= 진입 & 종료 =================
  async function openReturnPdaModule(restoredState) {
    if (!RC()) {
      if (global.showModal) global.showModal('alert', '오류', 'return_core.js 파일이 로드되지 않았습니다.');
      return;
    }
    bindInputsOnce();
    stopPolling();

    R.active = true;
    R.scanDate = RC().todayYMD();
    R.isScanning = false;
    R.locked = false;
    R.pendingUnclassTracking = '';
    if (restoredState && typeof restoredState.ttsEnabled === 'boolean') {
      R.ttsEnabled = restoredState.ttsEnabled;
    }

    if (R.ttsEnabled) RC().unlockTTS();
    if (global.showOnlyView) global.showOnlyView('retScanView');
    saveReturnWorkState();

    const u = getAuthUser();
    const wEl = document.getElementById('retPdaWorkerLabel');
    if (wEl) wEl.textContent = getWorkerName() + (u ? ` (${u.login_id})` : '');
    updateTtsBtnUI();
    setHeroIdle('반품 택배 송장 바코드를 스캔해 주세요');
    setStatus('마스터 불러오는 중...', '#0284C7');

    await Promise.all([loadMasters(), refreshSummaryAndRdt(true)]);
    await tryAutoConnectMyRdt();
    const stNow = R.myRdtSession ? String(R.myRdtSession.status || '').toUpperCase() : 'OFFLINE';
    if (R.bridgeOnline && !RC().getRdtPassword() && stNow !== 'READY' && stNow !== 'BUSY' && stNow !== 'CONNECTING' && stNow !== 'RECONNECTING') {
      setStatus('RDT 미연결 — 상단 [RDT재연결]에서 비밀번호 1회 입력', '#B45309');
    } else {
      setStatus('스캔 대기 중', '#475569');
    }
    focusScanInput();

    R.pollTimer = setInterval(() => {
      if (!R.active) return;
      refreshSummaryAndRdt(false);
    }, 5000);
  }

  function stopPolling() {
    if (R.pollTimer) { clearInterval(R.pollTimer); R.pollTimer = null; }
  }

  function leaveReturnPda() {
    R.active = false;
    R.locked = false;
    R.pendingUnclassTracking = '';
    stopPolling();
    if (RC()) RC().stopTTS();
  }

  function goBackToHomeFromReturn() {
    leaveReturnPda();
    if (global.clearPdaWorkState) global.clearPdaWorkState();
    if (global.renderPdaHome) global.renderPdaHome();
  }

  function saveReturnWorkState() {
    if (global.savePdaWorkState) {
      global.savePdaWorkState({
        mode: 'RETURN_INBOUND',
        ttsEnabled: !!R.ttsEnabled
      });
    }
  }

  // ================= 마스터 / 요약 / RDT 세션 =================
  async function loadMasters() {
    const sk = encodeURIComponent(R.storerkey);
    const since = RC().shiftYMD(-30);
    try {
      const [rules, hanjin] = await Promise.all([
        global.sceFetch(`return_brand_rules?storerkey=eq.${sk}&is_active=eq.true&order=rule_type.asc,brand.asc`).catch(() => []),
        sceFetchAll(`return_hanjin_manifest?storerkey=eq.${sk}&upload_date=gte.${since}&select=tracking_no,brand`, 20000).catch(() => [])
      ]);
      R.brandRules = Array.isArray(rules) ? rules : [];
      R.hanjinMap = new Map();
      (hanjin || []).forEach((h) => {
        const tn = RC().normalizeTracking(h.tracking_no);
        if (tn) R.hanjinMap.set(tn, h);
      });
    } catch (e) {}
  }

  async function refreshSummaryAndRdt(alsoReloadMasters) {
    const u = getAuthUser();
    const myId = u ? String(u.login_id || '').trim().toUpperCase() : '';
    const today = RC().todayYMD();
    R.scanDate = today;

    try {
      const reqs = [
        RC().checkReturnBridgeOnline(),
        RC().fetchWorkerRdtSession(myId),
        global.sceFetch('rpc/return_get_daily_summary', {
          method: 'POST',
          body: JSON.stringify({ p_storerkey: R.storerkey, p_start_date: today, p_end_date: today })
        }).catch(() => []),
        sceFetchAll(
          `return_inbound_logs?storerkey=eq.${encodeURIComponent(R.storerkey)}&scan_date=eq.${today}&rdt_worker_id=eq.${encodeURIComponent(myId)}&select=rdt_status`,
          5000
        ).catch(() => [])
      ];
      if (alsoReloadMasters) reqs.push(loadMasters());

      const res = await Promise.all(reqs);
      R.bridgeOnline = !!(res[0] && res[0].online);
      R.myRdtSession = res[1] || null;

      const sumRows = Array.isArray(res[2]) ? res[2] : [];
      if (sumRows.length) {
        const s = sumRows[0];
        R.todaySummary = {
          hm: Number(s.hm_qty) || 0,
          cos: Number(s.cos_qty) || 0,
          ark: Number(s.ark_qty) || 0,
          aos: Number(s.aos_qty) || 0,
          unclass: Number(s.unclass_qty) || 0,
          total: Number(s.total_qty) || 0,
          cs: Number(s.cs_check_qty) || 0
        };
      } else {
        R.todaySummary = { hm: 0, cos: 0, ark: 0, aos: 0, unclass: 0, total: 0, cs: 0 };
      }

      let doneC = 0, delayC = 0;
      (Array.isArray(res[3]) ? res[3] : []).forEach((row) => {
        const st = String(row.rdt_status || '').toUpperCase();
        if (st === 'DONE' || st === 'DUPLICATE') doneC++;
        else delayC++;
      });
      R.rdtDoneCount = doneC;
      R.rdtDelayCount = delayC;

      renderTopStatusAndSummary();
    } catch (e) {}
  }

  async function tryAutoConnectMyRdt() {
    const u = getAuthUser();
    const myId = u ? String(u.login_id || '').trim().toUpperCase() : '';
    const savedPw = RC().getRdtPassword();
    if (!myId || !savedPw) return;

    const curSt = R.myRdtSession ? String(R.myRdtSession.status || '').toUpperCase() : 'OFFLINE';
    if (curSt === 'READY' || curSt === 'BUSY' || curSt === 'CONNECTING' || curSt === 'RECONNECTING') return;

    try {
      await RC().requestRdtSessionConnect(R.storerkey, myId, getWorkerName(), savedPw);
      await refreshSummaryAndRdt(false);
    } catch (e) {}
  }

  function renderTopStatusAndSummary() {
    const badgeEl = document.getElementById('retPdaRdtBadge');
    const cntEl = document.getElementById('retPdaRdtCounts');
    if (badgeEl) {
      if (!R.bridgeOnline) {
        badgeEl.textContent = '비동기화';
        badgeEl.style.background = '#FEF2F2';
        badgeEl.style.borderColor = '#FECACA';
        badgeEl.style.color = '#991B1B';
      } else {
        const meta = RC().getRdtStatusMeta(R.myRdtSession ? R.myRdtSession.status : 'OFFLINE');
        badgeEl.textContent = meta.label;
        badgeEl.style.background = meta.bg;
        badgeEl.style.borderColor = meta.border;
        badgeEl.style.color = meta.color;
      }
    }
    if (cntEl) {
      cntEl.innerHTML = `<span style="color:#059669;">완료 ${R.rdtDoneCount}</span> · <span style="color:${R.rdtDelayCount > 0 ? '#D97706' : '#64748B'};">지연 ${R.rdtDelayCount}</span>`;
    }

    const s = R.todaySummary;
    const stripEl = document.getElementById('retPdaSummaryStrip');
    if (stripEl) {
      stripEl.innerHTML =
        `<span>HM <b>${s.hm}</b></span>`
        + `<span>COS <b>${s.cos}</b></span>`
        + `<span>ARK <b>${s.ark}</b></span>`
        + `<span>AOS <b>${s.aos}</b></span>`
        + `<span style="color:#00243D;">총 <b>${s.total}</b></span>`;
    }
  }

  // ================= UI 피드백 =================
  function updateTtsBtnUI() {
    const btn = document.getElementById('retPdaTtsBtn');
    if (!btn) return;
    if (R.ttsEnabled) {
      btn.textContent = '🔊 ON';
      btn.classList.add('tts-on');
      btn.classList.remove('tts-off');
    } else {
      btn.textContent = '🔇 OFF';
      btn.classList.remove('tts-on');
      btn.classList.add('tts-off');
    }
  }

  function togglePdaTts() {
    R.ttsEnabled = !R.ttsEnabled;
    updateTtsBtnUI();
    saveReturnWorkState();
    if (R.ttsEnabled) RC().unlockTTS();
    else RC().stopTTS();
    focusScanInput();
  }

  function setStatus(msg, color) {
    const el = document.getElementById('retPdaStatus');
    if (el) el.innerHTML = `<span style="color:${color || '#475569'};">${esc(msg)}</span>`;
  }

  function triggerCardFlash(colorHex, durationMs) {
    const card = document.getElementById('retPdaCard');
    if (!card) return;
    if (R.flashTimer) { clearTimeout(R.flashTimer); R.flashTimer = null; }
    card.style.backgroundColor = colorHex;
    card.style.borderColor = colorHex;
    R.flashTimer = setTimeout(() => {
      card.style.backgroundColor = '';
      card.style.borderColor = '';
      R.flashTimer = null;
    }, durationMs || 240);
  }

  function setHeroIdle(subMsg) {
    const box = document.getElementById('retPdaHeroBox');
    const pill = document.getElementById('retPdaHeroPill');
    const main = document.getElementById('retPdaHeroMain');
    const sub = document.getElementById('retPdaHeroSub');
    if (!box) return;
    box.style.backgroundColor = '#F1F5F9';
    box.style.borderColor = '#CBD5E1';
    box.style.color = '#475569';
    pill.style.background = '#E2E8F0';
    pill.style.color = '#334155';
    pill.textContent = '스캔 대기';
    main.className = 'ret-pda-hero-main msg';
    main.textContent = '-';
    sub.textContent = subMsg || '반품 택배 송장 스캔';
  }

  function setHeroBrandSuccess(res) {
    const m = RC().getBrandMeta(res.brand);
    const box = document.getElementById('retPdaHeroBox');
    const pill = document.getElementById('retPdaHeroPill');
    const main = document.getElementById('retPdaHeroMain');
    const sub = document.getElementById('retPdaHeroSub');
    if (!box) return;
    box.style.backgroundColor = m.pdaBg;
    box.style.borderColor = m.border;
    box.style.color = '#000000';
    pill.style.background = 'rgba(255,255,255,0.82)';
    pill.style.color = m.text;
    pill.textContent = `${res.carrier || '확인'} · ${res.is_cs_check ? 'CS Check' : '입고 완료'}`;
    main.className = 'ret-pda-hero-main';
    main.textContent = m.label;
    sub.textContent = res.tracking_no || '';
  }

  function setHeroState(bg, border, fg, pillTxt, mainTxt, subTxt) {
    const box = document.getElementById('retPdaHeroBox');
    const pill = document.getElementById('retPdaHeroPill');
    const main = document.getElementById('retPdaHeroMain');
    const sub = document.getElementById('retPdaHeroSub');
    if (!box) return;
    box.style.backgroundColor = bg;
    box.style.borderColor = border;
    box.style.color = fg;
    pill.style.background = border;
    pill.style.color = '#FFFFFF';
    pill.textContent = pillTxt;
    main.className = 'ret-pda-hero-main msg';
    main.textContent = mainTxt;
    sub.textContent = subTxt || '';
  }

  // ================= 스캔 파이프라인 =================
  async function processPdaScan() {
    if (R.locked || R.isScanning) return;
    const inp = getScanInput();
    if (!inp) return;
    const raw = inp.value.trim();
    inp.value = '';
    if (!raw) return;

    const val = RC().validateTracking(raw);
    if (!val.ok) {
      RC().stopTTS();
      RC().playMisscanSiren();
      triggerCardFlash('#FCA5A5', 450);
      setHeroState('#FEE2E2', '#DC2626', '#991B1B', '오스캔 차단', '송장 오류', val.message);
      setStatus(val.message, '#DC2626');
      focusScanInput();
      return;
    }

    const trackingNo = val.trackingNo;
    const cls = RC().classifyTracking(trackingNo, R.hanjinMap, R.brandRules);
    if (!cls.matched) {
      openPdaUnclassModal(trackingNo);
      return;
    }

    await commitPdaInbound(trackingNo, cls.carrier, cls.brand, cls.source);
  }

  async function commitPdaInbound(trackingNo, carrier, brand, source) {
    R.isScanning = true;
    setStatus('입고 등록 중...', '#0284C7');

    try {
      const u = getAuthUser();
      const res = await global.sceFetch('rpc/return_scan_inbound', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: R.storerkey,
          p_tracking_no: trackingNo,
          p_carrier: carrier,
          p_brand: brand,
          p_classify_source: source,
          p_worker_id: u ? u.login_id : 'PDA',
          p_worker_name: getWorkerName() || 'PDA'
        })
      });

      R.isScanning = false;

      if (res && res.ok) {
        const m = RC().getBrandMeta(res.brand);
        R.todaySummary.total++;
        R.rdtDelayCount++;
        if (res.brand === 'HM') R.todaySummary.hm++;
        else if (res.brand === 'COS') R.todaySummary.cos++;
        else if (res.brand === 'ARK') R.todaySummary.ark++;
        else if (res.brand === 'AOS') R.todaySummary.aos++;
        else R.todaySummary.unclass++;
        if (res.is_cs_check) R.todaySummary.cs++;
        renderTopStatusAndSummary();

        setHeroBrandSuccess(res);

        if (res.is_cs_check) {
          triggerCardFlash('#F87171', 500);
          RC().playCsCheckAlarm();
          RC().speakText('씨에스 체크 건입니다. 별도 보관하세요.', R.ttsEnabled, 1.15);
          setStatus('CS Check — 별도 보관 확인 필요', '#DC2626');
          openPdaCsLockModal(res);
          return;
        }

        triggerCardFlash(m.bgStrong, 220);
        RC().playOkBeep();
        RC().speakBrand(res.brand, R.ttsEnabled);
        setStatus(`[${m.label}] 입고 완료`, '#15803D');
      } else if (res && res.code === 'DUPLICATE') {
        RC().stopTTS();
        RC().playDupBeep();
        triggerCardFlash('#FDE68A', 320);
        const ex = res.existing || {};
        const sub = `${ex.brand || '-'} · ${ex.worker_name || '-'} (${RC().formatHMS(ex.scanned_at)})`;
        setHeroState('#FEF3C7', '#D97706', '#78350F', '중복 스캔', '이미 입고됨', sub);
        setStatus(`중복 송장 (${trackingNo})`, '#B45309');
      } else {
        RC().playMisscanSiren();
        triggerCardFlash('#FCA5A5', 450);
        const msg = (res && res.message) ? res.message : '등록 실패';
        setHeroState('#FEE2E2', '#DC2626', '#991B1B', '처리 오류', '오류', msg);
        setStatus(msg, '#DC2626');
      }
    } catch (err) {
      R.isScanning = false;
      RC().playMisscanSiren();
      triggerCardFlash('#FCA5A5', 450);
      setHeroState('#FEE2E2', '#DC2626', '#991B1B', '통신 오류', '통신 실패', err.message);
      setStatus('통신 오류: ' + err.message, '#DC2626');
    }

    focusScanInput();
  }

  // ================= 미분류 브랜드 선택 모달 (터치 + 퀵 바코드) =================
  function openPdaUnclassModal(trackingNo) {
    R.locked = true;
    R.pendingUnclassTracking = trackingNo;
    document.getElementById('retPdaUnclassTracking').textContent = trackingNo;
    const qInp = getQuickInput();
    if (qInp) qInp.value = '';
    RC().playPromptTone();
    RC().speakText('브랜드를 선택하세요', R.ttsEnabled, 1.2);
    document.getElementById('retPdaUnclassModal').classList.add('active');
    setTimeout(() => { if (qInp) qInp.focus(); }, 80);
  }

  function processQuickBrandInput() {
    const qInp = getQuickInput();
    if (!qInp) return;
    const raw = qInp.value.trim();
    qInp.value = '';
    if (!raw) return;
    const brand = RC().parseQuickBrandBarcode(raw);
    if (brand) {
      selectPdaUnclassBrand(brand);
    } else {
      RC().playMisscanSiren();
      qInp.focus();
    }
  }

  async function selectPdaUnclassBrand(brand) {
    const tn = R.pendingUnclassTracking;
    R.pendingUnclassTracking = '';
    R.locked = false;
    document.getElementById('retPdaUnclassModal').classList.remove('active');
    if (!tn) { focusScanInput(); return; }
    const isManual = brand !== '미분류';
    const carrier = (brand === 'ARK' || brand === 'AOS') ? '한진' : ((brand === 'HM' || brand === 'COS') ? '롯데' : '미확인');
    await commitPdaInbound(tn, carrier, brand, isManual ? 'MANUAL' : 'UNCLASSIFIED');
  }

  function cancelPdaUnclassModal() {
    R.pendingUnclassTracking = '';
    R.locked = false;
    document.getElementById('retPdaUnclassModal').classList.remove('active');
    setStatus('선택 취소됨', '#64748B');
    focusScanInput();
  }

  // ================= CS Check 강제 잠금 모달 =================
  function openPdaCsLockModal(res) {
    R.locked = true;
    document.getElementById('retPdaCsTracking').textContent = res.tracking_no || '-';
    document.getElementById('retPdaCsBrand').textContent = res.brand || '-';
    document.getElementById('retPdaCsOrder').textContent = res.cs_order_no || '-';
    document.getElementById('retPdaCsMemo').textContent = res.cs_memo || 'CS 별도 보관 요청 건입니다.';
    document.getElementById('retPdaCsModal').classList.add('active');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function unlockPdaCsModal() {
    R.locked = false;
    document.getElementById('retPdaCsModal').classList.remove('active');
    setStatus('CS Check 확인 완료', '#15803D');
    focusScanInput();
  }

  // ================= PDA RDT 재연결 모달 =================
  function openPdaRdtModal() {
    R.locked = true;
    const u = getAuthUser();
    const meta = RC().getRdtStatusMeta(R.myRdtSession ? R.myRdtSession.status : 'OFFLINE');
    const msg = (R.myRdtSession && R.myRdtSession.status_message) ? R.myRdtSession.status_message : '-';
    document.getElementById('retPdaRdtInfo').innerHTML =
      `작업자 ID: <strong>${esc(u ? u.login_id : '-')}</strong><br>` +
      `현재 상태: <strong style="color:${meta.color};">${esc(meta.label)}</strong><br>` +
      `<span style="font-size:12px;color:#475569;">${esc(msg)}</span>`;
    const pwInp = document.getElementById('retPdaRdtPwInput');
    if (pwInp) pwInp.value = RC().getRdtPassword() || '';
    document.getElementById('retPdaRdtModal').classList.add('active');
  }

  function closePdaRdtModal() {
    R.locked = false;
    document.getElementById('retPdaRdtModal').classList.remove('active');
    focusScanInput();
  }

  async function submitPdaRdtReconnect() {
    const u = getAuthUser();
    if (!u || !u.login_id) return;
    const pw = (document.getElementById('retPdaRdtPwInput')?.value || '').trim();
    try {
      await RC().requestRdtSessionConnect(R.storerkey, u.login_id, getWorkerName(), pw || null);
      closePdaRdtModal();
      setStatus('RDT 재연결 요청 전송됨', '#0284C7');
      await refreshSummaryAndRdt(false);
    } catch (err) {
      setStatus('RDT 재연결 실패: ' + err.message, '#DC2626');
      closePdaRdtModal();
    }
  }

  // ================= 음성(TTS) 세부 설정 모달 =================
  function renderTtsModalUI() {
    const cfg = RC().getTtsConfig();
    const rateEl = document.getElementById('retPdaTtsRateVal');
    if (rateEl) rateEl.textContent = cfg.rate.toFixed(2) + 'x';
    const pitchEl = document.getElementById('retPdaTtsPitchVal');
    if (pitchEl) pitchEl.textContent = cfg.pitch.toFixed(2);
    ['KR', 'EN'].forEach((st) => {
      const btn = document.getElementById('retTtsStyle-' + st);
      if (btn) btn.className = 'ptl-tts-opt' + (cfg.style === st ? ' active' : '');
    });
  }

  function openPdaTtsModal() {
    R.locked = true;
    renderTtsModalUI();
    const modal = document.getElementById('retPdaTtsModal');
    if (modal) modal.classList.add('active');
  }

  function closePdaTtsModal() {
    R.locked = false;
    const modal = document.getElementById('retPdaTtsModal');
    if (modal) modal.classList.remove('active');
    focusScanInput();
  }

  function stepPdaTtsRate(delta) {
    const cur = RC().getTtsConfig();
    RC().saveTtsConfig({ rate: cur.rate + delta });
    renderTtsModalUI();
    RC().speakBrand('HM', true, true);
  }

  function stepPdaTtsPitch(delta) {
    const cur = RC().getTtsConfig();
    RC().saveTtsConfig({ pitch: cur.pitch + delta });
    renderTtsModalUI();
    RC().speakBrand('COS', true, true);
  }

  function setPdaTtsStyle(style) {
    RC().saveTtsConfig({ style });
    renderTtsModalUI();
    RC().speakBrand('HM', true, true);
  }

  function testPdaTts(sample) {
    if (sample === 'CS') {
      const cfg = RC().getTtsConfig();
      RC().speakText('씨에스 체크 건입니다. 별도 보관하세요.', true, cfg.rate, cfg.pitch);
    } else {
      RC().speakBrand(sample, true, true);
    }
  }

  // PDA 로그아웃 시 RDT 세션도 정상 로그아웃 요청
  function logoutRdtFromPda(explicitWorkerId) {
    const u = getAuthUser();
    const wid = String(explicitWorkerId || (u && u.login_id) || '').trim().toUpperCase();
    leaveReturnPda();
    if (wid && RC() && typeof RC().requestRdtSessionLogout === 'function') {
      RC().requestRdtSessionLogout(wid);
    }
  }

  async function manualRefreshReturnPda() {
    setStatus('동기화 중...', '#0284C7');
    await refreshSummaryAndRdt(true);
    setStatus('최신 현황 반영됨', '#15803D');
    focusScanInput();
  }

  global.RETURN_PDA = {
    isActive: () => R.active,
    isLocked: () => R.locked,
    isScanning: () => R.isScanning,
    open: openReturnPdaModule,
    leave: leaveReturnPda,
    goBackToHome: goBackToHomeFromReturn,
    toggleTts: togglePdaTts,
    refresh: manualRefreshReturnPda,
    selectUnclassBrand: selectPdaUnclassBrand,
    cancelUnclassModal: cancelPdaUnclassModal,
    unlockCsModal: unlockPdaCsModal,
    openRdtModal: openPdaRdtModal,
    closeRdtModal: closePdaRdtModal,
    submitRdtReconnect: submitPdaRdtReconnect,
    openTtsModal: openPdaTtsModal,
    closeTtsModal: closePdaTtsModal,
    stepTtsRate: stepPdaTtsRate,
    stepTtsPitch: stepPdaTtsPitch,
    setTtsStyle: setPdaTtsStyle,
    testTts: testPdaTts,
    logoutRdt: logoutRdtFromPda,
    focusScanInput
  };
})(window);
