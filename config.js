// =========================================================
// DC11 MWMS - 공통 Supabase 연결 및 Auth JWT 설정 (config.js v1.3.0 - 단일 세션 중복 로그인 방지 + 2시간 무활동 자동 로그아웃)
// - Supabase Auth 정식 JWT 발급 · 자동 갱신(Refresh) · 동시 요청 병합
// - PC(index.html / oso_rdt.html)와 PDA(pda.html) 인증 세션 독립 분리
// =========================================================
window.SCE_CONFIG = {
  SUPABASE_URL: 'https://wbfcyjnibglmmotuwnso.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_CbzszCLV6eyn7IhDB2V1CQ_7dJhNpbR',
  APP_VERSION: '1.3.0',
  CENTER_NAME: 'DC11-1'
};

// PC / PDA 인증 스코프 자동 분리 (PC PTL1 로그인과 PDA 개인 ID 로그인 충돌 방지)
window.SCE_AUTH_SCOPE = window.SCE_AUTH_SCOPE || (
  /\/pda\.html$/i.test((window.location && window.location.pathname) || '') ? 'PDA' : 'PC'
);
window.SCE_SESSION_KEY = 'maersk_mini_sce_session_v1';
window.SCE_PC_AUTH_KEY = 'maersk_mini_sce_auth_v1';
window.SCE_PDA_AUTH_KEY = 'DC11_MWMS_PDA_AUTH_V1';
window.SCE_PC_ACT_KEY = 'DC11_MWMS_PC_LAST_ACT_V1';
window.SCE_PDA_ACT_KEY = 'DC11_MWMS_PDA_LAST_ACT_V1';
window.SCE_IDLE_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2시간 (120분)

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

// ================= Auth 매핑 (sql_bridge.js v1.8.0과 동일 규칙) =================
window.sceAuthEmail = function(loginId) {
  const clean = String(loginId || '').trim().toLowerCase();
  if (!clean) throw new Error('아이디를 입력해 주세요.');
  if (/^[a-z0-9._-]+$/.test(clean)) {
    return clean + '@dc11.mwms.local';
  }
  return 'u_' + window.sceSha256(clean).slice(0, 16) + '@dc11.mwms.local';
};

window.sceAuthPassword = function(loginId, passwordHash) {
  const cleanId = String(loginId || '').trim().toLowerCase();
  const cleanHash = String(passwordHash || '').trim().toLowerCase();
  return window.sceSha256('DC11_MWMS_AUTH_V1:' + cleanId + ':' + cleanHash);
};

// ================= Auth JWT 저장소 (PC / PDA 독립 스코프) =================
const _sceAuthListeners = [];
let _sceRefreshPromise = null;

function _sceAuthStorageKey() {
  return window.SCE_AUTH_SCOPE === 'PDA' ? window.SCE_PDA_AUTH_KEY : window.SCE_PC_AUTH_KEY;
}

function _sceNotifyAuthListeners(token) {
  for (let i = 0; i < _sceAuthListeners.length; i++) {
    try { _sceAuthListeners[i](token || ''); } catch (e) {}
  }
}

window.sceOnAuthTokenChange = function(fn) {
  if (typeof fn === 'function' && _sceAuthListeners.indexOf(fn) === -1) {
    _sceAuthListeners.push(fn);
  }
};

window.sceSaveAuthState = function(authObj, remember) {
  const key = _sceAuthStorageKey();
  const isPda = window.SCE_AUTH_SCOPE === 'PDA';
  const useLocal = isPda ? true : !!remember;
  const payload = Object.assign({}, authObj || {}, { remember: useLocal });
  const raw = JSON.stringify(payload);
  try {
    if (useLocal) {
      localStorage.setItem(key, raw);
      if (!isPda) sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, raw);
      localStorage.removeItem(key);
    }
  } catch (e) {}
  _sceNotifyAuthListeners(payload.access_token || '');
};

