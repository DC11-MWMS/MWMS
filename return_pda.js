// =========================================================
// DC11 MWMS - Return > 입고 Scan PDA Module (return_pda.js v1.4.0)
// - Zebra PDA / 모바일 화이트톤(Light Mode) 전용 고속 연속 스캔
// - 1회 스캔: 입고 증빙 + 브랜드 자동 분류 + CS Check + RDT Get Digital RET 큐 적재
// - 다중 파셀(중복 송장): 3초 이내 자동 차단 / 당일 중복 시 추가 입고(+1) 선택 / 타일자 자동 +1
// - 롤테이너 QR 슬롯 모드 (설정 ON 시 활성):
//   1) 브랜드 QR(RT-HM-YYYY-MM-DD-001) 원스캔 즉시 지정·교체
//   2) 동일 QR 재스캔 시 자동 마감(슬롯 해제) -> 다음 송장 스캔 시 새 QR 스캔 안내 팝업
//   3) 이미 마감된 QR 재스캔 시 확인 팝업(오적재 방지)
// - Log Ingestion 절감: 평상시 30초 간격 갱신 + 비활성 탭 일시정지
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
    pendingDupPayload: null,

    // 롤테이너 QR 추적 모드
    containerCfg: { enabled: false, per_page: 2, default_counts: { HM: 10, COS: 10, ARK: 10, AOS: 10 } },
    containers: { HM: '', COS: '', ARK: '', AOS: '' },
    containerMeta: { HM: null, COS: null, ARK: null, AOS: null }, // { openedAt, count }
    selectedContainerBrand: 'HM',
    containerModalMode: 'SETUP', // 'SETUP' | 'REPLACE_ONE' | 'NEED_FOR_PARCEL' | 'ASSIGN_QR'
    pendingContainerParcel: null,
    pendingScannedQrId: '',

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
    containerScanTimer: null,
    flashTimer: null,
    bound: false
  };

  function getAuthUser() {
    return global.authUser || null;
  }

  function getWorkerId() {
    const u = getAuthUser();
    return u && u.login_id ? String(u.login_id).trim().toUpperCase() : 'PDA';
  }

  function getWorkerName() {
    const u = getAuthUser();
    return (global.worker || (u ? (u.display_name || u.login_id) : '') || '').trim();
  }

  function getScanInput() { return document.getElementById('retPdaScanInput'); }
  function getQuickInput() { return document.getElementById('retPdaQuickInput'); }
  function getContainerInput() { return document.getElementById('retPdaContainerInput'); }

  function focusScanInput() {
    if (!R.active || R.locked || R.isScanning) return;
    const inp = getScanInput();
    if (inp && document.activeElement !== inp) {
      setTimeout(() => {
        if (R.active && !R.locked && !R.isScanning) inp.focus();
      }, 60);
    }
  }

  function containerStorageKey() {
    return `DC11_RET_CONTAINERS_V2_${R.scanDate || RC().todayYMD()}_${getWorkerId()}`;
  }

  function loadSavedContainers() {
    R.containers = { HM: '', COS: '', ARK: '', AOS: '' };
    R.containerMeta = { HM: null, COS: null, ARK: null, AOS: null };
    try {
      const raw = localStorage.getItem(containerStorageKey());
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object') {
        ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
          const item = obj[b];
          if (typeof item === 'string' && item.trim()) {
            R.containers[b] = item.trim().toUpperCase();
            R.containerMeta[b] = { openedAt: 0, count: 0 };
          } else if (item && typeof item === 'object' && item.id) {
            R.containers[b] = String(item.id).trim().toUpperCase();
            R.containerMeta[b] = {
              openedAt: Number(item.openedAt) || 0,
              count: Number(item.count) || 0
            };
          }
        });
      }
    } catch (e) {}
  }

  function saveContainers() {
    try {
      const payload = {};
      ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
        if (R.containers[b]) {
          const m = R.containerMeta[b] || { openedAt: Date.now(), count: 0 };
          payload[b] = { id: R.containers[b], openedAt: m.openedAt, count: m.count };
        }
      });
      localStorage.setItem(containerStorageKey(), JSON.stringify(payload));
    } catch (e) {}
  }

  function hasAnyBoundContainer() {
    return ['HM', 'COS', 'ARK', 'AOS'].some((b) => !!R.containers[b]);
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

    const cInp = getContainerInput();
    if (cInp) {
      cInp.addEventListener('input', () => {
        if (cInp.getAttribute('inputmode') === 'none') {
          clearTimeout(R.containerScanTimer);
          R.containerScanTimer = setTimeout(() => {
            if (cInp.value.trim().length >= 8) {
              processContainerQrInput();
            }
          }, 220);
        }
      });
      cInp.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(R.containerScanTimer);
          processContainerQrInput();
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
    R.pendingDupPayload = null;
    R.pendingContainerParcel = null;
    R.pendingScannedQrId = '';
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
    loadSavedContainers();
    renderContainerSlotBar();

    await tryAutoConnectMyRdt();
    const stNow = R.myRdtSession ? String(R.myRdtSession.status || '').toUpperCase() : 'OFFLINE';
    if (R.bridgeOnline && !RC().getRdtPassword() && stNow !== 'READY' && stNow !== 'BUSY' && stNow !== 'CONNECTING' && stNow !== 'RECONNECTING') {
      setStatus('RDT 미연결 — 상단 [RDT재연결]에서 비밀번호 1회 입력', '#B45309');
    } else {
      setStatus('스캔 대기 중', '#475569');
    }

    if (R.containerCfg.enabled && !hasAnyBoundContainer()) {
      openPdaContainerModal('HM', 'SETUP');
    } else {
      focusScanInput();
    }

    // Log Ingestion 절감: 30초 간격 + 비활성 탭 스킵 (스캔 시 로컬 즉시 반영)
    R.pollTimer = setInterval(() => {
      if (!R.active || document.hidden) return;
      refreshSummaryAndRdt(false);
    }, 30000);
  }

  function stopPolling() {
    if (R.pollTimer) { clearInterval(R.pollTimer); R.pollTimer = null; }
  }

  function leaveReturnPda() {
    R.active = false;
    R.locked = false;
    R.pendingUnclassTracking = '';
    R.pendingDupPayload = null;
    R.pendingContainerParcel = null;
    R.pendingScannedQrId = '';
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
      const [rules, hanjin, cCfg] = await Promise.all([
        global.sceFetch(`return_brand_rules?storerkey=eq.${sk}&is_active=eq.true&order=rule_type.asc,brand.asc`).catch(() => []),
        sceFetchAll(`return_hanjin_manifest?storerkey=eq.${sk}&upload_date=gte.${since}&select=tracking_no,brand`, 20000).catch(() => []),
        RC().fetchContainerConfig().catch(() => RC().normalizeContainerConfig(null))
      ]);
      R.brandRules = Array.isArray(rules) ? rules : [];
      R.hanjinMap = new Map();
      (hanjin || []).forEach((h) => {
        const tn = RC().normalizeTracking(h.tracking_no);
        if (tn) R.hanjinMap.set(tn, h);
      });
      R.containerCfg = cCfg || RC().normalizeContainerConfig(null);
      renderContainerSlotBar();
    } catch (e) {}
  }

  async function refreshSummaryAndRdt(alsoReloadMasters) {
    const u = getAuthUser();
    const myId = u ? String(u.login_id || '').trim().toUpperCase() : '';
    const today = RC().todayYMD();
    if (R.scanDate && R.scanDate !== today) {
      R.scanDate = today;
      loadSavedContainers();
      renderContainerSlotBar();
    } else {
      R.scanDate = today;
    }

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
        if (RC().isRdtDoneStatus(row.rdt_status)) doneC++;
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

  // ================= 롤테이너 슬롯 바 & 모달 (PDA는 번호만 심플 표기, 수량은 PC 전용) =================
  function renderContainerSlotBar() {
    const bar = document.getElementById('retPdaContainerBar');
    if (!bar) return;
    if (!R.containerCfg || !R.containerCfg.enabled) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    const slotsEl = document.getElementById('retPdaContainerSlots');
    if (!slotsEl) return;

    slotsEl.innerHTML = ['HM', 'COS', 'ARK', 'AOS'].map((b) => {
      const cid = R.containers[b] || '';
      const seqTxt = cid ? RC().formatRolltainerSeqOnly(cid) : '-';
      const m = RC().getBrandMeta(b);
      const style = cid
        ? `background:${m.bg};border-color:${m.border};color:${m.text};`
        : 'background:#F8FAFC;border-color:#CBD5E1;color:#94A3B8;';
      return `<button type="button" class="ret-pda-cslot" style="${style}" onclick="window.RETURN_PDA && window.RETURN_PDA.openContainerModal('${b}', 'REPLACE_ONE')">${b} <b>${esc(seqTxt)}</b></button>`;
    }).join('');
  }

  function renderContainerModalUI() {
    const titleEl = document.getElementById('retPdaContainerTitle');
    const hintEl = document.getElementById('retPdaContainerHint');
    const inpWrap = document.getElementById('retPdaContainerInputWrap');
    const startBtn = document.getElementById('retPdaContainerStartBtn');

    if (R.containerModalMode === 'ASSIGN_QR' && R.pendingScannedQrId) {
      if (titleEl) titleEl.textContent = '롤테이너 교체 — 브랜드 선택';
      if (hintEl) hintEl.innerHTML = `<strong style="color:#0369A1;font-family:Consolas,monospace;">${esc(R.pendingScannedQrId)}</strong><br>적재할 브랜드 버튼을 누르세요.`;
      if (inpWrap) inpWrap.style.display = 'none';
      if (startBtn) startBtn.textContent = '취소';
    } else if (R.containerModalMode === 'NEED_FOR_PARCEL' && R.pendingContainerParcel) {
      const b = R.pendingContainerParcel.brand;
      if (titleEl) titleEl.textContent = `${b} 롤테이너 QR 스캔 필요`;
      if (hintEl) hintEl.innerHTML = `방금 스캔한 <strong>${esc(b)}</strong> 송장을 담을 롤테이너 QR을 스캔해 주세요.<br><span style="font-size:11px;color:#64748B;">스캔 즉시 방금 찍은 송장까지 자동 입고됩니다.</span>`;
      if (inpWrap) inpWrap.style.display = 'block';
      if (startBtn) startBtn.textContent = '취소';
    } else if (R.containerModalMode === 'REPLACE_ONE') {
      const curCid = R.containers[R.selectedContainerBrand];
      if (titleEl) titleEl.textContent = `${R.selectedContainerBrand} 롤테이너 교체 · 마감`;
      if (hintEl) {
        hintEl.innerHTML = curCid
          ? `새 QR 스캔 시 교체, 현재 QR(<strong>${esc(RC().formatRolltainerShort(curCid))}</strong>) 재스캔 시 마감됩니다.`
          : `새 <strong>${esc(R.selectedContainerBrand)}</strong> 롤테이너 QR을 스캔하세요.`;
      }
      if (inpWrap) inpWrap.style.display = 'block';
      if (startBtn) startBtn.textContent = '닫기';
    } else {
      if (titleEl) titleEl.textContent = '롤테이너 QR 매핑';
      if (hintEl) hintEl.innerHTML = `빈 롤테이너 QR(<code>RT-HM-날짜-001</code>)을 스캔하세요.<br><span style="font-size:11px;color:#64748B;">이동 전 같은 QR을 한 번 더 스캔하면 마감됩니다.</span>`;
      if (inpWrap) inpWrap.style.display = 'block';
      if (startBtn) startBtn.textContent = hasAnyBoundContainer() ? '스캔 시작' : '나중에 지정';
    }

    ['HM', 'COS', 'ARK', 'AOS'].forEach((b) => {
      const btn = document.getElementById('retCBtn-' + b);
      const valEl = document.getElementById('retCVal-' + b);
      if (valEl) {
        valEl.textContent = R.containers[b] ? RC().formatRolltainerShort(R.containers[b]) : '미지정';
      }
      if (btn) {
        const isSel = (R.containerModalMode !== 'ASSIGN_QR' && R.selectedContainerBrand === b);
        btn.classList.toggle('selected', isSel);
      }
    });
  }

  function openPdaContainerModal(brand, mode) {
    R.locked = true;
    R.selectedContainerBrand = brand || R.selectedContainerBrand || 'HM';
    R.containerModalMode = mode || 'SETUP';
    const cInp = getContainerInput();
    if (cInp) cInp.value = '';
    renderContainerModalUI();
    const modal = document.getElementById('retPdaContainerModal');
    if (modal) modal.classList.add('active');
    if (R.containerModalMode !== 'ASSIGN_QR') {
      setTimeout(() => { if (cInp) cInp.focus(); }, 80);
    }
  }

  function selectContainerBrand(brand) {
    const b = String(brand || '').toUpperCase();
    if (!['HM', 'COS', 'ARK', 'AOS'].includes(b)) return;

    if (R.containerModalMode === 'ASSIGN_QR' && R.pendingScannedQrId) {
      const qrId = R.pendingScannedQrId;
      R.pendingScannedQrId = '';
      const rt = RC().parseRolltainerQr(qrId);
      if (rt.ok) handleRolltainerQrScanned(rt, b, true, false);
      return;
    }

    R.selectedContainerBrand = b;
    renderContainerModalUI();
    const cInp = getContainerInput();
    if (cInp) cInp.focus();
  }

  async function handleRolltainerQrScanned(rt, targetBrand, closeModalAfter, fromMainInput) {
    const brand = targetBrand;
    const cid = rt.containerId;
    const bMeta = RC().getBrandMeta(brand);
    const seqNum = parseInt(rt.seqNo, 10) || 1;

    // 1) 현재 열려 있는 동일 롤테이너 재스캔 -> 마감 처리!
    if (R.containers[brand] === cid) {
      const meta = R.containerMeta[brand] || { openedAt: 0, count: 0 };
      // 방금 연 직후 5초 이내 실수 2연속 스캔 방지
      if (meta.openedAt && (Date.now() - meta.openedAt) < 5000) {
        RC().playPromptTone();
        setStatus(`[${rt.shortLabel}] 이미 선택된 롤테이너입니다`, '#0284C7');
        if (fromMainInput) focusScanInput();
        else { const cInp = getContainerInput(); if (cInp) cInp.focus(); }
        return;
      }

      // 적재 건수가 0건인 상태에서 마감 시도 시 확인
      if ((meta.count || 0) <= 0 && global.showModal) {
        const ok = await global.showModal(
          'confirm',
          '롤테이너 마감 확인',
          `아직 적재 스캔이 없는 [${rt.shortLabel}]을 마감(해제)하시겠습니까?`
        );
        if (!ok) {
          if (fromMainInput) focusScanInput();
          else { const cInp = getContainerInput(); if (cInp) cInp.focus(); }
          return;
        }
      }

      // 마감 확정: 슬롯 비우고 DB 상태를 CLOSED로 기록
      R.containers[brand] = '';
      R.containerMeta[brand] = null;
      saveContainers();
      renderContainerSlotBar();
      RC().upsertContainerStatus(R.storerkey, cid, brand, 'CLOSED', getWorkerId(), getWorkerName());

      RC().playOkBeep();
      RC().speakText(`${bMeta.tts} ${seqNum}번 마감`, R.ttsEnabled);
      triggerCardFlash('#CBD5E1', 260);
      setHeroState('#F1F5F9', '#475569', '#0F172A', '롤테이너 마감', `${rt.shortLabel} 마감`, '새 롤테이너 QR을 스캔해 주세요');
      setStatus(`[${rt.shortLabel}] 마감 완료 — 다음 롤테이너를 스캔하세요`, '#475569');

      if (closeModalAfter || R.containerModalMode === 'REPLACE_ONE') {
        closePdaContainerModal(false);
      } else if (!fromMainInput) {
        renderContainerModalUI();
        const cInp = getContainerInput();
        if (cInp) cInp.focus();
      } else {
        focusScanInput();
      }
      return;
    }

    // 2) 다른 브랜드 슬롯에 이미 사용 중인 롤테이너 방지 (공용 QR 등)
    const dupBrand = ['HM', 'COS', 'ARK', 'AOS'].find((b) => b !== brand && R.containers[b] === cid);
    if (dupBrand) {
      RC().playMisscanSiren();
      const msg = `이미 ${dupBrand}에 배정된 롤테이너(${rt.shortLabel})입니다.`;
      setStatus(msg, '#DC2626');
      const hintEl = document.getElementById('retPdaContainerHint');
      if (hintEl && !fromMainInput) hintEl.innerHTML = `<span style="color:#DC2626;font-weight:900;">${esc(msg)}</span>`;
      if (fromMainInput) focusScanInput();
      else { const cInp = getContainerInput(); if (cInp) cInp.focus(); }
      return;
    }

    // 3) 이미 마감(CLOSED) 처리된 롤테이너를 실수로 다시 스캔했는지 확인
    const dbRec = await RC().fetchContainerRecord(R.storerkey, cid);
    if (dbRec && String(dbRec.status || '').toUpperCase() === 'CLOSED' && global.showModal) {
      RC().playPromptTone();
      const reopen = await global.showModal(
        'confirm',
        '이미 마감된 롤테이너',
        `[${rt.shortLabel}]은 이미 마감 처리된 롤테이너입니다.\n다시 열어서 추가 적재하시겠습니까?`
      );
      if (!reopen) {
        if (fromMainInput) focusScanInput();
        else { const cInp = getContainerInput(); if (cInp) cInp.focus(); }
        return;
      }
    }

    // 4) 기존에 열려 있던 같은 브랜드 롤테이너가 있다면 자동 마감 후 교체
    const prevCid = R.containers[brand];
    if (prevCid && prevCid !== cid) {
      RC().upsertContainerStatus(R.storerkey, prevCid, brand, 'CLOSED', getWorkerId(), getWorkerName());
    }

    R.containers[brand] = cid;
    R.containerMeta[brand] = { openedAt: Date.now(), count: 0 };
    saveContainers();
    renderContainerSlotBar();
    RC().upsertContainerStatus(R.storerkey, cid, brand, 'OPEN', getWorkerId(), getWorkerName());

    // 송장 스캔 중 미매핑 브랜드 때문에 열린 경우 -> 즉시 방금 스캔한 송장 커밋!
    if (R.containerModalMode === 'NEED_FOR_PARCEL' && R.pendingContainerParcel) {
      const p = R.pendingContainerParcel;
      R.pendingContainerParcel = null;
      closePdaContainerModal(true);
      await commitPdaInbound(p.trackingNo, p.carrier, p.brand, p.source, false);
      return;
    }

    RC().playOkBeep();
    RC().speakText(`${bMeta.tts} ${seqNum}번`, R.ttsEnabled);
    triggerCardFlash(bMeta.bgStrong, 220);
    setHeroState(bMeta.bg, bMeta.border, bMeta.text, `${brand} 롤테이너 지정`, rt.shortLabel, prevCid ? `${RC().formatRolltainerShort(prevCid)} 자동 마감 · 송장 스캔 가능` : '반품 송장을 스캔해 주세요');
    setStatus(`[${brand}] 롤테이너 → ${rt.shortLabel} 지정 완료`, '#0284C7');

    if (closeModalAfter || R.containerModalMode === 'REPLACE_ONE') {
      closePdaContainerModal(false);
      return;
    }

    if (!fromMainInput) {
      if (brand === 'HM' && !R.containers.COS) R.selectedContainerBrand = 'COS';
      else if (brand === 'ARK' && !R.containers.AOS) R.selectedContainerBrand = 'AOS';
      renderContainerModalUI();
      const cInp = getContainerInput();
      if (cInp) cInp.focus();
    } else {
      focusScanInput();
    }
  }

  async function processContainerQrInput() {
    const cInp = getContainerInput();
    if (!cInp) return;
    const raw = cInp.value.trim();
    cInp.value = '';
    if (!raw) return;

    const rt = RC().parseRolltainerQr(raw);
    if (!rt.ok) {
      RC().playMisscanSiren();
      const hintEl = document.getElementById('retPdaContainerHint');
      if (hintEl) hintEl.innerHTML = `<span style="color:#DC2626;font-weight:900;">롤테이너 QR 형식이 아닙니다 (예: RT-HM-2026-12-16-001)</span>`;
      cInp.focus();
      return;
    }

    // 송장 스캔 후 대기 중(NEED_FOR_PARCEL)에 다른 브랜드 QR을 찍은 경우 차단
    if (R.containerModalMode === 'NEED_FOR_PARCEL' && R.pendingContainerParcel) {
      const expectedBrand = R.pendingContainerParcel.brand;
      if (rt.brand && rt.brand !== expectedBrand) {
        RC().playMisscanSiren();
        const hintEl = document.getElementById('retPdaContainerHint');
        if (hintEl) hintEl.innerHTML = `<span style="color:#DC2626;font-weight:900;">${esc(expectedBrand)} 롤테이너 QR을 스캔해 주세요 (스캔됨: ${esc(rt.shortLabel)})</span>`;
        cInp.focus();
        return;
      }
      await handleRolltainerQrScanned(rt, expectedBrand, true, false);
      return;
    }

    const targetBrand = rt.brand || R.selectedContainerBrand;
    if (rt.brand) R.selectedContainerBrand = rt.brand;
    await handleRolltainerQrScanned(rt, targetBrand, false, false);
  }

  function closePdaContainerModal(skipFocus) {
    R.pendingContainerParcel = null;
    R.pendingScannedQrId = '';
    R.locked = false;
    const modal = document.getElementById('retPdaContainerModal');
    if (modal) modal.classList.remove('active');
    if (!skipFocus) focusScanInput();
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
    pill.style.background = 'rgba(255,255,255,0.86)';
    pill.style.color = m.text;
    const seqTag = Number(res.parcel_seq) > 1 ? ` · ${res.parcel_seq}차 파셀` : '';
    pill.textContent = `${res.carrier || '확인'} · ${res.is_cs_check ? 'CS Check' : '입고 완료'}${seqTag}`;
    main.className = 'ret-pda-hero-main';
    main.textContent = m.label;
    const cidShort = res.container_id ? ` · ${RC().formatRolltainerShort(res.container_id)}` : '';
    sub.textContent = (res.tracking_no || '') + cidShort;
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

    // 0) 롤테이너 모드 활성 중 메인 스캔창에 롤테이너 QR을 직접 스캔한 경우
    if (R.containerCfg && R.containerCfg.enabled) {
      const rt = RC().parseRolltainerQr(raw);
      if (rt.ok) {
        if (rt.brand) {
          // 브랜드 포함 QR: 원스캔으로 즉시 오픈 / 교체 / 재스캔 마감!
          await handleRolltainerQrScanned(rt, rt.brand, true, true);
          return;
        }
        // 공용 QR(브랜드 미포함): 이미 열려있는 슬롯과 같으면 재스캔 마감, 아니면 브랜드 선택
        const existingBrand = ['HM', 'COS', 'ARK', 'AOS'].find((b) => R.containers[b] === rt.containerId);
        if (existingBrand) {
          await handleRolltainerQrScanned(rt, existingBrand, true, true);
          return;
        }
        R.pendingScannedQrId = rt.containerId;
        RC().playPromptTone();
        openPdaContainerModal(R.selectedContainerBrand, 'ASSIGN_QR');
        return;
      }
    }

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

    await commitPdaInboundWithContainerCheck(trackingNo, cls.carrier, cls.brand, cls.source, false);
  }

  async function commitPdaInboundWithContainerCheck(trackingNo, carrier, brand, source, allowDuplicate) {
    if (R.containerCfg && R.containerCfg.enabled && ['HM', 'COS', 'ARK', 'AOS'].includes(brand)) {
      if (!R.containers[brand]) {
        R.pendingContainerParcel = { trackingNo, carrier, brand, source };
        RC().playPromptTone();
        RC().speakText(`${RC().getBrandMeta(brand).tts} 롤테이너를 스캔하세요`, R.ttsEnabled);
        openPdaContainerModal(brand, 'NEED_FOR_PARCEL');
        return;
      }
    }
    await commitPdaInbound(trackingNo, carrier, brand, source, allowDuplicate);
  }

  async function commitPdaInbound(trackingNo, carrier, brand, source, allowDuplicate) {
    R.isScanning = true;
    setStatus('입고 등록 중...', '#0284C7');

    const containerId = (R.containerCfg && R.containerCfg.enabled && R.containers[brand])
      ? R.containers[brand]
      : '';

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
          p_worker_name: getWorkerName() || 'PDA',
          p_container_id: containerId,
          p_allow_duplicate: !!allowDuplicate
        })
      });

      R.isScanning = false;

      if (res && res.ok) {
        const m = RC().getBrandMeta(res.brand);
        R.todaySummary.total++;
        if (RC().isRdtDoneStatus(res.rdt_status)) R.rdtDoneCount++;
        else R.rdtDelayCount++;
        if (res.brand === 'HM') R.todaySummary.hm++;
        else if (res.brand === 'COS') R.todaySummary.cos++;
        else if (res.brand === 'ARK') R.todaySummary.ark++;
        else if (res.brand === 'AOS') R.todaySummary.aos++;
        else R.todaySummary.unclass++;
        if (res.is_cs_check) R.todaySummary.cs++;

        // 마감 확인용 로컬 카운터 증가 (화면에 미표시, 0건 마감 보호용)
        if (containerId && R.containers[res.brand] === containerId) {
          if (!R.containerMeta[res.brand]) R.containerMeta[res.brand] = { openedAt: Date.now(), count: 0 };
          R.containerMeta[res.brand].count++;
          saveContainers();
        }

        renderTopStatusAndSummary();
        setHeroBrandSuccess(res);

        if (res.is_cs_check) {
          triggerCardFlash('#F87171', 500);
          RC().playCsCheckAlarm();
          RC().speakText('씨에스 체크 건입니다. 별도 보관하세요.', R.ttsEnabled);
          setStatus('CS Check — 별도 보관 확인 필요', '#DC2626');
          openPdaCsLockModal(res);
          return;
        }

        triggerCardFlash(m.bgStrong, 220);
        RC().playOkBeep();
        RC().speakBrand(res.brand, R.ttsEnabled);

        if (res.prev_scan_date) {
          setStatus(`[${m.label}] 재입고 완료 (이전 ${String(res.prev_scan_date).slice(5)} · ${res.parcel_seq}차)`, '#0369A1');
        } else if (Number(res.parcel_seq) > 1) {
          setStatus(`[${m.label}] 추가 파셀 입고 완료 (${res.parcel_seq}차)`, '#15803D');
        } else {
          setStatus(`[${m.label}] 입고 완료`, '#15803D');
        }
      } else if (res && res.code === 'DOUBLE_SCAN') {
        RC().stopTTS();
        RC().playDupBeep();
        triggerCardFlash('#FDE68A', 280);
        setHeroState('#FEF3C7', '#D97706', '#78350F', '연속 중복 차단', '이미 방금 스캔됨', trackingNo);
        setStatus('3초 이내 중복 스캔 자동 차단됨', '#B45309');
      } else if (res && (res.code === 'DUPLICATE_SAME_DAY' || res.code === 'DUPLICATE')) {
        RC().stopTTS();
        RC().playDupBeep();
        triggerCardFlash('#FDE68A', 320);
        openPdaDupModal({
          trackingNo,
          carrier,
          brand,
          source,
          existing: res.existing || {}
        });
        return;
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

  // ================= 당일 중복 송장 확인 모달 (단순 중복 취소 vs 별도 파셀 추가 입고 +1) =================
  function openPdaDupModal(payload) {
    R.locked = true;
    R.pendingDupPayload = payload;
    const ex = payload.existing || {};
    const cidTxt = ex.container_id ? ` · 롤테이너: ${RC().formatRolltainerShort(ex.container_id)}` : '';
    const cnt = Number(ex.same_day_count) || 1;
    document.getElementById('retPdaDupTracking').textContent = payload.trackingNo || '-';
    document.getElementById('retPdaDupInfo').innerHTML =
      `금일 이미 <strong>${cnt}건</strong> 스캔된 송장입니다.<br>` +
      `최근 기록: <strong>${esc(ex.brand || '-')}</strong> · ${esc(ex.worker_name || '-')} (${RC().formatHMS(ex.scanned_at)})${esc(cidTxt)}`;
    document.getElementById('retPdaDupModal').classList.add('active');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function cancelPdaDupModal() {
    const tn = R.pendingDupPayload ? R.pendingDupPayload.trackingNo : '';
    R.pendingDupPayload = null;
    R.locked = false;
    document.getElementById('retPdaDupModal').classList.remove('active');
    setHeroState('#FEF3C7', '#D97706', '#78350F', '중복 취소', '중복 송장', tn);
    setStatus(`중복 송장 취소됨 (${tn})`, '#B45309');
    focusScanInput();
  }

  async function confirmPdaDupExtraParcel() {
    const p = R.pendingDupPayload;
    R.pendingDupPayload = null;
    R.locked = false;
    document.getElementById('retPdaDupModal').classList.remove('active');
    if (!p) { focusScanInput(); return; }
    await commitPdaInbound(p.trackingNo, p.carrier, p.brand, p.source, true);
  }

  // ================= 미분류 브랜드 선택 모달 (터치 + 퀵 바코드) =================
  function openPdaUnclassModal(trackingNo) {
    R.locked = true;
    R.pendingUnclassTracking = trackingNo;
    document.getElementById('retPdaUnclassTracking').textContent = trackingNo;
    const qInp = getQuickInput();
    if (qInp) qInp.value = '';
    RC().playPromptTone();
    RC().speakText('브랜드를 선택하세요', R.ttsEnabled);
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
    await commitPdaInboundWithContainerCheck(tn, carrier, brand, isManual ? 'MANUAL' : 'UNCLASSIFIED', false);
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
    openContainerModal: openPdaContainerModal,
    closeContainerModal: () => closePdaContainerModal(false),
    selectContainerBrand,
    cancelDupModal: cancelPdaDupModal,
    confirmDupExtraParcel: confirmPdaDupExtraParcel,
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
