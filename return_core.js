// =========================================================
// DC11 MWMS - Return Inbound 공용 코어 모듈 (return_core.js v1.0.0)
// - PC(return_inbound.js) 및 PDA(return_pda.js) 공통 사용
// - 브랜드 컬러 / TTS ('에이치엠', '코스', '아르켓', '앤아더')
// - 송장 패턴 검증(오스캔 강력 차단) & 한진 리스트 + 롯데 대역대 판별
// - 오스캔 대형 사이렌 경고음 / CS Check 경고음 / 브랜드 퀵 바코드 파서
// - 작업자별 RDT 세션 연결·재연결 헬퍼
// =========================================================
(function (global) {
  'use strict';

  const RDT_PW_STORAGE_KEY = 'DC11_MWMS_RDT_PW_SS';

  const BRANDS = ['HM', 'COS', 'ARK', 'AOS'];

  const BRAND_META = {
    HM: {
      code: 'HM',
      label: 'HM',
      tts: '에이치엠',
      bg: '#FEE2E2',
      bgStrong: '#DC2626',
      border: '#DC2626',
      text: '#991B1B',
      pdaBg: '#FCA5A5'
    },
    COS: {
      code: 'COS',
      label: 'COS',
      tts: '코스',
      bg: '#E2E8F0',
      bgStrong: '#0F172A',
      border: '#0F172A',
      text: '#0F172A',
      pdaBg: '#CBD5E1'
    },
    ARK: {
      code: 'ARK',
      label: 'ARK',
      tts: '아르켓',
      bg: '#DCFCE7',
      bgStrong: '#15803D',
      border: '#15803D',
      text: '#14532D',
      pdaBg: '#86EFAC'
    },
    AOS: {
      code: 'AOS',
      label: 'AOS',
      tts: '앤아더',
      bg: '#EDE9FE',
      bgStrong: '#7C3AED',
      border: '#7C3AED',
      text: '#5B21B6',
      pdaBg: '#DDD6FE'
    },
    '미분류': {
      code: '미분류',
      label: '미분류',
      tts: '미분류',
      bg: '#F1F5F9',
      bgStrong: '#475569',
      border: '#64748B',
      text: '#334155',
      pdaBg: '#E2E8F0'
    }
  };

  function getBrandMeta(brand) {
    const k = String(brand || '').trim().toUpperCase();
    if (BRAND_META[k]) return BRAND_META[k];
    return BRAND_META['미분류'];
  }

  function todayYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function shiftYMD(deltaDays) {
    const d = new Date();
    d.setDate(d.getDate() + deltaDays);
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
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  // ================= 송장 정규화 및 오스캔 차단 검증 =================
  function normalizeTracking(raw) {
    let s = String(raw || '').trim();
    // GS1 / DataWedge 제어문자·접두어 제거
    s = s.replace(/^\][A-Za-z][0-9]/, '');
    return s.replace(/[\s\-_]+/g, '').toUpperCase();
  }

  function parseQuickBrandBarcode(raw) {
    const s = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (s === 'BRAND_HM' || s === 'HM') return 'HM';
    if (s === 'BRAND_COS' || s === 'COS') return 'COS';
    if (s === 'BRAND_ARK' || s === 'ARK') return 'ARK';
    if (s === 'BRAND_AOS' || s === 'AOS') return 'AOS';
    return null;
  }

  /**
   * 반품 송장 바코드 형식 검증 (오스캔 강력 차단)
   * - 기본: 숫자 10~12자리 (롯데 12자리, 한진 12자리, 타택배 10~12자리 허용 / 13·16자리 SKU, 29자리 IT69, 53자리 Pricetag, 영문·한글 차단)
   */
  function validateTracking(raw, opts) {
    const orig = String(raw || '').trim();
    if (!orig) {
      return { ok: false, code: 'EMPTY', message: '바코드 값이 비어 있습니다.' };
    }
    if (/[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(orig)) {
      return { ok: false, code: 'KOREAN_INPUT', message: '한글 입력이 감지되었습니다. 영문/숫자 모드로 전환 후 반품 송장을 스캔하세요.' };
    }

    const clean = normalizeTracking(orig);
    if (!/^\d+$/.test(clean)) {
      return { ok: false, code: 'NON_NUMERIC', clean, message: `반품 송장 번호가 아닙니다 (${clean.slice(0, 18)}).` };
    }

    const minLen = (opts && Number(opts.minLen)) ? Number(opts.minLen) : 10;
    const maxLen = (opts && Number(opts.maxLen)) ? Number(opts.maxLen) : 12;

    if (clean.length === 13 || clean.length === 16 || clean.length >= 25) {
      return { ok: false, code: 'PRODUCT_BARCODE', clean, message: `상품 바코드(${clean.length}자리)가 스캔되었습니다. 반품 택배 송장을 스캔하세요.` };
    }
    if (clean.length < minLen || clean.length > maxLen) {
      return { ok: false, code: 'INVALID_LENGTH', clean, message: `송장 자릿수 오류 (${clean.length}자리 · 허용 ${minLen}~${maxLen}자리 숫자)` };
    }

    return { ok: true, trackingNo: clean };
  }

  /**
   * 브랜드 자동 판별 파이프라인
   * 1) 한진 누적 리스트 (Exact Match)
   * 2) 롯데 대역대 마스터 (Range Match)
   * 3) 미매칭 -> '미분류'
   */
  function classifyTracking(trackingNo, hanjinMap, brandRules) {
    const tn = normalizeTracking(trackingNo);

    // 1. 한진 리스트 우선 매칭
    if (hanjinMap && hanjinMap.has(tn)) {
      const h = hanjinMap.get(tn);
      return {
        matched: true,
        carrier: '한진',
        brand: String(h.brand || '미분류').toUpperCase(),
        source: 'HANJIN_LIST',
        manifest: h
      };
    }

    // 2. 대역대(RANGE) 매칭
    if (/^\d+$/.test(tn) && Array.isArray(brandRules)) {
      const numVal = Number(tn);
      for (let i = 0; i < brandRules.length; i++) {
        const r = brandRules[i];
        if (!r || r.is_active === false || r.rule_type !== 'RANGE') continue;
        const s = Number(r.range_start);
        const e = Number(r.range_end);
        if (!isNaN(s) && !isNaN(e) && numVal >= s && numVal <= e) {
          return {
            matched: true,
            carrier: r.carrier || '롯데',
            brand: String(r.brand || '미분류').toUpperCase(),
            source: 'RANGE',
            rule: r
          };
        }
      }
    }

    return {
      matched: false,
      carrier: '미확인',
      brand: '미분류',
      source: 'UNCLASSIFIED'
    };
  }

  // ================= 사운드 & 진동 & TTS =================
  let _audioCtx = null;
  function getAudioCtx() {
    try {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      if (!Ctx) return null;
      if (!_audioCtx) _audioCtx = new Ctx();
      if (_audioCtx.state === 'suspended') _audioCtx.resume();
      return _audioCtx;
    } catch (e) {
      return null;
    }
  }

  function vibrate(pattern) {
    try {
      if (navigator && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (e) {}
  }

  // 정상 입고 스캔음
  function playOkBeep() {
    vibrate(45);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.type = 'triangle';
      o.frequency.value = 1046;
      g.gain.setValueAtTime(0.32, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.09);
      o.start();
      o.stop(ctx.currentTime + 0.095);
    } catch (e) {}
  }

  // 중복 스캔 알림음
  function playDupBeep() {
    vibrate([60, 50, 60]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [560, 420].forEach((freq, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'triangle';
        o.frequency.value = freq;
        const t = ctx.currentTime + idx * 0.11;
        g.gain.setValueAtTime(0.42, t);
        g.gain.exponentialRampToValueAtTime(0.01, t + 0.095);
        o.start(t);
        o.stop(t + 0.10);
      });
    } catch (e) {}
  }

  // 미분류 브랜드 선택 안내음
  function playPromptTone() {
    vibrate([70, 50, 70]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [660, 880].forEach((freq, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'sine';
        o.frequency.value = freq;
        const t = ctx.currentTime + idx * 0.10;
        g.gain.setValueAtTime(0.45, t);
        g.gain.exponentialRampToValueAtTime(0.01, t + 0.09);
        o.start(t);
        o.stop(t + 0.095);
      });
    } catch (e) {}
  }

  // 오스캔 강력 경고 사이렌 (송장 외 바코드 스캔 시 큰 에러음)
  function playMisscanSiren() {
    vibrate([260, 70, 260, 70, 260]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const bursts = [
        { t: 0.00, d: 0.18, f1: 220, f2: 880 },
        { t: 0.21, d: 0.18, f1: 180, f2: 740 },
        { t: 0.42, d: 0.24, f1: 150, f2: 660 }
      ];
      bursts.forEach((b) => {
        [b.f1, b.f2].forEach((freq, idx) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.connect(g);
          g.connect(ctx.destination);
          o.type = idx === 0 ? 'sawtooth' : 'square';
          o.frequency.setValueAtTime(freq, now + b.t);
          g.gain.setValueAtTime(idx === 0 ? 0.85 : 0.45, now + b.t);
          g.gain.setValueAtTime(0.01, now + b.t + b.d);
          o.start(now + b.t);
          o.stop(now + b.t + b.d + 0.01);
        });
      });
    } catch (e) {}
  }

  // CS Check 별도 보관 경고 알람
  function playCsCheckAlarm() {
    vibrate([300, 80, 300, 80, 420]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [980, 740, 980, 740].forEach((freq, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'square';
        const t = now + idx * 0.14;
        o.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.65, t);
        g.gain.exponentialRampToValueAtTime(0.01, t + 0.12);
        o.start(t);
        o.stop(t + 0.125);
      });
    } catch (e) {}
  }

  let _ttsTimer = null;
  function stopTTS() {
    if (_ttsTimer) { clearTimeout(_ttsTimer); _ttsTimer = null; }
    try { if ('speechSynthesis' in global) global.speechSynthesis.cancel(); } catch (e) {}
  }

  function unlockTTS() {
    try {
      if (!('speechSynthesis' in global)) return;
      global.speechSynthesis.getVoices();
      global.speechSynthesis.cancel();
      const d = new SpeechSynthesisUtterance('');
      d.volume = 0;
      global.speechSynthesis.speak(d);
    } catch (e) {}
  }

  function speakText(text, enabled, rate) {
    if (enabled === false || !text) return;
    if (!('speechSynthesis' in global)) return;
    stopTTS();
    _ttsTimer = setTimeout(() => {
      try {
        global.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(String(text));
        u.lang = 'ko-KR';
        u.rate = rate || 1.25;
        u.pitch = 1.0;
        u.volume = 1.0;
        global.speechSynthesis.speak(u);
      } catch (e) {}
    }, 40);
  }

  function speakBrand(brand, enabled) {
    const meta = getBrandMeta(brand);
    if (!meta || !meta.tts) return;
    speakText(meta.tts, enabled, 1.25);
  }

  // ================= RDT 비밀번호 & 세션 제어 =================
  function setRdtPassword(pw) {
    try {
      if (pw) sessionStorage.setItem(RDT_PW_STORAGE_KEY, String(pw));
      else sessionStorage.removeItem(RDT_PW_STORAGE_KEY);
    } catch (e) {}
  }

  function getRdtPassword() {
    try { return sessionStorage.getItem(RDT_PW_STORAGE_KEY) || ''; } catch (e) { return ''; }
  }

  function clearRdtPassword() {
    try { sessionStorage.removeItem(RDT_PW_STORAGE_KEY); } catch (e) {}
  }

  function getRdtStatusMeta(status) {
    const s = String(status || 'OFFLINE').toUpperCase();
    if (s === 'READY' || s === 'BUSY') return { code: s, label: 'RDT 연결됨', cls: 'ok', color: '#065F46', bg: '#ECFDF5', border: '#A7F3D0' };
    if (s === 'CONNECTING') return { code: s, label: 'RDT 접속 중', cls: 'warn', color: '#92400E', bg: '#FEF3C7', border: '#FDE68A' };
    if (s === 'RECONNECTING') return { code: s, label: 'RDT 재연결 중', cls: 'warn', color: '#92400E', bg: '#FEF3C7', border: '#FDE68A' };
    if (s === 'IDLE') return { code: s, label: 'RDT 유휴 대기', cls: 'idle', color: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' };
    if (s === 'AUTH_ERROR') return { code: s, label: 'RDT 인증 오류', cls: 'err', color: '#991B1B', bg: '#FEF2F2', border: '#FECACA' };
    if (s === 'ERROR') return { code: s, label: 'RDT 연결 오류', cls: 'err', color: '#991B1B', bg: '#FEF2F2', border: '#FECACA' };
    return { code: 'OFFLINE', label: 'RDT 미연결', cls: 'off', color: '#475569', bg: '#F1F5F9', border: '#CBD5E1' };
  }

  async function requestRdtSessionConnect(storerkey, workerId, workerName, password) {
    const wid = String(workerId || '').trim().toUpperCase();
    if (!wid) throw new Error('작업자 ID가 없습니다.');
    const body = {
      worker_id: wid,
      storerkey: storerkey || 'HMOMNI',
      worker_name: workerName || wid,
      status: 'RECONNECTING',
      status_message: 'RDT 연결 요청 전송됨',
      reconnect_nonce: Date.now(),
      updated_at: new Date().toISOString()
    };
    if (password) {
      body.pending_password = String(password);
      setRdtPassword(password);
    }
    await global.sceFetch('return_rdt_sessions', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(body)
    });
  }

  async function fetchWorkerRdtSession(workerId) {
    const wid = String(workerId || '').trim().toUpperCase();
    if (!wid) return null;
    try {
      const rows = await global.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(wid)}&limit=1`);
      return (rows && rows.length) ? rows[0] : null;
    } catch (e) {
      return null;
    }
  }

  async function checkReturnBridgeOnline() {
    try {
      const rows = await global.sceFetch('bridge_heartbeats?bridge_id=eq.DC11_RETURN_RDT_BRIDGE&limit=1');
      if (rows && rows.length) {
        const hb = rows[0];
        const ageSec = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
        return {
          online: ageSec >= -30 && ageSec <= 150,
          host: hb.host_name || '',
          lastSeen: hb.last_seen_at
        };
      }
    } catch (e) {}
    return { online: false, host: '', lastSeen: null };
  }

  global.RETURN_CORE = {
    BRANDS,
    BRAND_META,
    getBrandMeta,
    todayYMD,
    shiftYMD,
    formatDT,
    formatHMS,
    normalizeTracking,
    parseQuickBrandBarcode,
    validateTracking,
    classifyTracking,
    playOkBeep,
    playDupBeep,
    playPromptTone,
    playMisscanSiren,
    playCsCheckAlarm,
    stopTTS,
    unlockTTS,
    speakText,
    speakBrand,
    setRdtPassword,
    getRdtPassword,
    clearRdtPassword,
    getRdtStatusMeta,
    requestRdtSessionConnect,
    fetchWorkerRdtSession,
    checkReturnBridgeOnline
  };
})(window);
