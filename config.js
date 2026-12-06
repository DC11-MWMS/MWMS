// =========================================================
// Maersk Mini SCE - 공통 Supabase 연결 설정 (업로드 시 파일명: config.js)
// 이 파일만 본인 프로젝트 값으로 1번 수정해 두면
// 앞으로 index.html / pda.html 업데이트 시 키를 다시 넣을 필요가 없습니다.
// =========================================================
window.SCE_CONFIG = {
  SUPABASE_URL: 'https://wbfcyjnibglmmotuwnso.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_CbzszCLV6eyn7IhDB2V1CQ_7dJhNpbR',
  APP_VERSION: '1.0.1',
  CENTER_NAME: 'DC11-1'
};

// 공통 REST API 헤더 생성 (구버전 eyJ... 키 & 신버전 sb_publishable_... 키 자동 호환)
window.sceHeaders = function(extra) {
  const key = (window.SCE_CONFIG.SUPABASE_ANON_KEY || '').trim();
  const h = {
    'apikey': key,
    'Content-Type': 'application/json'
  };
  if (key && !key.startsWith('sb_')) {
    h['Authorization'] = 'Bearer ' + key;
  }
  return Object.assign(h, extra || {});
};

// 설정 미입력 여부 확인
window.isSceConfigured = function() {
  const k = (window.SCE_CONFIG.SUPABASE_ANON_KEY || '').trim();
  const u = (window.SCE_CONFIG.SUPABASE_URL || '').trim();
  return !!(u && k && !k.includes('여기에_복사한'));
};

// 공통 Supabase REST 요청 헬퍼
window.sceFetch = async function(path, options) {
  if (!window.isSceConfigured()) {
    throw new Error('config.js 파일에 SUPABASE_ANON_KEY를 먼저 입력해 주세요.');
  }
  const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/' + path;
  const opts = Object.assign({ method: 'GET' }, options || {});
  opts.headers = window.sceHeaders(opts.headers);
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.hint)) || ('HTTP ' + res.status);
    throw new Error(msg);
  }
  return data;
};

// 순수 JS SHA-256 (HTTPS / localhost / file:// 모든 환경 동일 동작, UTF-8 지원)
window.sceSha256 = function(str) {
  function rrot(v, n) { return (v >>> n) | (v << (32 - n)); }
  const bytes = Array.from(new TextEncoder().encode(String(str)));
  const bitLen = bytes.length * 8;

  if (!window.sceSha256._k) {
    const h0 = [], k0 = [], comp = {};
    for (let c = 2; k0.length < 64; c++) {
      if (!comp[c]) {
        for (let m = c * c; m < 313; m += c) comp[m] = 1;
        h0.push((Math.pow(c, 0.5) * 4294967296) >>> 0);
        k0.push((Math.pow(c, 1 / 3) * 4294967296) >>> 0);
      }
    }
    window.sceSha256._h = h0.slice(0, 8);
    window.sceSha256._k = k0;
  }

  const h = window.sceSha256._h.slice();
  const K = window.sceSha256._k;

  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);

  const words = new Array(bytes.length >> 2).fill(0);
  for (let i = 0; i < bytes.length; i++) {
    words[i >> 2] |= bytes[i] << ((3 - (i & 3)) * 8);
  }
  words.push(Math.floor(bitLen / 4294967296) >>> 0);
  words.push(bitLen >>> 0);

  const w = new Array(64);
  for (let j = 0; j < words.length; j += 16) {
    for (let i = 0; i < 16; i++) w[i] = words[j + i];
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2];
      const s0 = rrot(w15, 7) ^ rrot(w15, 18) ^ (w15 >>> 3);
      const s1 = rrot(w2, 17) ^ rrot(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
      const ch = (e & f) ^ ((~e) & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return h.map(x => x.toString(16).padStart(8, '0')).join('');
};

// 공통 세션 저장소 유틸
window.SCE_SESSION_KEY = 'maersk_mini_sce_session_v1';

window.saveSceSession = function(sessionObj, remember) {
  const raw = JSON.stringify(sessionObj);
  if (remember) {
    localStorage.setItem(window.SCE_SESSION_KEY, raw);
    sessionStorage.removeItem(window.SCE_SESSION_KEY);
  } else {
    sessionStorage.setItem(window.SCE_SESSION_KEY, raw);
    localStorage.removeItem(window.SCE_SESSION_KEY);
  }
};

window.loadSceSession = function() {
  const raw = sessionStorage.getItem(window.SCE_SESSION_KEY) || localStorage.getItem(window.SCE_SESSION_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
};

window.clearSceSession = function() {
  sessionStorage.removeItem(window.SCE_SESSION_KEY);
  localStorage.removeItem(window.SCE_SESSION_KEY);
};

window.escHtml = function(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
};
