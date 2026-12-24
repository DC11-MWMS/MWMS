// =========================================================
// DC11 MWMS - Outbound > Manual PTL Module (ptl.js v2.0.7 - Realtime 자동 재연결 · Log Ingestion 절감 · 생산성 관리자 전용)
// - 고정 동 계정(PTL1~PTL8) 자동 진입 + PC 전광판 & PDA 하이브리드
// - PC 중앙 좌우 대칭 L카트 4대(5열×6행 = 120토트 + 121~ 초과 슬롯)
// - 동별 Supabase Realtime 단일 채널 구독 (전송량·메시지 최소화)
// - 53자리 Pricetag(4조건 LOT 검증) / IT69 파싱 및 원자적 RPC 스캔
// - 토트 검수/취소, 결품 확정 마감, 공용 라벨 출력(동 구분 헤더·부분 재출력)
// - 공용 작업 현황(8개 동 관제 + 작업자 UPH) 및 배치 이력
// =========================================================
(function () {
  'use strict';

  const ZONE_IDS = ['PTL1', 'PTL2', 'PTL3', 'PTL4', 'PTL5', 'PTL6', 'PTL7', 'PTL8'];
  const DEFAULT_SUPABASE_URL = '';
  const DEFAULT_SUPABASE_KEY = '';

  const DEFAULT_LABEL_CFG = {
    label_w: 75,
    label_h: 50,
    include_header: true,
    show_location: true,
    use_border: true
  };

  const DEFAULT_ALLOC_CFG = {
    cart_fill_order: 'FRONT_FIRST',
    side_balance: 'RIGHT_FULL',
    dolly_scope: 'CART1_ONLY',
    dolly_max_count: 2,
    sku_grouping: true
  };

  const DEFAULT_GAME_CFG = {
    enabled: false,           // 기본 OFF (ADMIN이 활성화해야 작업자에게 표시)
    combo_sec: 6,
    fire_effect: true,        // 외곽 리얼 화염 테두리 (적황 폭염)
    ember_effect: true,       // 번호판 내부 상승 불씨
    ember_density: 'BALANCED', // 'LOW' | 'BALANCED'(기본) | 'HIGH'
    lv1_combo: 5,             // Lv.1 시작 콤보
    lv2_combo: 15,            // Lv.2 시작 콤보
    lv3_combo: 30,            // Lv.3 (FEVER) 시작 콤보
    milestone_sound: 'FANFARE', // 'FANFARE'(기본) | 'COIN' | 'POWERUP' | 'CHIME' | 'ARCADE' | 'OFF'
    score_mode: 'PERSONAL',   // 'PERSONAL'(기본: 개인 기준) | 'TEAM'(배치 공동 기준)
    star2_uph: 120,
    star3_uph: 180
  };

  const GAME_SOUND_PRESETS = [
    { id: 'FANFARE', label: '팡파레 (기본)', desc: '8비트 RPG 레벨업 팡파레 (2음 → 3음 → 4음 빠밤-빠밤!)' },
    { id: 'COIN',    label: '코인 (마리오풍)', desc: '경쾌한 레트로 코인 획득음 (띠링! → 2연속 → 1UP 상승음)' },
    { id: 'POWERUP', label: '파워업 (버섯/부스트)', desc: '저음에서 고음으로 빠르게 치고 올라가는 파워업 아르페지오' },
    { id: 'CHIME',   label: '크리스탈 차임 (RPG)', desc: '맑고 부드러운 벨·하프 화음 (장시간 작업 시 귀가 편안함)' },
    { id: 'ARCADE',  label: '아케이드 피버 (리듬게임)', desc: '신스 스윕 + 하이피치 클리어 코드 (짜릿한 피버 느낌)' },
    { id: 'OFF',     label: '효과음 끄기', desc: '콤보 효과음 없이 화염·불씨·콤보바 시각 효과만 사용' }
  ];

  const DEFAULT_BREAK_TIMES = [
    { label: '오전 휴게', start: '10:40', end: '10:55', enabled: true },
    { label: '점심 시간', start: '12:00', end: '13:10', enabled: true },
    { label: '오후 휴게', start: '15:20', end: '15:40', enabled: true }
  ];

  const esc = (s) => (window.escHtml
    ? window.escHtml(s)
    : String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const toast = (msg, type) => (window.showToast ? window.showToast(msg, type) : alert(msg));

  const P = {
    mounted: false,
    storerkey: 'HMOMNI',
    fixedZoneId: null,         // PTL1~PTL8 계정이면 해당 동 고정
    currentZoneId: 'PTL1',
    currentTab: 'BOARD',       // 'BOARD' | 'STATUS' | 'HISTORY'
    workerMode: false,         // 대형 작업자 모드 (PTL1~8 자동 진입, 타 계정 토글)
    pcVoiceEnabled: true,

    // Bridge & Realtime state
    bridgeOnline: false,
    bridgeHost: '',
    rtClient: null,
    rtChannel: null,
    rtSubscribed: false,
    rtReconnectTimer: null,
    rtReconnectAttempt: 0,
    hbTimer: null,
    fallbackPollTimer: null,
    statusPollTimer: null,
    activeJobTimer: null,
    recentLogsTimer: null,
    lastWorkersFetchAt: 0,

    // Active zone data
    zonesMap: {},              // zone_id -> ptl_zones row
    activeBatch: null,
    totesMap: new Map(),       // slot_no -> ptl_totes row
    activeWorkers: [],
    recentLogs: [],
    lastKnownBatchStatus: '',

    // PC Scan state
    pcDirection: 'ASC',        // 'ASC' | 'DESC'
    pcScanning: false,
    lastPcResult: null,
    pulseTimers: {},
    lastScannedByWorker: new Map(), // worker_name -> slot_no (작업자별 최근 스캔 슬롯 지속 테두리)

    // Config & master caches
    labelCfg: Object.assign({}, DEFAULT_LABEL_CFG),
    allocDefaultCfg: Object.assign({}, DEFAULT_ALLOC_CFG),
    allocCfg: Object.assign({}, DEFAULT_ALLOC_CFG),
    gameCfg: Object.assign({}, DEFAULT_GAME_CFG),
    countryOverrides: {},      // num_code -> alpha2
    countryOverrideRows: [],
    breakTimes: DEFAULT_BREAK_TIMES.slice(),

    // Status & History caches
    dashboardZones: [],
    statsStartDate: '',
    statsEndDate: '',
    workerStatsDate: '',
    workerStats: [],
    batchStats: [],
    dailyStats: [],
    editItemTarget: null,
    historyRows: [],
    historyQuery: '',
    historyDetailBatch: null,
    historyDetailTab: 'TOTES', // 'TOTES' | 'ITEMS' | 'LOGS'
    historyDetailFilter: '',
    historyDetailTotes: [],
    historyDetailItems: [],
    historyDetailLogs: [],
    historyTraceQuery: '',
    historyTraceResults: null,

    // Modal context
    inspectSlotNo: null,
    printTargetBatch: null,
    printTargetTotes: []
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
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function formatHMS(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function formatHM(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function elapsedText(iso) {
    if (!iso) return '-';
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 60) return `${sec}초 전`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}분 전`;
    const hr = Math.floor(min / 60);
    return `${hr}시간 ${min % 60}분 전`;
  }

  function getUser() {
    return (window.mwms && window.mwms.getUser()) ? window.mwms.getUser() : { login_id: 'PC', display_name: 'PC', role: 'WORKER' };
  }

  function canDeleteBatchRole() {
    const u = getUser();
    return u.role === 'ADMIN' || u.role === 'MANAGER';
  }

  function canViewProductivity() {
    const u = getUser();
    return u.role === 'ADMIN' || u.role === 'MANAGER';
  }

  function getSupabaseCreds() {
    const cfg = window.SCE_CONFIG || {};
    const url = (cfg.SUPABASE_URL || window.SUPABASE_URL || window.SCE_SUPABASE_URL || DEFAULT_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = (cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_KEY || window.SUPABASE_ANON_KEY || window.SUPABASE_KEY || DEFAULT_SUPABASE_KEY || '').trim();
    return { url, key };
  }

  function getZoneNum(zoneId) {
    const m = String(zoneId || '').match(/(\d+)/);
    return m ? m[1] : zoneId;
  }

  function calcBreakOverlapMinutes(startIso, endIso) {
    if (!startIso || !endIso) return 0;
    const s = new Date(startIso);
    const e = new Date(endIso);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) return 0;

    let overlapMs = 0;
    const dayCursor = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    const endDay = new Date(e.getFullYear(), e.getMonth(), e.getDate());

    while (dayCursor <= endDay) {
      for (const b of P.breakTimes) {
        if (!b.enabled || !b.start || !b.end) continue;
        const [sh, sm] = b.start.split(':').map((x) => parseInt(x, 10) || 0);
        const [eh, em] = b.end.split(':').map((x) => parseInt(x, 10) || 0);
        const bs = new Date(dayCursor.getFullYear(), dayCursor.getMonth(), dayCursor.getDate(), sh, sm, 0);
        const be = new Date(dayCursor.getFullYear(), dayCursor.getMonth(), dayCursor.getDate(), eh, em, 0);
        if (be <= bs) continue;
        const os = Math.max(s.getTime(), bs.getTime());
        const oe = Math.min(e.getTime(), be.getTime());
        if (oe > os) overlapMs += (oe - os);
      }
      dayCursor.setDate(dayCursor.getDate() + 1);
    }
    return Math.round(overlapMs / 60000);
  }

  function fmtMins(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60), r = m % 60;
    return h > 0 ? `${h}시간 ${r}분` : `${r}분`;
  }

  function cleanErrorReason(msg) {
    let s = String(msg || '알 수 없는 오류').trim();
    s = s.replace(/사내\s*DB\s*\([^)]*\)\s*에서\s*/gi, '');
    s = s.replace(/사내\s*DB\s*에서\s*/gi, '');
    s = s.replace(/KRWMS\s*에서\s*/gi, '');
    s = s.replace(/KRWMS\s*/gi, '');
    return s.trim() || '알 수 없는 오류';
  }

  // ================= 오프라인 내장 QR 코드 SVG 생성기 (ISO/IEC 18004, Byte Mode, Level M, V1~V6) =================
  const _qrSvgCache = new Map();
  const _QR_VER_M = {
    1: [21,  16, 10, 1, 16, 0,  0, []],
    2: [25,  28, 16, 1, 28, 0,  0, [6, 18]],
    3: [29,  44, 26, 1, 44, 0,  0, [6, 22]],
    4: [33,  64, 18, 2, 32, 0,  0, [6, 26]],
    5: [37,  86, 24, 2, 43, 0,  0, [6, 30]],
    6: [41, 108, 16, 4, 27, 0,  0, [6, 34]]
  };
  const _GF_EXP = new Uint8Array(512);
  const _GF_LOG = new Uint8Array(256);
  (function initQrGalois() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      _GF_EXP[i] = x;
      _GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i++) _GF_EXP[i] = _GF_EXP[i - 255];
  })();

  function qrGfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : _GF_EXP[_GF_LOG[a] + _GF_LOG[b]];
  }

  function qrRsEncode(data, ecLen) {
    let poly = [1];
    for (let i = 0; i < ecLen; i++) {
      const nxt = new Array(poly.length + 1).fill(0);
      const g = _GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        nxt[j] ^= poly[j];
        nxt[j + 1] ^= qrGfMul(poly[j], g);
      }
      poly = nxt;
    }
    const rem = data.concat(new Array(ecLen).fill(0));
    for (let i = 0; i < data.length; i++) {
      const coef = rem[i];
      if (coef !== 0) {
        for (let j = 1; j < poly.length; j++) {
          rem[i + j] ^= qrGfMul(poly[j], coef);
        }
      }
    }
    return rem.slice(data.length);
  }

  function qrEncodeMatrix(text) {
    const raw = (typeof TextEncoder !== 'undefined')
      ? Array.from(new TextEncoder().encode(String(text || '')))
      : Array.from(unescape(encodeURIComponent(String(text || '')))).map((ch) => ch.charCodeAt(0));

    let ver = 0;
    for (let v = 1; v <= 6; v++) {
      if (raw.length <= _QR_VER_M[v][1] - 2) { ver = v; break; }
    }
    if (!ver) return null;

    const [size, totalData, ecPerBlk, b1, d1, b2, d2, aligns] = _QR_VER_M[ver];
    const bits = [];
    const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };

    pushBits(4, 4);           // Byte mode
    pushBits(raw.length, 8);  // Length
    for (let i = 0; i < raw.length; i++) pushBits(raw[i], 8);
    pushBits(0, Math.min(4, totalData * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCw.push(v);
    }
    const padBytes = [0xEC, 0x11];
    for (let pi = 0; dataCw.length < totalData; pi++) dataCw.push(padBytes[pi & 1]);

    const blocksData = [];
    const blocksEc = [];
    let off = 0;
    for (let i = 0; i < b1; i++) {
      const blk = dataCw.slice(off, off + d1); off += d1;
      blocksData.push(blk); blocksEc.push(qrRsEncode(blk, ecPerBlk));
    }
    for (let i = 0; i < b2; i++) {
      const blk = dataCw.slice(off, off + d2); off += d2;
      blocksData.push(blk); blocksEc.push(qrRsEncode(blk, ecPerBlk));
    }

    const finalCw = [];
    const maxD = Math.max(d1, d2);
    for (let i = 0; i < maxD; i++) {
      for (let k = 0; k < blocksData.length; k++) {
        if (i < blocksData[k].length) finalCw.push(blocksData[k][i]);
      }
    }
    for (let i = 0; i < ecPerBlk; i++) {
      for (let k = 0; k < blocksEc.length; k++) finalCw.push(blocksEc[k][i]);
    }

    const mat = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
    const setFunc = (r, c, val) => { mat[r][c] = val ? 1 : 0; isFunc[r][c] = 1; };

    const placeFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r >= 0 && r < size && c >= 0 && c < size) {
            const inO = (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6);
            const dark = inO && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
            setFunc(r, c, dark);
          }
        }
      }
    };
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    for (let ai = 0; ai < aligns.length; ai++) {
      for (let aj = 0; aj < aligns.length; aj++) {
        const ar = aligns[ai], ac = aligns[aj];
        if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            setFunc(ar + dr, ac + dc, Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0));
          }
        }
      }
    }

    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }
    setFunc(size - 8, 8, true);

    for (let i = 0; i < 9; i++) {
      if (i !== 6) { setFunc(8, i, false); setFunc(i, 8, false); }
    }
    for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
    for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);

    const bitStream = [];
    for (let i = 0; i < finalCw.length; i++) {
      for (let b = 7; b >= 0; b--) bitStream.push((finalCw[i] >> b) & 1);
    }

    let bi = 0, up = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = up ? (size - 1 - step) : step;
        for (let dc = 0; dc >= -1; dc--) {
          const c = col + dc;
          if (!isFunc[r][c]) {
            mat[r][c] = bi < bitStream.length ? bitStream[bi++] : 0;
          }
        }
      }
      up = !up;
    }

    const formatBits = (maskId) => {
      const data5 = maskId & 7; // ECC Level M = 00
      let rem = data5 << 10;
      for (let i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) rem ^= (0x537 << (i - 10));
      }
      return ((data5 << 10) | rem) ^ 0x5412;
    };

    const coords1 = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
    const coords2 = [
      [size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],
      [8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]
    ];

    let bestMat = null, bestScore = 1e9;
    for (let mid = 0; mid < 8; mid++) {
      const cand = mat.map((row) => row.slice());
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!isFunc[r][c]) {
            let inv = false;
            if (mid === 0) inv = ((r + c) % 2 === 0);
            else if (mid === 1) inv = (r % 2 === 0);
            else if (mid === 2) inv = (c % 3 === 0);
            else if (mid === 3) inv = ((r + c) % 3 === 0);
            else if (mid === 4) inv = (((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0);
            else if (mid === 5) inv = (((r * c) % 2) + ((r * c) % 3) === 0);
            else if (mid === 6) inv = ((((r * c) % 2) + ((r * c) % 3)) % 2 === 0);
            else inv = ((((r + c) % 2) + ((r * c) % 3)) % 2 === 0);
            if (inv) cand[r][c] ^= 1;
          }
        }
      }
      const fmt = formatBits(mid);
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> i) & 1;
        const p1 = coords1[14 - i], p2 = coords2[14 - i];
        cand[p1[0]][p1[1]] = bit;
        cand[p2[0]][p2[1]] = bit;
      }

      let score = 0, dark = 0;
      for (let r = 0; r < size; r++) {
        let runC = 1;
        for (let c = 0; c < size; c++) {
          dark += cand[r][c];
          if (c > 0) {
            if (cand[r][c] === cand[r][c - 1]) { runC++; if (runC === 5) score += 3; else if (runC > 5) score += 1; }
            else runC = 1;
          }
        }
      }
      for (let c = 0; c < size; c++) {
        let runR = 1;
        for (let r = 1; r < size; r++) {
          if (cand[r][c] === cand[r - 1][c]) { runR++; if (runR === 5) score += 3; else if (runR > 5) score += 1; }
          else runR = 1;
        }
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const s = cand[r][c] + cand[r][c + 1] + cand[r + 1][c] + cand[r + 1][c + 1];
          if (s === 0 || s === 4) score += 3;
        }
      }
      score += Math.floor(Math.abs(Math.floor((dark * 100) / (size * size)) - 50) / 5) * 10;
      if (score < bestScore) { bestScore = score; bestMat = cand; }
    }
    return bestMat;
  }

  function getPdaAccessUrl(zoneId) {
    const z = zoneId || P.currentZoneId || '';
    const rel = z ? ('./pda.html?zone=' + encodeURIComponent(z)) : './pda.html';
    try {
      return new URL(rel, window.location.href).href;
    } catch (e) {
      return rel;
    }
  }

  function renderQrSvgHtml(text) {
    const key = String(text || '');
    if (_qrSvgCache.has(key)) return _qrSvgCache.get(key);
    const mat = qrEncodeMatrix(key);
    if (!mat) return '';
    const sz = mat.length;
    const quiet = 2;
    const vb = sz + quiet * 2;
    let d = '';
    for (let r = 0; r < sz; r++) {
      for (let c = 0; c < sz; c++) {
        if (mat[r][c]) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
    const svg = `<svg class="ptl-pda-qr-svg" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg"><rect width="${vb}" height="${vb}" fill="#FFFFFF"/><path d="${d}" fill="#000000"/></svg>`;
    _qrSvgCache.set(key, svg);
    return svg;
  }

  // ================= 사운드 & 음성(TTS) =================
  function playBeep(ok) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      if (ok) {
        osc.type = 'triangle';
        osc.frequency.value = 1046;
        gain.gain.value = 0.25;
        osc.start();
        osc.stop(ctx.currentTime + 0.09);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.value = 150;
        gain.gain.value = 0.55;
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
      }
    } catch (e) {}
  }

  function playCompleteChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.value = 0.22;
        const t = ctx.currentTime + idx * 0.11;
        osc.start(t);
        osc.stop(t + 0.16);
      });
    } catch (e) {}
  }

  function playGameMilestoneSound(presetId, comboVal) {
    const preset = String(presetId || 'FANFARE').toUpperCase();
    if (preset === 'OFF') return;
    try {
      const c = new (window.AudioContext || window.webkitAudioContext)();
      const cb = Number(comboVal) || 10;
      const tier = cb >= 30 ? 3 : (cb >= 20 ? 2 : 1);
      const t0 = c.currentTime + 0.01;

      const playSeq = (steps, gap) => {
        let cur = t0;
        const gGap = gap == null ? 0.022 : gap;
        steps.forEach((st) => {
          const o = c.createOscillator();
          const g = c.createGain();
          o.connect(g);
          g.connect(c.destination);
          o.type = st.type || 'triangle';
          o.frequency.setValueAtTime(st.f, cur);
          if (st.f2) o.frequency.exponentialRampToValueAtTime(st.f2, cur + st.d);
          g.gain.setValueAtTime(0.001, cur);
          g.gain.linearRampToValueAtTime(st.g || 0.22, cur + 0.012);
          g.gain.exponentialRampToValueAtTime(0.001, cur + st.d);
          o.start(cur);
          o.stop(cur + st.d + 0.015);
          cur += (st.d + (st.gap != null ? st.gap : gGap));
        });
      };

      if (preset === 'COIN') {
        if (tier === 1) {
          playSeq([
            { f: 987.77, d: 0.06, g: 0.19, type: 'square', gap: 0.008 },
            { f: 1318.51, d: 0.22, g: 0.22, type: 'square' }
          ]);
        } else if (tier === 2) {
          playSeq([
            { f: 987.77, d: 0.055, g: 0.18, type: 'square', gap: 0.006 },
            { f: 1318.51, d: 0.10, g: 0.20, type: 'square', gap: 0.025 },
            { f: 987.77, d: 0.055, g: 0.19, type: 'square', gap: 0.006 },
            { f: 1567.98, d: 0.24, g: 0.24, type: 'square' }
          ]);
        } else {
          playSeq([
            { f: 659.25, d: 0.065, g: 0.18, type: 'square', gap: 0.012 },
            { f: 783.99, d: 0.065, g: 0.19, type: 'square', gap: 0.012 },
            { f: 1318.51, d: 0.065, g: 0.20, type: 'square', gap: 0.012 },
            { f: 1046.50, d: 0.065, g: 0.20, type: 'square', gap: 0.012 },
            { f: 1174.66, d: 0.065, g: 0.21, type: 'square', gap: 0.012 },
            { f: 1567.98, d: 0.22, g: 0.24, type: 'triangle' }
          ]);
        }
      } else if (preset === 'POWERUP') {
        if (tier === 1) {
          playSeq([
            { f: 523.25, d: 0.05, g: 0.17, type: 'sawtooth', gap: 0.008 },
            { f: 659.25, d: 0.05, g: 0.18, type: 'sawtooth', gap: 0.008 },
            { f: 783.99, d: 0.055, g: 0.20, type: 'triangle', gap: 0.008 },
            { f: 1046.50, d: 0.15, g: 0.23, type: 'triangle' }
          ]);
        } else if (tier === 2) {
          playSeq([
            { f: 523.25, d: 0.045, g: 0.16, type: 'sawtooth', gap: 0.006 },
            { f: 587.33, d: 0.045, g: 0.17, type: 'sawtooth', gap: 0.006 },
            { f: 659.25, d: 0.045, g: 0.18, type: 'sawtooth', gap: 0.006 },
            { f: 783.99, d: 0.05, g: 0.20, type: 'triangle', gap: 0.006 },
            { f: 987.77, d: 0.055, g: 0.21, type: 'triangle', gap: 0.006 },
            { f: 1046.50, d: 0.17, g: 0.24, type: 'triangle' }
          ]);
        } else {
          playSeq([
            { f: 392.00, d: 0.042, g: 0.16, type: 'sawtooth', gap: 0.005 },
            { f: 493.88, d: 0.042, g: 0.17, type: 'sawtooth', gap: 0.005 },
            { f: 587.33, d: 0.042, g: 0.18, type: 'sawtooth', gap: 0.005 },
            { f: 783.99, d: 0.045, g: 0.20, type: 'square', gap: 0.005 },
            { f: 987.77, d: 0.045, g: 0.21, type: 'square', gap: 0.005 },
            { f: 1174.66, d: 0.05, g: 0.22, type: 'triangle', gap: 0.005 },
            { f: 1567.98, d: 0.20, g: 0.26, type: 'triangle' }
          ]);
        }
      } else if (preset === 'CHIME') {
        const notes = tier === 3
          ? [698.46, 880.00, 1046.50, 1396.91, 1760.00, 2093.00]
          : (tier === 2 ? [1046.50, 1318.51, 1567.98, 2093.00] : [1046.50, 1567.98]);
        notes.forEach((freq, idx) => {
          const st = t0 + idx * 0.068;
          const dur = idx === notes.length - 1 ? 0.34 : 0.18;
          [1, 2].forEach((mult, mIdx) => {
            const o = c.createOscillator();
            const g = c.createGain();
            o.connect(g);
            g.connect(c.destination);
            o.type = 'sine';
            o.frequency.setValueAtTime(freq * mult, st);
            g.gain.setValueAtTime(0.001, st);
            g.gain.linearRampToValueAtTime(mIdx === 0 ? 0.21 : 0.07, st + 0.012);
            g.gain.exponentialRampToValueAtTime(0.001, st + dur);
            o.start(st);
            o.stop(st + dur + 0.02);
          });
        });
      } else if (preset === 'ARCADE') {
        if (tier === 1) {
          playSeq([
            { f: 440.00, f2: 880.00, d: 0.09, g: 0.19, type: 'sawtooth', gap: 0.012 },
            { f: 1174.66, d: 0.15, g: 0.23, type: 'square' }
          ]);
        } else if (tier === 2) {
          playSeq([
            { f: 440.00, f2: 880.00, d: 0.075, g: 0.19, type: 'sawtooth', gap: 0.012 },
            { f: 880.00, d: 0.065, g: 0.20, type: 'square', gap: 0.012 },
            { f: 1318.51, d: 0.07, g: 0.22, type: 'square', gap: 0.012 },
            { f: 1760.00, d: 0.17, g: 0.24, type: 'triangle' }
          ]);
        } else {
          playSeq([
            { f: 329.63, f2: 1318.51, d: 0.11, g: 0.20, type: 'sawtooth', gap: 0.015 },
            { f: 1046.50, d: 0.06, g: 0.21, type: 'square', gap: 0.01 },
            { f: 1318.51, d: 0.06, g: 0.22, type: 'square', gap: 0.01 },
            { f: 1567.98, d: 0.065, g: 0.23, type: 'square', gap: 0.01 },
            { f: 2093.00, d: 0.22, g: 0.26, type: 'triangle' }
          ]);
        }
      } else {
        // FANFARE (기본)
        const seq = tier === 3
          ? [
              { f: 587.33, d: 0.065, g: 0.22, type: 'square' },
              { f: 880.00, d: 0.065, g: 0.22, type: 'square' },
              { f: 1174.66, d: 0.075, g: 0.24, type: 'triangle' },
              { f: 1760.00, d: 0.16, g: 0.28, type: 'triangle' }
            ]
          : (tier === 2
              ? [
                  { f: 659.25, d: 0.065, g: 0.20, type: 'square' },
                  { f: 880.00, d: 0.07, g: 0.22, type: 'triangle' },
                  { f: 1318.51, d: 0.13, g: 0.25, type: 'triangle' }
                ]
              : [
                  { f: 659.25, d: 0.07, g: 0.18, type: 'square' },
                  { f: 1174.66, d: 0.12, g: 0.22, type: 'triangle' }
                ]);
        playSeq(seq, 0.025);
      }
    } catch (e) {}
  }

  function speakKorean(text) {
    if (!P.pcVoiceEnabled) return;
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ko-KR';
      u.rate = 1.15;
      u.volume = 1.0;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function announceBatchComplete(zoneId, loadkey) {
    playCompleteChime();
    const zNum = getZoneNum(zoneId);
    const spokenLk = String(loadkey || '').slice(-4);
    speakKorean(`피티엘 ${zNum}동, 로드키 끝자리 ${spokenLk} 분류가 모두 완료되었습니다.`);
    toast(`[${zoneId}] Loadkey ${loadkey} 전체 분류가 완료되었습니다!`);
  }

  // ================= 스타일 1회 주입 =================
  function ensurePtlStyles() {
    if (document.getElementById('ptl-module-style')) return;
    const style = document.createElement('style');
    style.id = 'ptl-module-style';
    style.textContent = `
      .ptl-pill {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 700; border: 1px solid var(--border);
        background: #fff; color: var(--text-sub);
      }
      #ptl-bridge-pill { cursor: pointer; }
      #ptl-bridge-pill:hover { filter: brightness(0.96); }
      .ptl-pill.online { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
      .ptl-pill.offline { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
      .ptl-pill.rt-on { background: #EFF6FF; border-color: #BFDBFE; color: #1D4ED8; }
      .ptl-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }

      .ptl-zone-badge {
        display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px;
        border-radius: 5px; background: var(--ms-navy); color: #fff;
        font-size: 13px; font-weight: 800; letter-spacing: 0.3px;
      }
      .ptl-zone-select {
        height: 32px; padding: 0 10px; border: 1.5px solid var(--ms-navy); border-radius: 5px;
        background: #fff; color: var(--ms-navy); font-size: 13px; font-weight: 800; cursor: pointer;
      }

      .ptl-tabs {
        display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 2px solid var(--border);
        margin-bottom: 12px;
      }
      .ptl-tab {
        padding: 8px 15px; background: #EEF2F6; border: 1px solid var(--border);
        border-bottom: none; border-radius: 5px 5px 0 0; font-size: 12.5px; font-weight: 700;
        color: var(--text-sub); cursor: pointer; margin-bottom: -2px;
      }
      .ptl-tab:hover { background: #E2ECF5; color: var(--ms-navy); }
      .ptl-tab.active {
        background: #fff; color: var(--ms-navy); border-color: var(--border);
        border-top: 3px solid var(--ms-topbar); padding-bottom: 10px;
      }

      .ptl-control-bar {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 10px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .ptl-ctrl-left, .ptl-ctrl-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .ptl-lk-input {
        height: 32px; width: 190px; padding: 0 10px; border: 1.5px solid #93C5FD;
        border-radius: 4px; font-size: 13px; font-weight: 700; background: #F8FAFC;
      }
      .ptl-lk-input:focus { outline: none; border-color: var(--ms-topbar); background: #fff; }

      .ptl-job-banner {
        display: none; padding: 9px 14px; border-radius: 5px; margin-bottom: 10px;
        font-size: 12.5px; font-weight: 600; align-items: center; justify-content: space-between; gap: 10px;
      }
      .ptl-job-banner.running { display: flex; background: #FEF3C7; border: 1px solid #FDE68A; color: #92400E; }
      .ptl-job-banner.done { display: flex; background: #DCFCE7; border: 1px solid #BBF7D0; color: #166534; }
      .ptl-job-banner.error { display: flex; background: #FEE2E2; border: 1px solid #FECACA; color: #991B1B; }

      /* Active Batch Summary Bar */
      .ptl-batch-strip {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 10px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      }
      .ptl-batch-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
      .ptl-metric { display: flex; flex-direction: column; gap: 2px; }
      .ptl-metric .k { font-size: 10.5px; font-weight: 700; color: var(--text-muted); }
      .ptl-metric .v { font-size: 15px; font-weight: 800; color: var(--ms-navy); font-variant-numeric: tabular-nums; }
      .ptl-progress-wrap { width: 170px; }
      .ptl-pbar { width: 100%; height: 8px; background: #E2E8F0; border-radius: 99px; overflow: hidden; margin-top: 4px; }
      .ptl-pfill { height: 100%; background: linear-gradient(90deg, #0284C7, #10B981); transition: width 0.2s; }

      .ptl-worker-chip {
        display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 4px;
        font-size: 11.5px; font-weight: 700; background: #F1F5F9; border: 1px solid #CBD5E1; color: var(--ms-navy);
      }
      .ptl-worker-dot { width: 7px; height: 7px; border-radius: 50%; }

      /* Toggle Switch */
      .ptl-switch-label {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border: 1px solid var(--border); border-radius: 5px; background: #F8FAFC;
        font-size: 12px; font-weight: 700; color: var(--ms-navy); cursor: pointer; user-select: none;
      }
      .ptl-switch-label.on { background: #E0F2FE; border-color: #38BDF8; color: #0369A1; }

      /* PC Scan Panel */
      .ptl-scan-panel {
        background: #fff; border: 2px solid var(--ms-topbar); border-radius: 6px;
        padding: 12px 14px; margin-bottom: 10px;
        display: grid; grid-template-columns: 330px 1fr; gap: 14px; align-items: center;
      }
      .ptl-scan-input {
        width: 100%; height: 42px; padding: 0 12px; border: 2px solid var(--ms-navy);
        border-radius: 5px; font-size: 15px; font-weight: 800; color: var(--ms-navy);
        background: #F8FAFC; font-family: Consolas, monospace;
      }
      .ptl-scan-input:focus { outline: none; border-color: #0284C7; background: #fff; box-shadow: 0 0 0 3px rgba(2,132,199,0.16); }
      .ptl-scan-result {
        display: flex; align-items: center; gap: 14px; padding: 8px 14px;
        border-radius: 6px; background: #F8FAFC; border: 1.5px solid var(--border); min-height: 76px;
      }
      .ptl-scan-result.err { background: #FEF2F2; border-color: #F87171; }
      .ptl-scan-slot-box {
        min-width: 108px; padding: 8px 14px; border-radius: 8px; text-align: center;
        font-size: 38px; font-weight: 900; line-height: 1; letter-spacing: -1px;
        border: 2px solid transparent;
      }

      /* 4-Cart Physical L-Shaped Layout Board (Center PC + Work Aisle + Portrait Totes) */
      .ptl-board-card {
        background: #fff; border: 1px solid var(--border); border-radius: 6px;
        padding: 12px 14px; margin-bottom: 10px; overflow-x: auto;
      }
      .ptl-board-legend {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        flex-wrap: wrap; margin-bottom: 10px; padding-bottom: 8px;
        border-bottom: 1px solid var(--border-light); font-size: 11.5px; color: var(--text-sub);
      }
      .ptl-legend-items { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .ptl-lg { display: inline-flex; align-items: center; gap: 4px; font-weight: 700; }
      .ptl-lg-box { width: 12px; height: 12px; border-radius: 3px; border: 1px solid rgba(0,0,0,0.22); }

      .ptl-floor-wrap {
        display: grid;
        grid-template-columns: auto 114px auto;
        align-items: stretch;
        width: fit-content;
        margin: 0 auto;
        padding: 4px 2px 6px;
      }
      .ptl-wing {
        display: flex;
        flex-direction: column;
      }

      /* Wing Tier Header (exact column match with cart upper grid) */
      .ptl-wing-hd {
        display: grid;
        height: 68px;
        align-items: end;
        padding-bottom: 5px;
      }
      .ptl-wing-hd.left-hd { grid-template-columns: 46px auto 18px; }
      .ptl-wing-hd.right-hd { grid-template-columns: 18px auto 46px; }
      .ptl-tier-row {
        display: grid;
        grid-template-columns: repeat(6, 54px);
        gap: 3px;
        padding: 0 3px;
      }
      .ptl-tier-hd {
        text-align: center; font-size: 11.5px; font-weight: 800; color: var(--ms-navy);
        background: #EEF2F6; border: 1px solid var(--border); border-radius: 4px;
        padding: 5px 2px;
      }
      .ptl-side-hd {
        text-align: center; font-size: 11.5px; font-weight: 900;
        border-radius: 4px; padding: 5px 2px; border: 1px solid transparent;
      }

      /* L-Shaped Cart Unit */
      .ptl-lcart {
        display: flex;
        flex-direction: column;
        margin-bottom: 10px;
      }
      .ptl-lcart:last-child { margin-bottom: 0; }
      .ptl-lcart-upper {
        display: grid;
        align-items: stretch;
      }
      .ptl-lcart.left-cart .ptl-lcart-upper { grid-template-columns: 46px auto 18px; }
      .ptl-lcart.right-cart .ptl-lcart-upper { grid-template-columns: 18px auto 46px; }

      .ptl-lcart-side-lbl {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        font-size: 11px; font-weight: 900; text-align: center; line-height: 1.25;
        padding: 4px 2px; background: #FFFFFF;
        border: 1.5px solid #94A3B8; color: var(--ms-navy);
      }
      .ptl-lcart.left-cart .ptl-lcart-side-lbl { border-right: none; border-radius: 5px 0 0 0; }
      .ptl-lcart.right-cart .ptl-lcart-side-lbl { border-left: none; border-radius: 0 5px 0 0; }

      .ptl-lcart-totes {
        display: grid;
        grid-template-columns: repeat(6, 54px);
        gap: 3px;
        padding: 3px;
        background: #E2E8F0;
        border-top: 1.5px solid #94A3B8;
      }

      /* Solid Seamless L-Frame Bars (Vertical + Horizontal) */
      .ptl-lcart-vbar {
        width: 18px;
        background: var(--cart-frame, #0284C7);
        position: relative;
        box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
      }
      .ptl-lcart.left-cart .ptl-lcart-vbar { border-radius: 4px 4px 0 0; }
      .ptl-lcart.right-cart .ptl-lcart-vbar { border-radius: 4px 4px 0 0; }
      .ptl-lcart-hbar {
        height: 18px;
        width: 100%;
        background: var(--cart-frame, #0284C7);
        box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.14);
        display: flex; align-items: center; justify-content: center;
        font-size: 10px; font-weight: 900; letter-spacing: 0.4px;
        color: var(--cart-bar-text, #FFFFFF);
      }
      .ptl-lcart.left-cart .ptl-lcart-hbar { border-radius: 4px 0 5px 5px; }
      .ptl-lcart.right-cart .ptl-lcart-hbar { border-radius: 0 4px 5px 5px; }

      /* Center PC Workstation & Open Work Aisle */
      .ptl-center-col {
        display: flex;
        flex-direction: column;
        padding: 0 10px;
      }
      .ptl-pc-station {
        height: 68px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        padding-bottom: 4px;
      }
      .ptl-pc-zone-tag {
        margin-top: 2px;
        padding: 1px 7px;
        border-radius: 99px;
        background: var(--ms-navy);
        color: #7DD3FC;
        font-size: 10px;
        font-weight: 900;
        letter-spacing: 0.4px;
      }
      .ptl-work-aisle {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        padding: 14px 4px 20px;
        background: repeating-linear-gradient(
          180deg,
          #F8FAFC 0px,
          #F8FAFC 18px,
          #F1F5F9 18px,
          #F1F5F9 36px
        );
        border: 1.5px dashed #CBD5E1;
        border-radius: 6px;
        color: #64748B;
        text-align: center;
      }
      .ptl-aisle-top {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        width: 100%;
      }
      .ptl-aisle-front {
        font-size: 10px;
        font-weight: 800;
        color: var(--ms-navy);
        background: #E0F2FE;
        border: 1px solid #BAE6FD;
        padding: 2px 7px;
        border-radius: 99px;
      }
      .ptl-pda-qr-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 3px;
        padding: 4px 4px 5px;
        background: #FFFFFF;
        border: 1.5px solid #CBD5E1;
        border-radius: 6px;
        text-decoration: none;
        box-shadow: 0 1px 4px rgba(0, 36, 61, 0.08);
        transition: border-color 0.15s, transform 0.15s;
      }
      .ptl-pda-qr-card:hover {
        border-color: var(--ms-topbar);
        transform: translateY(-1px);
      }
      .ptl-pda-qr-svg {
        width: 72px;
        height: 72px;
        display: block;
      }
      .ptl-pda-qr-lbl {
        font-size: 10px;
        font-weight: 900;
        color: var(--ms-navy);
        line-height: 1;
        letter-spacing: -0.2px;
      }
      .ptl-aisle-mid {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        padding: 10px 4px;
      }
      .ptl-aisle-arrows {
        font-size: 10px;
        font-weight: 800;
        color: #475569;
        white-space: nowrap;
      }
      .ptl-aisle-label {
        font-size: 10.5px;
        font-weight: 800;
        color: #475569;
        line-height: 1.3;
      }
      .ptl-aisle-workers {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: flex-start;
        gap: 8px 6px;
        width: 100%;
        min-height: 62px;
      }
      .ptl-aisle-person {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        width: 42px;
      }
      .ptl-aisle-person-name {
        font-size: 9.5px;
        font-weight: 800;
        color: #0F172A;
        background: #FFFFFF;
        border: 1px solid #CBD5E1;
        border-radius: 4px;
        padding: 1px 4px;
        max-width: 46px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        line-height: 1.2;
      }

      /* Individual Portrait Tote Slot Cell (54px x 68px 세로형 토트) */
      .ptl-cell {
        position: relative;
        height: 68px;
        border-radius: 4px;
        border: 1.5px solid #94A3B8;
        background: #FFFFFF;
        padding: 5px 4px 4px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        cursor: pointer;
        transition: transform 0.12s, box-shadow 0.15s, border-color 0.15s, background-color 0.15s;
        user-select: none;
        box-sizing: border-box;
      }
      .ptl-cell:hover { transform: translateY(-1px); box-shadow: 0 3px 8px rgba(0, 36, 61, 0.18); z-index: 2; }
      .ptl-lcart.unused-cart {
        opacity: 0.36;
      }
      .ptl-lcart.unused-cart .ptl-lcart-totes {
        background: #F1F5F9;
      }
      .ptl-cell.empty {
        background: #F8FAFC; border: 1px dashed #CBD5E1; color: #CBD5E1; cursor: default;
      }
      .ptl-cell.empty.unmapped {
        background: #F1F5F9; border: 1px dashed #E2E8F0; color: transparent;
      }
      .ptl-cell.empty:hover { transform: none; box-shadow: none; }
      .ptl-cell.in-prog { background: #E0F2FE; border-color: #0284C7; }
      .ptl-cell.done { background: #475569; border-color: #1E293B; }
      .ptl-cell.shortage { background: #FFEDD5; border-color: #EA580C; }

      .ptl-slot-num {
        font-size: 17px; font-weight: 900; color: #0F172A; line-height: 1;
        font-variant-numeric: tabular-nums; text-align: center;
      }
      .ptl-cell.empty .ptl-slot-num { color: #CBD5E1; font-size: 14px; font-weight: 700; }
      .ptl-cell.done .ptl-slot-num { color: #F8FAFC; }
      .ptl-slot-qty {
        font-size: 10.5px; font-weight: 800; color: #475569;
        font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap;
      }
      .ptl-cell.in-prog .ptl-slot-qty { color: #0369A1; }
      .ptl-cell.done .ptl-slot-qty { color: #E2E8F0; }
      .ptl-cell-bar {
        width: 100%; height: 4px; background: #E2E8F0; border-radius: 99px; overflow: hidden;
      }
      .ptl-cell.done .ptl-cell-bar { background: #334155; }
      .ptl-cell-bar-fill { height: 100%; background: #0284C7; transition: width 0.18s; }
      .ptl-cell.done .ptl-cell-bar-fill { background: #CBD5E1; }
      .ptl-cell.shortage .ptl-cell-bar-fill { background: #EA580C; }
      .ptl-cell-worker {
        width: 100%; text-align: center; font-size: 9px; font-weight: 700; color: #64748B;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-height: 11px; line-height: 1.1;
      }
      .ptl-cell.done .ptl-cell-worker { color: #CBD5E1; }

      /* Persistent Last-Scanned Border + Brief Pop Animation */
      @keyframes ptlPulseRing {
        0% { transform: scale(1.08); }
        100% { transform: scale(1); }
      }
      .ptl-cell.last-scanned {
        border-color: var(--last-color, #EF4444) !important;
        box-shadow: 0 0 0 2px #FFFFFF, 0 0 0 5px var(--last-color, #EF4444), 0 0 12px var(--last-color, #EF4444) !important;
        z-index: 6;
      }
      .ptl-cell.last-scanned::after {
        content: '';
        position: absolute;
        top: -4px;
        right: -4px;
        width: 10px;
        height: 10px;
        border-radius: 50%;
        background: var(--last-color, #EF4444);
        border: 2px solid #FFFFFF;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
      }
      .ptl-cell.pulse-pop {
        animation: ptlPulseRing 0.32s ease-out;
      }

      /* Overflow Section (121+) */
      .ptl-overflow-box {
        margin-top: 12px; padding: 10px 12px; border-radius: 6px;
        background: #FFF7ED; border: 1.5px solid #FDBA74;
      }
      .ptl-overflow-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
        gap: 6px; margin-top: 8px;
      }

      /* Recent Logs (Compact Vertical 10-Line List below layout) */
      .ptl-logs-card {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 8px 11px;
      }
      .ptl-log-list {
        margin-top: 6px; border: 1px solid var(--border-light); border-radius: 4px;
        overflow: hidden; background: #fff;
      }
      .ptl-log-row {
        display: grid;
        grid-template-columns: 62px 52px minmax(110px, 1fr) 68px 88px 46px;
        align-items: center; gap: 6px;
        padding: 3.5px 8px; font-size: 11px; color: var(--text-main);
        border-bottom: 1px solid #F1F5F9; line-height: 1.3;
      }
      .ptl-log-row:last-child { border-bottom: none; }
      .ptl-log-row:nth-child(even) { background: #F8FAFC; }
      .ptl-log-row.hd {
        background: #EEF2F6; font-weight: 800; color: var(--ms-navy);
        font-size: 10.5px; border-bottom: 1px solid var(--border);
      }
      .ptl-log-row.undo {
        background: #FEF2F2; color: #991B1B; text-decoration: line-through; opacity: 0.78;
      }

      /* ================= 작업자 모드 (Worker Full-Screen Large Layout) ================= */
      body.ptl-worker-mode {
        background: #EEF2F6;
        --ptl-wm-cell-h: clamp(72px, calc((100vh - 228px) / 10), 108px);
        --ptl-wm-cell-w: calc(var(--ptl-wm-cell-h) * 0.80);
      }
      body.ptl-worker-mode.ptl-pc-scan-active {
        --ptl-wm-cell-h: clamp(62px, calc((100vh - 304px) / 10), 94px);
        --ptl-wm-cell-w: calc(var(--ptl-wm-cell-h) * 0.80);
      }
      body.ptl-worker-mode .topbar {
        display: none !important;
      }
      body.ptl-worker-mode .workspace {
        max-width: none !important;
        width: 100% !important;
        padding: 6px 10px 14px !important;
        margin: 0 !important;
      }

      /* Worker Mode Top Bar (Line 1: Huge Zone + Quick Tabs + Actions) */
      .ptl-wm-bar {
        background: #00243D;
        color: #FFFFFF;
        border-radius: 6px;
        padding: 6px 12px;
        margin-bottom: 6px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        box-shadow: 0 2px 6px rgba(0, 36, 61, 0.2);
      }
      .ptl-wm-left, .ptl-wm-right {
        display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      }
      .ptl-wm-zone-badge {
        display: inline-flex; align-items: center; justify-content: center;
        padding: 4px 16px; border-radius: 6px;
        background: linear-gradient(135deg, #0284C7 0%, #0369A1 100%);
        border: 2px solid #7DD3FC;
        color: #FFFFFF;
        font-size: 22px; font-weight: 900; letter-spacing: 0.6px; line-height: 1.1;
        box-shadow: 0 0 10px rgba(56, 189, 248, 0.3);
        white-space: nowrap;
      }
      .ptl-wm-zone-sel {
        padding: 4px 12px; border-radius: 6px;
        background: #0284C7; border: 2px solid #7DD3FC; color: #FFFFFF;
        font-size: 20px; font-weight: 900; cursor: pointer; line-height: 1.1;
      }
      .ptl-wm-zone-sel option { background: #00243D; color: #FFFFFF; font-size: 15px; }

      .ptl-wm-tabs {
        display: inline-flex; align-items: center; gap: 4px;
        background: rgba(255, 255, 255, 0.08); padding: 3px; border-radius: 6px;
      }
      .ptl-wm-tab {
        padding: 5px 12px; border-radius: 4px; border: none;
        background: transparent; color: #CBD5E1;
        font-size: 12.5px; font-weight: 800; cursor: pointer; white-space: nowrap;
      }
      .ptl-wm-tab:hover { background: rgba(255, 255, 255, 0.14); color: #FFFFFF; }
      .ptl-wm-tab.active { background: #FFFFFF; color: #00243D; }

      .ptl-wm-btn {
        padding: 5px 10px; border-radius: 4px;
        border: 1px solid rgba(255, 255, 255, 0.28);
        background: rgba(255, 255, 255, 0.1);
        color: #FFFFFF; font-size: 11.5px; font-weight: 700; cursor: pointer; white-space: nowrap;
      }
      .ptl-wm-btn:hover { background: rgba(255, 255, 255, 0.22); }
      .ptl-wm-btn.danger { border-color: #FCA5A5; color: #FECACA; }
      .ptl-wm-btn.danger:hover { background: rgba(239, 68, 68, 0.35); color: #FFFFFF; }

      /* Worker Mode Slim Sub-bar (Line 2: Loadkey + Inline Progress + Actions) */
      .ptl-wm-subbar {
        background: #FFFFFF; border: 1px solid var(--border); border-radius: 6px;
        padding: 6px 10px; margin-bottom: 6px;
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      }
      .ptl-wm-sub-left, .ptl-wm-sub-right {
        display: flex; align-items: center; gap: 7px; flex-wrap: wrap;
      }
      .ptl-wm-lk-input {
        height: 30px; width: 148px; padding: 0 8px; border: 1.5px solid #93C5FD;
        border-radius: 4px; font-size: 12.5px; font-weight: 800; background: #F8FAFC;
      }
      .ptl-wm-lk-input:focus { outline: none; border-color: var(--ms-topbar); background: #FFFFFF; }
      .ptl-wm-inline-meta {
        display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap;
        padding: 3px 10px; border-radius: 5px;
        background: #F8FAFC; border: 1px solid #CBD5E1;
        font-size: 12.5px; font-weight: 800; color: var(--ms-navy);
      }
      .ptl-wm-mini-pbar {
        width: 96px; height: 8px; background: #E2E8F0; border-radius: 99px; overflow: hidden; display: inline-block; vertical-align: middle;
      }

      /* Portrait-Proportioned Scaled-Up 4-Cart Layout in Worker Mode (일반모드 세로형 비율 그대로 확대) */
      body.ptl-worker-mode .ptl-wm-bar {
        padding: 4px 10px; margin-bottom: 5px;
      }
      body.ptl-worker-mode .ptl-wm-subbar {
        padding: 4px 10px; margin-bottom: 5px;
      }
      body.ptl-worker-mode .ptl-job-banner {
        padding: 6px 12px; margin-bottom: 5px; font-size: 12px;
      }
      body.ptl-worker-mode .ptl-scan-panel {
        padding: 7px 12px; margin-bottom: 5px;
        grid-template-columns: 280px 1fr; gap: 10px;
      }
      body.ptl-worker-mode .ptl-scan-input { height: 36px; font-size: 14px; }
      body.ptl-worker-mode .ptl-scan-result { min-height: 54px; padding: 5px 12px; }
      body.ptl-worker-mode .ptl-scan-slot-box { min-width: 84px; padding: 5px 10px; font-size: 30px; }

      body.ptl-worker-mode .ptl-board-card {
        padding: 6px 10px 8px;
        margin-bottom: 8px;
        overflow-x: auto;
      }
      body.ptl-worker-mode .ptl-board-legend {
        margin-bottom: 4px; padding-bottom: 4px; font-size: 10.5px;
      }
      body.ptl-worker-mode .ptl-floor-wrap {
        width: fit-content;
        margin: 0 auto;
        grid-template-columns: auto 134px auto;
        padding: 0;
      }
      body.ptl-worker-mode .ptl-wing-hd { height: 38px; padding-bottom: 4px; }
      body.ptl-worker-mode .ptl-wing-hd.left-hd { grid-template-columns: 46px auto 18px; }
      body.ptl-worker-mode .ptl-wing-hd.right-hd { grid-template-columns: 18px auto 46px; }
      body.ptl-worker-mode .ptl-tier-row {
        grid-template-columns: repeat(6, var(--ptl-wm-cell-w));
        gap: 3px; padding: 0 3px;
      }
      body.ptl-worker-mode .ptl-tier-hd { font-size: 12px; padding: 4px 2px; }
      body.ptl-worker-mode .ptl-side-hd { font-size: 12px; padding: 4px 2px; }

      body.ptl-worker-mode .ptl-lcart { margin-bottom: 7px; }
      body.ptl-worker-mode .ptl-lcart:last-child { margin-bottom: 0; }
      body.ptl-worker-mode .ptl-lcart.left-cart .ptl-lcart-upper { grid-template-columns: 46px auto 18px; }
      body.ptl-worker-mode .ptl-lcart.right-cart .ptl-lcart-upper { grid-template-columns: 18px auto 46px; }
      body.ptl-worker-mode .ptl-lcart-totes {
        grid-template-columns: repeat(6, var(--ptl-wm-cell-w));
        gap: 3px; padding: 3px;
      }
      body.ptl-worker-mode .ptl-lcart-hbar { height: 18px; font-size: 10.5px; }
      body.ptl-worker-mode .ptl-lcart-side-lbl { font-size: 11.5px; }

      body.ptl-worker-mode .ptl-center-col { padding: 0 9px; }
      body.ptl-worker-mode .ptl-pc-station { height: 38px; padding-bottom: 2px; }
      body.ptl-worker-mode .ptl-pc-station svg { width: 42px; height: 28px; }
      body.ptl-worker-mode .ptl-pc-zone-tag { font-size: 9.5px; padding: 1px 6px; }
      body.ptl-worker-mode .ptl-work-aisle { padding: 10px 4px 12px; }
      body.ptl-worker-mode .ptl-pda-qr-svg { width: 84px; height: 84px; }
      body.ptl-worker-mode .ptl-pda-qr-lbl { font-size: 10.5px; }

      /* 세로형(폭:높이 = 0.80) 비율을 유지하면서 모니터 높이에 맞춰 자동 확대 */
      body.ptl-worker-mode .ptl-cell {
        height: var(--ptl-wm-cell-h);
        padding: 4px 4px;
        border-width: 2px;
      }
      body.ptl-worker-mode .ptl-slot-num {
        font-size: clamp(20px, calc(var(--ptl-wm-cell-h) * 0.34), 32px);
        letter-spacing: -0.6px;
      }
      body.ptl-worker-mode .ptl-slot-qty {
        font-size: clamp(11px, calc(var(--ptl-wm-cell-h) * 0.16), 14.5px);
      }
      body.ptl-worker-mode .ptl-cell-bar { height: 5px; }
      body.ptl-worker-mode .ptl-cell-worker {
        font-size: clamp(9.5px, calc(var(--ptl-wm-cell-h) * 0.12), 11.5px);
        min-height: 12px;
      }
      body.ptl-worker-mode .ptl-cell.last-scanned {
        border-width: 3px !important;
        box-shadow: 0 0 0 2px #FFFFFF, 0 0 0 6px var(--last-color, #EF4444), 0 0 16px var(--last-color, #EF4444) !important;
      }
      body.ptl-worker-mode .ptl-cell.last-scanned::after {
        width: 12px; height: 12px; top: -5px; right: -5px;
      }
      body.ptl-worker-mode .ptl-overflow-grid {
        grid-template-columns: repeat(auto-fill, var(--ptl-wm-cell-w)) !important;
      }

      /* Public Status Tab (2x4 Zone Cards) */
      .ptl-dash-grid {
        display: grid; grid-template-columns: repeat(4, minmax(220px, 1fr));
        gap: 12px; margin-bottom: 16px;
      }
      @media (max-width: 1100px) {
        .ptl-dash-grid { grid-template-columns: repeat(2, 1fr); }
        .ptl-scan-panel { grid-template-columns: 1fr; }
      }
      .ptl-zone-card {
        background: #fff; border: 1px solid var(--border); border-radius: 6px;
        padding: 13px 14px; cursor: pointer; transition: border-color 0.15s, box-shadow 0.15s;
        border-top: 4px solid #CBD5E1;
      }
      .ptl-zone-card:hover { border-color: var(--ms-topbar); box-shadow: 0 4px 12px rgba(0,36,61,0.1); }
      .ptl-zone-card.active { border-top-color: #0284C7; }
      .ptl-zone-card.done { border-top-color: #475569; background: #E2E8F0; }
      .ptl-zone-card.idle-warn { border-top-color: #F59E0B; background: #FFFBEB; }
      .ptl-zc-hd { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
      .ptl-zc-title { font-size: 15px; font-weight: 900; color: var(--ms-navy); }

      /* Modal Tabs */
      .ptl-set-tabs { display: flex; gap: 6px; margin-bottom: 14px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
      .ptl-set-tab {
        padding: 7px 14px; border-radius: 4px; border: 1px solid var(--border);
        background: #F8FAFC; color: var(--text-sub); font-weight: 700; font-size: 12.5px; cursor: pointer;
      }
      .ptl-set-tab.active { background: var(--ms-navy); color: #fff; border-color: var(--ms-navy); }
      .ptl-uph-pill {
        display: inline-block; padding: 2px 8px; border-radius: 99px;
        background: #DBEAFE; color: #1D4ED8; font-weight: 800; font-size: 12px;
      }
      .ptl-alloc-group {
        background: #F8FAFC; border: 1px solid var(--border); border-radius: 6px;
        padding: 12px 14px; margin-bottom: 12px;
      }
      .ptl-alloc-group-title {
        font-size: 12.5px; font-weight: 900; color: var(--ms-navy); margin-bottom: 8px;
      }
      .ptl-alloc-opt {
        display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px;
        background: #fff; border: 1.5px solid #CBD5E1; border-radius: 5px;
        cursor: pointer; margin-bottom: 6px;
      }
      .ptl-alloc-opt:last-child { margin-bottom: 0; }
      .ptl-alloc-opt:hover { border-color: var(--ms-topbar); }
      .ptl-alloc-opt input { margin-top: 3px; }
      .ptl-alloc-opt strong { font-size: 12.5px; color: var(--ms-navy); display: block; }
      .ptl-alloc-opt span { font-size: 11.5px; color: var(--text-sub); line-height: 1.4; }
      .ptl-alloc-summary {
        background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 6px;
        padding: 10px 13px; margin-bottom: 14px; font-size: 11.5px; color: #1E3A8A; line-height: 1.65;
      }
      .ptl-lk-link {
        background: none; border: none; padding: 2px 4px; margin: -2px -4px;
        font-family: Consolas, monospace; font-size: 13px; font-weight: 900;
        color: #0369A1; text-decoration: underline; text-underline-offset: 3px;
        cursor: pointer; border-radius: 4px;
      }
      .ptl-lk-link:hover { background: #E0F2FE; color: #00243D; }
      .ptl-hd-bar {
        background: #FFFFFF; border: 1px solid var(--border); border-radius: 6px;
        padding: 11px 14px; margin-bottom: 10px;
        display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      }
      .ptl-hd-subtabs {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .ptl-hd-tab-group { display: inline-flex; gap: 4px; }
      .ptl-hd-tab {
        padding: 6px 13px; border-radius: 5px; border: 1px solid var(--border);
        background: #F8FAFC; color: var(--text-sub); font-size: 12px; font-weight: 800; cursor: pointer;
      }
      .ptl-hd-tab:hover { background: #E2ECF5; color: var(--ms-navy); }
      .ptl-hd-tab.active { background: var(--ms-navy); color: #FFFFFF; border-color: var(--ms-navy); }
      .ptl-trace-box {
        background: #FFFFFF; border: 1.5px solid #38BDF8; border-radius: 6px;
        padding: 10px 12px; margin-bottom: 12px;
      }
    `;
    document.head.appendChild(style);
  }

  // ================= 마스터 & 설정 로드 =================
  async function loadPtlConfigs() {
    const [zones, overrides, uiRows] = await Promise.all([
      window.sceFetch('ptl_zones?order=zone_id.asc').catch(() => []),
      window.sceFetch('ptl_country_overrides?order=num_code.asc').catch(() => []),
      window.sceFetch('oso_ui_configs?config_key=in.(PTL_LABEL_CONFIG,PTL_ALLOC_DEFAULT,PTL_ALLOC_CONFIG,PTL_GAME_CONFIG,OSO_BREAK_TIMES)').catch(() => [])
    ]);

    P.zonesMap = {};
    (zones || []).forEach((z) => { P.zonesMap[z.zone_id] = z; });

    P.countryOverrideRows = overrides || [];
    P.countryOverrides = {};
    P.countryOverrideRows.forEach((r) => {
      P.countryOverrides[String(r.num_code).trim()] = String(r.alpha2).trim().toUpperCase();
    });

    let loadedDefaultAlloc = null;
    let loadedCurrentAlloc = null;
    (uiRows || []).forEach((u) => {
      if (u.config_key === 'PTL_LABEL_CONFIG' && u.config_value) {
        P.labelCfg = Object.assign({}, DEFAULT_LABEL_CFG, u.config_value);
      }
      if (u.config_key === 'PTL_ALLOC_DEFAULT' && u.config_value) {
        loadedDefaultAlloc = u.config_value;
      }
      if (u.config_key === 'PTL_ALLOC_CONFIG' && u.config_value) {
        loadedCurrentAlloc = u.config_value;
      }
      if (u.config_key === 'PTL_GAME_CONFIG' && u.config_value) {
        P.gameCfg = Object.assign({}, DEFAULT_GAME_CFG, u.config_value);
      }
      if (u.config_key === 'OSO_BREAK_TIMES' && Array.isArray(u.config_value)) {
        P.breakTimes = u.config_value;
      }
    });
    P.allocDefaultCfg = Object.assign({}, DEFAULT_ALLOC_CFG, loadedDefaultAlloc || {});
    P.allocCfg = Object.assign({}, P.allocDefaultCfg, loadedCurrentAlloc || {});
  }

  // ================= 브릿지 생존 확인 =================
  async function checkBridgeStatus() {
    try {
      const rows = await window.sceFetch('bridge_heartbeats?bridge_id=eq.DC11_SQL_BRIDGE&limit=1');
      if (rows && rows.length) {
        const hb = rows[0];
        const ageSec = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
        P.bridgeOnline = ageSec >= -30 && ageSec <= 150;
        P.bridgeHost = hb.host_name || '';
      } else {
        P.bridgeOnline = false;
      }
    } catch (e) {
      P.bridgeOnline = false;
    }
    updateBridgePillUI();
  }

  function updateBridgePillUI() {
    const el = document.getElementById('ptl-bridge-pill');
    if (!el) return;
    if (P.bridgeOnline) {
      el.className = 'ptl-pill online';
      el.title = (P.bridgeHost ? `동기화 (${P.bridgeHost})` : '동기화') + ' — 클릭하여 상태 재확인';
      el.innerHTML = '<span class="ptl-dot"></span><span>동기화</span>';
    } else {
      el.className = 'ptl-pill offline';
      el.title = '비동기화 — 클릭하여 상태 재확인';
      el.innerHTML = '<span class="ptl-dot"></span><span>비동기화</span>';
    }
  }

  function updateRealtimePillUI() {
    const el = document.getElementById('ptl-rt-pill');
    if (!el) return;
    if (P.rtSubscribed) {
      el.className = 'ptl-pill rt-on';
      el.innerHTML = '<span class="ptl-dot"></span><span>실시간 연결</span>';
    } else {
      el.className = 'ptl-pill';
      el.innerHTML = '<span class="ptl-dot"></span><span>자동 동기화</span>';
    }
  }

  // ================= 타이머 / Realtime 정리 =================
  function unsubscribeRealtime() {
    P.rtSubscribed = false;
    if (P.rtReconnectTimer) { clearTimeout(P.rtReconnectTimer); P.rtReconnectTimer = null; }
    if (P.rtClient && P.rtChannel) {
      try { P.rtClient.removeChannel(P.rtChannel); } catch (e) {}
    }
    P.rtChannel = null;
    updateRealtimePillUI();
  }

  function scheduleRealtimeReconnect(zoneId, batchId) {
    if (!P.mounted || P.currentTab !== 'BOARD' || P.currentZoneId !== zoneId) return;
    if (P.rtReconnectTimer) return;
    P.rtReconnectAttempt = Math.min(6, (P.rtReconnectAttempt || 0) + 1);
    const delayMs = Math.min(30000, 5000 * P.rtReconnectAttempt);
    P.rtReconnectTimer = setTimeout(async () => {
      P.rtReconnectTimer = null;
      if (!P.mounted || P.currentTab !== 'BOARD' || P.currentZoneId !== zoneId || P.rtSubscribed) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        if (window.sceEnsureAuthToken && window.sceHasAuthToken && window.sceHasAuthToken()) {
          await window.sceEnsureAuthToken();
        }
      } catch (e) {}
      const curBatchId = P.activeBatch ? P.activeBatch.id : batchId;
      setupRealtimeSubscription(zoneId, curBatchId);
    }, delayMs);
  }

  function onPtlVisibilityChange() {
    if (!P.mounted || P.currentTab !== 'BOARD') return;
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      if (!P.rtSubscribed) {
        P.rtReconnectAttempt = 0;
        const curBatchId = P.activeBatch ? P.activeBatch.id : null;
        setupRealtimeSubscription(P.currentZoneId, curBatchId);
        if (P.activeBatch && P.activeBatch.status === 'ACTIVE') {
          fallbackIncrementalSync();
        }
      }
    }
  }

  function syncWorkerModeBodyClass() {
    const active = !!(P.mounted && P.workerMode);
    document.body.classList.toggle('ptl-worker-mode', active);
    document.body.classList.remove('ptl-pc-scan-active');
  }

  function updateFullscreenBtnUI() {
    const btn = document.getElementById('ptl-fs-btn');
    if (!btn) return;
    btn.textContent = document.fullscreenElement ? '전체화면 해제' : '전체화면';
  }

  function toggleBrowserFullscreen() {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().catch(() => {});
        }
      } else {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      }
    } catch (e) {}
  }

  function setWorkerMode(enabled) {
    P.workerMode = !!enabled;
    if (!P.workerMode && document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
    syncWorkerModeBodyClass();
    renderMainShell();
    if (P.currentTab === 'BOARD') {
      renderBoardTab();
    } else if (P.currentTab === 'STATUS') {
      renderStatusTabUI();
    } else if (P.currentTab === 'HISTORY') {
      renderHistoryTabUI();
    }
  }

  function cleanupPtlTimers() {
    P.mounted = false;
    document.body.classList.remove('ptl-worker-mode', 'ptl-pc-scan-active');
    unsubscribeRealtime();
    if (P.hbTimer) { clearInterval(P.hbTimer); P.hbTimer = null; }
    if (P.fallbackPollTimer) { clearInterval(P.fallbackPollTimer); P.fallbackPollTimer = null; }
    if (P.statusPollTimer) { clearInterval(P.statusPollTimer); P.statusPollTimer = null; }
    if (P.activeJobTimer) { clearInterval(P.activeJobTimer); P.activeJobTimer = null; }
    if (P.recentLogsTimer) { clearTimeout(P.recentLogsTimer); P.recentLogsTimer = null; }
    document.removeEventListener('keydown', onGlobalBarcodeKeydown);
    document.removeEventListener('fullscreenchange', updateFullscreenBtnUI);
    document.removeEventListener('visibilitychange', onPtlVisibilityChange);
  }
  window.cleanupPtlTimers = cleanupPtlTimers;

  // ================= 진입점 =================
  async function renderPtlPage() {
    ensurePtlStyles();
    cleanupPtlTimers();
    P.mounted = true;

    const u = getUser();
    const activeSt = window.mwms ? window.mwms.getActiveStorer() : 'HMOMNI';
    P.storerkey = (!activeSt || activeSt === 'ALL') ? 'HMOMNI' : activeSt;
    P.fixedZoneId = window.PTL_CORE ? window.PTL_CORE.detectFixedZoneId(u.login_id) : null;

    const today = todayYMD();
    P.workerStatsDate = today;
    P.statsStartDate = today;
    P.statsEndDate = today;

    if (P.fixedZoneId) {
      P.currentZoneId = P.fixedZoneId;
      P.workerMode = true;   // PTL1~PTL8 고정 동 계정은 로그인 즉시 해당 동 작업자 모드(현황) 진입
      P.currentTab = 'BOARD';
    } else {
      const savedZone = localStorage.getItem('DC11_PTL_LAST_ZONE');
      P.currentZoneId = (savedZone && ZONE_IDS.includes(savedZone)) ? savedZone : 'PTL1';
      P.workerMode = false;
      P.currentTab = 'STATUS'; // 그 외 모든 계정(ADMIN/MANAGER/작업자)은 전체 현황(8개 동)이 첫 화면
    }

    await loadPtlConfigs();
    syncWorkerModeBodyClass();
    renderMainShell();
    document.addEventListener('keydown', onGlobalBarcodeKeydown);
    document.addEventListener('fullscreenchange', updateFullscreenBtnUI);
    document.addEventListener('visibilitychange', onPtlVisibilityChange);

    if (P.currentTab === 'BOARD') {
      await Promise.all([checkBridgeStatus(), loadZoneBoardData(true)]);
    } else {
      await Promise.all([checkBridgeStatus(), loadStatusTab(false)]);
    }
    P.fallbackPollTimer = setInterval(fallbackIncrementalSync, 15000);
  }
  window.renderPtlPage = renderPtlPage;

  // ================= 메인 셸 렌더링 =================
  function renderMainShell() {
    const u = getUser();
    const canManage = (u.role === 'ADMIN' || u.role === 'MANAGER' || !!P.fixedZoneId);
    const zoneDisplayName = P.zonesMap[P.currentZoneId]?.zone_name || P.currentZoneId;

    if (P.workerMode) {
      const wmZoneCtrlHtml = P.fixedZoneId
        ? `<span class="ptl-wm-zone-badge">${esc(zoneDisplayName)}</span>`
        : `<select id="ptl-zone-sel" class="ptl-wm-zone-sel" onchange="window._ptl.switchZone(this.value)">
            ${ZONE_IDS.map((z) => `<option value="${z}" ${z === P.currentZoneId ? 'selected' : ''}>${esc(P.zonesMap[z]?.zone_name || z)}</option>`).join('')}
          </select>`;

      document.getElementById('workspace').innerHTML = `
        <div class="ptl-wm-bar">
          <div class="ptl-wm-left">
            ${wmZoneCtrlHtml}
            <div class="ptl-wm-tabs">
              <button id="ptl-tab-BOARD" class="ptl-wm-tab ${P.currentTab === 'BOARD' ? 'active' : ''}" onclick="window._ptl.switchTab('BOARD')">현황</button>
              <button id="ptl-tab-STATUS" class="ptl-wm-tab ${P.currentTab === 'STATUS' ? 'active' : ''}" onclick="window._ptl.switchTab('STATUS')">전체 현황 (8동)</button>
              <button id="ptl-tab-HISTORY" class="ptl-wm-tab ${P.currentTab === 'HISTORY' ? 'active' : ''}" onclick="window._ptl.switchTab('HISTORY')">배치 이력</button>
            </div>
            <span id="ptl-bridge-pill" class="ptl-pill" onclick="window._ptl.checkBridge()" title="클릭하여 동기화 상태 확인"><span class="ptl-dot"></span><span>확인 중</span></span>
            <span id="ptl-rt-pill" class="ptl-pill"><span class="ptl-dot"></span><span>연결 중</span></span>
          </div>
          <div class="ptl-wm-right">
            <button id="ptl-voice-btn" class="ptl-wm-btn" onclick="window._ptl.toggleVoice()">
              ${P.pcVoiceEnabled ? '완료 음성 ON' : '완료 음성 OFF'}
            </button>
            ${canManage ? '<button class="ptl-wm-btn" onclick="window._ptl.openSettings(\'zones\')">설정</button>' : ''}
            <button id="ptl-fs-btn" class="ptl-wm-btn" onclick="window._ptl.toggleFullscreen()">${document.fullscreenElement ? '전체화면 해제' : '전체화면'}</button>
            <button class="ptl-wm-btn" onclick="window._ptl.setWorkerMode(false)">일반 모드</button>
            ${P.fixedZoneId ? '<button class="ptl-wm-btn danger" onclick="window.logout && window.logout()">로그아웃</button>' : ''}
          </div>
        </div>

        <div id="ptl-body-BOARD" style="display:${P.currentTab === 'BOARD' ? 'block' : 'none'};"></div>
        <div id="ptl-body-STATUS" style="display:${P.currentTab === 'STATUS' ? 'block' : 'none'};"></div>
        <div id="ptl-body-HISTORY" style="display:${P.currentTab === 'HISTORY' ? 'block' : 'none'};"></div>
      `;
    } else {
      const zoneCtrlHtml = P.fixedZoneId
        ? `<span class="ptl-zone-badge">${esc(P.zonesMap[P.fixedZoneId]?.zone_name || P.fixedZoneId)} (고정)</span>`
        : `<select id="ptl-zone-sel" class="ptl-zone-select" onchange="window._ptl.switchZone(this.value)">
            ${ZONE_IDS.map((z) => `<option value="${z}" ${z === P.currentZoneId ? 'selected' : ''}>${esc(P.zonesMap[z]?.zone_name || z)}</option>`).join('')}
          </select>`;

      document.getElementById('workspace').innerHTML = `
        <div class="breadcrumb">
          <span>Home</span><span class="sep">&gt;</span><span>Outbound</span><span class="sep">&gt;</span><strong>Manual PTL</strong>
        </div>
        <div class="page-header">
          <div class="page-title-row">
            <h2 class="page-title">Manual PTL</h2>
            ${zoneCtrlHtml}
            <span id="ptl-bridge-pill" class="ptl-pill" onclick="window._ptl.checkBridge()" title="클릭하여 동기화 상태 확인"><span class="ptl-dot"></span><span>확인 중</span></span>
            <span id="ptl-rt-pill" class="ptl-pill"><span class="ptl-dot"></span><span>연결 중</span></span>
          </div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center;">
            <button class="btn btn-navy btn-sm" onclick="window._ptl.setWorkerMode(true)">작업자 모드</button>
            <button id="ptl-voice-btn" class="btn btn-outline btn-sm" onclick="window._ptl.toggleVoice()">
              ${P.pcVoiceEnabled ? '완료 음성 ON' : '완료 음성 OFF'}
            </button>
            ${canManage ? '<button class="btn btn-outline" onclick="window._ptl.openSettings(\'zones\')">설정</button>' : ''}
          </div>
        </div>

        <div class="ptl-tabs">
          <button id="ptl-tab-BOARD" class="ptl-tab ${P.currentTab === 'BOARD' ? 'active' : ''}" onclick="window._ptl.switchTab('BOARD')">현황</button>
          <button id="ptl-tab-STATUS" class="ptl-tab ${P.currentTab === 'STATUS' ? 'active' : ''}" onclick="window._ptl.switchTab('STATUS')">전체 현황 (8개 동)</button>
          <button id="ptl-tab-HISTORY" class="ptl-tab ${P.currentTab === 'HISTORY' ? 'active' : ''}" onclick="window._ptl.switchTab('HISTORY')">배치 이력</button>
        </div>

        <div id="ptl-body-BOARD" style="display:${P.currentTab === 'BOARD' ? 'block' : 'none'};"></div>
        <div id="ptl-body-STATUS" style="display:${P.currentTab === 'STATUS' ? 'block' : 'none'};"></div>
        <div id="ptl-body-HISTORY" style="display:${P.currentTab === 'HISTORY' ? 'block' : 'none'};"></div>
      `;
    }

    updateBridgePillUI();
    updateRealtimePillUI();
  }

  async function switchTab(tab) {
    P.currentTab = tab;
    const tabCls = P.workerMode ? 'ptl-wm-tab' : 'ptl-tab';
    ['BOARD', 'STATUS', 'HISTORY'].forEach((t) => {
      const btn = document.getElementById('ptl-tab-' + t);
      const body = document.getElementById('ptl-body-' + t);
      if (btn) btn.className = tabCls + (t === tab ? ' active' : '');
      if (body) body.style.display = (t === tab) ? 'block' : 'none';
    });
    syncWorkerModeBodyClass();

    if (P.statusPollTimer) { clearInterval(P.statusPollTimer); P.statusPollTimer = null; }

    if (tab === 'BOARD') {
      await loadZoneBoardData(true);
    } else if (tab === 'STATUS') {
      unsubscribeRealtime();
      await loadStatusTab();
    } else if (tab === 'HISTORY') {
      unsubscribeRealtime();
      await loadHistoryTab();
    }
  }

  async function switchZone(zoneId) {
    if (!ZONE_IDS.includes(zoneId)) return;
    P.currentZoneId = zoneId;
    if (!P.fixedZoneId) localStorage.setItem('DC11_PTL_LAST_ZONE', zoneId);
    P.lastPcResult = null;
    P.lastKnownBatchStatus = '';
    const sel = document.getElementById('ptl-zone-sel');
    if (sel) sel.value = zoneId;
    if (P.currentTab !== 'BOARD') {
      await switchTab('BOARD');
    } else {
      await loadZoneBoardData(true);
    }
  }

  // ================= 동별 전광판 데이터 로드 & Realtime 구독 =================
  async function loadZoneBoardData(resubscribe) {
    if (!P.mounted) return;
    try {
      const zoneRows = await window.sceFetch(`ptl_zones?zone_id=eq.${encodeURIComponent(P.currentZoneId)}&limit=1`);
      const z = (zoneRows && zoneRows.length) ? zoneRows[0] : null;
      if (z) P.zonesMap[z.zone_id] = z;

      const batchId = z ? z.active_batch_id : null;
      if (!batchId) {
        P.activeBatch = null;
        P.totesMap.clear();
        P.recentLogs = [];
        P.lastScannedByWorker.clear();
        P.lastKnownBatchStatus = '';
        const workers = await window.sceFetch(
          `ptl_zone_workers?zone_id=eq.${encodeURIComponent(P.currentZoneId)}&order=last_seen_at.desc&limit=20`
        ).catch(() => []);
        P.activeWorkers = filterRecentWorkers(workers);
        renderBoardTab();
        if (resubscribe) setupRealtimeSubscription(P.currentZoneId, null);
        return;
      }

      const [batches, totes, logs, workers] = await Promise.all([
        window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(batchId)}&limit=1`),
        window.sceFetch(`ptl_totes?batch_id=eq.${encodeURIComponent(batchId)}&order=slot_no.asc&limit=500`),
        window.sceFetch(`ptl_scan_logs?batch_id=eq.${encodeURIComponent(batchId)}&select=id,slot_no,sku,barcode_type,worker_name,delta,is_undone,created_at&order=id.desc&limit=15`),
        window.sceFetch(`ptl_zone_workers?zone_id=eq.${encodeURIComponent(P.currentZoneId)}&select=worker_id,worker_name,direction,last_seen_at&order=last_seen_at.desc&limit=20`).catch(() => [])
      ]);

      P.activeBatch = (batches && batches.length) ? batches[0] : null;
      P.lastKnownBatchStatus = P.activeBatch ? P.activeBatch.status : '';
      P.totesMap.clear();
      (totes || []).forEach((t) => P.totesMap.set(Number(t.slot_no), t));
      P.recentLogs = logs || [];
      P.activeWorkers = filterRecentWorkers(workers);
      P.lastWorkersFetchAt = Date.now();
      rebuildLastScannedFromLogs();

      renderBoardTab();
      if (resubscribe) setupRealtimeSubscription(P.currentZoneId, P.activeBatch ? P.activeBatch.id : null);
    } catch (err) {
      toast('PTL 현황 조회 실패: ' + err.message, 'err');
    }
  }

  function filterRecentWorkers(list) {
    const cutoff = Date.now() - 30 * 60 * 1000;
    return (list || []).filter((w) => new Date(w.last_seen_at).getTime() >= cutoff);
  }

  function setupRealtimeSubscription(zoneId, batchId) {
    unsubscribeRealtime();
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      updateRealtimePillUI();
      return;
    }

    const { url, key } = getSupabaseCreds();
    if (!url || !key) return;

    try {
      const authToken = window.sceGetAccessToken ? window.sceGetAccessToken() : '';
      if (!P.rtClient) {
        P.rtClient = window.supabase.createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: authToken ? { headers: { Authorization: 'Bearer ' + authToken } } : {}
        });
        if (window.sceOnAuthTokenChange) {
          window.sceOnAuthTokenChange((nextToken) => {
            if (P.rtClient && P.rtClient.realtime && typeof P.rtClient.realtime.setAuth === 'function' && nextToken) {
              try { P.rtClient.realtime.setAuth(nextToken); } catch (e) {}
            }
          });
        }
      }
      if (authToken && P.rtClient.realtime && typeof P.rtClient.realtime.setAuth === 'function') {
        P.rtClient.realtime.setAuth(authToken);
      }

      const channelName = `mwms-ptl-board-${zoneId}-${batchId || 'idle'}`;
      let ch = P.rtClient.channel(channelName);

      // 1) 동 설정/활성 배치 변경 구독
      ch = ch.on('postgres_changes', {
        event: 'UPDATE',
        schema: 'public',
        table: 'ptl_zones',
        filter: `zone_id=eq.${zoneId}`
      }, (payload) => {
        if (!P.mounted || P.currentTab !== 'BOARD') return;
        const nz = payload.new;
        if (!nz) return;
        const prevBatchId = P.activeBatch ? P.activeBatch.id : null;
        P.zonesMap[zoneId] = nz;
        if (nz.active_batch_id !== prevBatchId) {
          loadZoneBoardData(true);
        } else {
          renderBoardTab();
        }
      });

      if (batchId) {
        // 2) 해당 배치의 토트 변경분만 단건 수신 (트래픽·메시지 최소화)
        ch = ch.on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'ptl_totes',
          filter: `batch_id=eq.${batchId}`
        }, (payload) => {
          if (!P.mounted || P.currentTab !== 'BOARD') return;
          const nt = payload.new;
          if (!nt) return;
          P.totesMap.set(Number(nt.slot_no), nt);
          patchSingleCellDOM(nt, true);
          if (nt.last_worker_name && !P.activeWorkers.some((w) => w.worker_name === nt.last_worker_name)) {
            scheduleRecentLogsLight(true);
          }
        });

        // 3) 해당 배치 헤더 집계 및 완료 감지
        ch = ch.on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'ptl_batches',
          filter: `id=eq.${batchId}`
        }, (payload) => {
          if (!P.mounted || P.currentTab !== 'BOARD') return;
          const nb = payload.new;
          if (!nb) return;
          const wasActive = P.lastKnownBatchStatus === 'ACTIVE';
          P.activeBatch = nb;
          P.lastKnownBatchStatus = nb.status;
          updateBatchHeaderDOM();
          scheduleRecentLogsLight(false);
          if (wasActive && nb.status === 'DONE') {
            announceBatchComplete(nb.zone_id, nb.loadkey);
          }
        });
      }

      ch.subscribe((status) => {
        if (!P.mounted || P.rtChannel !== ch) return;
        P.rtSubscribed = (status === 'SUBSCRIBED');
        updateRealtimePillUI();
        if (status === 'SUBSCRIBED') {
          P.rtReconnectAttempt = 0;
          if (P.rtReconnectTimer) { clearTimeout(P.rtReconnectTimer); P.rtReconnectTimer = null; }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          scheduleRealtimeReconnect(zoneId, batchId);
        }
      });

      P.rtChannel = ch;
    } catch (e) {
      P.rtSubscribed = false;
      updateRealtimePillUI();
    }
  }

  // Realtime이 일시적으로 끊겼을 때만 가볍게 백업 동기화 (ACTIVE 진행 중 + 활성 탭 한정)
  async function fallbackIncrementalSync() {
    if (!P.mounted || P.currentTab !== 'BOARD' || P.rtSubscribed || !P.activeBatch) return;
    if (P.activeBatch.status !== 'ACTIVE') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const [batches, totes] = await Promise.all([
        window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(P.activeBatch.id)}&limit=1`),
        window.sceFetch(`ptl_totes?batch_id=eq.${encodeURIComponent(P.activeBatch.id)}&order=slot_no.asc&limit=500`)
      ]);
      if (batches && batches.length) {
        const nb = batches[0];
        const wasActive = P.lastKnownBatchStatus === 'ACTIVE';
        P.activeBatch = nb;
        P.lastKnownBatchStatus = nb.status;
        updateBatchHeaderDOM();
        if (wasActive && nb.status === 'DONE') {
          announceBatchComplete(nb.zone_id, nb.loadkey);
        }
      }
      (totes || []).forEach((nt) => {
        const prev = P.totesMap.get(Number(nt.slot_no));
        P.totesMap.set(Number(nt.slot_no), nt);
        if (!prev || prev.scanned_qty !== nt.scanned_qty || prev.is_done !== nt.is_done) {
          patchSingleCellDOM(nt, true);
        }
      });
    } catch (e) {}
  }

  let pendingForceWorkers = false;
  function scheduleRecentLogsLight(forceWorkers) {
    if (!P.activeBatch) return;
    if (forceWorkers) pendingForceWorkers = true;
    if (P.recentLogsTimer) clearTimeout(P.recentLogsTimer);
    P.recentLogsTimer = setTimeout(() => {
      P.recentLogsTimer = null;
      const fw = pendingForceWorkers;
      pendingForceWorkers = false;
      refreshRecentLogsLight(fw);
    }, 10000);
  }

  async function refreshRecentLogsLight(forceWorkers) {
    if (!P.mounted || P.currentTab !== 'BOARD' || !P.activeBatch) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const needWorkers = !!forceWorkers || (Date.now() - P.lastWorkersFetchAt >= 60000);
    try {
      const logReq = window.sceFetch(
        `ptl_scan_logs?batch_id=eq.${encodeURIComponent(P.activeBatch.id)}&select=id,slot_no,sku,barcode_type,worker_name,delta,is_undone,created_at&order=id.desc&limit=10`
      );
      if (needWorkers) {
        const [logs, workers] = await Promise.all([
          logReq,
          window.sceFetch(
            `ptl_zone_workers?zone_id=eq.${encodeURIComponent(P.currentZoneId)}&select=worker_id,worker_name,direction,last_seen_at&order=last_seen_at.desc&limit=20`
          ).catch(() => null)
        ]);
        P.recentLogs = logs || [];
        if (workers) {
          P.activeWorkers = filterRecentWorkers(workers);
          P.lastWorkersFetchAt = Date.now();
          renderActiveWorkersDOM();
        }
      } else {
        const logs = await logReq;
        P.recentLogs = logs || [];
      }
      renderRecentLogsDOM();
    } catch (e) {}
  }

  // ================= 현황 탭 렌더링 (일반 모드 / 대형 작업자 모드 공통) =================
  function renderBoardTab() {
    const wrap = document.getElementById('ptl-body-BOARD');
    if (!wrap) return;

    const z = P.zonesMap[P.currentZoneId] || { zone_id: P.currentZoneId, zone_name: P.currentZoneId, pc_scan_enabled: false, auto_print_label: false, game_mode_enabled: false };
    const b = P.activeBatch;
    const isGameMasterOn = !!(P.gameCfg && P.gameCfg.enabled === true);
    const isZoneGameOn = !!z.game_mode_enabled;
    const zoneGameToggleHtml = isGameMasterOn
      ? `<label class="ptl-switch-label ${isZoneGameOn ? 'on' : ''}" title="이 동(${esc(P.currentZoneId)}) PDA 게임모드(콤보·마감점수) 켜기/끄기">
           <input type="checkbox" ${isZoneGameOn ? 'checked' : ''} onchange="window._ptl.toggleZoneGameMode(this.checked)">
           <span>게임모드</span>
         </label>`
      : '';
    const isPcScan = !!z.pc_scan_enabled;
    const hasBatch = !!b;
    const isDone = hasBatch && (b.status === 'DONE' || b.status === 'SHORTAGE_DONE');
    const canDelete = canDeleteBatchRole();

    const batchPct = hasBatch && b.total_qty > 0
      ? Math.min(100, Math.round(((b.scanned_qty + b.shortage_qty) / b.total_qty) * 100))
      : 0;

    syncWorkerModeBodyClass();

    const topControlsHtml = P.workerMode
      ? `
        <div class="ptl-wm-subbar">
          <div class="ptl-wm-sub-left">
            <label for="ptl-lk-input" style="font-size:12px;font-weight:800;color:var(--ms-navy);">Loadkey</label>
            <input type="text" id="ptl-lk-input" class="ptl-wm-lk-input" placeholder="Loadkey 입력/스캔" onkeydown="if(event.key==='Enter') window._ptl.requestLoadQuery()">
            <button id="ptl-btn-load" class="btn btn-primary btn-sm" onclick="window._ptl.requestLoadQuery()">조회</button>
            ${hasBatch ? `
              <div class="ptl-wm-inline-meta">
                <span id="ptl-hdr-lk" style="font-family:Consolas,monospace;">${esc(b.loadkey)} ${renderBatchStatusBadge(b.status)}</span>
                <span id="ptl-hdr-qty" style="color:#0369A1;">${b.scanned_qty.toLocaleString()} / ${b.total_qty.toLocaleString()}개</span>
                <span style="display:inline-flex;align-items:center;gap:5px;">
                  <span class="ptl-wm-mini-pbar"><span id="ptl-hdr-pfill" class="ptl-pfill" style="display:block;width:${batchPct}%"></span></span>
                  <span id="ptl-hdr-pct">${batchPct}%</span>
                </span>
                <span style="color:var(--text-sub);font-size:11.5px;">토트 <strong id="ptl-hdr-totes" style="color:var(--ms-navy);">${b.completed_totes} / ${b.total_totes}</strong></span>
                ${b.shortage_qty > 0 ? `<span style="color:#EA580C;font-size:11.5px;">결품 ${b.shortage_qty}</span>` : ''}
              </div>
              <div id="ptl-active-workers" style="display:inline-flex;gap:4px;flex-wrap:wrap;align-items:center;"></div>
            ` : `
              <span style="font-size:12px;color:var(--text-sub);margin-left:4px;">배정된 Loadkey 없음 — Loadkey를 조회해 시작하세요.</span>
            `}
          </div>
          <div class="ptl-wm-sub-right">
            ${zoneGameToggleHtml}
            <a class="btn btn-primary btn-sm" style="background:#0284C7;text-decoration:none;" href="${esc(getPdaAccessUrl(P.currentZoneId))}" target="_blank" rel="noopener" title="PC에서 작업자 ID로 별도 로그인하여 스캔 (좌/우 4카트 레이아웃 포함)">PDA 스캔 열기</a>
            ${hasBatch ? `
              <button class="btn btn-navy btn-sm" onclick="window._ptl.openPrintModal()">라벨 출력</button>
              <button class="btn btn-outline btn-sm" onclick="window._ptl.openShortageModal()">잔여 미투입</button>
              ${(b.status === 'SHORTAGE_DONE' || b.shortage_qty > 0) ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.confirmShortageRollback('${esc(b.id)}')">결품 롤백</button>` : ''}
              ${canDelete ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.deleteBatch('${esc(b.id)}')">배치 삭제</button>` : ''}
              ${isDone ? '<button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._ptl.clearActiveBatch()">다음 작업</button>' : ''}
            ` : ''}
            <button class="btn btn-outline btn-sm" onclick="window._ptl.reloadBoard()">새로고침</button>
          </div>
        </div>
        <div id="ptl-job-banner" class="ptl-job-banner"></div>
      `
      : `
        <div class="ptl-control-bar">
          <div class="ptl-ctrl-left">
            <label for="ptl-lk-input" style="font-size:12px;font-weight:800;color:var(--ms-navy);">Loadkey</label>
            <input type="text" id="ptl-lk-input" class="ptl-lk-input" placeholder="Loadkey 입력/스캔" onkeydown="if(event.key==='Enter') window._ptl.requestLoadQuery()">
            <button id="ptl-btn-load" class="btn btn-primary" onclick="window._ptl.requestLoadQuery()">조회</button>
            <a class="btn btn-primary" style="background:#0284C7;text-decoration:none;" href="${esc(getPdaAccessUrl(P.currentZoneId))}" target="_blank" rel="noopener" title="PC에서 작업자 ID로 별도 로그인하여 스캔 (좌/우 4카트 레이아웃 포함)">PDA 스캔 열기</a>
            ${zoneGameToggleHtml}
          </div>
          <div class="ptl-ctrl-right">
            ${hasBatch ? `
              <button class="btn btn-navy" onclick="window._ptl.openPrintModal()">라벨 출력</button>
              <button class="btn btn-outline" onclick="window._ptl.openShortageModal()">잔여 미투입 보기</button>
              ${(b.status === 'SHORTAGE_DONE' || b.shortage_qty > 0) ? `<button class="btn btn-danger-outline" onclick="window._ptl.confirmShortageRollback('${esc(b.id)}')">결품 롤백</button>` : ''}
              ${canDelete ? `<button class="btn btn-danger-outline" onclick="window._ptl.deleteBatch('${esc(b.id)}')">배치 삭제</button>` : ''}
              ${isDone ? '<button class="btn btn-primary" style="background:#10B981;" onclick="window._ptl.clearActiveBatch()">다음 작업 준비</button>' : ''}
            ` : ''}
            <button class="btn btn-outline" onclick="window._ptl.reloadBoard()">새로고침</button>
          </div>
        </div>

        <div id="ptl-job-banner" class="ptl-job-banner"></div>

        ${hasBatch ? `
          <div class="ptl-batch-strip">
            <div class="ptl-batch-meta">
              <div class="ptl-metric">
                <span class="k">진행 Loadkey</span>
                <span class="v" id="ptl-hdr-lk">${esc(b.loadkey)} ${renderBatchStatusBadge(b.status)}</span>
              </div>
              <div class="ptl-metric">
                <span class="k">분류 수량</span>
                <span class="v" id="ptl-hdr-qty">${b.scanned_qty.toLocaleString()} / ${b.total_qty.toLocaleString()}개</span>
              </div>
              <div class="ptl-metric">
                <span class="k">완료 토트</span>
                <span class="v" id="ptl-hdr-totes">${b.completed_totes} / ${b.total_totes}</span>
              </div>
              ${b.shortage_qty > 0 ? `
                <div class="ptl-metric">
                  <span class="k">결품 확정</span>
                  <span class="v" style="color:#EA580C;">${b.shortage_qty}개</span>
                </div>
              ` : ''}
              <div class="ptl-progress-wrap">
                <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:800;color:var(--ms-navy);">
                  <span>진행률</span><span id="ptl-hdr-pct">${batchPct}%</span>
                </div>
                <div class="ptl-pbar"><div id="ptl-hdr-pfill" class="ptl-pfill" style="width:${batchPct}%"></div></div>
              </div>
            </div>
            <div id="ptl-active-workers" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;"></div>
          </div>
        ` : `
          <div class="ptl-batch-strip" style="justify-content:center;padding:18px;color:var(--text-sub);">
            현재 <strong>${esc(z.zone_name)}</strong>에 배정된 Loadkey가 없습니다. 상단에서 Loadkey를 조회해 시작하세요.
          </div>
        `}
      `;

    wrap.innerHTML = `
      ${topControlsHtml}



      <div class="ptl-board-card">
        <div class="ptl-board-legend">
          <div class="ptl-legend-items">
            <span class="ptl-lg"><span class="ptl-lg-box" style="background:#FFFFFF;border-color:#94A3B8;"></span>미투입</span>
            <span class="ptl-lg"><span class="ptl-lg-box" style="background:#EFF6FF;border-color:#38BDF8;"></span>진행 중</span>
            <span class="ptl-lg"><span class="ptl-lg-box" style="background:#475569;border-color:#1E293B;"></span>분류 완료</span>
            <span class="ptl-lg"><span class="ptl-lg-box" style="background:#FFEDD5;border-color:#EA580C;"></span>결품 마감</span>
          </div>
          <div class="ptl-legend-items">
            <span class="ptl-lg" style="color:#0369A1;"><span class="ptl-lg-box" style="background:#00A8E8;border-color:#0284C7;"></span>우측 L카트1</span>
            <span class="ptl-lg" style="color:#15803D;"><span class="ptl-lg-box" style="background:#16A34A;border-color:#15803D;"></span>우측 L카트2</span>
            <span class="ptl-lg" style="color:#854D0E;"><span class="ptl-lg-box" style="background:#FACC15;border-color:#CA8A04;"></span>좌측 L카트3</span>
            <span class="ptl-lg" style="color:#6D28D9;"><span class="ptl-lg-box" style="background:#7C3AED;border-color:#6D28D9;"></span>좌측 L카트4</span>
            <span style="color:var(--text-muted);">※ 색상 테두리: 작업자별 최근 스캔 위치 · 토트 클릭: 검수/취소</span>
          </div>
        </div>
        ${renderFourCartGridHtml()}
        ${renderOverflowSlotsHtml()}
      </div>

      ${hasBatch ? `
        <div class="ptl-logs-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:11.5px;color:var(--ms-navy);">최근 작업 로그 (최근 10건)</strong>
            <button class="btn btn-danger-outline btn-sm" onclick="window._ptl.undoMyLastScan()">직전 스캔 취소 (-1)</button>
          </div>
          <div id="ptl-recent-logs" class="ptl-log-list"></div>
        </div>
      ` : ''}
    `;

    renderActiveWorkersDOM();
    if (hasBatch) {
      renderRecentLogsDOM();
      if (isPcScan && b.status === 'ACTIVE') {
        setTimeout(() => {
          const inp = document.getElementById('ptl-pc-scan-input');
          if (inp && !document.querySelector('.modal-backdrop.open')) inp.focus();
        }, 60);
      }
    }
  }

  function renderBatchStatusBadge(status) {
    if (status === 'ACTIVE') return '<span class="badge badge-manager">진행 중</span>';
    if (status === 'DONE') return '<span class="badge" style="background:#475569;color:#FFFFFF;">분류 완료</span>';
    if (status === 'SHORTAGE_DONE') return '<span class="badge" style="background:#FFEDD5;color:#9A3412;">결품 마감</span>';
    return '<span class="badge badge-worker">' + esc(status) + '</span>';
  }

  function renderPcScanPanelHtml() {
    const r = P.lastPcResult;
    let resultHtml = '<div style="color:var(--text-muted);font-size:13px;font-weight:600;">상품 바코드(IT69 또는 53자리 Pricetag)를 스캔하면 투입할 토트 번호가 표시됩니다.</div>';

    if (r && r.ok) {
      const loc = window.PTL_CORE.getSlotLocationInfo(r.slot_no);
      const th = loc.theme;
      resultHtml = `
        <div class="ptl-scan-slot-box" style="background:${th.bg};border-color:${th.border};color:${th.text};">${r.slot_no}</div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <span style="padding:3px 9px;border-radius:4px;font-size:12.5px;font-weight:900;background:${th.pillBg};color:${th.pillText};">${esc(loc.shortLabel)}</span>
            <strong style="font-size:13.5px;color:var(--ms-navy);font-family:Consolas,monospace;">SKU: ${esc(r.sku)}</strong>
            <span style="font-size:12px;color:var(--text-sub);">LOT: ${esc(r.lot)}</span>
          </div>
          <div style="font-size:13px;font-weight:700;color:var(--text-main);">
            이 토트: <strong style="color:#0369A1;">${r.tote_scanned} / ${r.tote_total}</strong> (잔여 ${r.tote_remaining}개)
            <span style="margin:0 8px;color:#CBD5E1;">|</span>
            동일 LOT 전체 잔여: <strong style="color:#D97706;">${r.lot_remaining}개</strong>
          </div>
        </div>
        <button class="btn btn-danger-outline btn-sm" onclick="window._ptl.undoMyLastScan()">직전 취소</button>
      `;
    } else if (r && !r.ok) {
      resultHtml = `
        <div class="ptl-scan-slot-box" style="background:#FEE2E2;border-color:#EF4444;color:#B91C1C;font-size:22px;">오류</div>
        <div style="flex:1;">
          <div style="font-size:14px;font-weight:800;color:#B91C1C;margin-bottom:3px;">${esc(r.message || '스캔 오류')}</div>
          <div style="font-size:11.5px;color:#7F1D1D;">코드: ${esc(r.code || '-')}</div>
        </div>
      `;
    }

    return `
      <div class="ptl-scan-panel">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:12.5px;color:var(--ms-navy);">PC 스캔 입력</strong>
            <select id="ptl-pc-dir" style="height:26px;padding:0 8px;border:1px solid var(--border);border-radius:4px;font-size:11.5px;font-weight:700;" onchange="window._ptl.setPcDirection(this.value)">
              <option value="ASC" ${P.pcDirection === 'ASC' ? 'selected' : ''}>정방향 (1→120)</option>
              <option value="DESC" ${P.pcDirection === 'DESC' ? 'selected' : ''}>역방향 (120→1)</option>
            </select>
          </div>
          <input type="text" id="ptl-pc-scan-input" class="ptl-scan-input" placeholder="바코드 스캔 후 Enter" autocomplete="off" onkeydown="if(event.key==='Enter'){event.preventDefault();window._ptl.submitPcScan();}">
        </div>
        <div id="ptl-pc-scan-result" class="ptl-scan-result ${r && !r.ok ? 'err' : ''}">${resultHtml}</div>
      </div>
    `;
  }

  /**
   * PC 워크스테이션 SVG 아이콘 (전광판 중앙 상단 배치용)
   */
  function renderPcStationSvgHtml(zoneId) {
    return `
      <div class="ptl-pc-station" title="작업대 PC (${esc(zoneId)})">
        <svg width="64" height="44" viewBox="0 0 64 44" fill="none" xmlns="http://www.w3.org/2000/svg">
          <!-- Monitor outer bezel -->
          <rect x="6" y="2" width="52" height="30" rx="3.5" fill="#00243D" stroke="#0F172A" stroke-width="1.5"/>
          <!-- Screen -->
          <rect x="9.5" y="5.5" width="45" height="22.5" rx="1.5" fill="#E0F2FE"/>
          <!-- Mini PTL layout inside screen -->
          <rect x="12" y="8" width="15" height="7" rx="1" fill="#FACC15"/>
          <rect x="12" y="17" width="15" height="8" rx="1" fill="#7C3AED"/>
          <rect x="37" y="8" width="15" height="7" rx="1" fill="#00A8E8"/>
          <rect x="37" y="17" width="15" height="8" rx="1" fill="#16A34A"/>
          <rect x="29.5" y="8" width="5" height="17" rx="1" fill="#94A3B8" opacity="0.5"/>
          <!-- Power LED -->
          <circle cx="53.5" cy="29.8" r="1.1" fill="#22C55E"/>
          <!-- Monitor neck & base -->
          <rect x="28" y="32" width="8" height="4.5" fill="#334155"/>
          <rect x="21" y="36" width="22" height="2.6" rx="1.3" fill="#1E293B"/>
          <!-- Keyboard -->
          <rect x="14" y="40" width="36" height="3.2" rx="1.2" fill="#475569"/>
          <line x1="17" y1="41.6" x2="47" y2="41.6" stroke="#CBD5E1" stroke-width="1" stroke-dasharray="2.5 1.5"/>
        </svg>
        <span class="ptl-pc-zone-tag">PC · ${esc(zoneId)}</span>
      </div>
    `;
  }

  /**
   * 중앙 작업 통로 내 개별 작업자 아이콘 SVG
   */
  function renderWorkerAisleSvgHtml(shirtColor, headColor, opacityVal) {
    const sc = shirtColor || '#00243D';
    const hc = headColor || '#3196C4';
    const op = opacityVal != null ? opacityVal : 1;
    return `
      <svg width="28" height="36" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg" opacity="${op}">
        <circle cx="17" cy="9" r="5.5" fill="${hc}"/>
        <path d="M7 24C7 19.5 10.6 16.5 17 16.5C23.4 16.5 27 19.5 27 24V29H23V41H18.5V31H15.5V41H11V29H7V24Z" fill="${sc}"/>
      </svg>
    `;
  }

  /**
   * 투입 인원 수에 맞춰 중앙 작업 통로 사람 아이콘 생성 (1명→1사람, 2명→2사람, 3명→3사람...)
   */
  function renderAisleWorkersHtml() {
    if (!P.activeWorkers || !P.activeWorkers.length) {
      return `
        <div class="ptl-aisle-person" title="작업자 대기 중">
          ${renderWorkerAisleSvgHtml('#94A3B8', '#CBD5E1', 0.55)}
          <span class="ptl-aisle-person-name" style="color:#64748B;">대기</span>
        </div>
      `;
    }
    return P.activeWorkers.map((w) => {
      const col = window.PTL_CORE.getWorkerColor(w.worker_name);
      const dirTxt = w.direction === 'DESC' ? '역' : '정';
      const shortName = String(w.worker_name || '').slice(0, 4);
      return `
        <div class="ptl-aisle-person" title="${esc(w.worker_name)} (${dirTxt}방향)">
          ${renderWorkerAisleSvgHtml(col, '#00243D', 1)}
          <span class="ptl-aisle-person-name" style="border-color:${col};">${esc(shortName)}(${dirTxt})</span>
        </div>
      `;
    }).join('');
  }

  /**
   * L자형 카트 1대 렌더링 (좌측: ┘ 형태 / 우측: └ 형태, 5행×6열 세로형 토트)
   */
  function renderSingleLCartHtml(opts) {
    const th = window.PTL_CORE.CART_THEMES[opts.dockPos];
    const frameColor = th.frame || th.bgStrong;
    const barTextColor = opts.dockPos === 3 ? '#713F12' : '#FFFFFF';
    const sideCls = opts.side === 'LEFT' ? 'left-cart' : 'right-cart';

    let cellsHtml = '';
    let mappedCount = 0;
    const rowCounts = [0, 0, 0, 0, 0];
    let maxRowOffset = -1;
    for (let r = opts.rowStart; r < opts.rowStart + 5; r++) {
      const rowOff = r - opts.rowStart;
      opts.tiers.forEach((tier) => {
        const slotNo = opts.baseSlot + (6 - tier) * 10 + r;
        if (P.totesMap.has(slotNo)) {
          mappedCount++;
          rowCounts[rowOff]++;
          if (rowOff > maxRowOffset) maxRowOffset = rowOff;
        }
        cellsHtml += renderSingleSlotCellHtml(slotNo);
      });
    }

    const hasBatch = !!P.activeBatch;
    const isUnused = hasBatch && mappedCount === 0;
    const unusedCls = isUnused ? ' unused-cart' : '';
    const isDollyCart = hasBatch && opts.dockPos >= 2 && mappedCount >= 1 && mappedCount <= 12
      && maxRowOffset <= 1
      && (rowCounts[1] === 0 || rowCounts[0] === 6);
    const dollyCnt = isDollyCart ? Math.ceil(mappedCount / 6) : 0;
    const hbarText = hasBatch
      ? (isUnused
          ? `${th.cartLabel} (미사용)`
          : (isDollyCart
              ? `${th.cartLabel} · 돌리 ${dollyCnt}대 (${mappedCount}토트)`
              : `${th.cartLabel} · ${mappedCount}토트`))
      : `${th.cartLabel} (${opts.slotRangeText})`;

    const labelHtml = `
      <div class="ptl-lcart-side-lbl" style="background:${th.bg};color:${th.text};">
        <span>${esc(th.cartLabel)}</span>
      </div>
    `;
    const totesHtml = `<div class="ptl-lcart-totes">${cellsHtml}</div>`;
    const vbarHtml = `<div class="ptl-lcart-vbar"></div>`;

    const upperInner = opts.side === 'LEFT'
      ? (labelHtml + totesHtml + vbarHtml)
      : (vbarHtml + totesHtml + labelHtml);

    return `
      <div class="ptl-lcart ${sideCls} c${opts.dockPos}${unusedCls}" style="--cart-frame:${frameColor};--cart-bar-text:${barTextColor};">
        <div class="ptl-lcart-upper">${upperInner}</div>
        <div class="ptl-lcart-hbar">${esc(hbarText)}</div>
      </div>
    `;
  }

  /**
   * PC 중앙 작업 통로 + 좌/우 대칭 L자형 카트 4대 레이아웃
   * 좌측(61~120): L카트3(노랑 ┘, 61~115) / L카트4(보라 ┘, 66~120)
   * 중앙: PC 워크스테이션 아이콘 + 작업 공간 통로
   * 우측(1~60):  L카트1(파랑 └, 1~55)   / L카트2(초록 └, 6~60)
   */
  function renderFourCartGridHtml() {
    const leftTiers = [6, 5, 4, 3, 2, 1];
    const rightTiers = [1, 2, 3, 4, 5, 6];

    const leftHeaderHtml = `
      <div class="ptl-wing-hd left-hd">
        <div class="ptl-side-hd" style="background:#FEF9C3;color:#854D0E;border-color:#FDE047;">좌측</div>
        <div class="ptl-tier-row">
          ${leftTiers.map((t) => `<div class="ptl-tier-hd">${t}단</div>`).join('')}
        </div>
        <div></div>
      </div>
    `;

    const rightHeaderHtml = `
      <div class="ptl-wing-hd right-hd">
        <div></div>
        <div class="ptl-tier-row">
          ${rightTiers.map((t) => `<div class="ptl-tier-hd">${t}단</div>`).join('')}
        </div>
        <div class="ptl-side-hd" style="background:#E0F2FE;color:#0369A1;border-color:#7DD3FC;">우측</div>
      </div>
    `;

    const cart3Html = renderSingleLCartHtml({
      dockPos: 3, side: 'LEFT', tiers: leftTiers, baseSlot: 61, rowStart: 0,
      subLabel: '좌·상', slotRangeText: '61~65 ··· 111~115'
    });
    const cart4Html = renderSingleLCartHtml({
      dockPos: 4, side: 'LEFT', tiers: leftTiers, baseSlot: 61, rowStart: 5,
      subLabel: '좌·하', slotRangeText: '66~70 ··· 116~120'
    });
    const cart1Html = renderSingleLCartHtml({
      dockPos: 1, side: 'RIGHT', tiers: rightTiers, baseSlot: 1, rowStart: 0,
      subLabel: '우·상', slotRangeText: '1~5 ··· 51~55'
    });
    const cart2Html = renderSingleLCartHtml({
      dockPos: 2, side: 'RIGHT', tiers: rightTiers, baseSlot: 1, rowStart: 5,
      subLabel: '우·하', slotRangeText: '6~10 ··· 56~60'
    });

    return `
      <div class="ptl-floor-wrap">
        <div class="ptl-wing left">
          ${leftHeaderHtml}
          ${cart3Html}
          ${cart4Html}
        </div>

        <div class="ptl-center-col">
          ${renderPcStationSvgHtml(P.currentZoneId)}
          <div class="ptl-work-aisle">
            <div class="ptl-aisle-top">
              <span class="ptl-aisle-front">▲ PC 정면</span>
              <a class="ptl-pda-qr-card" href="${esc(getPdaAccessUrl(P.currentZoneId))}" target="_blank" rel="noopener" title="PDA 접속: ${esc(getPdaAccessUrl(P.currentZoneId))}">
                ${renderQrSvgHtml(getPdaAccessUrl(P.currentZoneId))}
                <span class="ptl-pda-qr-lbl">PDA링크</span>
              </a>
            </div>
            <div class="ptl-aisle-mid">
              <div id="ptl-aisle-workers" class="ptl-aisle-workers">${renderAisleWorkersHtml()}</div>
              <div class="ptl-aisle-arrows">◀ 좌측 | 우측 ▶</div>
              <div class="ptl-aisle-label" id="ptl-aisle-count-lbl">작업자 ${P.activeWorkers.length}명</div>
            </div>
            <div style="font-size:10px;color:#94A3B8;font-weight:700;">L카트 도킹 구역</div>
          </div>
        </div>

        <div class="ptl-wing right">
          ${rightHeaderHtml}
          ${cart1Html}
          ${cart2Html}
        </div>
      </div>
    `;
  }

  function renderSlotInnerHtml(slotNo, tote) {
    if (!tote) {
      // Loadkey 조회된 상태에서는 미매핑 슬롯 번호를 숨겨 작업자 시인성 확보
      if (P.activeBatch) return '';
      return `
        <span class="ptl-slot-num">${slotNo}</span>
        <span class="ptl-slot-qty" style="color:#CBD5E1;">-</span>
        <div class="ptl-cell-bar" style="opacity:0.35;"><div class="ptl-cell-bar-fill" style="width:0%"></div></div>
        <div class="ptl-cell-worker"></div>
      `;
    }
    const pct = tote.total_qty > 0 ? Math.min(100, Math.round(((tote.scanned_qty + tote.shortage_qty) / tote.total_qty) * 100)) : 0;
    const qtyTxt = tote.is_done
      ? (tote.shortage_qty > 0 ? `결품${tote.shortage_qty}` : `${tote.scanned_qty}/${tote.total_qty} ✓`)
      : `${tote.scanned_qty}/${tote.total_qty}`;
    const workerTxt = tote.last_worker_name ? esc(tote.last_worker_name) : '';

    return `
      <span class="ptl-slot-num">${slotNo}</span>
      <span class="ptl-slot-qty">${qtyTxt}</span>
      <div class="ptl-cell-bar"><div class="ptl-cell-bar-fill" style="width:${pct}%"></div></div>
      <div class="ptl-cell-worker">${workerTxt}</div>
    `;
  }

  function rebuildLastScannedFromLogs() {
    P.lastScannedByWorker.clear();
    const seen = new Set();
    for (let i = 0; i < P.recentLogs.length; i++) {
      const l = P.recentLogs[i];
      if (!l || l.delta !== 1 || l.is_undone) continue;
      const wName = String(l.worker_name || 'PC');
      if (!seen.has(wName)) {
        seen.add(wName);
        P.lastScannedByWorker.set(wName, Number(l.slot_no));
      }
    }
  }

  function getSlotLastHighlightColor(slotNo) {
    const n = Number(slotNo);
    let matchedWorker = null;
    for (const [wName, sNo] of P.lastScannedByWorker.entries()) {
      if (Number(sNo) === n) matchedWorker = wName;
    }
    return matchedWorker ? window.PTL_CORE.getWorkerColor(matchedWorker) : '';
  }

  function applySlotHighlightDOM(slotNo, triggerPop) {
    const el = document.getElementById('ptl-slot-' + slotNo);
    if (!el) return;
    const color = getSlotLastHighlightColor(slotNo);
    if (color) {
      el.style.setProperty('--last-color', color);
      el.classList.add('last-scanned');
      if (triggerPop) {
        el.classList.remove('pulse-pop');
        void el.offsetWidth;
        el.classList.add('pulse-pop');
        if (P.pulseTimers[slotNo]) clearTimeout(P.pulseTimers[slotNo]);
        P.pulseTimers[slotNo] = setTimeout(() => {
          el.classList.remove('pulse-pop');
        }, 350);
      }
    } else {
      el.classList.remove('last-scanned', 'pulse-pop');
      el.style.removeProperty('--last-color');
    }
  }

  function renderSingleSlotCellHtml(slotNo) {
    const tote = P.totesMap.get(slotNo) || null;
    const loc = window.PTL_CORE.getSlotLocationInfo(slotNo);

    if (!tote) {
      const unmappedCls = P.activeBatch ? ' unmapped' : '';
      return `<div id="ptl-slot-${slotNo}" class="ptl-cell empty${unmappedCls} c${loc.dockPos}">${renderSlotInnerHtml(slotNo, null)}</div>`;
    }

    const cls = getCellStatusClass(tote);
    const lastColor = getSlotLastHighlightColor(slotNo);
    const lastCls = lastColor ? ' last-scanned' : '';
    const lastStyle = lastColor ? ` style="--last-color:${lastColor};"` : '';
    return `<div id="ptl-slot-${slotNo}" class="ptl-cell ${cls} c${loc.dockPos}${lastCls}"${lastStyle} onclick="window._ptl.openToteInspect(${slotNo})" title="${slotNo}번 (${esc(tote.orderkey)}) — 클릭하여 검수">${renderSlotInnerHtml(slotNo, tote)}</div>`;
  }

  function getCellStatusClass(tote) {
    if (tote.shortage_qty > 0 && tote.is_done) return 'shortage';
    if (tote.is_done) return 'done';
    if (tote.scanned_qty > 0) return 'in-prog';
    return '';
  }

  function renderOverflowSlotsHtml() {
    const overflowSlots = Array.from(P.totesMap.keys()).filter((n) => n > 120).sort((a, b) => a - b);
    if (!overflowSlots.length) return '';

    return `
      <div class="ptl-overflow-box">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
          <strong style="color:#9A3412;font-size:12.5px;">추가 슬롯 (121~${overflowSlots[overflowSlots.length - 1]}번 · 보조 토트 ${overflowSlots.length}개 필요)</strong>
          <span style="font-size:11.5px;color:#C2410C;">기본 L카트 4대(120토트) 초과 물량입니다.</span>
        </div>
        <div class="ptl-overflow-grid" style="grid-template-columns:repeat(auto-fill, 56px);">
          ${overflowSlots.map((n) => renderSingleSlotCellHtml(n)).join('')}
        </div>
      </div>
    `;
  }

  // 단건 토트 DOM 갱신 + 작업자별 최근 스캔 자리 테두리 지속 유지
  function patchSingleCellDOM(tote, withPulse) {
    const slotNo = Number(tote.slot_no);
    const el = document.getElementById('ptl-slot-' + slotNo);
    if (!el) return;

    const loc = window.PTL_CORE.getSlotLocationInfo(slotNo);
    const cls = getCellStatusClass(tote);

    el.className = `ptl-cell ${cls} c${loc.dockPos}`;
    el.innerHTML = renderSlotInnerHtml(slotNo, tote);

    if (withPulse) {
      const wName = String(tote.last_worker_name || 'PC');
      const prevSlot = P.lastScannedByWorker.get(wName);
      P.lastScannedByWorker.set(wName, slotNo);
      if (prevSlot && prevSlot !== slotNo) {
        applySlotHighlightDOM(prevSlot, false);
      }
      applySlotHighlightDOM(slotNo, true);
    } else {
      applySlotHighlightDOM(slotNo, false);
    }
  }

  function updateBatchHeaderDOM() {
    const b = P.activeBatch;
    if (!b) return;
    const pct = b.total_qty > 0 ? Math.min(100, Math.round(((b.scanned_qty + b.shortage_qty) / b.total_qty) * 100)) : 0;
    const elLk = document.getElementById('ptl-hdr-lk');
    const elQty = document.getElementById('ptl-hdr-qty');
    const elTotes = document.getElementById('ptl-hdr-totes');
    const elPct = document.getElementById('ptl-hdr-pct');
    const elFill = document.getElementById('ptl-hdr-pfill');

    if (elLk) elLk.innerHTML = `${esc(b.loadkey)} ${renderBatchStatusBadge(b.status)}`;
    if (elQty) elQty.textContent = `${b.scanned_qty.toLocaleString()} / ${b.total_qty.toLocaleString()}개`;
    if (elTotes) elTotes.textContent = `${b.completed_totes} / ${b.total_totes}`;
    if (elPct) elPct.textContent = `${pct}%`;
    if (elFill) elFill.style.width = `${pct}%`;
  }

  function renderActiveWorkersDOM() {
    const el = document.getElementById('ptl-active-workers');
    if (el) {
      if (!P.activeWorkers.length) {
        el.innerHTML = '<span style="font-size:11.5px;color:var(--text-muted);">투입 작업자 대기 중</span>';
      } else {
        el.innerHTML = P.activeWorkers.map((w) => {
          const col = window.PTL_CORE.getWorkerColor(w.worker_name);
          const dirTxt = w.direction === 'DESC' ? '역' : '정';
          return `<span class="ptl-worker-chip"><span class="ptl-worker-dot" style="background:${col};"></span>${esc(w.worker_name)} (${dirTxt})</span>`;
        }).join('');
      }
    }
    const aisleEl = document.getElementById('ptl-aisle-workers');
    if (aisleEl) aisleEl.innerHTML = renderAisleWorkersHtml();
    const cntEl = document.getElementById('ptl-aisle-count-lbl');
    if (cntEl) cntEl.textContent = P.activeWorkers.length > 0 ? `투입 인원 ${P.activeWorkers.length}명` : '작업자 이동 통로';
  }

  function renderRecentLogsDOM() {
    const el = document.getElementById('ptl-recent-logs');
    if (!el) return;
    if (!P.recentLogs.length) {
      el.innerHTML = '<div style="padding:8px;font-size:11px;color:var(--text-muted);text-align:center;">아직 스캔 이력이 없습니다.</div>';
      return;
    }
    const headerRow = `<div class="ptl-log-row hd">
      <span>시각</span><span>토트</span><span>SKU</span><span>유형</span><span>작업자</span><span style="text-align:right;">구분</span>
    </div>`;
    const rowsHtml = P.recentLogs.slice(0, 10).map((l) => {
      const isUndo = l.delta < 0 || l.is_undone;
      const wColor = window.PTL_CORE.getWorkerColor(l.worker_name);
      const badge = l.delta < 0
        ? '<span style="color:#DC2626;font-weight:800;">취소</span>'
        : (l.is_undone ? '<span style="color:#991B1B;">취소됨</span>' : '<span style="color:#0369A1;font-weight:800;">+1</span>');
      return `<div class="ptl-log-row ${isUndo ? 'undo' : ''}">
        <span style="color:var(--text-muted);font-variant-numeric:tabular-nums;">${formatHMS(l.created_at)}</span>
        <strong style="color:var(--ms-navy);">${l.slot_no}번</strong>
        <span style="font-family:Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(l.sku)}</span>
        <span style="color:var(--text-sub);">${esc(l.barcode_type || '-')}</span>
        <span style="display:inline-flex;align-items:center;gap:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><span class="ptl-worker-dot" style="background:${wColor};flex-shrink:0;"></span>${esc(l.worker_name)}</span>
        <span style="text-align:right;">${badge}</span>
      </div>`;
    }).join('');
    el.innerHTML = headerRow + rowsHtml;
  }

  // ================= Loadkey 조회 (bridge_jobs: PTL_LOAD_QUERY) =================
  function setJobBanner(mode, html) {
    const el = document.getElementById('ptl-job-banner');
    if (!el) return;
    if (!mode) { el.className = 'ptl-job-banner'; el.innerHTML = ''; return; }
    el.className = 'ptl-job-banner ' + mode;
    el.innerHTML = html;
  }

  async function requestLoadQuery() {
    const inp = document.getElementById('ptl-lk-input');
    const lk = (inp ? inp.value : '').trim();
    if (!lk) { toast('조회할 Loadkey를 입력해 주세요.', 'err'); return; }

    await checkBridgeStatus();
    if (!P.bridgeOnline) {
      if (!confirm('현재 비동기화 상태입니다. 그래도 Loadkey 조회를 요청하시겠습니까?')) return;
    }

    // 중복 진행 Loadkey 확인
    let overwrite = false;
    try {
      const existing = await window.sceFetch(
        `ptl_batches?storerkey=eq.${encodeURIComponent(P.storerkey)}&loadkey=eq.${encodeURIComponent(lk)}&status=eq.ACTIVE&select=id,zone_id,loadkey`
      );
      if (existing && existing.length > 0) {
        const zonesStr = existing.map((x) => x.zone_id).join(', ');
        const ok = confirm(`Loadkey [${lk}]는 이미 [${zonesStr}]에서 진행 중입니다.\n기존 진행 건을 취소하고 [${P.currentZoneId}]에 새로 불러오시겠습니까?`);
        if (!ok) return;
        overwrite = true;
      } else if (P.activeBatch && P.activeBatch.status === 'ACTIVE') {
        const ok = confirm(`현재 [${P.currentZoneId}]에 진행 중인 Loadkey [${P.activeBatch.loadkey}]가 있습니다.\n새 Loadkey [${lk}]로 교체하시겠습니까?`);
        if (!ok) return;
      }
    } catch (e) {
      toast('중복 확인 오류: ' + e.message, 'err');
      return;
    }

    const btn = document.getElementById('ptl-btn-load');
    if (btn) btn.disabled = true;

    try {
      // 조회 직전 최신 토트 배치 설정을 다시 읽어 payload에 직접 실어 보냄 (삭제 후 재조회 시 새 설정 100% 반영)
      await loadPtlConfigs().catch(() => {});
      const u = getUser();
      const created = await window.sceFetch('bridge_jobs', {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({
          storerkey: P.storerkey,
          job_type: 'PTL_LOAD_QUERY',
          payload: {
            zone_id: P.currentZoneId,
            storerkey: P.storerkey,
            loadkey: lk,
            overwrite,
            alloc_cfg: Object.assign({}, DEFAULT_ALLOC_CFG, P.allocCfg || {}),
            requested_by: u.login_id || ''
          },
          status: 'PENDING',
          requested_by: u.login_id || ''
        })
      });
      const job = Array.isArray(created) ? created[0] : created;
      setJobBanner('running', `<span>Loadkey <strong>${esc(lk)}</strong> 조회 중...</span>`);

      if (P.activeJobTimer) clearInterval(P.activeJobTimer);
      const startedAt = Date.now();

      P.activeJobTimer = setInterval(async () => {
        try {
          const rows = await window.sceFetch(`bridge_jobs?id=eq.${job.id}&limit=1`);
          if (!rows || !rows.length) return;
          const j = rows[0];
          const sec = Math.round((Date.now() - startedAt) / 1000);

          if (j.status === 'PENDING' || j.status === 'RUNNING') {
            setJobBanner('running', `<span>Loadkey <strong>${esc(lk)}</strong> 조회 중... (${sec}초)</span>`);
          } else if (j.status === 'DONE') {
            clearInterval(P.activeJobTimer);
            P.activeJobTimer = null;
            if (btn) btn.disabled = false;
            if (inp) inp.value = '';
            const r = j.result || {};
            const allocTag = r.alloc_summary ? ` · <span style="color:#0369A1;">[${esc(r.alloc_summary)}]</span>` : '';
            setJobBanner('done', `<span>Loadkey <strong>${esc(lk)}</strong> 조회 완료 · <strong>${r.total_totes || 0}토트 / ${(r.total_qty || 0).toLocaleString()}개</strong>${allocTag}</span><button class="btn btn-outline btn-sm" onclick="document.getElementById('ptl-job-banner').className='ptl-job-banner'">닫기</button>`);
            toast(`Loadkey ${lk} 조회 완료 (${r.total_totes || 0}토트 / ${r.total_qty || 0}개)`);

            P.lastPcResult = null;
            await loadZoneBoardData(true);

            // 120토트 초과 사전 경보
            if ((r.overflow_count || 0) > 0) {
              alert(`[초과 물량 안내]\nLoadkey [${lk}] 주문이 총 ${r.total_totes}건입니다.\n기본 120토트를 초과하여 보조 토트 ${r.overflow_count}개(121~${r.total_totes}번)가 필요합니다.`);
            }

            // 설정에서 자동 라벨 출력이 켜져 있을 때만 즉시 출력
            const zCfg = P.zonesMap[P.currentZoneId];
            if (zCfg && zCfg.auto_print_label && P.activeBatch) {
              executeLabelPrint(P.activeBatch, Array.from(P.totesMap.values()), P.labelCfg.include_header);
            }
          } else if (j.status === 'ERROR') {
            clearInterval(P.activeJobTimer);
            P.activeJobTimer = null;
            if (btn) btn.disabled = false;
            const reason = cleanErrorReason(j.error_message);
            setJobBanner('error', `<span>조회 실패 (사유 : ${esc(reason)})</span><button class="btn btn-outline btn-sm" onclick="document.getElementById('ptl-job-banner').className='ptl-job-banner'">닫기</button>`);
            toast(`조회 실패 (사유 : ${reason})`, 'err');
          }
        } catch (pollErr) {}
      }, 1100);
    } catch (err) {
      if (btn) btn.disabled = false;
      toast(`조회 실패 (사유 : ${cleanErrorReason(err.message)})`, 'err');
    }
  }

  // ================= PC 스캔 모드 & 전역 바코드 캡처 =================
  async function togglePcScan(enabled) {
    try {
      await window.sceFetch(`ptl_zones?zone_id=eq.${encodeURIComponent(P.currentZoneId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ pc_scan_enabled: !!enabled, updated_at: new Date().toISOString() })
      });
      if (P.zonesMap[P.currentZoneId]) P.zonesMap[P.currentZoneId].pc_scan_enabled = !!enabled;
      renderBoardTab();
      toast(enabled ? 'PC 스캔 입력이 활성화되었습니다.' : '현황 전용 모드로 전환되었습니다.');
    } catch (err) {
      toast('모드 전환 실패: ' + err.message, 'err');
    }
  }

  async function toggleZoneGameMode(enabled) {
    try {
      await window.sceFetch(`ptl_zones?zone_id=eq.${encodeURIComponent(P.currentZoneId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ game_mode_enabled: !!enabled, updated_at: new Date().toISOString() })
      });
      if (P.zonesMap[P.currentZoneId]) P.zonesMap[P.currentZoneId].game_mode_enabled = !!enabled;
      renderBoardTab();
      toast(enabled ? `[${P.currentZoneId}] 게임모드 ON` : `[${P.currentZoneId}] 게임모드 OFF`);
    } catch (err) {
      toast('게임모드 변경 실패: ' + err.message, 'err');
      renderBoardTab();
    }
  }

  function onGlobalBarcodeKeydown(e) {
    if (!P.mounted) return;
    if (e.key === 'Escape' && P.workerMode && !P.fixedZoneId && !document.querySelector('.modal-backdrop.open') && !document.fullscreenElement) {
      setWorkerMode(false);
      return;
    }
    if (P.currentTab !== 'BOARD') return;
    const z = P.zonesMap[P.currentZoneId];
    if (!z || !z.pc_scan_enabled || !P.activeBatch || P.activeBatch.status !== 'ACTIVE') return;
    if (document.querySelector('.modal-backdrop.open')) return;

    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const inp = document.getElementById('ptl-pc-scan-input');
    if (inp && e.key && e.key.length === 1) {
      inp.focus();
    }
  }

  async function submitPcScan() {
    if (P.pcScanning || !P.activeBatch) return;
    const inp = document.getElementById('ptl-pc-scan-input');
    if (!inp) return;
    const raw = inp.value.trim();
    inp.value = '';
    if (!raw) return;

    const parsed = window.PTL_CORE.parsePtlBarcode(raw, P.countryOverrides);
    if (!parsed.ok) {
      playBeep(false);
      P.lastPcResult = { ok: false, code: parsed.code, message: parsed.message };
      updatePcScanResultDOM();
      inp.focus();
      return;
    }

    P.pcScanning = true;
    try {
      const u = getUser();
      const res = await window.sceFetch('rpc/ptl_scan_item', {
        method: 'POST',
        body: JSON.stringify({
          p_batch_id: P.activeBatch.id,
          p_barcode_type: parsed.barcodeType,
          p_raw_barcode: parsed.rawBarcode,
          p_it69: parsed.it69,
          p_mfg_sku: parsed.manufacturersku,
          p_season: parsed.season,
          p_lottable12: parsed.lottable12,
          p_lottable06: parsed.lottable06,
          p_direction: P.pcDirection,
          p_worker_id: u.login_id || P.currentZoneId,
          p_worker_name: u.display_name || u.login_id || P.currentZoneId
        })
      });

      P.lastPcResult = res;
      if (res && res.ok) {
        playBeep(true);
        // 로컬 즉시 반영 (Realtime 수신 전이라도 무지연 표시)
        const prevTote = P.totesMap.get(Number(res.slot_no));
        if (prevTote) {
          prevTote.scanned_qty = res.tote_scanned;
          prevTote.is_done = !!res.tote_done;
          prevTote.last_worker_name = u.display_name || u.login_id || P.currentZoneId;
          patchSingleCellDOM(prevTote, true);
        }
        P.activeBatch.scanned_qty = res.batch_scanned;
        if (res.batch_done) {
          P.activeBatch.status = 'DONE';
          if (P.lastKnownBatchStatus === 'ACTIVE') {
            P.lastKnownBatchStatus = 'DONE';
            announceBatchComplete(P.activeBatch.zone_id, P.activeBatch.loadkey);
          }
        }
        updateBatchHeaderDOM();
        scheduleRecentLogsLight(false);
      } else {
        playBeep(false);
      }
      updatePcScanResultDOM();
    } catch (err) {
      playBeep(false);
      P.lastPcResult = { ok: false, code: 'RPC_ERROR', message: err.message };
      updatePcScanResultDOM();
    } finally {
      P.pcScanning = false;
      inp.focus();
    }
  }

  function updatePcScanResultDOM() {
    const box = document.getElementById('ptl-pc-scan-result');
    if (!box) return;
    const r = P.lastPcResult;
    box.className = 'ptl-scan-result' + (r && !r.ok ? ' err' : '');
    if (r && r.ok) {
      const loc = window.PTL_CORE.getSlotLocationInfo(r.slot_no);
      const th = loc.theme;
      box.innerHTML = `
        <div class="ptl-scan-slot-box" style="background:${th.bg};border-color:${th.border};color:${th.text};">${r.slot_no}</div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
            <span style="padding:3px 9px;border-radius:4px;font-size:12.5px;font-weight:900;background:${th.pillBg};color:${th.pillText};">${esc(loc.shortLabel)}</span>
            <strong style="font-size:13.5px;color:var(--ms-navy);font-family:Consolas,monospace;">SKU: ${esc(r.sku)}</strong>
            <span style="font-size:12px;color:var(--text-sub);">LOT: ${esc(r.lot)}</span>
          </div>
          <div style="font-size:13px;font-weight:700;color:var(--text-main);">
            이 토트: <strong style="color:#0369A1;">${r.tote_scanned} / ${r.tote_total}</strong> (잔여 ${r.tote_remaining}개)
            <span style="margin:0 8px;color:#CBD5E1;">|</span>
            동일 LOT 전체 잔여: <strong style="color:#D97706;">${r.lot_remaining}개</strong>
          </div>
        </div>
        <button class="btn btn-danger-outline btn-sm" onclick="window._ptl.undoMyLastScan()">직전 취소</button>
      `;
    } else if (r && !r.ok) {
      box.innerHTML = `
        <div class="ptl-scan-slot-box" style="background:#FEE2E2;border-color:#EF4444;color:#B91C1C;font-size:22px;">오류</div>
        <div style="flex:1;">
          <div style="font-size:14px;font-weight:800;color:#B91C1C;margin-bottom:3px;">${esc(r.message || '스캔 오류')}</div>
          <div style="font-size:11.5px;color:#7F1D1D;">코드: ${esc(r.code || '-')}</div>
        </div>
      `;
    }
  }

  async function undoScan(logId) {
    if (!P.activeBatch) return;
    const u = getUser();
    try {
      const res = await window.sceFetch('rpc/ptl_undo_scan', {
        method: 'POST',
        body: JSON.stringify({
          p_batch_id: P.activeBatch.id,
          p_worker_id: u.login_id || P.currentZoneId,
          p_worker_name: u.display_name || u.login_id || P.currentZoneId,
          p_log_id: logId || null
        })
      });
      if (!res || !res.ok) {
        toast(res ? res.message : '취소할 내역이 없습니다.', 'err');
        return;
      }
      toast(`${res.slot_no}번 토트 스캔 취소 완료 (${res.sku})`);
      await loadZoneBoardData(false);
      if (P.inspectSlotNo && document.getElementById('modal-ptl-inspect')?.classList.contains('open')) {
        openToteInspect(P.inspectSlotNo);
      }
    } catch (err) {
      toast('스캔 취소 실패: ' + err.message, 'err');
    }
  }

  async function clearActiveBatch() {
    if (!P.activeBatch) return;
    if (!confirm(`[${P.currentZoneId}] Loadkey [${P.activeBatch.loadkey}] 화면을 비우고 다음 작업을 준비하시겠습니까?\n(완료 기록은 배치 이력에 보존됩니다.)`)) return;
    try {
      await window.sceFetch(`ptl_zones?zone_id=eq.${encodeURIComponent(P.currentZoneId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ active_batch_id: null, updated_at: new Date().toISOString() })
      });
      P.lastPcResult = null;
      await loadZoneBoardData(true);
      toast('다음 작업 준비가 완료되었습니다.');
    } catch (err) {
      toast('초기화 실패: ' + err.message, 'err');
    }
  }

  async function deleteBatch(explicitBatchId) {
    if (!canDeleteBatchRole()) {
      toast('배치 삭제는 ADMIN 또는 MANAGER 권한만 가능합니다.', 'err');
      return;
    }

    const batchId = explicitBatchId || (P.activeBatch ? P.activeBatch.id : null);
    if (!batchId) {
      toast('삭제할 배치 정보가 없습니다.', 'err');
      return;
    }

    let target = null;
    try {
      const freshRows = await window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(batchId)}&limit=1`);
      if (freshRows && freshRows.length) target = freshRows[0];
    } catch (e) {}

    if (!target) {
      if (P.activeBatch && P.activeBatch.id === batchId) target = P.activeBatch;
      else if (P.historyDetailBatch && P.historyDetailBatch.id === batchId) target = P.historyDetailBatch;
      else target = P.historyRows.find((x) => x.id === batchId) || null;
    }
    if (!target) {
      toast('이미 삭제되었거나 존재하지 않는 배치입니다.', 'err');
      return;
    }

    const scannedQty = Number(target.scanned_qty) || 0;
    const totalQty = Number(target.total_qty) || 0;

    if (scannedQty > 0) {
      const ok1 = confirm(
        `[주의] [${target.zone_id}] Loadkey [${target.loadkey}]에는 이미 ${scannedQty.toLocaleString()} / ${totalQty.toLocaleString()}개 스캔 기록이 있습니다.\n\n` +
        `삭제하면 연결된 토트·품목·스캔 로그(생산성 기록 포함)가 모두 영구 삭제되며 복구할 수 없습니다.\n정말 삭제하시겠습니까?`
      );
      if (!ok1) return;
      const ok2 = confirm(`[최종 확인] Loadkey [${target.loadkey}] (${scannedQty.toLocaleString()}개 스캔됨)를 영구 삭제합니다. 계속하시겠습니까?`);
      if (!ok2) return;
    } else {
      const ok = confirm(
        `[${target.zone_id}] Loadkey [${target.loadkey}] 배치를 완전히 삭제하시겠습니까?\n\n` +
        `• 연결된 토트·품목 데이터가 모두 삭제되며 복구할 수 없습니다.`
      );
      if (!ok) return;
    }

    try {
      // 1. 해당 배치가 걸려 있는 동(ptl_zones.active_batch_id) 연결 해제
      await window.sceFetch(`ptl_zones?active_batch_id=eq.${encodeURIComponent(batchId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ active_batch_id: null, updated_at: new Date().toISOString() })
      });

      // 2. 배치 삭제 (ON DELETE CASCADE로 ptl_totes, ptl_items, ptl_scan_logs 일괄 삭제)
      await window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(batchId)}`, {
        method: 'DELETE',
        headers: { 'Prefer': 'return=minimal' }
      });

      // 2-2. 생산성 장기 아카이브에서도 삭제된 배치 기록 정리
      await window.sceFetch(
        `mwms_prod_group_archive?module=eq.PTL&source_batch_id=eq.${encodeURIComponent(batchId)}`,
        { method: 'DELETE', headers: { 'Prefer': 'return=minimal' } }
      ).catch(() => {});

      if (document.getElementById('modal-ptl-shortage')?.classList.contains('open')) {
        window.closeModal('modal-ptl-shortage');
      }

      Object.keys(P.zonesMap).forEach((zId) => {
        if (P.zonesMap[zId] && P.zonesMap[zId].active_batch_id === batchId) {
          P.zonesMap[zId].active_batch_id = null;
        }
      });

      P.historyRows = (P.historyRows || []).filter((x) => x.id !== batchId);
      if (P.historyDetailBatch && P.historyDetailBatch.id === batchId) {
        P.historyDetailBatch = null;
        P.historyDetailTotes = [];
        P.historyDetailItems = [];
        P.historyDetailLogs = [];
      }
      if (P.historyTraceResults) {
        P.historyTraceResults.totes = (P.historyTraceResults.totes || []).filter((t) => t.batch_id !== batchId);
        P.historyTraceResults.logs = (P.historyTraceResults.logs || []).filter((l) => l.batch_id !== batchId);
        if (P.historyTraceResults.batchMap) delete P.historyTraceResults.batchMap[batchId];
      }
      if (P.activeBatch && P.activeBatch.id === batchId) {
        P.lastPcResult = null;
      }

      const deletedLoadkey = String(target.loadkey || '');
      toast(`[${target.zone_id}] Loadkey ${deletedLoadkey} 배치 삭제 완료 — 설정 변경 후 [조회] 시 새 배치로 적용됩니다.`);

      if (P.currentTab === 'BOARD') {
        await loadZoneBoardData(true);
        const lkInp = document.getElementById('ptl-lk-input');
        if (lkInp && deletedLoadkey) lkInp.value = deletedLoadkey;
      } else if (P.currentTab === 'HISTORY') {
        await loadHistoryTab();
      } else if (P.currentTab === 'STATUS') {
        await loadStatusTab(false);
      }
    } catch (err) {
      toast('배치 삭제 실패: ' + err.message, 'err');
    }
  }

  // ================= 모달 1: 토트 원클릭 검수 & 취소 & 단건 재출력 =================
  function ensureInspectModal() {
    if (document.getElementById('modal-ptl-inspect')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ptl-inspect';
    div.innerHTML = `
      <div class="modal" style="max-width:780px;width:95vw;">
        <div class="modal-hd">
          <span id="ptl-ins-title">토트 상세 검수</span>
          <button class="modal-close" onclick="closeModal('modal-ptl-inspect')">&times;</button>
        </div>
        <div class="modal-bd" id="ptl-ins-body">로딩 중...</div>
        <div class="modal-ft">
          <button class="btn btn-navy" id="ptl-ins-print-btn">이 토트 라벨 재출력</button>
          <button class="btn btn-outline" onclick="closeModal('modal-ptl-inspect')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  async function openToteInspect(slotNo) {
    if (!P.activeBatch) return;
    const tote = P.totesMap.get(Number(slotNo));
    if (!tote) return;

    ensureInspectModal();
    P.inspectSlotNo = Number(slotNo);
    const loc = window.PTL_CORE.getSlotLocationInfo(slotNo);
    document.getElementById('ptl-ins-title').textContent = `${slotNo}번 토트 검수 (${loc.fullLabel})`;
    document.getElementById('ptl-ins-body').innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-muted);">품목 및 스캔 이력을 조회 중입니다...</div>';
    document.getElementById('ptl-ins-print-btn').onclick = () => {
      executeLabelPrint(P.activeBatch, [tote], false);
    };
    window.openModal('modal-ptl-inspect');

    try {
      const [items, logs] = await Promise.all([
        window.sceFetch(`ptl_items?batch_id=eq.${encodeURIComponent(P.activeBatch.id)}&slot_no=eq.${slotNo}&order=id.asc`),
        window.sceFetch(`ptl_scan_logs?batch_id=eq.${encodeURIComponent(P.activeBatch.id)}&slot_no=eq.${slotNo}&order=id.desc&limit=30`)
      ]);

      const itemRowsHtml = (items || []).map((it) => {
        const rem = Math.max(0, it.qty - it.scanned_qty - it.shortage_qty);
        return `<tr>
          <td style="font-family:Consolas,monospace;font-weight:700;">${esc(it.sku)}</td>
          <td style="font-family:Consolas,monospace;font-size:11.5px;">${esc(it.lot)}</td>
          <td>${esc(it.season || '-')}</td>
          <td>${esc(it.lottable12 || '-')}</td>
          <td><strong>${esc(it.lottable06 || '-')}</strong></td>
          <td><strong>${it.qty}</strong></td>
          <td style="color:#0369A1;font-weight:800;">${it.scanned_qty}</td>
          <td style="color:${it.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};">${it.shortage_qty}</td>
          <td style="color:${rem > 0 ? '#B91C1C' : '#15803D'};font-weight:800;">${rem}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="9" class="empty-row">품목이 없습니다.</td></tr>';

      const logRowsHtml = (logs || []).map((l) => {
        const canUndo = l.delta === 1 && !l.is_undone;
        return `<tr style="${l.is_undone || l.delta < 0 ? 'opacity:0.55;' : ''}">
          <td>${formatHMS(l.created_at)}</td>
          <td><strong>${esc(l.worker_name)}</strong></td>
          <td style="font-family:Consolas,monospace;">${esc(l.sku)}</td>
          <td>${esc(l.barcode_type)}</td>
          <td>${l.delta > 0 ? '<span class="badge badge-active">+1</span>' : '<span class="badge badge-inactive">-1</span>'}</td>
          <td>${canUndo ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.undoScanById(${l.id})">취소</button>` : (l.is_undone ? '취소됨' : '-')}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="6" class="empty-row">스캔 이력이 없습니다.</td></tr>';

      document.getElementById('ptl-ins-body').innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:14px;">
          <div class="meta-card"><div class="k">Orderkey</div><div class="v" style="font-size:13.5px;font-family:Consolas,monospace;">${esc(tote.orderkey)}</div></div>
          <div class="meta-card"><div class="k">위치</div><div class="v" style="font-size:13.5px;">${esc(loc.shortLabel)}</div></div>
          <div class="meta-card"><div class="k">브랜드 / 주문일</div><div class="v" style="font-size:13px;">${esc(tote.userdefine02 || '-')} · ${esc(tote.orderdate || '-')}</div></div>
          <div class="meta-card"><div class="k">진행</div><div class="v" style="font-size:14px;color:${tote.is_done ? '#15803D' : '#0369A1'};">${tote.scanned_qty} / ${tote.total_qty}개${tote.shortage_qty > 0 ? ` (결품 ${tote.shortage_qty})` : ''}</div></div>
        </div>

        <h4 style="font-size:12.5px;color:var(--ms-navy);margin-bottom:6px;">할당 품목 (LOT 기준)</h4>
        <div class="table-card" style="margin-bottom:14px;">
          <div class="table-scroll" style="max-height:220px;">
            <table>
              <thead><tr><th>SKU</th><th>LOT</th><th>Season</th><th>O/N</th><th>원산지</th><th>지시</th><th>투입</th><th>결품</th><th>잔여</th></tr></thead>
              <tbody>${itemRowsHtml}</tbody>
            </table>
          </div>
        </div>

        <h4 style="font-size:12.5px;color:var(--ms-navy);margin-bottom:6px;">이 토트 스캔 이력</h4>
        <div class="table-card">
          <div class="table-scroll" style="max-height:190px;">
            <table>
              <thead><tr><th>시각</th><th>작업자</th><th>SKU</th><th>유형</th><th>수량</th><th>관리</th></tr></thead>
              <tbody>${logRowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      document.getElementById('ptl-ins-body').innerHTML = `<div style="color:var(--danger);padding:16px;">조회 오류: ${esc(err.message)}</div>`;
    }
  }

  // ================= 모달 2: 잔여 미투입 조회 & 결품 확정 마감 =================
  function ensureShortageModal() {
    if (document.getElementById('modal-ptl-shortage')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ptl-shortage';
    div.innerHTML = `
      <div class="modal" style="max-width:820px;width:95vw;">
        <div class="modal-hd">
          <span id="ptl-sh-title">잔여 미투입 조회</span>
          <button class="modal-close" onclick="closeModal('modal-ptl-shortage')">&times;</button>
        </div>
        <div class="modal-bd" id="ptl-sh-body">로딩 중...</div>
        <div class="modal-ft">
          <button id="ptl-sh-delete-btn" class="btn btn-danger-outline" style="display:none;margin-right:auto;" onclick="window._ptl.deleteBatchFromShortage()">배치 삭제</button>
          <button id="ptl-sh-close-btn" class="btn btn-danger-outline" onclick="window._ptl.confirmShortageClose()">결품 확정 및 Loadkey 마감</button>
          <button id="ptl-sh-rollback-btn" class="btn btn-primary" style="display:none;background:#EA580C;" onclick="window._ptl.confirmShortageRollback()">결품 마감 취소 (롤백)</button>
          <button class="btn btn-outline" onclick="closeModal('modal-ptl-shortage')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  async function openShortageModal(targetBatch) {
    const batch = targetBatch || P.activeBatch;
    if (!batch) return;
    ensureShortageModal();
    document.getElementById('ptl-sh-title').textContent = `잔여 미투입 / 결품 조회 (Loadkey: ${batch.loadkey})`;
    document.getElementById('ptl-sh-body').innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-muted);">조회 중...</div>';
    const closeBtn = document.getElementById('ptl-sh-close-btn');
    const rollbackBtn = document.getElementById('ptl-sh-rollback-btn');
    const deleteBtn = document.getElementById('ptl-sh-delete-btn');
    closeBtn.style.display = (batch.status === 'ACTIVE') ? '' : 'none';
    closeBtn.dataset.batchId = batch.id;
    rollbackBtn.style.display = (batch.status === 'SHORTAGE_DONE' || (batch.shortage_qty || 0) > 0) ? '' : 'none';
    rollbackBtn.dataset.batchId = batch.id;
    if (deleteBtn) {
      deleteBtn.style.display = canDeleteBatchRole() ? '' : 'none';
      deleteBtn.dataset.batchId = batch.id;
    }
    window.openModal('modal-ptl-shortage');

    try {
      const items = await window.sceFetch(`ptl_items?batch_id=eq.${encodeURIComponent(batch.id)}&order=slot_no.asc,id.asc&limit=2000`);
      const targets = (items || []).filter((it) => (it.scanned_qty + it.shortage_qty) < it.qty || it.shortage_qty > 0);
      const totalRem = targets.reduce((acc, it) => acc + Math.max(0, it.qty - it.scanned_qty - it.shortage_qty), 0);
      const totalShort = targets.reduce((acc, it) => acc + (it.shortage_qty || 0), 0);

      if (totalRem === 0 && batch.status === 'ACTIVE') {
        closeBtn.style.display = 'none';
      }
      rollbackBtn.style.display = (batch.status === 'SHORTAGE_DONE' || totalShort > 0) ? '' : 'none';

      const rowsHtml = targets.map((it) => {
        const loc = window.PTL_CORE.getSlotLocationInfo(it.slot_no);
        const rem = Math.max(0, it.qty - it.scanned_qty - it.shortage_qty);
        return `<tr>
          <td><strong>${it.slot_no}번</strong></td>
          <td>${esc(loc.shortLabel)}</td>
          <td style="font-family:Consolas,monospace;">${esc(it.orderkey)}</td>
          <td style="font-family:Consolas,monospace;font-weight:700;">${esc(it.sku)}</td>
          <td style="font-family:Consolas,monospace;font-size:11.5px;">${esc(it.lot)}</td>
          <td>${esc(it.lottable06 || '-')}</td>
          <td>${it.qty}</td>
          <td>${it.scanned_qty}</td>
          <td style="color:#EA580C;font-weight:800;">${it.shortage_qty}</td>
          <td style="color:${rem > 0 ? '#B91C1C' : '#64748B'};font-weight:800;">${rem}</td>
        </tr>`;
      }).join('') || '<tr><td colspan="10" class="empty-row">미투입 또는 결품 항목이 없습니다.</td></tr>';

      document.getElementById('ptl-sh-body').innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;padding:9px 12px;background:#FFF7ED;border:1px solid #FDBA74;border-radius:5px;font-size:12.5px;">
          <span>미투입 잔여: <strong style="color:#B91C1C;">${totalRem}개</strong> · 기확정 결품: <strong style="color:#EA580C;">${totalShort}개</strong></span>
          <span style="color:#9A3412;">${(batch.status === 'SHORTAGE_DONE' || totalShort > 0) ? '잘못 결품 마감한 경우 하단 [결품 마감 취소 (롤백)]으로 복구할 수 있습니다.' : '실물 결품 확인 후 마감하면 미투입 수량이 결품으로 확정됩니다.'}</span>
        </div>
        <div class="table-card">
          <div class="table-scroll" style="max-height:380px;">
            <table>
              <thead><tr><th>순번</th><th>위치</th><th>Orderkey</th><th>SKU</th><th>LOT</th><th>원산지</th><th>지시</th><th>투입</th><th>결품</th><th>미투입</th></tr></thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      document.getElementById('ptl-sh-body').innerHTML = `<div style="color:var(--danger);padding:16px;">조회 오류: ${esc(err.message)}</div>`;
    }
  }

  async function confirmShortageClose() {
    const btn = document.getElementById('ptl-sh-close-btn');
    const batchId = btn ? btn.dataset.batchId : (P.activeBatch ? P.activeBatch.id : null);
    if (!batchId) return;
    if (!confirm('남아 있는 미투입 수량을 모두 결품으로 확정하고 이 Loadkey를 마감하시겠습니까?')) return;

    try {
      const res = await window.sceFetch('rpc/ptl_close_with_shortage', {
        method: 'POST',
        body: JSON.stringify({ p_batch_id: batchId })
      });
      window.closeModal('modal-ptl-shortage');
      toast(`결품 마감 완료 (결품 ${res ? res.shortage_qty : 0}개)`);
      await loadZoneBoardData(false);
    } catch (err) {
      toast('결품 마감 실패: ' + err.message, 'err');
    }
  }

  async function confirmShortageRollback(explicitBatchId) {
    const btn = document.getElementById('ptl-sh-rollback-btn');
    const batchId = explicitBatchId || (btn ? btn.dataset.batchId : null) || (P.activeBatch ? P.activeBatch.id : null);
    if (!batchId) return;
    if (!confirm('결품 마감을 취소하고 미투입 수량을 다시 분류 진행 상태로 되돌리시겠습니까?')) return;

    try {
      const res = await window.sceFetch('rpc/ptl_rollback_shortage', {
        method: 'POST',
        body: JSON.stringify({ p_batch_id: batchId })
      });
      if (!res || !res.ok) {
        toast((res && res.message) ? res.message : '결품 롤백할 수 없는 상태입니다.', 'err');
        return;
      }
      window.closeModal('modal-ptl-shortage');
      toast(`결품 롤백 완료 (복구 ${res.restored_qty || 0}개 · 분류 재개)`);
      if (P.currentTab === 'HISTORY') {
        const reopenId = P.historyDetailBatch ? P.historyDetailBatch.id : null;
        await loadHistoryTab();
        if (reopenId) await openHistoryDetail(reopenId);
      } else {
        await loadZoneBoardData(true);
      }
    } catch (err) {
      toast('결품 롤백 실패: ' + err.message, 'err');
    }
  }

  // ================= 모달 3: 라벨 출력 (전체 / 부분 재출력 / 동 구분 헤더) =================
  function ensurePrintModal() {
    if (document.getElementById('modal-ptl-print')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ptl-print';
    div.innerHTML = `
      <div class="modal" style="max-width:460px;">
        <div class="modal-hd">
          <span>PTL 토트 라벨 출력</span>
          <button class="modal-close" onclick="closeModal('modal-ptl-print')">&times;</button>
        </div>
        <div class="modal-bd">
          <div id="ptl-pr-info" style="background:#F8FAFC;border:1px solid var(--border-light);border-radius:5px;padding:10px 12px;margin-bottom:12px;font-size:12.5px;"></div>
          <div class="form-group">
            <label>출력 범위 선택</label>
            <select id="ptl-pr-mode" class="form-control" onchange="document.getElementById('ptl-pr-range-wrap').style.display=this.value==='RANGE'?'block':'none'">
              <option value="ALL">전체 순번 일괄 출력</option>
              <option value="RANGE">특정 번호 / 구간 부분 재출력</option>
            </select>
          </div>
          <div class="form-group" id="ptl-pr-range-wrap" style="display:none;">
            <label>재출력 순번 입력 (예: 47 또는 31-60 또는 5, 12, 47)</label>
            <input type="text" id="ptl-pr-range" class="form-control" placeholder="예: 31-60, 105">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label style="display:flex;align-items:center;gap:7px;cursor:pointer;">
              <input type="checkbox" id="ptl-pr-header" checked>
              <span>맨 첫 장에 <strong>[동 구분 헤더 라벨]</strong> 포함 (공용 프린터 혼선 방지)</span>
            </label>
          </div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ptl-print')">취소</button>
          <button class="btn btn-navy" onclick="window._ptl.confirmPrintModal()">인쇄 창 열기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function buildCartBreakdownText(totes) {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 0: 0 };
    (totes || []).forEach((t) => {
      const loc = window.PTL_CORE.getSlotLocationInfo(t.slot_no);
      counts[loc.dockPos] = (counts[loc.dockPos] || 0) + 1;
    });
    const parts = [];
    if (counts[1] > 0) parts.push(`L카트1: ${counts[1]}`);
    if (counts[3] > 0) parts.push(`L카트3: ${counts[3]}`);
    if (counts[2] > 0) parts.push(`L카트2: ${counts[2]}`);
    if (counts[4] > 0) parts.push(`L카트4: ${counts[4]}`);
    if (counts[0] > 0) parts.push(`보조: ${counts[0]}`);
    return parts.join(' · ');
  }

  function openPrintModal(batchObj, totesList) {
    const batch = batchObj || P.activeBatch;
    const totes = totesList || Array.from(P.totesMap.values()).sort((a, b) => a.slot_no - b.slot_no);
    if (!batch || !totes.length) {
      toast('출력할 토트 데이터가 없습니다.', 'err');
      return;
    }

    ensurePrintModal();
    P.printTargetBatch = batch;
    P.printTargetTotes = totes;
    const cartSummary = buildCartBreakdownText(totes);
    document.getElementById('ptl-pr-info').innerHTML =
      `대상: <strong>${esc(batch.zone_id)}</strong> · Loadkey <strong>${esc(batch.loadkey)}</strong><br>` +
      `출력 매수: <strong>총 ${totes.length}장</strong> (${esc(cartSummary)})<br>` +
      `<span style="color:var(--text-sub);font-size:11.5px;">용지 크기: ${P.labelCfg.label_w}×${P.labelCfg.label_h}mm</span>`;
    document.getElementById('ptl-pr-mode').value = 'ALL';
    document.getElementById('ptl-pr-range-wrap').style.display = 'none';
    document.getElementById('ptl-pr-range').value = '';
    document.getElementById('ptl-pr-header').checked = !!P.labelCfg.include_header;
    window.openModal('modal-ptl-print');
  }

  function parseSlotRangeText(text) {
    const set = new Set();
    String(text || '').split(',').forEach((part) => {
      const p = part.trim();
      if (!p) return;
      const m = p.match(/^(\d+)\s*[-~]\s*(\d+)$/);
      if (m) {
        const a = Math.min(Number(m[1]), Number(m[2]));
        const b = Math.max(Number(m[1]), Number(m[2]));
        for (let i = a; i <= b; i++) set.add(i);
      } else if (/^\d+$/.test(p)) {
        set.add(Number(p));
      }
    });
    return set;
  }

  function confirmPrintModal() {
    const mode = document.getElementById('ptl-pr-mode').value;
    const includeHeader = document.getElementById('ptl-pr-header').checked;
    let targetTotes = P.printTargetTotes;

    if (mode === 'RANGE') {
      const wantSet = parseSlotRangeText(document.getElementById('ptl-pr-range').value);
      if (!wantSet.size) {
        toast('재출력할 순번을 올바르게 입력해 주세요. (예: 47 또는 31-60)', 'err');
        return;
      }
      targetTotes = P.printTargetTotes.filter((t) => wantSet.has(Number(t.slot_no)));
      if (!targetTotes.length) {
        toast('입력한 순번에 해당하는 토트가 없습니다.', 'err');
        return;
      }
    }

    window.closeModal('modal-ptl-print');
    executeLabelPrint(P.printTargetBatch, targetTotes, includeHeader);
  }

  function executeLabelPrint(batch, totes, includeHeader) {
    if (!batch || !totes || !totes.length) return;
    const w = Number(P.labelCfg.label_w) || 75;
    const h = Number(P.labelCfg.label_h) || 50;
    const useBorder = !!P.labelCfg.use_border;
    const showLoc = P.labelCfg.show_location !== false;

    const sorted = totes.slice().sort((a, b) => a.slot_no - b.slot_no);
    const itemsPayload = sorted.map((t) => {
      const loc = window.PTL_CORE.getSlotLocationInfo(t.slot_no);
      return {
        slot_no: t.slot_no,
        loadkey: batch.loadkey || '',
        orderkey: t.orderkey || '',
        brand: t.userdefine02 || '',
        orderdate: t.orderdate || '',
        total_qty: t.total_qty || 0,
        loc_text: showLoc ? `${loc.side} ${loc.tierLabel}` : ''
      };
    });

    const totalPages = itemsPayload.length + (includeHeader ? 1 : 0);
    const cartSummary = buildCartBreakdownText(sorted);
    const rangeLabel = `${sorted[0].slot_no}~${sorted[sorted.length - 1].slot_no}번`;

    const printWin = window.open('', '_blank', 'width=960,height=780');
    if (!printWin) {
      toast('팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 시도해 주세요.', 'err');
      return;
    }

    const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8">
<title>DC11 MWMS Manual PTL 라벨 인쇄 (${esc(batch.zone_id)} / ${esc(batch.loadkey)})</title>
<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.0/dist/JsBarcode.all.min.js"><\/script>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Malgun Gothic', Arial, sans-serif; background: #E2E8F0; padding: 18px; }
  .ctrl { background: #fff; padding: 14px; border-radius: 8px; text-align: center; margin-bottom: 18px; box-shadow: 0 3px 8px rgba(0,0,0,0.08); }
  .btn-pr { background: #00243D; color: #fff; border: none; padding: 10px 22px; font-size: 15px; font-weight: 800; border-radius: 6px; cursor: pointer; }
  .btn-pr:hover { background: #3196C4; }
  .grid { display: flex; flex-wrap: wrap; gap: 12px; justify-content: center; }

  .lbl {
    width: ${w}mm; height: ${h}mm; background: #fff; color: #000;
    border: ${useBorder ? '1px solid #000' : 'none'};
    position: relative; overflow: hidden;
    padding: 1.5mm 2.2mm;
    display: flex; flex-direction: column; justify-content: space-between;
  }

  /* 동 구분 헤더 라벨 (75x50 기준) */
  .lbl-hdr {
    border: 2px solid #000 !important;
    align-items: center; justify-content: center; text-align: center; gap: 2mm;
  }
  .hdr-zone { font-size: 28px; font-weight: 900; background: #000; color: #fff; padding: 1.5mm 6mm; border-radius: 2mm; }
  .hdr-lk { font-size: 16px; font-weight: 900; font-family: Consolas, monospace; }
  .hdr-sub { font-size: 13px; font-weight: 800; }

  /* 75x50 표준 포멀 라벨 양식 */
  .meta-tbl { width: 100%; border-collapse: collapse; }
  .meta-tbl td {
    font-size: 11px; font-weight: 800; line-height: 1.25;
    padding: 0.4mm 0.8mm; border-bottom: 1px solid #CBD5E1;
  }
  .meta-tbl tr:last-child td { border-bottom: 1.5px solid #000; }
  .meta-k { width: 34%; color: #000; }
  .meta-v { width: 66%; text-align: right; font-family: Consolas, monospace; font-size: 12px; font-weight: 900; }

  .loc-row {
    display: grid;
    grid-template-columns: 22mm 1fr 14mm;
    align-items: center;
    border-bottom: 1.5px solid #000;
    padding: 0.5mm 1mm;
    min-height: 12.5mm;
  }
  .loc-left {
    display: flex; flex-direction: column; justify-content: center;
  }
  .loc-lbl { font-size: 22px; font-weight: 900; line-height: 0.95; letter-spacing: -0.5px; }
  .loc-sub { font-size: 8.5px; font-weight: 800; color: #334155; margin-top: 0.6mm; white-space: nowrap; }
  .loc-num {
    font-size: 40px; font-weight: 900; line-height: 0.9;
    letter-spacing: -1px; font-variant-numeric: tabular-nums;
    text-align: center;
  }

  .bc-row {
    flex: 1;
    display: flex; align-items: center; justify-content: center;
    padding: 1mm 1mm 0.5mm;
    overflow: hidden;
  }
  .bc-row svg { width: 96%; height: 12.5mm; display: block; }

  .bot-row {
    display: flex; align-items: stretch; justify-content: space-between;
    border-top: 1px solid #94A3B8;
    min-height: 8.5mm;
  }
  .bot-ord {
    flex: 1.15;
    display: flex; align-items: center; justify-content: center;
    font-family: Consolas, monospace; font-size: 13px; font-weight: 900;
    padding: 0.5mm 1mm;
  }
  .bot-brand {
    flex: 0.95;
    display: flex; align-items: center; justify-content: center;
    border: 2px solid #000;
    font-size: 22px; font-weight: 900; line-height: 1;
    letter-spacing: 0.5px; padding: 0.5mm 1.5mm;
    white-space: nowrap; overflow: hidden;
  }
  .bot-brand.long-txt { font-size: 16px; }

  @media print {
    body { padding: 0; background: #fff; }
    .ctrl { display: none; }
    .grid { display: block; }
    .lbl { margin: 0; page-break-after: always; border: none !important; }
    .lbl-hdr { border: 1.5px solid #000 !important; }
    @page { size: ${w}mm ${h}mm; margin: 0; }
  }
</style></head><body>
<div class="ctrl">
  <button class="btn-pr" onclick="window.print()">인쇄하기 (Ctrl + P) — 총 ${totalPages}장</button>
  <div style="margin-top:8px;font-size:13px;font-weight:700;color:#0F172A;">
    [${esc(batch.zone_id)}] Loadkey: ${esc(batch.loadkey)} · 총 ${itemsPayload.length}장 (${esc(cartSummary)})${includeHeader ? ' + 동 구분 헤더 1장' : ''}
  </div>
  <div style="margin-top:4px;font-size:12px;color:#64748B;">용지 크기 <b>${w}×${h}mm</b>, 여백 <b>없음</b>으로 설정하세요.</div>
</div>
<div class="grid" id="labels"></div>
<script>
  var includeHeader = ${includeHeader ? 'true' : 'false'};
  var batch = ${JSON.stringify({ zone_id: batch.zone_id, loadkey: batch.loadkey, cartSummary: cartSummary, count: itemsPayload.length })};
  var items = ${JSON.stringify(itemsPayload)};
  window.onload = function() {
    var box = document.getElementById('labels');
    if (includeHeader) {
      var hDiv = document.createElement('div');
      hDiv.className = 'lbl lbl-hdr';
      hDiv.innerHTML =
        '<div class="hdr-zone">' + batch.zone_id + '</div>' +
        '<div class="hdr-lk">Loadkey: ' + batch.loadkey + '</div>' +
        '<div class="hdr-sub">총 ' + batch.count + '장</div>' +
        '<div style="font-size:10.5px;font-weight:700;margin-top:0.5mm;">' + batch.cartSummary + '</div>';
      box.appendChild(hDiv);
    }
    items.forEach(function(it, idx) {
      var brandStr = it.brand || '-';
      var brandCls = brandStr.length >= 6 ? 'bot-brand long-txt' : 'bot-brand';
      var div = document.createElement('div');
      div.className = 'lbl';
      div.innerHTML =
        '<table class="meta-tbl">' +
          '<tr><td class="meta-k">Orderdate</td><td class="meta-v">' + (it.orderdate || '-') + '</td></tr>' +
          '<tr><td class="meta-k">Loadkey</td><td class="meta-v">' + it.loadkey + '</td></tr>' +
        '</table>' +
        '<div class="loc-row">' +
          '<div class="loc-left">' +
            '<div class="loc-lbl">LOC:</div>' +
            (it.loc_text ? '<div class="loc-sub">' + it.loc_text + ' · Q:' + it.total_qty + '</div>' : '') +
          '</div>' +
          '<div class="loc-num">' + it.slot_no + '</div>' +
          '<div></div>' +
        '</div>' +
        '<div class="bc-row"><svg id="bc-' + idx + '"></svg></div>' +
        '<div class="bot-row">' +
          '<div class="bot-ord">' + it.orderkey + '</div>' +
          '<div class="' + brandCls + '">' + brandStr + '</div>' +
        '</div>';
      box.appendChild(div);
      if (typeof JsBarcode !== 'undefined') {
        JsBarcode('#bc-' + idx, it.orderkey, { format: 'CODE128', displayValue: false, margin: 0, height: 46, width: 1.8 });
      }
    });
    setTimeout(function() { window.print(); }, 450);
  };
<\/script></body></html>`;

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
  }

  // ================= 탭 2: 공용 작업 현황 (8개 동 관제 + 3계층 생산성 · 장기 아카이브 · 엑셀) =================
  function shiftDateYMD(daysDelta) {
    const d = new Date();
    d.setDate(d.getDate() + daysDelta);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function firstOfMonthYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  }

  function calcBatchProductivityMetrics(bs) {
    const workers = Array.isArray(bs.workers) ? bs.workers : [];
    const actualWorkers = workers.filter((w) => (Number(w.net_qty) || 0) > 0);
    const workerCount = actualWorkers.length;
    const scannedQty = Number(bs.actual_scanned_qty != null ? bs.actual_scanned_qty : bs.scanned_qty) || 0;

    const elapsedRawMin = (bs.first_scan_at && bs.last_scan_at)
      ? Math.max(1, Math.round((new Date(bs.last_scan_at) - new Date(bs.first_scan_at)) / 60000))
      : 0;
    const elapsedBreak = calcBreakOverlapMinutes(bs.first_scan_at, bs.last_scan_at);
    const pureElapsedMin = elapsedRawMin > 0 ? Math.max(1, elapsedRawMin - elapsedBreak) : 0;

    let totalManMin = 0;
    actualWorkers.forEach((w) => {
      if (w.first_at && w.last_at) {
        const wTotal = Math.max(1, Math.round((new Date(w.last_at) - new Date(w.first_at)) / 60000));
        const wBreak = calcBreakOverlapMinutes(w.first_at, w.last_at);
        totalManMin += Math.max(1, wTotal - wBreak);
      }
    });

    const lineUph = pureElapsedMin > 0 ? Math.round((scannedQty / pureElapsedMin) * 60) : 0;
    const perWorkerUph = totalManMin > 0 ? Math.round((scannedQty / totalManMin) * 60) : 0;
    const pct = bs.total_qty > 0 ? Math.min(100, Math.round(((bs.scanned_qty + bs.shortage_qty) / bs.total_qty) * 100)) : 0;
    const workDate = bs.work_date || (bs.first_scan_at ? formatDT(bs.first_scan_at).slice(0, 10) : (bs.started_at ? formatDT(bs.started_at).slice(0, 10) : P.statsStartDate));

    return {
      workDate,
      workerCount,
      workerNames: actualWorkers.map((w) => `${w.worker_name}(${w.net_qty})`).join(', '),
      scannedQty,
      pureElapsedMin,
      totalManMin,
      lineUph,
      perWorkerUph,
      pct
    };
  }

  function calcWorkerRowMetrics(s) {
    const totalMin = (s.start_at && s.end_at)
      ? Math.max(1, Math.round((new Date(s.end_at) - new Date(s.start_at)) / 60000))
      : 0;
    const breakMin = calcBreakOverlapMinutes(s.start_at, s.end_at);
    const pureMin = totalMin > 0 ? Math.max(1, totalMin - breakMin) : 0;
    const netQty = Number(s.net_qty) || 0;
    const uph = pureMin > 0 ? Math.round((netQty / pureMin) * 60) : 0;
    const workDate = s.work_date || P.statsStartDate;
    return { workDate, totalMin, breakMin, pureMin, netQty, uph };
  }

  function buildDailyOverallStats() {
    const dayMap = new Map();

    const ensureDay = (d) => {
      if (!dayMap.has(d)) {
        dayMap.set(d, {
          work_date: d,
          batch_count: 0,
          done_batch_count: 0,
          total_qty: 0,
          scanned_qty: 0,
          shortage_qty: 0,
          workerIds: new Set(),
          total_man_min: 0,
          batch_uph_sum: 0,
          batch_uph_cnt: 0
        });
      }
      return dayMap.get(d);
    };

    (P.batchStats || []).forEach((bs) => {
      const m = calcBatchProductivityMetrics(bs);
      const rec = ensureDay(m.workDate);
      rec.batch_count += 1;
      if (bs.status === 'DONE' || bs.status === 'SHORTAGE_DONE') rec.done_batch_count += 1;
      rec.total_qty += Number(bs.total_qty) || 0;
      rec.shortage_qty += Number(bs.shortage_qty) || 0;
      if (m.lineUph > 0) {
        rec.batch_uph_sum += m.lineUph;
        rec.batch_uph_cnt += 1;
      }
      if (!P.workerStats || !P.workerStats.length) {
        rec.scanned_qty += m.scannedQty;
        rec.total_man_min += m.totalManMin;
        (bs.workers || []).forEach((w) => {
          if ((Number(w.net_qty) || 0) > 0) rec.workerIds.add(String(w.worker_id || w.worker_name));
        });
      }
    });

    (P.workerStats || []).forEach((s) => {
      const m = calcWorkerRowMetrics(s);
      if (m.netQty <= 0) return;
      const rec = ensureDay(m.workDate);
      rec.scanned_qty += m.netQty;
      rec.total_man_min += m.pureMin;
      rec.workerIds.add(String(s.worker_id || s.worker_name));
    });

    const list = Array.from(dayMap.values()).map((r) => {
      const overallUph = r.total_man_min > 0 ? Math.round((r.scanned_qty / r.total_man_min) * 60) : 0;
      const avgBatchUph = r.batch_uph_cnt > 0 ? Math.round(r.batch_uph_sum / r.batch_uph_cnt) : 0;
      return {
        work_date: r.work_date,
        batch_count: r.batch_count,
        done_batch_count: r.done_batch_count,
        total_qty: r.total_qty,
        scanned_qty: r.scanned_qty,
        shortage_qty: r.shortage_qty,
        worker_count: r.workerIds.size,
        total_man_min: r.total_man_min,
        overall_uph: overallUph,
        avg_batch_uph: avgBatchUph
      };
    });

    list.sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)));
    P.dailyStats = list;
    return list;
  }

  async function loadStatusTab(silent) {
    const wrap = document.getElementById('ptl-body-STATUS');
    if (!wrap) return;
    const showProd = canViewProductivity();
    if (!silent) {
      wrap.innerHTML = `<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">${showProd ? '8개 동 현황과 3계층 생산성을 집계하는 중입니다...' : '8개 동 실시간 현황을 불러오는 중입니다...'}</div>`;
    }

    const startD = P.statsStartDate || todayYMD();
    const endD = P.statsEndDate || startD;
    P.statsStartDate = startD;
    P.statsEndDate = endD;

    try {
      const reqs = [
        window.sceFetch('rpc/ptl_get_zone_dashboard', {
          method: 'POST',
          body: JSON.stringify({ p_storerkey: P.storerkey })
        })
      ];
      if (showProd) {
        reqs.push(
          window.sceFetch('rpc/ptl_get_productivity_report', {
            method: 'POST',
            body: JSON.stringify({
              p_storerkey: P.storerkey,
              p_start_date: startD,
              p_end_date: endD
            })
          }).catch(() => null)
        );
      }

      const [zonesDash, reportRes] = await Promise.all(reqs);
      P.dashboardZones = Array.isArray(zonesDash) ? zonesDash : [];

      if (showProd) {
        if (reportRes && (Array.isArray(reportRes.batches) || Array.isArray(reportRes.workers))) {
          P.batchStats = Array.isArray(reportRes.batches) ? reportRes.batches : [];
          P.workerStats = Array.isArray(reportRes.workers) ? reportRes.workers : [];
        } else {
          // SQL v3 패치 이전 환경 호환 폴백
          const [wStats, bStats] = await Promise.all([
            window.sceFetch('rpc/ptl_get_worker_stats', {
              method: 'POST',
              body: JSON.stringify({ p_storerkey: P.storerkey, p_work_date: endD })
            }).catch(() => []),
            window.sceFetch('rpc/ptl_get_batch_productivity', {
              method: 'POST',
              body: JSON.stringify({ p_storerkey: P.storerkey, p_work_date: endD, p_limit: 100 })
            }).catch(() => [])
          ]);
          P.workerStats = Array.isArray(wStats) ? wStats : [];
          P.batchStats = Array.isArray(bStats) ? bStats : [];
        }
        buildDailyOverallStats();
      } else {
        P.batchStats = [];
        P.workerStats = [];
        P.dailyStats = [];
      }

      renderStatusTabUI();
    } catch (err) {
      wrap.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">현황 조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderStatusTabUI() {
    const wrap = document.getElementById('ptl-body-STATUS');
    if (!wrap) return;

    const cardsHtml = P.dashboardZones.map((z) => {
      const b = z.batch;
      const pct = (b && b.total_qty > 0)
        ? Math.min(100, Math.round(((b.scanned_qty + b.shortage_qty) / b.total_qty) * 100))
        : 0;
      const lastScanAt = b ? (b.last_scan_at || b.started_at) : null;
      const idleMin = lastScanAt ? Math.floor((Date.now() - new Date(lastScanAt).getTime()) / 60000) : 0;
      const isIdleWarn = b && b.status === 'ACTIVE' && idleMin >= 5;

      const cardCls = !b ? '' : (b.status === 'ACTIVE' ? (isIdleWarn ? 'idle-warn' : 'active') : 'done');
      const stBadge = !b ? '<span class="badge badge-worker">대기</span>' : renderBatchStatusBadge(b.status);
      const workersHtml = (z.active_workers || []).length
        ? z.active_workers.map((w) => `<span class="ptl-worker-chip" style="font-size:10.5px;padding:2px 6px;">${esc(w.worker_name)}(${w.direction === 'DESC' ? '역' : '정'})</span>`).join(' ')
        : '<span style="font-size:11px;color:var(--text-muted);">작업자 없음</span>';

      return `<div class="ptl-zone-card ${cardCls}" onclick="window._ptl.openZoneFromCard('${esc(z.zone_id)}')">
        <div class="ptl-zc-hd">
          <span class="ptl-zc-title">${esc(z.zone_name)}</span>
          ${stBadge}
        </div>
        ${b ? `
          <div style="font-size:12.5px;font-weight:800;color:var(--ms-navy);font-family:Consolas,monospace;margin-bottom:6px;">
            LK: ${esc(b.loadkey)}
          </div>
          <div style="display:flex;justify-content:space-between;font-size:11.5px;font-weight:700;color:var(--text-sub);">
            <span>${b.scanned_qty.toLocaleString()} / ${b.total_qty.toLocaleString()}개</span>
            <span style="color:var(--ms-navy);">${pct}%</span>
          </div>
          <div class="ptl-pbar" style="margin:4px 0 7px;"><div class="ptl-pfill" style="width:${pct}%"></div></div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-sub);margin-bottom:7px;">
            <span>토트: <strong>${b.completed_totes}/${b.total_totes}</strong></span>
            <span style="${isIdleWarn ? 'color:#B45309;font-weight:800;' : ''}">최근: ${esc(elapsedText(lastScanAt))}</span>
          </div>
        ` : `
          <div style="padding:18px 0;text-align:center;color:var(--text-muted);font-size:12px;">진행 중인 Loadkey 없음</div>
        `}
        <div style="display:flex;gap:4px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border-light);">${workersHtml}</div>
      </div>`;
    }).join('');

    const showProd = canViewProductivity();
    let prodSectionHtml = '';

    if (showProd) {
      // 기간 전체 요약 KPI
      const sumScanned = P.dailyStats.reduce((a, d) => a + d.scanned_qty, 0);
      const sumBatches = P.dailyStats.reduce((a, d) => a + d.batch_count, 0);
      const sumManMin = P.dailyStats.reduce((a, d) => a + d.total_man_min, 0);
      const uniqueWorkers = new Set((P.workerStats || []).map((w) => String(w.worker_id || w.worker_name))).size;
      const periodOverallUph = sumManMin > 0 ? Math.round((sumScanned / sumManMin) * 60) : 0;

      prodSectionHtml = `
        <!-- 생산성 기간 조회 & 엑셀 다운로드 바 -->
        <div class="ptl-control-bar" style="margin-bottom:12px;">
          <div class="ptl-ctrl-left">
            <strong style="font-size:13px;color:var(--ms-navy);">생산성 조회 기간</strong>
            <input type="date" id="ptl-st-from" value="${esc(P.statsStartDate)}" style="height:30px;padding:0 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
            <span style="color:var(--text-muted);font-weight:700;">~</span>
            <input type="date" id="ptl-st-to" value="${esc(P.statsEndDate)}" style="height:30px;padding:0 8px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
            <button class="btn btn-primary btn-sm" onclick="window._ptl.applyStatsRange()">조회</button>
            <button class="btn btn-outline btn-sm" onclick="window._ptl.setStatsPreset('TODAY')">오늘</button>
            <button class="btn btn-outline btn-sm" onclick="window._ptl.setStatsPreset('WEEK')">최근 7일</button>
            <button class="btn btn-outline btn-sm" onclick="window._ptl.setStatsPreset('MONTH')">이번 달</button>
          </div>
          <div class="ptl-ctrl-right">
            <span style="font-size:11.5px;color:var(--text-muted);">
              기간 합계: <strong style="color:var(--ms-navy);">${sumScanned.toLocaleString()}개</strong> ·
              ${sumBatches}배치 · 실투입 ${uniqueWorkers}명 ·
              <strong style="color:#047857;">전체 ${periodOverallUph.toLocaleString()} /h</strong>
            </span>
            <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="window._ptl.exportProductivityExcel()">생산성 엑셀(.xlsx)</button>
          </div>
        </div>

        <!-- 1계층: 일별 전체 생산성 -->
        <div id="ptl-tbl-daily-wrap" style="margin-bottom:14px;"></div>

        <!-- 2계층: 그룹별 생산성 (Loadkey 배치별) -->
        <div id="ptl-tbl-batch-wrap" style="margin-bottom:14px;"></div>

        <!-- 3계층: 개별 생산성 (작업자별) -->
        <div id="ptl-tbl-worker-wrap"></div>
      `;
    }

    wrap.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <strong style="font-size:13.5px;color:var(--ms-navy);">PTL 1~8동 실시간 현황</strong>
        <button class="btn btn-outline btn-sm" onclick="window._ptl.refreshStatus()">새로고침</button>
      </div>
      <div class="ptl-dash-grid">${cardsHtml}</div>
      ${prodSectionHtml}
    `;

    if (showProd) renderProductivityTables();
  }

  function renderProductivityTables() {
    if (!canViewProductivity() || !window.MWMS_TABLE) return;

    // 1계층: 일별 전체 생산성
    window.MWMS_TABLE.render('ptl-tbl-daily-wrap', {
      tableId: 'ptl_prod_daily',
      maxHeight: '280px',
      emptyText: '해당 기간의 일별 전체 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">1. 일별 전체 생산성</strong>',
      toolbarRightHtml: '<span style="font-size:11px;color:var(--text-muted);">※ 실제 스캔 참여 인원만 집계 · 휴게 차감 · 장기 아카이브 자동 병합</span>',
      rows: P.dailyStats,
      columns: [
        { key: 'work_date', label: '작업일자', width: 112, renderHtml: (r) => `<strong>${esc(r.work_date)}</strong>` },
        { key: 'batch_count', label: '배치 수', width: 92, sortType: 'num', renderHtml: (r) => `<strong>${r.batch_count}건</strong> <span style="font-size:11px;color:var(--text-muted);">(완료 ${r.done_batch_count})</span>` },
        { key: 'scanned_qty', label: '총 분류 수량', width: 120, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;">${r.scanned_qty.toLocaleString()}개</strong>` },
        { key: 'shortage_qty', label: '결품 수량', width: 88, sortType: 'num', renderHtml: (r) => `<span style="color:${r.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};font-weight:700;">${r.shortage_qty}</span>` },
        { key: 'worker_count', label: '실투입 인원', width: 96, sortType: 'num', renderHtml: (r) => `<strong>${r.worker_count}명</strong>` },
        { key: 'total_man_min', label: '총 투입 공수', width: 115, sortType: 'num', getValue: (r) => r.total_man_min, renderHtml: (r) => r.total_man_min > 0 ? fmtMins(r.total_man_min) : '-' },
        { key: 'overall_uph', label: '일별 전체 UPH (인당)', width: 145, sortType: 'num', renderHtml: (r) => `<span class="ptl-uph-pill" style="background:#ECFDF5;color:#047857;">${r.overall_uph.toLocaleString()} /h</span>` },
        { key: 'avg_batch_uph', label: '배치 평균 UPH', width: 125, sortType: 'num', renderHtml: (r) => `<span class="ptl-uph-pill">${r.avg_batch_uph.toLocaleString()} /h</span>` }
      ]
    });

    // 2계층: 그룹별 생산성 (Loadkey 배치별)
    const batchRows = (P.batchStats || []).map((bs) => {
      const m = calcBatchProductivityMetrics(bs);
      return Object.assign({}, bs, {
        _workDate: m.workDate,
        _workerCount: m.workerCount,
        _workerNames: m.workerNames,
        _scannedQty: m.scannedQty,
        _pureElapsedMin: m.pureElapsedMin,
        _totalManMin: m.totalManMin,
        _lineUph: m.lineUph,
        _perWorkerUph: m.perWorkerUph,
        _pct: m.pct,
        _timeRange: `${formatHM(bs.first_scan_at)} ~ ${formatHM(bs.last_scan_at)}`
      });
    });

    window.MWMS_TABLE.render('ptl-tbl-batch-wrap', {
      tableId: 'ptl_prod_batch',
      maxHeight: '340px',
      emptyText: '해당 기간의 Loadkey 배치 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">2. Loadkey 배치별 생산성 (그룹별)</strong>',
      toolbarRightHtml: '<span style="font-size:11px;color:var(--text-muted);">※ 헤더 클릭: 필터·정렬 / 경계 드래그: 너비 조정</span>',
      rows: batchRows,
      columns: [
        { key: '_workDate', label: '일자', width: 102 },
        { key: 'zone_id', label: '동', width: 72, renderHtml: (r) => `<strong>${esc(r.zone_id)}</strong>` },
        { key: 'loadkey', label: 'Loadkey', width: 120, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-weight:800;">${esc(r.loadkey)}</span>` },
        { key: 'status', label: '상태', width: 88, renderHtml: (r) => renderBatchStatusBadge(r.status) },
        { key: '_scannedQty', label: '분류 / 지시', width: 135, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.scanned_qty).toLocaleString()}</strong> / ${Number(r.total_qty).toLocaleString()} (${r._pct}%)` },
        { key: '_workerCount', label: '실투입 인원', width: 165, sortType: 'num', getTitle: (r) => r._workerNames || '실스캔 없음', renderHtml: (r) => `<strong>${r._workerCount}명</strong>${r._workerNames ? ` <span style="font-size:10.5px;color:var(--text-muted);">${esc(r._workerNames)}</span>` : ''}` },
        { key: '_timeRange', label: '스캔 시간대', width: 112 },
        { key: '_pureElapsedMin', label: '순수 경과', width: 92, sortType: 'num', renderHtml: (r) => r._pureElapsedMin > 0 ? fmtMins(r._pureElapsedMin) : '-' },
        { key: '_totalManMin', label: '총 공수', width: 92, sortType: 'num', renderHtml: (r) => r._totalManMin > 0 ? fmtMins(r._totalManMin) : '-' },
        { key: '_lineUph', label: '배치 전체 UPH', width: 112, sortType: 'num', renderHtml: (r) => `<span class="ptl-uph-pill" style="background:#ECFDF5;color:#047857;">${r._lineUph.toLocaleString()} /h</span>` },
        { key: '_perWorkerUph', label: '인당 평균 UPH', width: 112, sortType: 'num', renderHtml: (r) => `<span class="ptl-uph-pill">${r._perWorkerUph.toLocaleString()} /h</span>` }
      ]
    });

    // 3계층: 개별 생산성 (작업자별)
    const workerRows = (P.workerStats || []).map((s) => {
      const m = calcWorkerRowMetrics(s);
      return Object.assign({}, s, {
        _workDate: m.workDate,
        _zonesTxt: (s.zones || []).join(', ') || '-',
        _lkCnt: (s.loadkeys || []).length,
        _netQty: m.netQty,
        _startHM: formatHM(s.start_at),
        _endHM: formatHM(s.end_at),
        _totalMin: m.totalMin,
        _breakMin: m.breakMin,
        _pureMin: m.pureMin,
        _uph: m.uph
      });
    });

    window.MWMS_TABLE.render('ptl-tbl-worker-wrap', {
      tableId: 'ptl_prod_worker',
      maxHeight: '360px',
      emptyText: '해당 기간의 작업자별 분류 실적이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">3. 작업자별 분류 생산성 (개별)</strong>',
      toolbarRightHtml: '<span style="font-size:11px;color:var(--text-muted);">※ OSO 설정 휴게/점심 시간 자동 차감</span>',
      rows: workerRows,
      columns: [
        { key: '_workDate', label: '일자', width: 102 },
        { key: 'worker_name', label: '작업자', width: 150, getValue: (r) => `${r.worker_name} (${r.worker_id})`, renderHtml: (r) => `<strong>${esc(r.worker_name)}</strong> <span style="font-size:11px;color:var(--text-muted);">(${esc(r.worker_id)})</span>` },
        { key: '_zonesTxt', label: '작업 동', width: 110 },
        { key: '_lkCnt', label: 'Loadkey 수', width: 90, sortType: 'num', renderHtml: (r) => `${r._lkCnt}건` },
        { key: '_netQty', label: '분류 수량', width: 120, sortType: 'num', renderHtml: (r) => `<strong>${r._netQty.toLocaleString()}개</strong>${r.undo_qty > 0 ? ` <span style="color:var(--text-muted);font-size:11px;">(취소 ${r.undo_qty})</span>` : ''}` },
        { key: '_startHM', label: '시작', width: 72 },
        { key: '_endHM', label: '종료', width: 72 },
        { key: '_totalMin', label: '총 경과', width: 88, sortType: 'num', renderHtml: (r) => fmtMins(r._totalMin) },
        { key: '_breakMin', label: '휴게 차감', width: 86, sortType: 'num', renderHtml: (r) => `<span style="color:var(--text-sub);">${r._breakMin > 0 ? `-${r._breakMin}분` : '0분'}</span>` },
        { key: '_pureMin', label: '순수 작업시간', width: 102, sortType: 'num', renderHtml: (r) => `<strong>${fmtMins(r._pureMin)}</strong>` },
        { key: '_uph', label: '개인 UPH', width: 105, sortType: 'num', renderHtml: (r) => `<span class="ptl-uph-pill">${r._uph.toLocaleString()} /h</span>` }
      ]
    });
  }

  function exportProductivityExcel() {
    if (!canViewProductivity()) return;
    if (!window.MWMS_TABLE) return;
    if (!P.dailyStats.length && !P.batchStats.length && !P.workerStats.length) {
      toast('다운로드할 생산성 데이터가 없습니다.', 'err');
      return;
    }

    const sh1Rows = P.dailyStats.map((d) => [
      d.work_date, d.batch_count, d.done_batch_count, d.total_qty, d.scanned_qty,
      d.shortage_qty, d.worker_count, d.total_man_min, d.overall_uph, d.avg_batch_uph
    ]);

    const sh2Rows = (P.batchStats || []).map((bs) => {
      const m = calcBatchProductivityMetrics(bs);
      return [
        m.workDate, bs.zone_id, String(bs.loadkey || ''), bs.status,
        Number(bs.total_qty) || 0, Number(bs.scanned_qty) || 0, Number(bs.shortage_qty) || 0,
        m.pct, m.workerCount, m.workerNames,
        formatHM(bs.first_scan_at), formatHM(bs.last_scan_at),
        m.pureElapsedMin, m.totalManMin, m.lineUph, m.perWorkerUph
      ];
    });

    const sh3Rows = (P.workerStats || []).map((s) => {
      const m = calcWorkerRowMetrics(s);
      return [
        m.workDate, String(s.worker_id || ''), String(s.worker_name || ''),
        (s.zones || []).join(', '), (s.loadkeys || []).length, m.netQty, Number(s.undo_qty) || 0,
        formatHM(s.start_at), formatHM(s.end_at), m.totalMin, m.breakMin, m.pureMin, m.uph
      ];
    });

    const fname = `PTL_생산성_${P.statsStartDate}_${P.statsEndDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_일별_전체생산성',
        headers: ['작업일자', '배치 수', '완료 배치', '총 지시수량', '총 분류수량', '결품수량', '실투입 인원', '총 투입공수(분)', '일별 전체 UPH(인당)', '배치 평균 UPH'],
        rows: sh1Rows,
        textCols: [0],
        colWidths: [13, 10, 10, 12, 12, 10, 11, 14, 18, 14]
      },
      {
        name: '2_배치별_생산성',
        headers: ['작업일자', '동', 'Loadkey', '상태', '지시수량', '분류수량', '결품수량', '진행률(%)', '실투입 인원', '참여 작업자', '시작시각', '종료시각', '순수경과(분)', '총공수(분)', '배치 전체 UPH', '인당 평균 UPH'],
        rows: sh2Rows,
        textCols: [0, 1, 2],
        colWidths: [12, 8, 14, 13, 10, 10, 10, 10, 11, 28, 10, 10, 12, 12, 14, 14]
      },
      {
        name: '3_작업자별_생산성',
        headers: ['작업일자', '작업자ID', '작업자명', '작업 동', 'Loadkey 수', '분류수량', '취소건수', '시작시각', '종료시각', '총경과(분)', '휴게차감(분)', '순수시간(분)', '개인 UPH'],
        rows: sh3Rows,
        textCols: [0, 1],
        colWidths: [12, 12, 12, 16, 11, 10, 10, 10, 10, 11, 12, 12, 12]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  }

  // ================= 탭 3: 배치 이력 (목록 · Loadkey 상세 이력 · Orderkey/SKU 추적) =================
  async function loadHistoryTab() {
    const wrap = document.getElementById('ptl-body-HISTORY');
    if (!wrap) return;
    P.historyDetailBatch = null;
    wrap.innerHTML = '<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">배치 이력을 불러오는 중입니다...</div>';

    try {
      const rows = await window.sceFetch(
        `ptl_batches?storerkey=eq.${encodeURIComponent(P.storerkey)}&order=started_at.desc&limit=80`
      );
      P.historyRows = rows || [];
      renderHistoryTabUI();
    } catch (err) {
      wrap.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">조회 실패: ${esc(err.message)}</div>`;
    }
  }

  function renderHistoryTabUI() {
    if (P.historyDetailBatch) {
      renderHistoryDetailUI();
      return;
    }

    const wrap = document.getElementById('ptl-body-HISTORY');
    if (!wrap) return;
    const q = (P.historyQuery || '').trim().toLowerCase();
    const list = P.historyRows.filter((b) => !q || `${b.zone_id} ${b.loadkey} ${b.created_by || ''}`.toLowerCase().includes(q));
    const canDelete = canDeleteBatchRole();
    const traceHtml = renderHistoryTraceBoxHtml();

    wrap.innerHTML = `
      ${traceHtml}
      <div id="ptl-history-list-mt"></div>
    `;

    if (window.MWMS_TABLE) {
      window.MWMS_TABLE.render('ptl-history-list-mt', {
        tableId: 'ptl_history_list',
        maxHeight: '64vh',
        emptyText: '배치 이력이 없습니다.',
        toolbarLeftHtml: `
          <strong style="color:var(--ms-navy);">최근 Loadkey 배치 이력</strong>
          <input type="text" value="${esc(P.historyQuery)}" placeholder="동 / Loadkey 검색" style="height:28px;width:155px;padding:0 9px;border:1px solid var(--border);border-radius:4px;font-size:12px;" oninput="window._ptl.filterHistory(this.value)">
          <span style="font-size:11px;color:var(--text-muted);">※ Loadkey 클릭 시 상세 이동</span>
        `,
        toolbarRightHtml: `
          <input type="text" id="ptl-trace-input" value="${esc(P.historyTraceQuery)}" placeholder="Orderkey 또는 SKU 바로 추적" style="height:28px;width:205px;padding:0 9px;border:1.5px solid #38BDF8;border-radius:4px;font-size:12px;font-weight:700;" onkeydown="if(event.key==='Enter') window._ptl.runHistoryTrace()">
          <button class="btn btn-primary btn-sm" onclick="window._ptl.runHistoryTrace()">추적 조회</button>
          <button class="btn btn-outline btn-sm" onclick="window._ptl.refreshHistory()">새로고침</button>
        `,
        rows: list,
        columns: [
          { key: 'zone_id', label: '동', width: 72, renderHtml: (b) => `<strong>${esc(b.zone_id)}</strong>` },
          { key: 'loadkey', label: 'Loadkey', width: 125, renderHtml: (b) => `<button class="ptl-lk-link" onclick="window._ptl.openHistoryDetail('${esc(b.id)}')" title="클릭하여 토트·품목·스캔 상세 이력 보기">${esc(b.loadkey)}</button>` },
          { key: 'status', label: '상태', width: 92, renderHtml: (b) => renderBatchStatusBadge(b.status) },
          { key: 'total_totes', label: '토트', width: 90, sortType: 'num', getValue: (b) => `${b.completed_totes}/${b.total_totes}`, renderHtml: (b) => `${b.completed_totes} / ${b.total_totes}` },
          {
            key: 'scanned_qty', label: '수량', width: 145, sortType: 'num',
            renderHtml: (b) => {
              const pct = b.total_qty > 0 ? Math.min(100, Math.round(((b.scanned_qty + b.shortage_qty) / b.total_qty) * 100)) : 0;
              return `<strong>${b.scanned_qty.toLocaleString()}</strong> / ${b.total_qty.toLocaleString()} (${pct}%)`;
            }
          },
          { key: 'shortage_qty', label: '결품', width: 68, sortType: 'num', renderHtml: (b) => `<span style="color:${b.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};font-weight:700;">${b.shortage_qty}</span>` },
          { key: 'created_by', label: '조회자', width: 95, getValue: (b) => b.created_by || '-' },
          { key: 'started_at', label: '시작 일시', width: 138, getValue: (b) => formatDT(b.started_at), renderHtml: (b) => `<span style="color:var(--text-sub);">${formatDT(b.started_at)}</span>` },
          { key: 'completed_at', label: '완료 일시', width: 138, getValue: (b) => formatDT(b.completed_at), renderHtml: (b) => `<span style="color:var(--text-sub);">${formatDT(b.completed_at)}</span>` },
          {
            key: '_actions', label: '관리', width: 268, filterable: false,
            getValue: () => '',
            renderHtml: (b) => `<div style="display:flex;gap:4px;flex-wrap:wrap;">
              <button class="btn btn-navy btn-sm" onclick="window._ptl.openHistoryDetail('${esc(b.id)}')">상세</button>
              <button class="btn btn-outline btn-sm" onclick="window._ptl.printHistoryBatch('${esc(b.id)}')">라벨</button>
              <button class="btn btn-outline btn-sm" onclick="window._ptl.inspectHistoryShortage('${esc(b.id)}')">미투입/결품</button>
              ${(b.status === 'SHORTAGE_DONE' || b.shortage_qty > 0) ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.confirmShortageRollback('${esc(b.id)}')">롤백</button>` : ''}
              ${canDelete ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.deleteBatch('${esc(b.id)}')">삭제</button>` : ''}
            </div>`
          }
        ]
      });
    }
  }

  function renderHistoryTraceBoxHtml() {
    const tr = P.historyTraceResults;
    if (!tr) return '';

    const toteRowsHtml = (tr.totes || []).map((t) => {
      const b = tr.batchMap[t.batch_id] || {};
      const loc = window.PTL_CORE.getSlotLocationInfo(t.slot_no);
      return `<tr>
        <td><strong>${esc(b.zone_id || '-')}</strong></td>
        <td>${b.id ? `<button class="ptl-lk-link" onclick="window._ptl.openHistoryDetail('${esc(b.id)}','${esc(t.orderkey)}')">${esc(b.loadkey || '-')}</button>` : '-'}</td>
        <td><strong>${t.slot_no}번</strong> <span style="font-size:11px;color:var(--text-sub);">(${esc(loc.side + ' ' + loc.tierLabel)})</span></td>
        <td style="font-family:Consolas,monospace;font-weight:800;">${esc(t.orderkey)}</td>
        <td>${esc(t.userdefine02 || '-')}</td>
        <td><strong>${t.scanned_qty}</strong> / ${t.total_qty}${t.shortage_qty > 0 ? ` <span style="color:#EA580C;">(결품 ${t.shortage_qty})</span>` : ''}</td>
        <td>${esc(t.last_worker_name || '-')}</td>
        <td style="color:var(--text-sub);">${formatDT(t.last_scanned_at || b.started_at)}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="empty-row">일치하는 토트(Orderkey)가 없습니다.</td></tr>';

    const logRowsHtml = (tr.logs || []).map((l) => {
      const b = tr.batchMap[l.batch_id] || {};
      const isUndo = l.delta < 0 || l.is_undone;
      return `<tr style="${isUndo ? 'opacity:0.6;background:#FEF2F2;' : ''}">
        <td style="color:var(--text-sub);">${formatDT(l.created_at)}</td>
        <td><strong>${esc(l.zone_id || b.zone_id || '-')}</strong></td>
        <td>${b.id ? `<button class="ptl-lk-link" onclick="window._ptl.openHistoryDetail('${esc(b.id)}','${esc(l.orderkey)}')">${esc(b.loadkey || '-')}</button>` : '-'}</td>
        <td><strong>${l.slot_no}번</strong></td>
        <td style="font-family:Consolas,monospace;">${esc(l.orderkey)}</td>
        <td style="font-family:Consolas,monospace;font-weight:700;">${esc(l.sku)}</td>
        <td style="font-family:Consolas,monospace;font-size:11px;">${esc(l.lot)}</td>
        <td><strong>${esc(l.worker_name)}</strong></td>
        <td>${l.delta > 0 ? (l.is_undone ? '<span class="badge badge-inactive">취소됨</span>' : '<span class="badge badge-active">+1</span>') : '<span class="badge badge-inactive">-1 취소</span>'}</td>
        <td style="font-family:Consolas,monospace;font-size:10.5px;max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(l.raw_barcode || '')}">${esc(l.raw_barcode || '-')}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="10" class="empty-row">일치하는 스캔 로그가 없습니다.</td></tr>';

    return `
      <div class="ptl-trace-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:6px;">
          <strong style="font-size:13px;color:var(--ms-navy);">Orderkey / SKU 추적 결과: "${esc(tr.query)}" (토트 ${tr.totes.length}건 · 스캔 로그 ${tr.logs.length}건)</strong>
          <button class="btn btn-outline btn-sm" onclick="window._ptl.clearHistoryTrace()">추적 닫기</button>
        </div>
        ${tr.totes.length > 0 ? `
          <div style="font-size:11.5px;font-weight:800;color:var(--ms-navy);margin-bottom:4px;">매칭 토트 (Loadkey 클릭 시 해당 배치 상세로 이동)</div>
          <div class="table-card" style="margin-bottom:10px;">
            <div class="table-scroll" style="max-height:170px;">
              <table>
                <thead><tr><th>동</th><th>Loadkey</th><th>토트</th><th>Orderkey</th><th>브랜드</th><th>투입/지시</th><th>최종 작업자</th><th>최종 시각</th></tr></thead>
                <tbody>${toteRowsHtml}</tbody>
              </table>
            </div>
          </div>
        ` : ''}
        <div style="font-size:11.5px;font-weight:800;color:var(--ms-navy);margin-bottom:4px;">스캔 · 취소 이력 (최신 100건)</div>
        <div class="table-card">
          <div class="table-scroll" style="max-height:240px;">
            <table>
              <thead><tr><th>시각</th><th>동</th><th>Loadkey</th><th>토트</th><th>Orderkey</th><th>SKU</th><th>LOT</th><th>작업자</th><th>구분</th><th>원본 바코드</th></tr></thead>
              <tbody>${logRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  async function runHistoryTrace() {
    const inp = document.getElementById('ptl-trace-input');
    const rawQ = (inp ? inp.value : P.historyTraceQuery || '').trim();
    P.historyTraceQuery = rawQ;
    if (!rawQ) {
      toast('추적할 Orderkey 또는 SKU를 입력해 주세요.', 'err');
      return;
    }
    const cleanQ = rawQ.replace(/[,()*]/g, '').trim();
    if (!cleanQ) return;

    const enc = encodeURIComponent(`*${cleanQ}*`);
    try {
      const [totes, logs] = await Promise.all([
        window.sceFetch(`ptl_totes?orderkey=ilike.${enc}&order=id.desc&limit=50`).catch(() => []),
        window.sceFetch(`ptl_scan_logs?or=(orderkey.ilike.${enc},sku.ilike.${enc})&order=id.desc&limit=100`).catch(() => [])
      ]);

      const batchIdSet = new Set();
      (totes || []).forEach((t) => t.batch_id && batchIdSet.add(t.batch_id));
      (logs || []).forEach((l) => l.batch_id && batchIdSet.add(l.batch_id));

      const batchMap = {};
      if (batchIdSet.size > 0) {
        const idList = Array.from(batchIdSet).map((id) => `"${String(id).replace(/"/g, '')}"`).join(',');
        const batches = await window.sceFetch(
          `ptl_batches?storerkey=eq.${encodeURIComponent(P.storerkey)}&id=in.(${encodeURIComponent(idList)})`
        ).catch(() => []);
        (batches || []).forEach((b) => { batchMap[b.id] = b; });
      }

      const filteredTotes = (totes || []).filter((t) => !!batchMap[t.batch_id]);
      const filteredLogs = (logs || []).filter((l) => !!batchMap[l.batch_id]);

      P.historyTraceResults = {
        query: rawQ,
        totes: filteredTotes,
        logs: filteredLogs,
        batchMap
      };
      renderHistoryTabUI();
    } catch (err) {
      toast('추적 조회 실패: ' + err.message, 'err');
    }
  }

  function clearHistoryTrace() {
    P.historyTraceResults = null;
    P.historyTraceQuery = '';
    renderHistoryTabUI();
  }

  async function openHistoryDetail(batchId, initialFilter) {
    const wrap = document.getElementById('ptl-body-HISTORY');
    if (!wrap) return;

    let batch = P.historyRows.find((x) => x.id === batchId) || null;
    if (!batch && P.historyTraceResults && P.historyTraceResults.batchMap[batchId]) {
      batch = P.historyTraceResults.batchMap[batchId];
    }
    if (!batch) {
      try {
        const rows = await window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(batchId)}&limit=1`);
        batch = (rows && rows.length) ? rows[0] : null;
      } catch (e) {}
    }
    if (!batch) {
      toast('해당 배치 정보를 찾을 수 없습니다.', 'err');
      return;
    }

    P.historyDetailBatch = batch;
    P.historyDetailFilter = initialFilter ? String(initialFilter) : '';
    P.historyDetailTab = initialFilter ? 'LOGS' : 'TOTES';

    wrap.innerHTML = `<div class="table-card" style="padding:32px;text-align:center;color:var(--text-muted);">[${esc(batch.zone_id)}] Loadkey <strong>${esc(batch.loadkey)}</strong> 상세 이력을 불러오는 중입니다...</div>`;

    try {
      const [freshBatchArr, totes, items, logs] = await Promise.all([
        window.sceFetch(`ptl_batches?id=eq.${encodeURIComponent(batchId)}&limit=1`).catch(() => []),
        window.sceFetch(`ptl_totes?batch_id=eq.${encodeURIComponent(batchId)}&order=slot_no.asc&limit=500`),
        window.sceFetch(`ptl_items?batch_id=eq.${encodeURIComponent(batchId)}&order=slot_no.asc,id.asc&limit=2000`),
        window.sceFetch(`ptl_scan_logs?batch_id=eq.${encodeURIComponent(batchId)}&order=id.desc&limit=2000`)
      ]);

      if (freshBatchArr && freshBatchArr.length) P.historyDetailBatch = freshBatchArr[0];
      P.historyDetailTotes = totes || [];
      P.historyDetailItems = items || [];
      P.historyDetailLogs = logs || [];
      renderHistoryDetailUI();
    } catch (err) {
      wrap.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">
        상세 이력 조회 실패: ${esc(err.message)}<br><br>
        <button class="btn btn-outline btn-sm" onclick="window._ptl.closeHistoryDetail()">◀ 배치 목록으로</button>
      </div>`;
    }
  }

  function closeHistoryDetail() {
    P.historyDetailBatch = null;
    P.historyDetailFilter = '';
    renderHistoryTabUI();
  }

  function switchHistoryDetailTab(tab) {
    P.historyDetailTab = tab;
    renderHistoryDetailUI();
  }

  function filterHistoryDetail(q) {
    P.historyDetailFilter = q;
    renderHistoryDetailTableOnly();
  }

  function jumpToToteLogs(orderkey) {
    P.historyDetailFilter = String(orderkey || '');
    P.historyDetailTab = 'LOGS';
    renderHistoryDetailUI();
  }

  function renderHistoryDetailProdPillHtml() {
    if (!canViewProductivity()) return '';
    const validLogs = (P.historyDetailLogs || []).filter((l) => l.delta === 1 && !l.is_undone && l.barcode_type !== 'ADMIN_EDIT');
    if (!validLogs.length) return '';
    const wMap = new Map();
    let minAll = null, maxAll = null;
    validLogs.forEach((l) => {
      const t = l.created_at;
      if (!minAll || t < minAll) minAll = t;
      if (!maxAll || t > maxAll) maxAll = t;
      const wid = String(l.worker_id || l.worker_name || 'PC');
      let rec = wMap.get(wid);
      if (!rec) { rec = { name: l.worker_name || wid, qty: 0, first: t, last: t }; wMap.set(wid, rec); }
      rec.qty += 1;
      if (t < rec.first) rec.first = t;
      if (t > rec.last) rec.last = t;
    });
    const wCount = wMap.size;
    let totalManMin = 0;
    wMap.forEach((rec) => {
      const tot = Math.max(1, Math.round((new Date(rec.last) - new Date(rec.first)) / 60000));
      const brk = calcBreakOverlapMinutes(rec.first, rec.last);
      totalManMin += Math.max(1, tot - brk);
    });
    const elTot = Math.max(1, Math.round((new Date(maxAll) - new Date(minAll)) / 60000));
    const elBrk = calcBreakOverlapMinutes(minAll, maxAll);
    const pureEl = Math.max(1, elTot - elBrk);
    const lineUph = Math.round((validLogs.length / pureEl) * 60);
    const avgUph = totalManMin > 0 ? Math.round((validLogs.length / totalManMin) * 60) : 0;
    return `<span class="ptl-uph-pill" style="background:#ECFDF5;color:#047857;font-size:11.5px;" title="실제 스캔 참여 인원만 집계 (휴게 차감)">실투입 ${wCount}명 · 전체 ${lineUph.toLocaleString()}/h · 인당 ${avgUph.toLocaleString()}/h</span>`;
  }

  function renderHistoryDetailUI() {
    const wrap = document.getElementById('ptl-body-HISTORY');
    const b = P.historyDetailBatch;
    if (!wrap || !b) return;

    const pct = b.total_qty > 0 ? Math.min(100, Math.round(((b.scanned_qty + b.shortage_qty) / b.total_qty) * 100)) : 0;

    wrap.innerHTML = `
      <div class="ptl-hd-bar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm" onclick="window._ptl.closeHistoryDetail()">◀ 배치 목록</button>
          <span class="ptl-zone-badge" style="font-size:12.5px;padding:4px 10px;">${esc(b.zone_id)}</span>
          <strong style="font-size:16px;font-family:Consolas,monospace;color:var(--ms-navy);">${esc(b.loadkey)}</strong>
          ${renderBatchStatusBadge(b.status)}
          <span style="font-size:12.5px;color:var(--text-sub);font-weight:700;">
            분류 <strong style="color:#0369A1;">${b.scanned_qty.toLocaleString()}</strong> / ${b.total_qty.toLocaleString()}개 (${pct}%) ·
            토트 <strong>${b.completed_totes}/${b.total_totes}</strong>
            ${b.shortage_qty > 0 ? ` · <strong style="color:#EA580C;">결품 ${b.shortage_qty}개</strong>` : ''}
          </span>
          <span style="font-size:11.5px;color:var(--text-muted);">
            시작: ${formatDT(b.started_at)} / 완료: ${formatDT(b.completed_at)}
          </span>
          ${renderHistoryDetailProdPillHtml()}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-navy btn-sm" onclick="window._ptl.printCurrentHistoryDetail()">라벨 출력</button>
          <button class="btn btn-outline btn-sm" onclick="window._ptl.inspectCurrentHistoryShortage()">미투입/결품</button>
          ${(b.status === 'SHORTAGE_DONE' || b.shortage_qty > 0) ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.confirmShortageRollback('${esc(b.id)}')">결품 롤백</button>` : ''}
          ${canDeleteBatchRole() ? `<button class="btn btn-danger-outline btn-sm" onclick="window._ptl.deleteBatch('${esc(b.id)}')">배치 삭제</button>` : ''}
          <button class="btn btn-outline btn-sm" onclick="window._ptl.openHistoryDetail('${esc(b.id)}')">새로고침</button>
        </div>
      </div>

      <div class="ptl-hd-subtabs">
        <div class="ptl-hd-tab-group">
          <button class="ptl-hd-tab ${P.historyDetailTab === 'TOTES' ? 'active' : ''}" onclick="window._ptl.switchHistoryDetailTab('TOTES')">토트별 현황 (${P.historyDetailTotes.length})</button>
          <button class="ptl-hd-tab ${P.historyDetailTab === 'ITEMS' ? 'active' : ''}" onclick="window._ptl.switchHistoryDetailTab('ITEMS')">품목 상세 (${P.historyDetailItems.length})</button>
          <button class="ptl-hd-tab ${P.historyDetailTab === 'LOGS' ? 'active' : ''}" onclick="window._ptl.switchHistoryDetailTab('LOGS')">스캔 로그 (${P.historyDetailLogs.length})</button>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <input type="text" id="ptl-hd-filter" value="${esc(P.historyDetailFilter)}" placeholder="순번 / Orderkey / SKU / LOT / 작업자 검색" style="height:30px;width:270px;padding:0 10px;border:1.5px solid #93C5FD;border-radius:4px;font-size:12px;" oninput="window._ptl.filterHistoryDetail(this.value)">
          ${P.historyDetailFilter ? '<button class="btn btn-outline btn-sm" onclick="window._ptl.clearHistoryDetailFilter()">초기화</button>' : ''}
        </div>
      </div>

      <div id="ptl-hd-table-wrap"></div>
    `;

    renderHistoryDetailTableOnly();
  }

  function renderHistoryDetailTableOnly() {
    const box = document.getElementById('ptl-hd-table-wrap');
    if (!box || !window.MWMS_TABLE) return;
    const q = (P.historyDetailFilter || '').trim().toLowerCase();

    if (P.historyDetailTab === 'TOTES') {
      const list = P.historyDetailTotes
        .filter((t) => !q || `${t.slot_no} ${t.slot_no}번 ${t.orderkey} ${t.userdefine02 || ''} ${t.last_worker_name || ''}`.toLowerCase().includes(q))
        .map((t) => {
          const loc = window.PTL_CORE.getSlotLocationInfo(t.slot_no);
          return Object.assign({}, t, {
            _locTxt: `${loc.side} ${loc.cartLabel} ${loc.tierLabel}`,
            _stTxt: (t.shortage_qty > 0 && t.is_done) ? '결품' : (t.is_done ? '완료' : '미완료')
          });
        });

      window.MWMS_TABLE.render(box, {
        tableId: 'ptl_hd_totes',
        maxHeight: '62vh',
        emptyText: '조건에 맞는 토트가 없습니다.',
        toolbarLeftHtml: '<strong style="color:var(--ms-navy);">토트별 현황</strong>',
        rows: list,
        columns: [
          { key: 'slot_no', label: '순번', width: 74, sortType: 'num', renderHtml: (t) => `<strong>${t.slot_no}번</strong>` },
          { key: '_locTxt', label: '위치', width: 135 },
          { key: 'orderkey', label: 'Orderkey', width: 132, renderHtml: (t) => `<button class="ptl-lk-link" onclick="window._ptl.jumpToToteLogs('${esc(t.orderkey)}')" title="이 Orderkey 스캔 로그 보기">${esc(t.orderkey)}</button>` },
          { key: 'userdefine02', label: '브랜드', width: 88, getValue: (t) => t.userdefine02 || '-' },
          { key: 'orderdate', label: '주문일', width: 100, getValue: (t) => t.orderdate || '-' },
          {
            key: '_stTxt', label: '상태', width: 78,
            renderHtml: (t) => (t.shortage_qty > 0 && t.is_done)
              ? '<span class="badge" style="background:#FFEDD5;color:#9A3412;">결품</span>'
              : (t.is_done ? '<span class="badge" style="background:#475569;color:#FFFFFF;">완료</span>' : '<span class="badge badge-manager">미완료</span>')
          },
          { key: 'scanned_qty', label: '투입/지시', width: 95, sortType: 'num', renderHtml: (t) => `<strong>${t.scanned_qty}</strong> / ${t.total_qty}` },
          { key: 'shortage_qty', label: '결품', width: 68, sortType: 'num', renderHtml: (t) => `<span style="color:${t.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};font-weight:700;">${t.shortage_qty}</span>` },
          { key: 'last_worker_name', label: '최종 작업자', width: 105, getValue: (t) => t.last_worker_name || '-' },
          { key: 'last_scanned_at', label: '최종 스캔', width: 136, getValue: (t) => formatDT(t.last_scanned_at), renderHtml: (t) => `<span style="color:var(--text-sub);">${formatDT(t.last_scanned_at)}</span>` },
          { key: '_trace', label: '추적', width: 92, filterable: false, getValue: () => '', renderHtml: (t) => `<button class="btn btn-outline btn-sm" onclick="window._ptl.jumpToToteLogs('${esc(t.orderkey)}')">스캔 로그</button>` }
        ]
      });
    } else if (P.historyDetailTab === 'ITEMS') {
      const u = getUser();
      const canEdit = (u.role === 'ADMIN' || u.role === 'MANAGER');
      const list = P.historyDetailItems
        .filter((it) => !q || `${it.slot_no} ${it.slot_no}번 ${it.orderkey} ${it.sku} ${it.lot} ${it.lottable12 || ''} ${it.lottable06 || ''}`.toLowerCase().includes(q))
        .map((it) => Object.assign({}, it, { _rem: Math.max(0, it.qty - it.scanned_qty - it.shortage_qty) }));

      const cols = [
        { key: 'slot_no', label: '순번', width: 72, sortType: 'num', renderHtml: (it) => `<strong>${it.slot_no}번</strong>` },
        { key: 'orderkey', label: 'Orderkey', width: 128, renderHtml: (it) => `<button class="ptl-lk-link" onclick="window._ptl.jumpToToteLogs('${esc(it.orderkey)}')">${esc(it.orderkey)}</button>` },
        { key: 'sku', label: 'SKU', width: 138, renderHtml: (it) => `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(it.sku)}</span>` },
        { key: 'lot', label: 'LOT', width: 112, renderHtml: (it) => `<span style="font-family:Consolas,monospace;font-size:11.5px;">${esc(it.lot)}</span>` },
        { key: 'season', label: 'Season', width: 82, getValue: (it) => it.season || '-' },
        { key: 'lottable12', label: 'O/N', width: 90, getValue: (it) => it.lottable12 || '-' },
        { key: 'lottable06', label: '원산지', width: 74, getValue: (it) => it.lottable06 || '-', renderHtml: (it) => `<strong>${esc(it.lottable06 || '-')}</strong>` },
        { key: 'qty', label: '지시', width: 68, sortType: 'num', renderHtml: (it) => `<strong>${it.qty}</strong>` },
        { key: 'scanned_qty', label: '투입', width: 68, sortType: 'num', renderHtml: (it) => `<span style="color:#0369A1;font-weight:800;">${it.scanned_qty}</span>` },
        { key: 'shortage_qty', label: '결품', width: 68, sortType: 'num', renderHtml: (it) => `<span style="color:${it.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};font-weight:700;">${it.shortage_qty}</span>` },
        { key: '_rem', label: '미투입', width: 72, sortType: 'num', renderHtml: (it) => `<span style="color:${it._rem > 0 ? '#B91C1C' : '#64748B'};font-weight:800;">${it._rem}</span>` }
      ];
      if (canEdit) {
        cols.push({ key: '_edit', label: '수정', width: 72, filterable: false, getValue: () => '', renderHtml: (it) => `<button class="btn btn-outline btn-sm" onclick="window._ptl.openEditItemModal(${it.id})">편집</button>` });
      }

      window.MWMS_TABLE.render(box, {
        tableId: 'ptl_hd_items',
        maxHeight: '62vh',
        emptyText: '조건에 맞는 품목이 없습니다.',
        toolbarLeftHtml: '<strong style="color:var(--ms-navy);">품목 상세</strong>',
        rows: list,
        columns: cols
      });
    } else {
      const list = P.historyDetailLogs
        .filter((l) => !q || `${l.slot_no} ${l.slot_no}번 ${l.orderkey} ${l.sku} ${l.lot} ${l.worker_name} ${l.worker_id} ${l.raw_barcode || ''}`.toLowerCase().includes(q))
        .map((l) => Object.assign({}, l, {
          _timeTxt: `${formatDT(l.created_at).slice(5)}:${String(new Date(l.created_at).getSeconds()).padStart(2, '0')}`,
          _kindTxt: l.delta < 0 ? '-1 취소' : (l.is_undone ? '취소됨' : '+1')
        }));

      window.MWMS_TABLE.render(box, {
        tableId: 'ptl_hd_logs',
        maxHeight: '62vh',
        emptyText: '조건에 맞는 스캔 로그가 없습니다.',
        toolbarLeftHtml: '<strong style="color:var(--ms-navy);">스캔 · 취소 로그</strong>',
        getRowStyle: (l) => (l.delta < 0 || l.is_undone) ? 'opacity:0.6;background:#FEF2F2;' : '',
        rows: list,
        columns: [
          { key: '_timeTxt', label: '스캔 시각', width: 122, renderHtml: (l) => `<span style="color:var(--text-sub);">${esc(l._timeTxt)}</span>` },
          { key: 'slot_no', label: '순번', width: 70, sortType: 'num', renderHtml: (l) => `<strong>${l.slot_no}번</strong>` },
          { key: 'orderkey', label: 'Orderkey', width: 122, renderHtml: (l) => `<span style="font-family:Consolas,monospace;">${esc(l.orderkey)}</span>` },
          { key: 'sku', label: 'SKU', width: 136, renderHtml: (l) => `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(l.sku)}</span>` },
          { key: 'lot', label: 'LOT', width: 108, renderHtml: (l) => `<span style="font-family:Consolas,monospace;font-size:11px;">${esc(l.lot)}</span>` },
          { key: 'barcode_type', label: '유형', width: 88, getValue: (l) => l.barcode_type || '-' },
          {
            key: 'worker_name', label: '작업자', width: 108,
            renderHtml: (l) => {
              const wColor = window.PTL_CORE.getWorkerColor(l.worker_name);
              return `<span style="display:inline-flex;align-items:center;gap:4px;"><span class="ptl-worker-dot" style="background:${wColor};"></span><strong>${esc(l.worker_name)}</strong></span>`;
            }
          },
          {
            key: '_kindTxt', label: '구분', width: 78,
            renderHtml: (l) => l.delta < 0
              ? '<span class="badge badge-inactive">-1 취소</span>'
              : (l.is_undone ? '<span class="badge badge-inactive">취소됨</span>' : '<span class="badge badge-active">+1</span>')
          },
          { key: 'raw_barcode', label: '원본 바코드', width: 205, getValue: (l) => l.raw_barcode || '-', renderHtml: (l) => `<span style="font-family:Consolas,monospace;font-size:10.5px;">${esc(l.raw_barcode || '-')}</span>` }
        ]
      });
    }
  }

  function ensureEditItemModal() {
    if (document.getElementById('modal-ptl-edit-item')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ptl-edit-item';
    div.innerHTML = `
      <div class="modal" style="max-width:440px;">
        <div class="modal-hd">
          <span>품목 수량 직접 편집</span>
          <button class="modal-close" onclick="closeModal('modal-ptl-edit-item')">&times;</button>
        </div>
        <div class="modal-bd">
          <div id="ptl-ei-info" style="background:#F8FAFC;border:1px solid var(--border-light);border-radius:5px;padding:10px 12px;margin-bottom:12px;font-size:12.5px;line-height:1.6;"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px;">
            <div class="form-group" style="margin-bottom:0;">
              <label>투입 수량</label>
              <input type="number" id="ptl-ei-scanned" class="form-control" min="0">
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label>결품 수량</label>
              <input type="number" id="ptl-ei-shortage" class="form-control" min="0">
            </div>
          </div>
          <div style="font-size:11.5px;color:var(--text-muted);line-height:1.5;">
            • 다른 Loadkey가 진행 중이어도 동 현황에 영향을 주지 않고 이 배치 데이터만 안전하게 수정합니다.<br>
            • 투입 + 결품 합계는 지시 수량을 초과할 수 없으며, 수정 내역은 스캔 로그(ADMIN_EDIT)에 기록됩니다.
          </div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ptl-edit-item')">취소</button>
          <button class="btn btn-primary" onclick="window._ptl.submitEditItemQty()">수량 저장</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function openEditItemModal(itemId) {
    const it = P.historyDetailItems.find((x) => Number(x.id) === Number(itemId));
    if (!it) return;
    P.editItemTarget = it;
    ensureEditItemModal();
    document.getElementById('ptl-ei-info').innerHTML =
      `<strong>${it.slot_no}번 토트</strong> · Orderkey: <span style="font-family:Consolas,monospace;">${esc(it.orderkey)}</span><br>` +
      `SKU: <strong style="font-family:Consolas,monospace;">${esc(it.sku)}</strong> · LOT: <span style="font-family:Consolas,monospace;">${esc(it.lot)}</span><br>` +
      `지시 수량: <strong style="color:var(--ms-navy);">${it.qty}개</strong> (현재 투입 ${it.scanned_qty} / 결품 ${it.shortage_qty})`;
    const scInp = document.getElementById('ptl-ei-scanned');
    const shInp = document.getElementById('ptl-ei-shortage');
    scInp.max = it.qty;
    shInp.max = it.qty;
    scInp.value = it.scanned_qty;
    shInp.value = it.shortage_qty;
    window.openModal('modal-ptl-edit-item');
  }

  async function submitEditItemQty() {
    const it = P.editItemTarget;
    if (!it) return;
    const newScanned = parseInt(document.getElementById('ptl-ei-scanned').value, 10);
    const newShortage = parseInt(document.getElementById('ptl-ei-shortage').value, 10);
    if (isNaN(newScanned) || isNaN(newShortage) || newScanned < 0 || newShortage < 0) {
      toast('0 이상의 숫자를 입력해 주세요.', 'err');
      return;
    }
    if ((newScanned + newShortage) > it.qty) {
      toast(`투입(${newScanned}) + 결품(${newShortage}) 합계가 지시 수량(${it.qty})을 초과합니다.`, 'err');
      return;
    }
    try {
      const u = getUser();
      const res = await window.sceFetch('rpc/ptl_edit_item_qty', {
        method: 'POST',
        body: JSON.stringify({
          p_item_id: it.id,
          p_new_scanned_qty: newScanned,
          p_new_shortage_qty: newShortage,
          p_editor_id: u.login_id || 'ADMIN',
          p_editor_name: u.display_name || u.login_id || '관리자'
        })
      });
      if (!res || !res.ok) {
        toast((res && res.message) ? res.message : '수량 편집 실패', 'err');
        return;
      }
      window.closeModal('modal-ptl-edit-item');
      toast(`${it.slot_no}번 토트(${it.sku}) 수량이 수정되었습니다.`);
      if (P.historyDetailBatch) {
        const curTab = P.historyDetailTab;
        const curFilter = P.historyDetailFilter;
        await openHistoryDetail(P.historyDetailBatch.id);
        P.historyDetailTab = curTab;
        P.historyDetailFilter = curFilter;
        renderHistoryDetailUI();
      }
    } catch (err) {
      toast('수량 편집 실패: ' + err.message, 'err');
    }
  }

  async function printHistoryBatch(batchId) {
    const b = P.historyRows.find((x) => x.id === batchId);
    if (!b) return;
    try {
      const totes = await window.sceFetch(`ptl_totes?batch_id=eq.${encodeURIComponent(batchId)}&order=slot_no.asc&limit=500`);
      openPrintModal(b, totes || []);
    } catch (err) {
      toast('토트 조회 실패: ' + err.message, 'err');
    }
  }

  // ================= 모달 4: PTL 통합 설정 (동별 설정 / 라벨 / 국가코드) =================
  function ensureSettingsModal() {
    if (document.getElementById('modal-ptl-settings')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-ptl-settings';
    div.innerHTML = `
      <div class="modal" style="max-width:780px;width:95vw;">
        <div class="modal-hd">
          <span>Manual PTL 설정</span>
          <button class="modal-close" onclick="closeModal('modal-ptl-settings')">&times;</button>
        </div>
        <div class="modal-bd" style="max-height:78vh;">
          <div class="ptl-set-tabs">
            <button id="ptl-st-zones" class="ptl-set-tab" onclick="window._ptl.switchSettingsTab('zones')">동별 운영 설정</button>
            <button id="ptl-st-alloc" class="ptl-set-tab" onclick="window._ptl.switchSettingsTab('alloc')">토트 배치 설정</button>
            <button id="ptl-st-game" class="ptl-set-tab" onclick="window._ptl.switchSettingsTab('game')">게임 모드</button>
            <button id="ptl-st-label" class="ptl-set-tab" onclick="window._ptl.switchSettingsTab('label')">라벨 인쇄 설정</button>
            <button id="ptl-st-country" class="ptl-set-tab" onclick="window._ptl.switchSettingsTab('country')">국가코드 매핑</button>
          </div>
          <div id="ptl-settings-body"></div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-ptl-settings')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  async function openSettings(tab) {
    ensureSettingsModal();
    await loadPtlConfigs();
    const isAdmin = getUser().role === 'ADMIN';
    const gmTabBtn = document.getElementById('ptl-st-game');
    if (gmTabBtn) gmTabBtn.style.display = isAdmin ? '' : 'none';
    window.openModal('modal-ptl-settings');
    const targetTab = (tab === 'game' && !isAdmin) ? 'zones' : (tab || 'zones');
    switchSettingsTab(targetTab);
  }

  function switchSettingsTab(tab) {
    const isAdmin = getUser().role === 'ADMIN';
    if (tab === 'game' && !isAdmin) tab = 'zones';
    ['zones', 'alloc', 'game', 'label', 'country'].forEach((t) => {
      const btn = document.getElementById('ptl-st-' + t);
      if (btn) btn.className = 'ptl-set-tab' + (t === tab ? ' active' : '');
    });
    if (tab === 'zones') renderSettingsZones();
    else if (tab === 'alloc') renderSettingsAlloc();
    else if (tab === 'game') renderSettingsGame();
    else if (tab === 'label') renderSettingsLabel();
    else renderSettingsCountry();
  }

  function renderSettingsZones() {
    const body = document.getElementById('ptl-settings-body');
    const showGameCol = !!(P.gameCfg && P.gameCfg.enabled === true);
    const rowsHtml = ZONE_IDS.map((zId) => {
      const z = P.zonesMap[zId] || { zone_id: zId, zone_name: zId, auto_print_label: false, labelless_mode: false, game_mode_enabled: false };
      return `<tr>
        <td><strong>${esc(z.zone_name)}</strong> (${esc(z.zone_id)})</td>
        <td style="text-align:center;">
          <input type="checkbox" ${z.auto_print_label ? 'checked' : ''} onchange="window._ptl.saveZoneFlag('${zId}','auto_print_label',this.checked)">
        </td>
        ${showGameCol ? `<td style="text-align:center;">
          <input type="checkbox" ${z.game_mode_enabled ? 'checked' : ''} onchange="window._ptl.saveZoneFlag('${zId}','game_mode_enabled',this.checked)">
        </td>` : ''}
        <td style="text-align:center;color:var(--text-muted);">
          <span class="badge badge-worker">${z.labelless_mode ? '활성' : '2단계 예정'}</span>
        </td>
      </tr>`;
    }).join('');

    body.innerHTML = `
      <p style="font-size:12px;color:var(--text-sub);margin-bottom:10px;line-height:1.5;">
        • <strong>PC 유선 스캔</strong>은 작업자 본인 실적 집계를 위해 상단 <strong>[PDA 스캔 열기]</strong> 화면에서 개인 ID로 로그인해 사용합니다.<br>
        • <strong>Loadkey 조회 직후 라벨 자동 출력</strong>은 공용 프린터 1대 환경에서의 혼선을 막기 위해 기본 OFF입니다.
      </p>
      <div class="table-card">
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>PTL 동</th>
                <th style="text-align:center;">조회 직후 라벨 자동 출력</th>
                ${showGameCol ? '<th style="text-align:center;">동별 게임모드</th>' : ''}
                <th style="text-align:center;">무라벨 도킹 모드</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderSettingsGame() {
    const body = document.getElementById('ptl-settings-body');
    const g = Object.assign({}, DEFAULT_GAME_CFG, P.gameCfg || {});
    const curSound = GAME_SOUND_PRESETS.some((s) => s.id === g.milestone_sound) ? g.milestone_sound : 'FANFARE';
    const curDensity = ['LOW', 'BALANCED', 'HIGH'].includes(g.ember_density) ? g.ember_density : 'BALANCED';

    const soundRadiosHtml = GAME_SOUND_PRESETS.map((s) => `
      <label class="ptl-alloc-opt" style="padding:7px 10px;">
        <input type="radio" name="ptl-gm-sound" value="${s.id}" ${curSound === s.id ? 'checked' : ''} onchange="window._ptl.previewGameSound(10)">
        <div style="flex:1;">
          <strong>${esc(s.label)}</strong>
          <span>${esc(s.desc)}</span>
        </div>
      </label>
    `).join('');

    body.innerHTML = `
      <div>
        <div class="ptl-alloc-summary">
          <strong>게임 모드 마스터 설정 (ADMIN 전용 · 기본 비활성):</strong> 여기서 활성화하면 각 PTL 동(1~8동) 현황 화면에 <strong>[게임모드] 체크박스</strong>가 나타나 동별로 자유롭게 켜고 끌 수 있습니다.
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">1. 기본 동작 및 화염 · 불씨 이펙트 (적황 폭염)</div>
          <label class="ptl-alloc-opt">
            <input type="checkbox" id="ptl-gm-en" ${g.enabled === true ? 'checked' : ''}>
            <div>
              <strong>게임 모드 기능 공개 (마스터 활성화)</strong>
              <span>활성화 후 각 동 화면에서 [게임모드] 체크박스를 켠 동의 PDA에만 콤보·화염·마감 점수·별점이 표시됩니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="checkbox" id="ptl-gm-fire" ${g.fire_effect !== false ? 'checked' : ''}>
            <div>
              <strong>외곽 리얼 화염 테두리 (Canvas 2D 적황 폭염)</strong>
              <span>연속 콤보 단계에 따라 PDA 스캔 카드 4면 테두리에 불꽃이 단계적으로 타오릅니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="checkbox" id="ptl-gm-ember" ${g.ember_effect !== false ? 'checked' : ''}>
            <div>
              <strong>번호판 내부 상승 불씨 (은은한 원형 불씨)</strong>
              <span>번호판 하단에서 숫자 뒤쪽으로 부드러운 불씨가 떠오릅니다.</span>
            </div>
          </label>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:8px;padding:7px 10px;background:#fff;border:1px solid #CBD5E1;border-radius:5px;">
            <span style="font-size:12px;font-weight:800;color:var(--ms-navy);">내부 불씨 양:</span>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ptl-gm-density" value="LOW" ${curDensity === 'LOW' ? 'checked' : ''}> 적음 (눈 피로 최소)
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ptl-gm-density" value="BALANCED" ${curDensity === 'BALANCED' ? 'checked' : ''}> 균형 (기본)
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ptl-gm-density" value="HIGH" ${curDensity === 'HIGH' ? 'checked' : ''}> 풍성
            </label>
          </div>
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">2. 레벨업 콤보 단계 및 기준 설정</div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px;">
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:var(--ms-navy);margin-bottom:4px;">콤보 유지 (초)</label>
              <input type="number" id="ptl-gm-sec" class="form-control" value="${Number(g.combo_sec) || 6}" min="2" max="30">
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#C2410C;margin-bottom:4px;">Lv.1 시작 콤보</label>
              <input type="number" id="ptl-gm-lv1" class="form-control" value="${Number(g.lv1_combo) || 5}" min="2" max="50">
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#DC2626;margin-bottom:4px;">Lv.2 시작 콤보</label>
              <input type="number" id="ptl-gm-lv2" class="form-control" value="${Number(g.lv2_combo) || 15}" min="3" max="100">
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:#991B1B;margin-bottom:4px;">Lv.3 FEVER 콤보</label>
              <input type="number" id="ptl-gm-lv3" class="form-control" value="${Number(g.lv3_combo) || 30}" min="4" max="200">
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;">
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:var(--ms-navy);margin-bottom:4px;">★★☆ 기준 UPH</label>
              <input type="number" id="ptl-gm-s2" class="form-control" value="${Number(g.star2_uph) || 120}" min="20" max="1000">
            </div>
            <div>
              <label style="display:block;font-size:11.5px;font-weight:700;color:var(--ms-navy);margin-bottom:4px;">★★★ 기준 UPH</label>
              <input type="number" id="ptl-gm-s3" class="form-control" value="${Number(g.star3_uph) || 180}" min="30" max="1500">
            </div>
          </div>
        </div>

        <div class="ptl-alloc-group">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <div class="ptl-alloc-group-title" style="margin-bottom:0;">3. 콤보 달성 효과음 (10 · 20 · 30 · 50 · 100 콤보)</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline btn-sm" onclick="window._ptl.previewGameSound(10)">▶ 10콤보</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="window._ptl.previewGameSound(20)">▶ 20콤보</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="window._ptl.previewGameSound(30)">▶ 30+콤보</button>
            </div>
          </div>
          ${soundRadiosHtml}
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">4. 마감 점수 · 별점 집계 기준</div>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-gm-mode" value="PERSONAL" ${g.score_mode !== 'TEAM' ? 'checked' : ''}>
            <div>
              <strong>개인 기준 (기본)</strong>
              <span>해당 Loadkey에서 본인 작업자 ID로 스캔한 수량·정확도·UPH·최고 콤보를 기준으로 개인 점수와 별점을 표시합니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-gm-mode" value="TEAM" ${g.score_mode === 'TEAM' ? 'checked' : ''}>
            <div>
              <strong>배치 공동 기준</strong>
              <span>해당 Loadkey 전체 참여 인원의 합산 수량·정확도·UPH를 기준으로 공동 점수와 별점을 표시합니다.</span>
            </div>
          </label>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn btn-outline" onclick="window._ptl.resetGameConfig()">기본값 복원</button>
          <button class="btn btn-primary" onclick="window._ptl.saveGameConfig()">게임 설정 저장</button>
        </div>
      </div>
    `;
  }

  function previewGameSound(comboVal) {
    const sel = document.querySelector('input[name="ptl-gm-sound"]:checked');
    const presetId = sel ? sel.value : (P.gameCfg.milestone_sound || 'FANFARE');
    if (presetId === 'OFF') {
      toast('효과음이 꺼짐(OFF)으로 선택되어 있습니다.');
      return;
    }
    playGameMilestoneSound(presetId, comboVal || 10);
  }

  async function saveGameConfig(overrideCfg) {
    if (getUser().role !== 'ADMIN') {
      toast('게임 모드 설정은 ADMIN 계정만 변경할 수 있습니다.', 'err');
      return;
    }
    let nextCfg = overrideCfg;
    if (!nextCfg) {
      const modeEl = document.querySelector('input[name="ptl-gm-mode"]:checked');
      const densityEl = document.querySelector('input[name="ptl-gm-density"]:checked');
      const soundEl = document.querySelector('input[name="ptl-gm-sound"]:checked');
      const lv1 = Math.max(2, parseInt(document.getElementById('ptl-gm-lv1')?.value, 10) || 5);
      const lv2 = Math.max(3, parseInt(document.getElementById('ptl-gm-lv2')?.value, 10) || 15);
      const lv3 = Math.max(4, parseInt(document.getElementById('ptl-gm-lv3')?.value, 10) || 30);
      if (!(lv1 < lv2 && lv2 < lv3)) {
        toast('레벨업 콤보는 Lv.1 < Lv.2 < Lv.3 순서로 입력해 주세요.', 'err');
        return;
      }
      nextCfg = {
        enabled: !!document.getElementById('ptl-gm-en')?.checked,
        fire_effect: !!document.getElementById('ptl-gm-fire')?.checked,
        ember_effect: !!document.getElementById('ptl-gm-ember')?.checked,
        ember_density: (densityEl && ['LOW', 'BALANCED', 'HIGH'].includes(densityEl.value)) ? densityEl.value : 'BALANCED',
        combo_sec: Math.max(2, Math.min(30, parseInt(document.getElementById('ptl-gm-sec')?.value, 10) || 6)),
        lv1_combo: lv1,
        lv2_combo: lv2,
        lv3_combo: lv3,
        milestone_sound: (soundEl && GAME_SOUND_PRESETS.some((s) => s.id === soundEl.value)) ? soundEl.value : 'FANFARE',
        star2_uph: Math.max(20, parseInt(document.getElementById('ptl-gm-s2')?.value, 10) || 120),
        star3_uph: Math.max(30, parseInt(document.getElementById('ptl-gm-s3')?.value, 10) || 180),
        score_mode: (modeEl && modeEl.value === 'TEAM') ? 'TEAM' : 'PERSONAL'
      };
    }
    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs?on_conflict=config_key', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'PTL_GAME_CONFIG',
          config_value: nextCfg,
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      P.gameCfg = Object.assign({}, DEFAULT_GAME_CFG, nextCfg);
      renderSettingsGame();
      if (P.currentTab === 'BOARD') renderBoardTab();
      toast('게임 모드 설정이 저장되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function saveZoneFlag(zoneId, field, val) {
    try {
      const patch = { updated_at: new Date().toISOString() };
      patch[field] = !!val;
      await window.sceFetch(`ptl_zones?zone_id=eq.${encodeURIComponent(zoneId)}`, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify(patch)
      });
      if (P.zonesMap[zoneId]) P.zonesMap[zoneId][field] = !!val;
      if (zoneId === P.currentZoneId && P.currentTab === 'BOARD') renderBoardTab();
      toast(`${zoneId} 설정이 저장되었습니다.`);
    } catch (err) {
      toast('설정 저장 실패: ' + err.message, 'err');
    }
  }

  function renderSettingsAlloc() {
    const body = document.getElementById('ptl-settings-body');
    const c = Object.assign({}, DEFAULT_ALLOC_CFG, P.allocCfg || {});
    const u = getUser();
    const isAdmin = (u.role === 'ADMIN');
    const sideBal = (c.side_balance === 'BALANCED' || c.side_balance === 'RIGHT_FIRST' || c.side_balance === 'RIGHT_FULL')
      ? c.side_balance
      : 'RIGHT_FULL';
    const dollyScope = (c.dolly_scope === 'OFF' || c.dolly_scope === 'ALL_CARTS' || c.dolly_scope === 'CART1_ONLY')
      ? c.dolly_scope
      : 'CART1_ONLY';
    const dollyMax = Number(c.dolly_max_count) === 1 ? 1 : 2;
    const dollyLim = dollyScope === 'OFF' ? 0 : dollyMax * 6;

    body.innerHTML = `
      <div>
        <div class="ptl-alloc-summary">
          <strong>기본 배치 원칙:</strong> 주문 총 수량이 많은 순서대로 <strong>6단 → 1단</strong> 순으로 배치하며, 기본값은 <strong>우측 완전 우선 + 31~42건 개별 돌리 세로 배치</strong>입니다.<br>
          • <strong>1~30건:</strong> L카트1 단독 &nbsp;|&nbsp;
          • <strong>${dollyLim > 0 ? `31~${30 + dollyLim}건: L카트1 + L카트2 돌리 ${dollyMax}대(6,16,26,36,46,56…)` : '31~60건: 우측 2대(L카트1·2)'}</strong><br>
          • <strong>${dollyLim > 0 ? `${31 + dollyLim}~60건:` : '31~60건:'}</strong> 우측 2대(L카트1·2) 우선 사용 &nbsp;|&nbsp;
          • <strong>61건~:</strong> 좌측 카트(L카트3·4) 확장 (121건 초과분은 보조 토트)
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">1. 좌·우 물량 배분</div>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-side" value="RIGHT_FULL" ${sideBal === 'RIGHT_FULL' ? 'checked' : ''}>
            <div>
              <strong>우측 완전 우선 (기본 · 권장)</strong>
              <span>우측 카트(L카트1 → L카트2, 최대 60토트)를 먼저 채운 뒤 초과 시에만 좌측 카트(L카트3 → L카트4)를 사용합니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-side" value="RIGHT_FIRST" ${sideBal === 'RIGHT_FIRST' ? 'checked' : ''}>
            <div>
              <strong>단별 우측 → 좌측</strong>
              <span>같은 단(6→1단) 안에서 우측을 먼저 채운 뒤 바로 좌측으로 넘어갑니다. (31~60건은 전방 L카트1·3 사용)</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-side" value="BALANCED" ${sideBal === 'BALANCED' ? 'checked' : ''}>
            <div>
              <strong>좌·우 균등 교차</strong>
              <span>다량 주문을 좌·우 카트에 번갈아 배정해 양쪽 총 수량을 균등하게 맞춥니다. (2인 협업 시 유용)</span>
            </div>
          </label>
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">2. 소량 초과 시 개별 돌리 세로 배치 (바닥 1단부터 적재 · 다량 주문 상단 배정)</div>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-dolly" value="CART1_ONLY" ${dollyScope === 'CART1_ONLY' ? 'checked' : ''}>
            <div>
              <strong>31~42건 구간만 돌리 사용 (기본 · 권장)</strong>
              <span>L카트1(30칸) 초과분이 1~${dollyMax * 6}개일 때 L카트2 1~${dollyMax}열에 1단(바닥)부터 쌓고, 그중 수량이 많은 주문이 위 단에 오도록 배치합니다. (예: 39건 → 6~56 + 37,47,57)</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-dolly" value="ALL_CARTS" ${dollyScope === 'ALL_CARTS' ? 'checked' : ''}>
            <div>
              <strong>모든 카트 초과 구간 적용 (31~42 / 61~72 / 91~102건)</strong>
              <span>카트 1·2·3대 만차 후 1~${dollyMax * 6}개 초과 시마다 다음 카트 앞줄에 돌리 세로 스택으로 배치합니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-dolly" value="OFF" ${dollyScope === 'OFF' ? 'checked' : ''}>
            <div>
              <strong>돌리 배치 사용 안 함</strong>
              <span>31건부터 일반 카트 배치 순서로 배정합니다.</span>
            </div>
          </label>
          <div style="display:flex;align-items:center;gap:10px;margin-top:8px;padding:6px 10px;background:#fff;border:1px solid #CBD5E1;border-radius:5px;">
            <span style="font-size:12px;font-weight:800;color:var(--ms-navy);">돌리 최대 허용 수량:</span>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ptl-ac-dolly-cnt" value="1" ${dollyMax === 1 ? 'checked' : ''}> 1돌리 (6토트)
            </label>
            <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:700;cursor:pointer;">
              <input type="radio" name="ptl-ac-dolly-cnt" value="2" ${dollyMax !== 1 ? 'checked' : ''}> 2돌리 (12토트 · 기본)
            </label>
          </div>
        </div>

        <div class="ptl-alloc-group">
          <div class="ptl-alloc-group-title">3. 카트 내부 채움 순서 &amp; 동선 최적화</div>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-fill" value="FRONT_FIRST" ${c.cart_fill_order !== 'TIER_FIRST' ? 'checked' : ''}>
            <div>
              <strong>전방 카트 우선 (기본)</strong>
              <span>같은 쪽에서도 PC와 가까운 앞쪽 카트(L카트1 / L카트3)를 6→1단까지 먼저 채운 뒤 뒤쪽 카트(L카트2 / L카트4)로 확장합니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt">
            <input type="radio" name="ptl-ac-fill" value="TIER_FIRST" ${c.cart_fill_order === 'TIER_FIRST' ? 'checked' : ''}>
            <div>
              <strong>단(높이) 일괄 우선</strong>
              <span>앞/뒤 카트 구분 없이 같은 쪽의 6단 전체(예: 1~10번)를 먼저 채운 뒤 5단으로 내려가 상단 배치를 극대화합니다.</span>
            </div>
          </label>
          <label class="ptl-alloc-opt" style="margin-top:8px;">
            <input type="checkbox" id="ptl-ac-sku" ${c.sku_grouping !== false ? 'checked' : ''}>
            <div>
              <strong>공통 SKU 인접 배치 (권장 · 기본 ON)</strong>
              <span>동일 수량대 주문 중 겹치는 SKU가 많은 주문끼리 인접 토트에 묶어 연속 스캔 동선을 단축합니다.</span>
            </div>
          </label>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--text-muted);">※ 저장 후 새로 조회하는 Loadkey부터 적용됩니다.</span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${isAdmin ? '<button class="btn btn-navy" onclick="window._ptl.saveAllocDefault()">현재 설정을 기본값으로 저장</button>' : ''}
            <button class="btn btn-outline" onclick="window._ptl.resetAllocDefault()">기본값 복원</button>
            <button class="btn btn-primary" onclick="window._ptl.saveAllocConfig()">배치 설정 저장</button>
          </div>
        </div>
      </div>
    `;
  }

  function readAllocFormValues() {
    const fillEl = document.querySelector('input[name="ptl-ac-fill"]:checked');
    const sideEl = document.querySelector('input[name="ptl-ac-side"]:checked');
    const dollyEl = document.querySelector('input[name="ptl-ac-dolly"]:checked');
    const dollyCntEl = document.querySelector('input[name="ptl-ac-dolly-cnt"]:checked');
    const skuEl = document.getElementById('ptl-ac-sku');
    return {
      cart_fill_order: (fillEl && fillEl.value === 'TIER_FIRST') ? 'TIER_FIRST' : 'FRONT_FIRST',
      side_balance: (sideEl && ['RIGHT_FULL', 'RIGHT_FIRST', 'BALANCED'].includes(sideEl.value)) ? sideEl.value : 'RIGHT_FULL',
      dolly_scope: (dollyEl && ['CART1_ONLY', 'ALL_CARTS', 'OFF'].includes(dollyEl.value)) ? dollyEl.value : 'CART1_ONLY',
      dolly_max_count: (dollyCntEl && dollyCntEl.value === '1') ? 1 : 2,
      sku_grouping: skuEl ? !!skuEl.checked : true
    };
  }

  async function saveAllocConfig(overrideCfg) {
    const nextCfg = overrideCfg || readAllocFormValues();
    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs?on_conflict=config_key', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'PTL_ALLOC_CONFIG',
          config_value: nextCfg,
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      P.allocCfg = Object.assign({}, P.allocDefaultCfg, nextCfg);
      renderSettingsAlloc();
      toast(overrideCfg ? '관리자 기본값으로 복원되었습니다.' : '토트 배치 설정이 저장되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function saveAllocDefault() {
    const u = getUser();
    if (u.role !== 'ADMIN') {
      toast('기본값 저장은 ADMIN 계정만 가능합니다.', 'err');
      return;
    }
    const nextDef = readAllocFormValues();
    try {
      const nowIso = new Date().toISOString();
      await Promise.all([
        window.sceFetch('oso_ui_configs?on_conflict=config_key', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            config_key: 'PTL_ALLOC_DEFAULT',
            config_value: nextDef,
            updated_by: u.login_id || '',
            updated_at: nowIso
          })
        }),
        window.sceFetch('oso_ui_configs?on_conflict=config_key', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({
            config_key: 'PTL_ALLOC_CONFIG',
            config_value: nextDef,
            updated_by: u.login_id || '',
            updated_at: nowIso
          })
        })
      ]);
      P.allocDefaultCfg = Object.assign({}, DEFAULT_ALLOC_CFG, nextDef);
      P.allocCfg = Object.assign({}, P.allocDefaultCfg);
      renderSettingsAlloc();
      toast('현재 토트 배치 설정이 전체 기본값으로 저장되었습니다.');
    } catch (err) {
      toast('기본값 저장 실패: ' + err.message, 'err');
    }
  }

  function renderSettingsLabel() {
    const body = document.getElementById('ptl-settings-body');
    const c = P.labelCfg;
    body.innerHTML = `
      <div style="max-width:460px;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
          <div class="form-group" style="margin-bottom:0;">
            <label>용지 가로 (mm)</label>
            <input type="number" id="ptl-lc-w" class="form-control" value="${c.label_w}" min="30" max="150">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label>용지 세로 (mm)</label>
            <input type="number" id="ptl-lc-h" class="form-control" value="${c.label_h}" min="20" max="150">
          </div>
        </div>
        <div class="form-group">
          <label style="display:flex;align-items:center;gap:7px;cursor:pointer;">
            <input type="checkbox" id="ptl-lc-hdr" ${c.include_header ? 'checked' : ''}>
            <span>일괄 출력 시 맨 첫 장에 <strong>동 구분 헤더 라벨</strong> 기본 포함</span>
          </label>
        </div>
        <div class="form-group">
          <label style="display:flex;align-items:center;gap:7px;cursor:pointer;">
            <input type="checkbox" id="ptl-lc-loc" ${c.show_location ? 'checked' : ''}>
            <span>LOC 아래에 위치·수량 보조 표기 (예: 우측 6단 · Q:3)</span>
          </label>
        </div>
        <div class="form-group">
          <label style="display:flex;align-items:center;gap:7px;cursor:pointer;">
            <input type="checkbox" id="ptl-lc-bd" ${c.use_border ? 'checked' : ''}>
            <span>미리보기 테두리 표시</span>
          </label>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-primary" onclick="window._ptl.saveLabelConfig()">라벨 설정 저장</button>
          <button class="btn btn-outline" onclick="document.getElementById('ptl-lc-w').value=75;document.getElementById('ptl-lc-h').value=50;">75×50 기본값 입력</button>
        </div>
      </div>
    `;
  }

  async function saveLabelConfig() {
    const nextCfg = {
      label_w: parseInt(document.getElementById('ptl-lc-w').value, 10) || 75,
      label_h: parseInt(document.getElementById('ptl-lc-h').value, 10) || 50,
      include_header: !!document.getElementById('ptl-lc-hdr').checked,
      show_location: !!document.getElementById('ptl-lc-loc').checked,
      use_border: !!document.getElementById('ptl-lc-bd').checked
    };
    try {
      const u = getUser();
      await window.sceFetch('oso_ui_configs?on_conflict=config_key', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'PTL_LABEL_CONFIG',
          config_value: nextCfg,
          updated_by: u.login_id || '',
          updated_at: new Date().toISOString()
        })
      });
      P.labelCfg = nextCfg;
      toast('라벨 인쇄 설정이 저장되었습니다.');
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  function renderSettingsCountry() {
    const body = document.getElementById('ptl-settings-body');
    const ovRows = P.countryOverrideRows.map((r) => `
      <tr>
        <td><strong>${esc(r.num_code)}</strong></td>
        <td><strong>${esc(r.alpha2)}</strong></td>
        <td>${esc(r.note || '-')}</td>
        <td style="width:76px;"><button class="btn btn-danger-outline btn-sm" onclick="window._ptl.delCountryOverride('${esc(r.num_code)}')">삭제</button></td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="empty-row">등록된 예외 국가코드가 없습니다. (기본 ISO 3166-1 249개국 자동 적용 중)</td></tr>';

    body.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;background:#F8FAFC;padding:10px;border:1px solid var(--border);border-radius:5px;">
        <div>
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">3자리 숫자코드</label>
          <input type="text" id="ptl-co-num" class="form-control" style="height:32px;width:110px;" placeholder="예: 156" maxlength="3">
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">2자리 코드</label>
          <input type="text" id="ptl-co-a2" class="form-control" style="height:32px;width:90px;text-transform:uppercase;" placeholder="예: CN" maxlength="2">
        </div>
        <div style="flex:1;min-width:140px;">
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">비고</label>
          <input type="text" id="ptl-co-note" class="form-control" style="height:32px;" placeholder="예: 중국 예외 코드">
        </div>
        <button class="btn btn-primary" onclick="window._ptl.addCountryOverride()">추가 / 덮어쓰기</button>
      </div>

      <div class="table-card" style="margin-bottom:12px;">
        <div class="table-toolbar"><span>사용자 예외 매핑 (${P.countryOverrideRows.length}건)</span></div>
        <div class="table-scroll" style="max-height:190px;">
          <table>
            <thead><tr><th>숫자코드</th><th>Alpha-2</th><th>비고</th><th>관리</th></tr></thead>
            <tbody>${ovRows}</tbody>
          </table>
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;font-size:12px;color:var(--text-sub);">
        <span>내장 ISO 코드 빠른 확인:</span>
        <input type="text" id="ptl-iso-test" class="form-control" style="height:30px;width:120px;" placeholder="예: 156, 704" oninput="window._ptl.testIsoCode(this.value)">
        <strong id="ptl-iso-res" style="color:var(--ms-navy);">156 → CN</strong>
      </div>
    `;
  }

  async function addCountryOverride() {
    const num_code = (document.getElementById('ptl-co-num')?.value || '').trim();
    const alpha2 = (document.getElementById('ptl-co-a2')?.value || '').trim().toUpperCase();
    const note = (document.getElementById('ptl-co-note')?.value || '').trim();
    if (!/^\d{3}$/.test(num_code) || !/^[A-Z]{2}$/.test(alpha2)) {
      toast('숫자 3자리(예: 156)와 영문 2자리(예: CN)를 정확히 입력해 주세요.', 'err');
      return;
    }
    try {
      await window.sceFetch('ptl_country_overrides', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ num_code, alpha2, note, updated_at: new Date().toISOString() })
      });
      await loadPtlConfigs();
      renderSettingsCountry();
      toast(`${num_code} → ${alpha2} 매핑이 저장되었습니다.`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  }

  async function delCountryOverride(numCode) {
    try {
      await window.sceFetch(`ptl_country_overrides?num_code=eq.${encodeURIComponent(numCode)}`, { method: 'DELETE' });
      await loadPtlConfigs();
      renderSettingsCountry();
      toast(`${numCode} 예외 매핑 삭제됨`);
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  }

  // ================= 공개 핸들러 =================
  window._ptl = {
    switchTab,
    switchZone,
    setWorkerMode,
    toggleFullscreen: toggleBrowserFullscreen,
    openZoneFromCard: (zoneId) => {
      if (P.fixedZoneId && P.fixedZoneId !== zoneId) {
        toast(`고정 동 계정(${P.fixedZoneId})은 본인 동 현황만 조작할 수 있습니다.`, 'err');
        return;
      }
      switchZone(zoneId);
    },
    checkBridge: async () => {
      await checkBridgeStatus();
      toast(P.bridgeOnline ? '동기화 연결 정상' : '현재 비동기화 상태입니다.', P.bridgeOnline ? 'ok' : 'err');
    },
    reloadBoard: () => loadZoneBoardData(true),
    requestLoadQuery,
    togglePcScan,
    toggleZoneGameMode,
    setPcDirection: (dir) => { P.pcDirection = dir === 'DESC' ? 'DESC' : 'ASC'; },
    submitPcScan,
    undoMyLastScan: () => undoScan(null),
    undoScanById: (logId) => undoScan(logId),
    clearActiveBatch,
    deleteBatch,
    deleteBatchFromShortage: () => {
      const btn = document.getElementById('ptl-sh-delete-btn');
      const bId = btn ? btn.dataset.batchId : null;
      deleteBatch(bId);
    },
    openToteInspect,
    openShortageModal: () => openShortageModal(P.activeBatch),
    confirmShortageClose,
    confirmShortageRollback,
    openPrintModal: () => openPrintModal(P.activeBatch, null),
    confirmPrintModal,
    refreshStatus: () => loadStatusTab(false),
    applyStatsRange: () => {
      const s = document.getElementById('ptl-st-from')?.value || todayYMD();
      const e = document.getElementById('ptl-st-to')?.value || s;
      P.statsStartDate = s <= e ? s : e;
      P.statsEndDate = s <= e ? e : s;
      P.workerStatsDate = P.statsEndDate;
      loadStatusTab(false);
    },
    setStatsPreset: (preset) => {
      const today = todayYMD();
      if (preset === 'WEEK') { P.statsStartDate = shiftDateYMD(-6); P.statsEndDate = today; }
      else if (preset === 'MONTH') { P.statsStartDate = firstOfMonthYMD(); P.statsEndDate = today; }
      else { P.statsStartDate = today; P.statsEndDate = today; }
      P.workerStatsDate = P.statsEndDate;
      loadStatusTab(false);
    },
    exportProductivityExcel,
    changeStatsDate: (ymd) => { if (!ymd) return; P.statsStartDate = ymd; P.statsEndDate = ymd; P.workerStatsDate = ymd; loadStatusTab(false); },
    refreshHistory: () => loadHistoryTab(),
    filterHistory: (q) => { P.historyQuery = q; renderHistoryTabUI(); },
    runHistoryTrace,
    clearHistoryTrace,
    openHistoryDetail,
    closeHistoryDetail,
    switchHistoryDetailTab,
    filterHistoryDetail,
    clearHistoryDetailFilter: () => { P.historyDetailFilter = ''; renderHistoryDetailUI(); },
    jumpToToteLogs,
    printCurrentHistoryDetail: () => {
      if (P.historyDetailBatch) openPrintModal(P.historyDetailBatch, P.historyDetailTotes);
    },
    inspectCurrentHistoryShortage: () => {
      if (P.historyDetailBatch) openShortageModal(P.historyDetailBatch);
    },
    printHistoryBatch,
    inspectHistoryShortage: (batchId) => {
      const b = P.historyRows.find((x) => x.id === batchId);
      if (b) openShortageModal(b);
    },
    openSettings,
    switchSettingsTab,
    saveZoneFlag,
    openEditItemModal,
    submitEditItemQty,
    saveAllocConfig,
    saveAllocDefault,
    resetAllocDefault: () => saveAllocConfig(Object.assign({}, P.allocDefaultCfg)),
    previewGameSound,
    saveGameConfig,
    resetGameConfig: () => saveGameConfig(Object.assign({}, DEFAULT_GAME_CFG)),
    saveLabelConfig,
    addCountryOverride,
    delCountryOverride,
    testIsoCode: (val) => {
      const el = document.getElementById('ptl-iso-res');
      if (!el) return;
      const k = String(val || '').trim();
      const res = window.PTL_CORE.resolveCountryCode(k, P.countryOverrides);
      el.textContent = k ? (res ? `${k} → ${res}` : `${k} → 미등록`) : '';
    },
    toggleVoice: () => {
      P.pcVoiceEnabled = !P.pcVoiceEnabled;
      const btn = document.getElementById('ptl-voice-btn');
      if (btn) btn.textContent = P.pcVoiceEnabled ? '완료 음성 ON' : '완료 음성 OFF';
      toast(P.pcVoiceEnabled ? 'Loadkey 완료 음성 안내 ON' : 'Loadkey 완료 음성 안내 OFF');
    }
  };
})();