window.sceLoadAuthState = function() {
  const key = _sceAuthStorageKey();
  try {
    const raw = window.SCE_AUTH_SCOPE === 'PDA'
      ? localStorage.getItem(key)
      : (sessionStorage.getItem(key) || localStorage.getItem(key));
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object') ? obj : null;
  } catch (e) {
    return null;
  }
};

window.sceClearAuthState = function() {
  const key = _sceAuthStorageKey();
  try {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  } catch (e) {}
  _sceNotifyAuthListeners('');
};

window.sceHasAuthToken = function() {
  const st = window.sceLoadAuthState();
  return !!(st && (st.access_token || st.refresh_token));
};

window.sceGetAccessToken = function() {
  const st = window.sceLoadAuthState();
  return (st && st.access_token) ? String(st.access_token) : '';
};

window.sceGetAuthUserId = function() {
  const st = window.sceLoadAuthState();
  return (st && st.auth_user_id) ? String(st.auth_user_id) : '';
};

// 설정 미입력 여부 확인
window.isSceConfigured = function() {
  const k = (window.SCE_CONFIG.SUPABASE_ANON_KEY || '').trim();
  const u = (window.SCE_CONFIG.SUPABASE_URL || '').trim();
  return !!(u && k && !k.includes('여기에_복사한'));
};

function _translateAuthError(msg) {
  const low = String(msg || '').toLowerCase();
  if (low.includes('invalid login credentials')) return '아이디 또는 비밀번호가 일치하지 않습니다.';
  if (low.includes('banned')) return '비활성화된 계정입니다. 관리자에게 문의하세요.';
  if (low.includes('email not confirmed')) return '이메일 인증 설정을 확인해 주세요.';
  if (low.includes('rate limit') || low.includes('too many')) return '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.';
  return msg || '인증 오류가 발생했습니다.';
}

// Supabase Auth 이메일/비밀번호 로그인 (기존 QR/짧은 PW 100% 호환)
window.sceAuthSignIn = async function(loginId, plainPassword, remember) {
  if (!window.isSceConfigured()) {
    throw new Error('config.js 설정을 확인해 주세요.');
  }
  const cleanId = String(loginId || '').trim();
  const pwHash = window.sceSha256(String(plainPassword));
  const email = window.sceAuthEmail(cleanId);
  const authPw = window.sceAuthPassword(cleanId, pwHash);

  const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/token?grant_type=password';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'apikey': window.SCE_CONFIG.SUPABASE_ANON_KEY.trim(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ email, password: authPw })
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }

  if (!res.ok || !data || !data.access_token) {
    const rawMsg = (data && (data.error_description || data.msg || data.message || data.error)) || ('HTTP ' + res.status);
    throw new Error(_translateAuthError(rawMsg));
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = Number(data.expires_at) || (nowSec + (Number(data.expires_in) || 3600));
  const authState = {
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: expiresAt,
    login_id: cleanId,
    auth_user_id: (data.user && data.user.id) || ''
  };
  window.sceSaveAuthState(authState, remember);
  return {
    access_token: data.access_token,
    user: data.user || null,
    pwHash
  };
};

