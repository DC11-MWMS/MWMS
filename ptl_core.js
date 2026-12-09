// =========================================================
// DC11 MWMS - Manual PTL 공용 코어 모듈 (ptl_core.js v1.0.0)
// - PC(ptl.js) 및 PDA(pda.html) 공통 사용
// - ISO 3166-1 숫자 3자리 -> 영문 2자리 국가코드 표준 매핑
// - 53자리 Pricetag / IT69 바코드 파서
// - 4카트(5열×6행, PC 중앙 대칭) 물리 위치 & 카트 컬러 계산기
// =========================================================
(function (global) {
  'use strict';

  // 표준 ISO 3166-1 숫자 3자리 -> Alpha-2 국가코드 (249개국)
  const ISO_NUM_TO_ALPHA2 = {
    '004':'AF','008':'AL','010':'AQ','012':'DZ','016':'AS','020':'AD','024':'AO','028':'AG',
    '031':'AZ','032':'AR','036':'AU','040':'AT','044':'BS','048':'BH','050':'BD','051':'AM',
    '052':'BB','056':'BE','060':'BM','064':'BT','068':'BO','070':'BA','072':'BW','074':'BV',
    '076':'BR','084':'BZ','086':'IO','090':'SB','092':'VG','096':'BN','100':'BG','104':'MM',
    '108':'BI','112':'BY','116':'KH','120':'CM','124':'CA','132':'CV','136':'KY','140':'CF',
    '144':'LK','148':'TD','152':'CL','156':'CN','158':'TW','162':'CX','166':'CC','170':'CO',
    '174':'KM','175':'YT','178':'CG','180':'CD','184':'CK','188':'CR','191':'HR','192':'CU',
    '196':'CY','203':'CZ','204':'BJ','208':'DK','212':'DM','214':'DO','218':'EC','222':'SV',
    '226':'GQ','231':'ET','232':'ER','233':'EE','234':'FO','238':'FK','239':'GS','242':'FJ',
    '246':'FI','248':'AX','250':'FR','254':'GF','258':'PF','260':'TF','262':'DJ','266':'GA',
    '268':'GE','270':'GM','275':'PS','276':'DE','288':'GH','292':'GI','296':'KI','300':'GR',
    '304':'GL','308':'GD','312':'GP','316':'GU','320':'GT','324':'GN','328':'GY','332':'HT',
    '334':'HM','336':'VA','340':'HN','344':'HK','348':'HU','352':'IS','356':'IN','360':'ID',
    '364':'IR','368':'IQ','372':'IE','376':'IL','380':'IT','384':'CI','388':'JM','392':'JP',
    '398':'KZ','400':'JO','404':'KE','408':'KP','410':'KR','414':'KW','417':'KG','418':'LA',
    '422':'LB','426':'LS','428':'LV','430':'LR','434':'LY','438':'LI','440':'LT','442':'LU',
    '446':'MO','450':'MG','454':'MW','458':'MY','462':'MV','466':'ML','470':'MT','474':'MQ',
    '478':'MR','480':'MU','484':'MX','492':'MC','496':'MN','498':'MD','499':'ME','500':'MS',
    '504':'MA','508':'MZ','512':'OM','516':'NA','520':'NR','524':'NP','528':'NL','531':'CW',
    '533':'AW','534':'SX','535':'BQ','540':'NC','548':'VU','554':'NZ','558':'NI','562':'NE',
    '566':'NG','570':'NU','574':'NF','578':'NO','580':'MP','581':'UM','583':'FM','584':'MH',
    '585':'PW','586':'PK','591':'PA','598':'PG','600':'PY','604':'PE','608':'PH','612':'PN',
    '616':'PL','620':'PT','624':'GW','626':'TL','630':'PR','634':'QA','638':'RE','642':'RO',
    '643':'RU','646':'RW','652':'BL','654':'SH','659':'KN','660':'AI','662':'LC','663':'MF',
    '666':'PM','670':'VC','674':'SM','678':'ST','682':'SA','686':'SN','688':'RS','690':'SC',
    '694':'SL','702':'SG','703':'SK','704':'VN','705':'SI','706':'SO','710':'ZA','716':'ZW',
    '724':'ES','728':'SS','729':'SD','732':'EH','740':'SR','744':'SJ','748':'SZ','752':'SE',
    '756':'CH','760':'SY','762':'TJ','764':'TH','768':'TG','772':'TK','776':'TO','780':'TT',
    '784':'AE','788':'TN','792':'TR','795':'TM','796':'TC','798':'TV','800':'UG','804':'UA',
    '807':'MK','818':'EG','826':'GB','831':'GG','832':'JE','833':'IM','834':'TZ','840':'US',
    '850':'VI','854':'BF','858':'UY','860':'UZ','862':'VE','876':'WF','882':'WS','887':'YE',
    '894':'ZM'
  };

  // L카트 1~4 및 초과 슬롯 테마 (PC 전광판 + PDA 화이트톤 번호판 공통)
  const CART_THEMES = {
    1: {
      dockPos: 1,
      cartLabel: 'L카트1',
      side: '우측',
      arrow: '▶',
      bg: '#DBEAFE',       // 번호 바탕색 (파랑 톤)
      bgStrong: '#2563EB',
      border: '#3B82F6',
      text: '#1E3A8A',
      pillBg: '#1D4ED8',
      pillText: '#FFFFFF'
    },
    2: {
      dockPos: 2,
      cartLabel: 'L카트2',
      side: '우측',
      arrow: '▶',
      bg: '#CCFBF1',       // 번호 바탕색 (청록 톤)
      bgStrong: '#0D9488',
      border: '#14B8A6',
      text: '#115E59',
      pillBg: '#0F766E',
      pillText: '#FFFFFF'
    },
    3: {
      dockPos: 3,
      cartLabel: 'L카트3',
      side: '좌측',
      arrow: '◀',
      bg: '#FEF3C7',       // 번호 바탕색 (앰버 톤)
      bgStrong: '#D97706',
      border: '#F59E0B',
      text: '#78350F',
      pillBg: '#B45309',
      pillText: '#FFFFFF'
    },
    4: {
      dockPos: 4,
      cartLabel: 'L카트4',
      side: '좌측',
      arrow: '◀',
      bg: '#EDE9FE',       // 번호 바탕색 (바이올렛 톤)
      bgStrong: '#7C3AED',
      border: '#8B5CF6',
      text: '#4C1D95',
      pillBg: '#6D28D9',
      pillText: '#FFFFFF'
    },
    0: {
      dockPos: 0,
      cartLabel: '보조 토트',
      side: '추가',
      arrow: '★',
      bg: '#FFEDD5',       // 121~ 초과 슬롯 (오렌지 톤)
      bgStrong: '#EA580C',
      border: '#F97316',
      text: '#7C2D12',
      pillBg: '#C2410C',
      pillText: '#FFFFFF'
    }
  };

  /**
   * 슬롯 번호(1~120+) -> 물리 위치 및 카트 컬러 정보 반환
   * 도면 기준 (PC 중앙 정면 기준):
   *  - 우측(1~60): 6단(1~10) -> 5단(11~20) -> ... -> 1단(51~60)
   *    각 단의 앞 5칸 = L카트1, 뒤 5칸 = L카트2
   *  - 좌측(61~120): 6단(61~70) -> 5단(71~80) -> ... -> 1단(111~120)
   *    각 단의 앞 5칸 = L카트3, 뒤 5칸 = L카트4
   */
  function getSlotLocationInfo(slotNo) {
    const n = parseInt(slotNo, 10) || 0;
    if (n < 1 || n > 120) {
      return {
        slotNo: n,
        isOverflow: true,
        side: '추가',
        dockPos: 0,
        cartLabel: '보조 토트',
        tier: 0,
        tierLabel: '초과',
        rowInCart: 0,
        cartPos: 0,
        theme: CART_THEMES[0],
        shortLabel: `추가 · ${n}번`,
        fullLabel: `보조 토트 · ${n}번`
      };
    }

    const isRight = n <= 60;
    const rel = isRight ? (n - 1) : (n - 61);
    const tierIdx = Math.floor(rel / 10); // 0(6단) ~ 5(1단)
    const tier = 6 - tierIdx;             // 6 ~ 1
    const posInTier = rel % 10;           // 0~4(상단 카트), 5~9(하단 카트)
    const isUpperCart = posInTier < 5;
    const dockPos = isRight ? (isUpperCart ? 1 : 2) : (isUpperCart ? 3 : 4);
    const rowInCart = (posInTier % 5) + 1;
    const cartPos = tierIdx * 5 + rowInCart;
    const theme = CART_THEMES[dockPos];

    return {
      slotNo: n,
      isOverflow: false,
      side: theme.side,
      dockPos,
      cartLabel: theme.cartLabel,
      tier,
      tierLabel: `${tier}단`,
      rowInCart,
      cartPos,
      theme,
      shortLabel: `${theme.arrow} ${theme.side} · ${theme.cartLabel} · ${tier}단`,
      fullLabel: `${theme.side} ${theme.cartLabel} ${tier}단 (${n}번)`
    };
  }

  /**
   * 3자리 숫자 국가코드 -> 2자리 영문 국가코드 변환
   */
  function resolveCountryCode(numCode, overridesMap) {
    const k = String(numCode || '').trim();
    if (!k) return '';
    if (overridesMap && overridesMap[k]) return String(overridesMap[k]).toUpperCase();
    return ISO_NUM_TO_ALPHA2[k] || '';
  }

  /**
   * 바코드 자동 판별 및 파싱
   * - 53자리: Pricetag
   *     mid(3,14)  = manufacturersku
   *     mid(19,6)  = lottable12
   *     mid(28,6)  = season
   *     mid(37,3)  = lottable06 (ISO 숫자 3자리 -> 2자리 변환)
   * - 그 외: IT69 전체 문자열 매칭
   */
  function parsePtlBarcode(rawInput, overridesMap) {
    const raw = String(rawInput || '').trim().replace(/[\r\n\t\s]+/g, '');
    if (!raw) {
      return { ok: false, code: 'EMPTY', message: '바코드 값이 비어 있습니다.' };
    }

    if (raw.length === 53) {
      const mfgSku = raw.slice(2, 16);
      const lottable12 = raw.slice(18, 24);
      const season = raw.slice(27, 33);
      const numCountry = raw.slice(36, 39);
      const alpha2 = resolveCountryCode(numCountry, overridesMap);

      if (!alpha2) {
        return {
          ok: false,
          code: 'UNKNOWN_COUNTRY',
          numCountry,
          message: `미등록 국가코드 [${numCountry}]입니다. 설정에서 국가코드 매핑을 추가해 주세요.`
        };
      }

      return {
        ok: true,
        barcodeType: 'PRICETAG',
        rawBarcode: raw,
        it69: '',
        manufacturersku: mfgSku,
        season,
        lottable12,
        lottable06: alpha2,
        numCountry
      };
    }

    // 13자리/16자리 단순 SKU 스캔 경고 (LOT 검증 불가)
    if (raw.length === 13 || raw.length === 16) {
      return {
        ok: false,
        code: 'RAW_SKU_BLOCKED',
        message: '단순 SKU 바코드는 사용할 수 없습니다. 상품 택(IT69 또는 53자리 Pricetag)을 스캔하세요.'
      };
    }

    return {
      ok: true,
      barcodeType: 'IT69',
      rawBarcode: raw,
      it69: raw,
      manufacturersku: '',
      season: '',
      lottable12: '',
      lottable06: ''
    };
  }

  /**
   * 1~120번 숫자를 한국어 한자어 음성 텍스트로 변환 (예: 47 -> "사십칠번")
   */
  function slotToKoreanTTS(slotNo) {
    const n = parseInt(slotNo, 10);
    if (isNaN(n) || n <= 0) return String(slotNo) + '번';
    const digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
    let res = '';
    const hu = Math.floor((n % 1000) / 100);
    const te = Math.floor((n % 100) / 10);
    const on = n % 10;
    if (hu > 0) res += (hu === 1 ? '' : digits[hu]) + '백';
    if (te > 0) res += (te === 1 ? '' : digits[te]) + '십';
    if (on > 0) res += digits[on];
    return res + '번';
  }

  /**
   * 작업자별 고유 테두리 강조 색상 (PC 전광판 펄스 효과용)
   */
  const WORKER_PALETTE = [
    '#2563EB', '#EA580C', '#7C3AED', '#0D9488',
    '#DB2777', '#CA8A04', '#0891B2', '#4F46E5'
  ];

  function getWorkerColor(workerName) {
    const s = String(workerName || 'PC');
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    }
    return WORKER_PALETTE[Math.abs(h) % WORKER_PALETTE.length];
  }

  /**
   * 로그인 ID가 고정 PTL 동 계정(PTL1~PTL8)인지 판별
   */
  function detectFixedZoneId(loginId) {
    const m = String(loginId || '').trim().toUpperCase().match(/^PTL([1-8])$/);
    return m ? ('PTL' + m[1]) : null;
  }

  global.PTL_CORE = {
    ISO_NUM_TO_ALPHA2,
    CART_THEMES,
    getSlotLocationInfo,
    resolveCountryCode,
    parsePtlBarcode,
    slotToKoreanTTS,
    getWorkerColor,
    detectFixedZoneId
  };
})(window);
