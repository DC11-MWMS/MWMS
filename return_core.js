// =========================================================
// DC11 MWMS - Return Inbound 공용 코어 모듈 (return_core.js v1.3.1)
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
    let s = String(raw || '').replace(/[\x00-\x1F\x7F\u200B-\u200D\uFEFF]+/g, '').trim();
    // GS1 / DataWedge AIM 접두어(]Q1, ]C1, ]d2 등) 제거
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

  const DEFAULT_CONTAINER_CFG = {
    enabled: false,
    per_page: 2,
    default_counts: { HM: 10, COS: 10, ARK: 10, AOS: 10 }
  };

  function normalizeContainerConfig(raw) {
    const def = {
      enabled: false,
      per_page: 2,
      default_counts: { HM: 10, COS: 10, ARK: 10, AOS: 10 }
    };
    if (!raw || typeof raw !== 'object') return def;
    const pp = parseInt(raw.per_page, 10);
    const legacyCnt = parseInt(raw.default_print_count, 10);
    const fallbackCnt = (!isNaN(legacyCnt) && legacyCnt >= 1 && legacyCnt <= 200) ? Math.min(30, legacyCnt) : 10;
    const dc = (raw.default_counts && typeof raw.default_counts === 'object') ? raw.default_counts : {};
    const normCnt = (b) => {
      const n = parseInt(dc[b], 10);
      return (!isNaN(n) && n >= 0 && n <= 200) ? n : fallbackCnt;
    };
    return {
      enabled: !!raw.enabled,
      per_page: (pp === 1 || pp === 2) ? pp : 2,
      default_counts: {
        HM: normCnt('HM'),
        COS: normCnt('COS'),
        ARK: normCnt('ARK'),
        AOS: normCnt('AOS')
      }
    };
  }

  /**
   * 롤테이너 QR 파서
   * - 브랜드 표준 포맷: RT-HM-2026-12-16-001 (변형: RT-HM-20261216-001 / RT-HM-261216-001)
   * - 공용 하위호환 포맷: RT-2026-12-16-001 (변형: RT-20261216-001 / RT-261216-001)
   */
  function parseRolltainerQr(raw) {
    const cleaned = String(raw || '')
      .trim()
      .replace(/^\][A-Za-z][0-9]/, '')
      .replace(/\s+/g, '')
      .toUpperCase();
    if (!cleaned) return { ok: false };

    // 1) 브랜드 포함 포맷 (YYYY-MM-DD 또는 YYYYMMDD)
    let m = cleaned.match(/^RT-?(HM|COS|ARK|AOS)-?(\d{4})-?(\d{2})-?(\d{2})-?(\d{1,4})$/);
    if (m) {
      const brand = m[1];
      const dateStr = `${m[2]}-${m[3]}-${m[4]}`;
      const seqNo = String(parseInt(m[5], 10)).padStart(3, '0');
      const containerId = `RT-${brand}-${dateStr}-${seqNo}`;
      return { ok: true, brand, containerId, dateStr, seqNo, shortLabel: `${brand}-${seqNo}` };
    }

    // 2) 브랜드 포함 단축 포맷 (YYMMDD)
    m = cleaned.match(/^RT-?(HM|COS|ARK|AOS)-?(\d{2})(\d{2})(\d{2})-?(\d{1,4})$/);
    if (m) {
      const brand = m[1];
      const dateStr = `20${m[2]}-${m[3]}-${m[4]}`;
      const seqNo = String(parseInt(m[5], 10)).padStart(3, '0');
      const containerId = `RT-${brand}-${dateStr}-${seqNo}`;
      return { ok: true, brand, containerId, dateStr, seqNo, shortLabel: `${brand}-${seqNo}` };
    }

    // 3) 공용 포맷 (브랜드 미포함, 하위호환)
    m = cleaned.match(/^RT-?(\d{4})-?(\d{2})-?(\d{2})-?(\d{1,4})$/);
    if (m) {
      const dateStr = `${m[1]}-${m[2]}-${m[3]}`;
      const seqNo = String(parseInt(m[4], 10)).padStart(3, '0');
      const containerId = `RT-${dateStr}-${seqNo}`;
      return { ok: true, brand: '', containerId, dateStr, seqNo, shortLabel: `RT-${seqNo}` };
    }

    m = cleaned.match(/^RT-?(\d{2})(\d{2})(\d{2})-?(\d{1,4})$/);
    if (m) {
      const dateStr = `20${m[1]}-${m[2]}-${m[3]}`;
      const seqNo = String(parseInt(m[4], 10)).padStart(3, '0');
      const containerId = `RT-${dateStr}-${seqNo}`;
      return { ok: true, brand: '', containerId, dateStr, seqNo, shortLabel: `RT-${seqNo}` };
    }

    return { ok: false };
  }

  function formatRolltainerShort(containerId) {
    const p = parseRolltainerQr(containerId);
    if (p.ok) return p.shortLabel;
    return String(containerId || '').trim() || '-';
  }

  function formatRolltainerSeqOnly(containerId) {
    const p = parseRolltainerQr(containerId);
    if (p.ok) return p.seqNo;
    return String(containerId || '').trim() || '-';
  }

  function isRdtDoneStatus(status) {
    const s = String(status || '').toUpperCase();
    return s === 'DONE' || s === 'DUPLICATE' || s === 'SKIPPED';
  }

  async function fetchContainerConfig() {
    try {
      const rows = await global.sceFetch('oso_ui_configs?config_key=eq.RETURN_CONTAINER_CFG&limit=1');
      if (rows && rows.length && rows[0].config_value) {
        return normalizeContainerConfig(rows[0].config_value);
      }
    } catch (e) {}
    return normalizeContainerConfig(null);
  }

  async function fetchContainerRecord(storerkey, containerId) {
    const sk = encodeURIComponent(storerkey || 'HMOMNI');
    const cid = encodeURIComponent(String(containerId || '').trim().toUpperCase());
    if (!cid) return null;
    try {
      const rows = await global.sceFetch(`return_containers?storerkey=eq.${sk}&container_id=eq.${cid}&limit=1`);
      return (Array.isArray(rows) && rows.length) ? rows[0] : null;
    } catch (e) {
      return null;
    }
  }

  async function upsertContainerStatus(storerkey, containerId, brand, status, workerId, workerName) {
    const cid = String(containerId || '').trim().toUpperCase();
    if (!cid) return null;
    try {
      return await global.sceFetch('rpc/return_upsert_container_status', {
        method: 'POST',
        body: JSON.stringify({
          p_storerkey: storerkey || 'HMOMNI',
          p_container_id: cid,
          p_brand: String(brand || '').trim().toUpperCase(),
          p_status: String(status || 'OPEN').trim().toUpperCase(),
          p_worker_id: String(workerId || '').trim().toUpperCase(),
          p_worker_name: String(workerName || workerId || '').trim()
        })
      });
    } catch (e) {
      return null;
    }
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

  // ================= 사운드 & 진동 & TTS (OSO Picking 동일 톤) =================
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
      const vib = navigator && (navigator.vibrate || navigator.webkitVibrate || navigator.mozVibrate);
      if (typeof vib === 'function') {
        vib.call(navigator, pattern);
      }
    } catch (e) {}
  }

  // 정상 입고 스캔음 — OSO Picking beep(true)와 완전 동일 (triangle 1000Hz, 0.35, 0.10s)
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
      o.frequency.value = 1000;
      g.gain.value = 0.35;
      o.start();
      o.stop(ctx.currentTime + 0.10);
    } catch (e) {}
  }

  // 중복 스캔 알림음 — MWMS 공용 중복음 (triangle 520->420Hz, 0.40) + 이중 진동
  function playDupBeep() {
    vibrate([120, 60, 120]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [520, 420].forEach((freq, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'triangle';
        o.frequency.value = freq;
        g.gain.value = 0.4;
        const t = ctx.currentTime + idx * 0.12;
        o.start(t);
        o.stop(t + 0.09);
      });
    } catch (e) {}
  }

  // 미분류 브랜드 선택 안내음 (차분한 2단 확인음 + 짧은 진동)
  function playPromptTone() {
    vibrate([70, 50, 70]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [600, 760].forEach((freq, idx) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'triangle';
        o.frequency.value = freq;
        g.gain.value = 0.35;
        const t = ctx.currentTime + idx * 0.10;
        o.start(t);
        o.stop(t + 0.085);
      });
    } catch (e) {}
  }

  // 오류 / 오스캔 경고음 — OSO Picking beep(false)와 완전 동일 (sawtooth 140Hz, 1.5, 0.45s) + 3연 진동
  function playMisscanSiren() {
    vibrate([220, 80, 220, 80, 220]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.type = 'sawtooth';
      o.frequency.value = 140;
      g.gain.value = 1.5;
      o.start();
      o.stop(ctx.currentTime + 0.45);
    } catch (e) {}
  }

  // CS Check 별도 보관 경고음 — OSO 오류음 기반 묵직한 2연 저음 + 강한 진동
  function playCsCheckAlarm() {
    vibrate([260, 80, 260, 80, 320]);
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      [0, 0.34].forEach((offset) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.connect(g);
        g.connect(ctx.destination);
        o.type = 'sawtooth';
        o.frequency.value = 140;
        g.gain.value = 1.5;
        const t = ctx.currentTime + offset;
        o.start(t);
        o.stop(t + 0.26);
      });
    } catch (e) {}
  }

  const TTS_CFG_STORAGE_KEY = 'DC11_RETURN_TTS_CFG_V1';
  const BRAND_TTS_EN = { HM: '에이치엠', COS: '코스', ARK: '아르켓', AOS: '앤아더' };
  const BRAND_TTS_SHORT = { HM: 'HM', COS: 'COS', ARK: 'ARK', AOS: 'AOS' };

  function getTtsConfig() {
    const def = { rate: 1.25, pitch: 1.0, style: 'KR' };
    try {
      const raw = localStorage.getItem(TTS_CFG_STORAGE_KEY);
      if (!raw) return def;
      const obj = JSON.parse(raw);
      const r = parseFloat(obj.rate);
      const p = parseFloat(obj.pitch);
      const st = (obj.style === 'EN' || obj.style === 'KR') ? obj.style : 'KR';
      return {
        rate: (!isNaN(r) && r >= 0.8 && r <= 1.6) ? Math.round(r * 100) / 100 : def.rate,
        pitch: (!isNaN(p) && p >= 0.8 && p <= 1.3) ? Math.round(p * 100) / 100 : def.pitch,
        style: st
      };
    } catch (e) {
      return def;
    }
  }

  function saveTtsConfig(patch) {
    const cur = getTtsConfig();
    const next = {
      rate: patch && patch.rate !== undefined ? Math.max(0.8, Math.min(1.6, Math.round(Number(patch.rate) * 100) / 100)) : cur.rate,
      pitch: patch && patch.pitch !== undefined ? Math.max(0.8, Math.min(1.3, Math.round(Number(patch.pitch) * 100) / 100)) : cur.pitch,
      style: patch && (patch.style === 'EN' || patch.style === 'KR') ? patch.style : cur.style
    };
    try { localStorage.setItem(TTS_CFG_STORAGE_KEY, JSON.stringify(next)); } catch (e) {}
    return next;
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

  function speakText(text, enabled, rateOverride, pitchOverride) {
    if (enabled === false || !text) return;
    if (!('speechSynthesis' in global)) return;
    const cfg = getTtsConfig();
    stopTTS();
    _ttsTimer = setTimeout(() => {
      try {
        global.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(String(text));
        u.lang = 'ko-KR';
        u.rate = rateOverride || cfg.rate || 1.25;
        u.pitch = pitchOverride || cfg.pitch || 1.0;
        u.volume = 1.0;
        global.speechSynthesis.speak(u);
      } catch (e) {}
    }, 40);
  }

  function speakBrand(brand, enabled, forceSpeak) {
    if (!forceSpeak && enabled === false) return;
    const key = String(brand || '').trim().toUpperCase();
    const meta = getBrandMeta(key);
    const cfg = getTtsConfig();
    const txt = (cfg.style === 'EN' && BRAND_TTS_SHORT[key])
      ? BRAND_TTS_SHORT[key]
      : ((meta && meta.tts) || BRAND_TTS_EN[key] || '');
    if (!txt) return;
    speakText(txt, true, cfg.rate, cfg.pitch);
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

  async function requestRdtSessionLogout(workerId) {
    const wid = String(workerId || '').trim().toUpperCase();
    if (!wid) return;
    try {
      const [br, sess] = await Promise.all([
        checkReturnBridgeOnline().catch(() => ({ online: false })),
        fetchWorkerRdtSession(wid).catch(() => null)
      ]);
      if (!sess) return;
      const st = String(sess.status || '').toUpperCase();
      if (br && br.online && st !== 'OFFLINE' && st !== 'ERROR' && st !== 'AUTH_ERROR') {
        await global.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(wid)}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=minimal' },
          body: JSON.stringify({
            pending_key: '__LOGOUT__',
            key_nonce: Date.now(),
            pending_password: null,
            status: 'OFFLINE',
            status_message: 'PDA 로그아웃 — RDT 종료 처리 중',
            updated_at: new Date().toISOString()
          })
        });
      } else {
        await global.sceFetch(`return_rdt_sessions?worker_id=eq.${encodeURIComponent(wid)}`, {
          method: 'DELETE'
        });
      }
    } catch (e) {}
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
    DEFAULT_CONTAINER_CFG,
    normalizeContainerConfig,
    normalizeTracking,
    parseQuickBrandBarcode,
    parseRolltainerQr,
    formatRolltainerShort,
    formatRolltainerSeqOnly,
    isRdtDoneStatus,
    fetchContainerConfig,
    fetchContainerRecord,
    upsertContainerStatus,
    validateTracking,
    classifyTracking,
    playOkBeep,
    playDupBeep,
    playPromptTone,
    playMisscanSiren,
    playCsCheckAlarm,
    getTtsConfig,
    saveTtsConfig,
    stopTTS,
    unlockTTS,
    speakText,
    speakBrand,
    setRdtPassword,
    getRdtPassword,
    clearRdtPassword,
    getRdtStatusMeta,
    requestRdtSessionConnect,
    requestRdtSessionLogout,
    fetchWorkerRdtSession,
    checkReturnBridgeOnline
  };
})(window);