// Supabase Auth 토큰 자동 갱신 (동시 요청 1회 병합으로 Refresh Token 충돌 방지)
window.sceRefreshAuthToken = async function(force) {
  const st = window.sceLoadAuthState();
  if (!st || !st.refresh_token) {
    return (st && st.access_token && !force) ? st.access_token : '';
  }
  const nowCheck = Math.floor(Date.now() / 1000);
  if (!force && st.access_token && st.expires_at && (st.expires_at - nowCheck) > 600) {
    return st.access_token;
  }
  if (_sceRefreshPromise) return _sceRefreshPromise;

  _sceRefreshPromise = (async () => {
    try {
      const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/token?grant_type=refresh_token';
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'apikey': window.SCE_CONFIG.SUPABASE_ANON_KEY.trim(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refresh_token: st.refresh_token })
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }

      if (!res.ok || !data || !data.access_token) {
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          window.sceClearAuthState();
        }
        throw new Error('세션이 만료되었습니다. 다시 로그인해 주세요.');
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const nextState = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || st.refresh_token,
        expires_at: Number(data.expires_at) || (nowSec + (Number(data.expires_in) || 3600)),
        login_id: st.login_id || '',
        auth_user_id: (data.user && data.user.id) || st.auth_user_id || '',
        session_id: st.session_id || ''
      };
      window.sceSaveAuthState(nextState, st.remember);
      return nextState.access_token;
    } finally {
      _sceRefreshPromise = null;
    }
  })();

  return _sceRefreshPromise;
};

// 만료 2분 이내 또는 만료된 토큰 자동 갱신 후 반환
window.sceEnsureAuthToken = async function() {
  const st = window.sceLoadAuthState();
  if (!st) return '';
  const nowSec = Math.floor(Date.now() / 1000);
  if (st.access_token && st.expires_at && (st.expires_at - nowSec) > 120) {
    return st.access_token;
  }
  if (st.refresh_token) {
    return await window.sceRefreshAuthToken(false);
  }
  return st.access_token || '';
};

// 본인 비밀번호 변경 (Supabase Auth 비밀번호 동기화)
window.sceAuthUpdateOwnPassword = async function(loginId, newPlainPassword) {
  const token = await window.sceEnsureAuthToken();
  if (!token) throw new Error('로그인 세션이 없습니다. 다시 로그인해 주세요.');
  const newHash = window.sceSha256(String(newPlainPassword));
  const newAuthPw = window.sceAuthPassword(loginId, newHash);

  const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/user';
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'apikey': window.SCE_CONFIG.SUPABASE_ANON_KEY.trim(),
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ password: newAuthPw })
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    const rawMsg = (data && (data.msg || data.message || data.error_description)) || ('HTTP ' + res.status);
    throw new Error('Auth 비밀번호 변경 오류: ' + rawMsg);
  }
  return { newHash };
};

// 로그아웃 (서버 세션 무효화 + 로컬 토큰 삭제)
window.sceAuthSignOut = async function() {
  const token = window.sceGetAccessToken();
  window.sceClearAuthState();
  if (!token || !window.isSceConfigured()) return;
  try {
    const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/auth/v1/logout?scope=local';
    await fetch(url, {
      method: 'POST',
      headers: {
        'apikey': window.SCE_CONFIG.SUPABASE_ANON_KEY.trim(),
        'Authorization': 'Bearer ' + token
      }
    });
  } catch (e) {}
};

// 공통 REST API 헤더 생성 (로그인 JWT 우선, 미로그인 시 기존 공개 키 호환)
window.sceHeaders = function(extra, explicitToken) {
  const key = (window.SCE_CONFIG.SUPABASE_ANON_KEY || '').trim();
  const token = (explicitToken !== undefined) ? explicitToken : window.sceGetAccessToken();
  const h = {
    'apikey': key,
    'Content-Type': 'application/json'
  };
  if (token) {
    h['Authorization'] = 'Bearer ' + token;
  } else if (key && !key.startsWith('sb_')) {
    h['Authorization'] = 'Bearer ' + key;
  }
  return Object.assign(h, extra || {});
};

// 공통 Supabase REST 요청 헬퍼 (자동 JWT 첨부 + 401 만료 시 1회 자동 재시도)
window.sceFetch = async function(path, options) {
  if (!window.isSceConfigured()) {
    throw new Error('config.js 파일에 SUPABASE_ANON_KEY를 먼저 입력해 주세요.');
  }
  const url = window.SCE_CONFIG.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/' + path;

  const execOnce = async (token) => {
    const opts = Object.assign({ method: 'GET' }, options || {});
    opts.headers = window.sceHeaders(opts.headers, token);
    const res = await fetch(url, opts);
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    return { res, data };
  };

  let token = '';
  if (window.sceHasAuthToken()) {
    token = await window.sceEnsureAuthToken();
  }

  let { res, data } = await execOnce(token);

  if (res.status === 401 && window.sceHasAuthToken()) {
    const refreshed = await window.sceRefreshAuthToken(true);
    if (refreshed) {
      ({ res, data } = await execOnce(refreshed));
    }
  }

  if (!res.ok) {
    const msg = (data && (data.message || data.error_description || data.hint)) || ('HTTP ' + res.status);
    throw new Error(msg);
  }

  // 활성 세션 중 일반 API 호출 시 비차단 단일 세션 검증 (10초 쓰로틀)
  if (!(options && options._skipSessionVerify) && !String(path || '').startsWith('rpc/mwms_')) {
    if (typeof window._sceSchedulePassiveSessionVerify === 'function') {
      window._sceSchedulePassiveSessionVerify();
    }
  }
  return data;
};

// ADMIN 사용자 관리 -> 서버 PC sql_bridge.js (AUTH_USER_SYNC) 경유 동기화
window.sceRunBridgeAuthSync = async function(action, payload, requestedBy) {
  const body = {
    storerkey: 'HMOMNI',
    job_type: 'AUTH_USER_SYNC',
    payload: Object.assign({ action: String(action || '').toUpperCase() }, payload || {}),
    status: 'PENDING',
    requested_by: String(requestedBy || '').trim()
  };
  const created = await window.sceFetch('bridge_jobs', {
    method: 'POST',
    headers: { 'Prefer': 'return=representation' },
    body: JSON.stringify(body)
  });
  const job = Array.isArray(created) ? created[0] : created;
  if (!job || !job.id) throw new Error('계정 동기화 작업 등록에 실패했습니다.');

  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 600));
    const rows = await window.sceFetch('bridge_jobs?id=eq.' + encodeURIComponent(job.id) + '&limit=1');
    if (!rows || !rows.length) continue;
    const j = rows[0];
    if (j.status === 'DONE') return j.result || { ok: true };
    if (j.status === 'ERROR') throw new Error(j.error_message || '계정 동기화 처리 중 오류가 발생했습니다.');
  }
  throw new Error('서버 PC 브릿지 응답이 지연되고 있습니다. 브릿지 동기화 상태를 확인해 주세요.');
};


// 장시간 켜두는 전광판(PTL1~8) 및 PDA 무중단 세션 유지:
// 1) 만료 10분 전 백그라운드 자동 갱신 (5분 주기 점검)
// 2) 절전/백그라운드 복귀 시 즉시 토큰 상태 점검
// 3) 동일 브라우저 다른 탭(index.html <-> oso_rdt.html)의 토큰 갱신 실시간 동기화

// ================= 단일 세션 (중복 로그인 방지 · PC 1대 / PDA 1대 · 방식 A) =================
let _sceSessionGuardCfg = null;
let _sceSessionCheckTimer = null;
let _sceSessionGuardBound = false;
let _sceVerifyPromise = null;
let _sceLastVerifyAt = 0;
let _sceKickHandling = false;

window.sceGenerateSessionId = function() {
  const scope = (window.SCE_AUTH_SCOPE === 'PDA') ? 'pda' : 'pc';
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  return scope + '_' + ts + '_' + rand;
};

window.sceGetSessionId = function() {
  const st = window.sceLoadAuthState();
  return (st && st.session_id) ? String(st.session_id) : '';
};

window.sceSetSessionId = function(sid) {
  const st = window.sceLoadAuthState();
  if (!st) return '';
  const clean = String(sid || '').trim();
  const next = Object.assign({}, st, { session_id: clean });
  window.sceSaveAuthState(next, st.remember);
  return clean;
};

window.sceEnsureLocalSessionId = function() {
  let sid = window.sceGetSessionId();
  if (!sid && window.sceHasAuthToken()) {
    sid = window.sceGenerateSessionId();
    window.sceSetSessionId(sid);
  }
  return sid;
};

window.sceGetDeviceInfo = function() {
  try {
    const ua = String((navigator && navigator.userAgent) || '');
    let os = 'Etc';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS/i.test(ua)) os = 'macOS';
    let br = 'Browser';
    if (/Edg\//i.test(ua)) br = 'Edge';
    else if (/Chrome\//i.test(ua)) br = 'Chrome';
    else if (/Safari\//i.test(ua)) br = 'Safari';
    return (window.SCE_AUTH_SCOPE === 'PDA' ? 'PDA ' : 'PC ') + os + '/' + br;
  } catch (e) {
    return window.SCE_AUTH_SCOPE === 'PDA' ? 'PDA' : 'PC';
  }
};

window.sceFormatIdleAgo = function(idleMinutes) {
  const m = Math.max(0, parseInt(idleMinutes, 10) || 0);
  if (m <= 0) return '방금 전';
  if (m < 60) return m + '분 전';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? (h + '시간 ' + rem + '분 전') : (h + '시간 전');
};

function _isMissingSessionRpcError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  return msg.includes('mwms_claim_session') ||
    msg.includes('mwms_verify_session') ||
    msg.includes('mwms_release_session') ||
    msg.includes('could not find the function') ||
    msg.includes('pgrst202');
}

// 로그인 시 세션 점유 요청 (force=false: 기존 활성 세션 확인 / force=true: 확인 후 전환)
window.sceClaimSingleSession = async function(force, reuseSid) {
  if (!window.sceHasAuthToken()) return { ok: false, code: 'NO_TOKEN' };
  const scope = (window.SCE_AUTH_SCOPE === 'PDA') ? 'PDA' : 'PC';
  const sid = String(reuseSid || '').trim() || window.sceGenerateSessionId();
  const dev = window.sceGetDeviceInfo();

  try {
    const res = await window.sceFetch('rpc/mwms_claim_session', {
      method: 'POST',
      _skipSessionVerify: true,
      body: JSON.stringify({
        p_scope: scope,
        p_session_id: sid,
        p_device_info: dev,
        p_force: !!force
      })
    });
    if (res && res.ok) {
      window.sceSetSessionId(sid);
      _sceLastVerifyAt = Date.now();
      _sceKickHandling = false;
      return Object.assign({ session_id: sid }, res);
    }
    return Object.assign({ ok: false, session_id: sid }, res || {});
  } catch (err) {
    if (_isMissingSessionRpcError(err)) {
      window.sceSetSessionId(sid);
      return { ok: true, skipped: true, session_id: sid };
    }
    throw err;
  }
};

// 활성 세션 검증 (forceNow=false 시 10초 쓰로틀)
window.sceVerifySingleSession = async function(forceNow) {
  if (!window.sceHasAuthToken()) return { ok: false, valid: false, code: 'NO_TOKEN' };
  if (_sceKickHandling) return { ok: false, valid: false, code: 'KICK_IN_PROGRESS' };

  const now = Date.now();
  if (!forceNow && (now - _sceLastVerifyAt) < 10000) {
    return { ok: true, valid: true, throttled: true };
  }
  if (_sceVerifyPromise) return _sceVerifyPromise;

  const sid = window.sceEnsureLocalSessionId();
  if (!sid) return { ok: false, valid: false, code: 'NO_SESSION' };
  const scope = (window.SCE_AUTH_SCOPE === 'PDA') ? 'PDA' : 'PC';
  const dev = window.sceGetDeviceInfo();

  _sceVerifyPromise = (async () => {
    try {
      const res = await window.sceFetch('rpc/mwms_verify_session', {
        method: 'POST',
        _skipSessionVerify: true,
        body: JSON.stringify({
          p_scope: scope,
          p_session_id: sid,
          p_device_info: dev
        })
      });
      _sceLastVerifyAt = Date.now();
      if (res && res.valid === false && (res.code === 'SESSION_REPLACED' || res.code === 'INACTIVE')) {
        if (_sceSessionGuardCfg && typeof _sceSessionGuardCfg.onKicked === 'function' && !_sceKickHandling) {
          const loggedIn = typeof _sceSessionGuardCfg.isLoggedIn === 'function'
            ? _sceSessionGuardCfg.isLoggedIn()
            : true;
          if (loggedIn) {
            _sceKickHandling = true;
            try {
              _sceSessionGuardCfg.onKicked(res);
            } finally {
              setTimeout(function() { _sceKickHandling = false; }, 2000);
            }
          }
        }
      }
      return res || { ok: true, valid: true };
    } catch (err) {
      if (_isMissingSessionRpcError(err)) {
        _sceLastVerifyAt = Date.now();
        return { ok: true, valid: true, skipped: true };
      }
      // 일시적 네트워크 끊김에서는 오탐 로그아웃 방지
      return { ok: false, valid: true, networkError: true };
    } finally {
      _sceVerifyPromise = null;
    }
  })();

  return _sceVerifyPromise;
};

window._sceSchedulePassiveSessionVerify = function() {
  const cfg = _sceSessionGuardCfg;
  if (!cfg || _sceKickHandling) return;
  if (typeof cfg.isLoggedIn === 'function' && !cfg.isLoggedIn()) return;
  if ((Date.now() - _sceLastVerifyAt) < 10000) return;
  window.sceVerifySingleSession(false).catch(function() {});
};

// 정상 로그아웃 시 본인 DB 세션만 해제
window.sceReleaseSingleSession = async function() {
  const sid = window.sceGetSessionId();
  if (!sid || !window.sceHasAuthToken()) return;
  const scope = (window.SCE_AUTH_SCOPE === 'PDA') ? 'PDA' : 'PC';
  try {
    await window.sceFetch('rpc/mwms_release_session', {
      method: 'POST',
      _skipSessionVerify: true,
      body: JSON.stringify({ p_scope: scope, p_session_id: sid })
    });
  } catch (e) {}
};

window.sceInitSessionGuard = function(opts) {
  _sceSessionGuardCfg = Object.assign({}, opts || {});

  if (_sceSessionCheckTimer) {
    clearInterval(_sceSessionCheckTimer);
    _sceSessionCheckTimer = null;
  }
  _sceSessionCheckTimer = setInterval(function() {
    const cfg = _sceSessionGuardCfg;
    if (!cfg || _sceKickHandling) return;
    if (typeof cfg.isLoggedIn === 'function' && !cfg.isLoggedIn()) return;
    window.sceVerifySingleSession(true).catch(function() {});
  }, 45 * 1000);

  if (_sceSessionGuardBound || typeof document === 'undefined') return;
  _sceSessionGuardBound = true;

  const checkNow = function() {
    const cfg = _sceSessionGuardCfg;
    if (!cfg || _sceKickHandling) return;
    if (typeof cfg.isLoggedIn === 'function' && !cfg.isLoggedIn()) return;
    window.sceVerifySingleSession(true).catch(function() {});
  };

  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') checkNow();
  });
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('focus', checkNow);
  }
};

// ================= 2시간(120분) 무활동 자동 로그아웃 관리 (로컬 저장 · DB 호출 0건) =================
let _sceLastActWriteMs = 0;
let _sceIdleWatcherCfg = null;
let _sceIdleCheckTimer = null;
let _sceIdleBound = false;
let _sceIdleTriggering = false;

function _sceActStorageKey() {
  return window.SCE_AUTH_SCOPE === 'PDA' ? window.SCE_PDA_ACT_KEY : window.SCE_PC_ACT_KEY;
}

window.sceTouchActivity = function(forceWrite) {
  const now = Date.now();
  if (!forceWrite && (now - _sceLastActWriteMs) < 10000) return;
  _sceLastActWriteMs = now;
  try { localStorage.setItem(_sceActStorageKey(), String(now)); } catch (e) {}
};

window.sceGetLastActivity = function() {
  try {
    const raw = localStorage.getItem(_sceActStorageKey());
    const ts = raw ? parseInt(raw, 10) : 0;
    return (!isNaN(ts) && ts > 0) ? ts : 0;
  } catch (e) {
    return 0;
  }
};

window.sceClearActivity = function() {
  _sceLastActWriteMs = 0;
  try { localStorage.removeItem(_sceActStorageKey()); } catch (e) {}
};

window.sceIsIdleExpired = function(timeoutMs) {
  const limit = Number(timeoutMs) || window.SCE_IDLE_TIMEOUT_MS || (2 * 60 * 60 * 1000);
  const last = window.sceGetLastActivity();
  if (!last) return false;
  return (Date.now() - last) >= limit;
};

function _sceCheckIdleLogout() {
  const cfg = _sceIdleWatcherCfg;
  if (!cfg || _sceIdleTriggering) return false;
  if (typeof cfg.isLoggedIn === 'function' && !cfg.isLoggedIn()) return false;
  if (typeof cfg.isExempt === 'function' && cfg.isExempt()) return false;
  if (window.sceIsIdleExpired(cfg.timeoutMs)) {
    _sceIdleTriggering = true;
    try {
      if (typeof cfg.onTimeout === 'function') cfg.onTimeout();
    } finally {
      setTimeout(function() { _sceIdleTriggering = false; }, 1500);
    }
    return true;
  }
  return false;
}

window.sceInitIdleWatcher = function(opts) {
  _sceIdleWatcherCfg = Object.assign({
    timeoutMs: window.SCE_IDLE_TIMEOUT_MS
  }, opts || {});

  if (_sceIdleCheckTimer) {
    clearInterval(_sceIdleCheckTimer);
    _sceIdleCheckTimer = null;
  }
  _sceIdleCheckTimer = setInterval(_sceCheckIdleLogout, 60 * 1000);

  if (_sceIdleBound || typeof document === 'undefined') return;
  _sceIdleBound = true;

  function onUserInteraction() {
    const cfg = _sceIdleWatcherCfg;
    if (!cfg) return;
    if (typeof cfg.isLoggedIn === 'function' && !cfg.isLoggedIn()) return;
    if (typeof cfg.isExempt === 'function' && cfg.isExempt()) return;
    if (_sceCheckIdleLogout()) return;
    window.sceTouchActivity(false);
  }

  ['pointerdown', 'keydown', 'touchstart', 'click', 'input', 'change'].forEach(function(ev) {
    document.addEventListener(ev, onUserInteraction, { passive: true, capture: true });
  });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') _sceCheckIdleLogout();
  });
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('focus', _sceCheckIdleLogout);
  }
};

(function _initSceAutoRefresh() {
  async function checkAndRefresh() {
    try {
      if (_sceCheckIdleLogout()) return;
      const st = window.sceLoadAuthState();
      if (!st || !st.refresh_token) return;
      const nowSec = Math.floor(Date.now() / 1000);
      if (!st.access_token || !st.expires_at || (st.expires_at - nowSec) <= 600) {
        await window.sceRefreshAuthToken(false);
      }
    } catch (e) {}
  }

  setInterval(checkAndRefresh, 5 * 60 * 1000);

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') checkAndRefresh();
    });
  }

  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('storage', function(e) {
      if (e && e.key === _sceAuthStorageKey()) {
        _sceNotifyAuthListeners(window.sceGetAccessToken());
      }
    });
  }
})();

// 공통 세션 저장소 유틸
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
