// =========================================================
// DC11 MWMS - Outbound > OSO Manual Picking Module (생산성 관리자 전용 제한 적용)
// - SCE 스타일 Wavekey 마스터 목록 -> 클릭 시 상세 펼침
// - 회사 서버 PC 원격 SQL 브릿지 연동 (bridge_jobs / heartbeats)
// - 다중 시트 엑셀(.xlsx) 다운로드 (앞자리 0 및 1-1 텍스트 보존)
// - 라벨 스튜디오(1mm 격자 드래그) + QR/CODE128 매장 라벨 인쇄
// - Flagship 매장 / 매장별 권역 설정 (Supabase 동기화)
// =========================================================
(function() {
  const OSO_SHEETS = ['HM Flagship', 'HM 일반', 'COS', 'ARK', 'AOS'];
  const DEFAULT_LAYOUT = 'seq:1,5,5,42|store:1,5,55,18|concept:1,40,58,13|barcode:1,60,10,12|brand:1,5,82,11|date:1,65,82,11|loc:0,0,0,13|sku:0,0,0,13|mfgsku:0,0,0,11|qty:0,0,0,14|brand_name:0,0,0,11|hline1:0,0,50,65|hline2:0,0,75,65|vline1:0,50,0,30';

  const SHEET_COLORS = {
    'HM Flagship': '#7C3AED',
    'HM 일반': '#00243D',
    'COS': '#0F766E',
    'ARK': '#B45309',
    'AOS': '#475569'
  };

  const LABEL_FIELD_DEFS = {
    seq:        { label: '순번(1, 1-1...)', text: '1-1' },
    store:      { label: '매장(Mark)', text: 'KR0001' },
    concept:    { label: '컨셉(Flagship)', text: '1HM_02' },
    barcode:    { label: '바코드/QR', text: '' },
    brand:      { label: '권역(수도권/지방/제주)', text: '수도권' },
    brand_name: { label: '브랜드(H&M/COS 등)', text: 'H&M' },
    date:       { label: '출력일자', text: '2026-12-07' },
    loc:        { label: 'LOC(로케이션)', text: 'A-01-01' },
    sku:        { label: 'SKU코드', text: '123456789' },
    mfgsku:     { label: 'MfgSKU', text: 'MFG-999' },
    qty:        { label: '수량(QTY)', text: 'QTY: 99' },
    hline1:     { label: '━ 가로 구분선 1', text: '' },
    hline2:     { label: '━ 가로 구분선 2', text: '' },
    vline1:     { label: '┃ 세로 구분선 1', text: '' }
  };

  // INDEX.xlsx ('Index' 시트 10개 컬럼 그대로: Putaway Zone, Concept, Brand, Index Group, Long Text, Index, Long Text2, Subindex, Long Text3, HAZ)
  const DEFAULT_OSO_CONCEPT_INDEX = [
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_Y", "Stories Socks & Tights", "5_Y13", "Socks & Tights Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_Y", "Stories Socks & Tights", "5_Y12", "Socks & Tights Core", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_Y", "Stories Socks & Tights", "5_Y11", "Loungewear.", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_Y", "Stories Socks & Tights", "5_Y10", "Lingerie", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W95", "Co-lab RTW", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W72", "Tights & Socks", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W71", "Essentials", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W70", "Denim", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W69", "ST", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W68", "ST Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W67", "PA 03 ver 2", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W66", "PA 03 Ver 1", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W65", "PA 02", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W64", "PA 01 Nowness", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W63", "LA01 Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W62", "LA 03 ver 1", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W61", "LA 02", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W60", "X", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_W", "Stories RTW", "5_W01", "Press", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V95", "Col-lab ACC", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V90", "Magazines", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V86", "Jewellery Earrings.", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V85", "Not in use", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V83", "Jewellery Rings & Other.", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V80", "Jewellery", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V69", "Woven Acc ST Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V68", "Other Acc", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V67", "Accessories", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V66", "Accessories PA", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V65", "Woven Acc PA Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V64", "Other Acc Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V63", "Accessories NY", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V62", "Accessories STO", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V61", "Woven Acc LA Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V60", "Woven ACC LA Core", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V26", "Bags Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V25", "Bags Core", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V21", "Stationary", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_V", "Stories Accessories", "5_V20", "Shoes", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_T", "Shoes", "5_T95", "Co-lab Shoes", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_T", "Shoes", "5_T11", "Shoes Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_T", "Shoes", "5_T10", "Shoes Core", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_S", "Stories Stationery", "5_S11", "Stationary Extended", "X"],
    ["1AOS_01", "AOS", "AOS", "05_30", "& Other Stories", "05_S", "Stories Stationery", "5_S10", "Stationery", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X96", "Give aways", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X95", "Give aways", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X81", "Collaborations Accessories", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X80", "Collaborations RTW, Shoes Bags", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X72", "Tights & Socks", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X71", "Under- & Swimwear PA/NY", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X70", "Under- & Swimwear STO/BE", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X63", "X63", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X62", "New York/Paris RTW", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X61", "X61", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X60", "Stockholm/Berlin RTW", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X53", "P", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X52", "NY", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X51", "Wowen/Knit Acc NY/PA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X50", "Wowen/Knit Acc STO/BE", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X41", "Small Acc NY/PA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X40", "Small Acc STO/BE", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X31", "Shoes NY/PA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X30", "Shoes STO/BE", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X21", "Bags, Wallets, Belts & SLG NY/PA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X20", "Bags, Wallets, Belts & SLG STO/BE", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X10", "External Beauty", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X05", "Stories Beauty", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X04", "Stories Beauty LA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X03", "Stories Beauty ST", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X02", "Stories Beauty PA", "X"],
    ["1AOS_02", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X01", "Internal beauty", "X"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X96", "Give aways", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X95", "Give aways", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X81", "Collaborations Accessories", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X80", "Collaborations RTW, Shoes Bags", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X72", "Tights & Socks", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X71", "Under- & Swimwear PA/NY", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X70", "Under- & Swimwear STO/BE", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X63", "X63", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X62", "New York/Paris RTW", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X61", "X61", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X60", "Stockholm/Berlin RTW", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X53", "P", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X52", "NY", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X51", "Wowen/Knit Acc NY/PA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X50", "Wowen/Knit Acc STO/BE", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X41", "Small Acc NY/PA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X40", "Small Acc STO/BE", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X31", "Shoes NY/PA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X30", "Shoes STO/BE", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X21", "Bags, Wallets, Belts & SLG NY/PA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X20", "Bags, Wallets, Belts & SLG STO/BE", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X10", "External Beauty", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X05", "Stories Beauty", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X04", "Stories Beauty LA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X03", "Stories Beauty ST", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X02", "Stories Beauty PA", "O"],
    ["1AOS_03", "AOS Cosmetic", "AOS", "05_30", "& Other Stories", "05_X", "Stories Beauty", "5_X01", "Internal beauty", "O"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A01", "Ladies Casual", "X"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A02", "Ladies Smart", "X"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A03", "Ladies Athleisure", "X"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A04", "Ladies Accessories", "X"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A05", "Ladies Shoes", "X"],
    ["1Arket_01", "Arket Ladies", "ARKET", "06_50", "Ladies", "06_A", "Ladies", "6_A06", "Ladies UW & LW", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B01", "Men Casual", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B02", "Men Smart", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B03", "Man Athleisure", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B04", "Man Accessories", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B05", "Man Shoes", "X"],
    ["1Arket_02", "Arket Men", "ARKET", "06_51", "Men", "06_B", "Man", "6_B06", "Men UW & LW", "X"],
    ["1Arket_03", "Arket Ladies", "ARKET", "06_53", "Travel", "06_D", "Travel", "6_D01", "Travel", "X"],
    ["1Arket_03", "Arket Ladies", "ARKET", "06_54", "Homeware", "06_E", "Homeware", "6_E01", "Homeware", "X"],
    ["1Arket_03", "Arket Ladies", "ARKET", "06_55", "Cafe", "06_F", "Café", "6_F01", "Café", "X"],
    ["1Arket_03", "Arket Ladies", "ARKET", "06_56", "Others", "06_L", "Give aways", "6_L20", "Give aways", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C01", "Kids Boy", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C02", "Kids Girl", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C03", "Baby", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C04", "Kids Accessories", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C05", "Kids Shoes", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C06", "Kids UW", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C07", "Staples", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C08", "Staples Big", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C09", "Boy Big", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_C10", "Girl Big", "X"],
    ["1Arket_03", "Arket Kids", "ARKET", "06_52", "Children", "06_C", "Kids", "6_L20", "Give aways", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S10", "Classic", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S20", "Casual", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S30", "Leisure", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S40", "Party", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S50", "Accessories", "X"],
    ["1COS_01", "COS Ladies", "COS", "01_07", "COS Ladies", "01_S", "Ladieswear", "1_S60", "Girls Cos", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T10", "Classic", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T20", "Casual", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T30", "Leisure", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T40", "Party", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T50", "Accessories", "X"],
    ["1COS_02", "COS Men", "COS", "01_08", "COS Men", "01_T", "Menswear", "1_T60", "Boys Cos", "X"],
    ["1COS_02", "COS Men", "COS", "01_120", "COS Projects", "01_P", "COS Projects", "1_P10", "COS Projects", "X"],
    ["1COS_02", "COS Men", "COS", "01_20", "COS Living", "01_W", "COS Living", "1_W10", "COS Living", "X"],
    ["1COS_02", "COS Men", "COS", "01_20", "COS Living", "01_W", "COS Living", "1_W15", "COS External Brands", "X"],
    ["1COS_02", "COS Men", "COS", "01_20", "COS Living", "01_W", "COS Living", "1_W50", "COS Furniture", "X"],
    ["1COS_02", "COS Men", "COS", "01_21", "Others", "01_L", "Give aways", "1_L20", "Give aways", "X"],
    ["1COS_02", "COS Men", "COS", "01_21", "Others", "01_Z", "Other Sale", "1_Z80", "Other Sales and Misc Items", "X"],
    ["1HM_01", "H&M Ladies underwear", "H&M", "00_01", "Ladieswear", "00_B", "Lingeries/Tights", "0_B10", "Womens Socks & Tights", "X"],
    ["1HM_01", "H&M Ladies underwear", "H&M", "00_01", "Ladieswear", "00_B", "Lingeries/Tights", "0_B20", "Womens Lingerie", "X"],
    ["1HM_01", "H&M Ladies underwear", "H&M", "00_01", "Ladieswear", "00_B", "Lingeries/Tights", "0_B25", "Womens Swimwear", "X"],
    ["1HM_01", "H&M Ladies underwear", "H&M", "00_01", "Ladieswear", "00_B", "Lingeries/Tights", "0_B90", "Other", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A01", "H&M Womens Edition", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A05", "H&M Womens Tailoring", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A09", "H&M Womens Loungewear", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A10", "H&M Womens Everyday Collection", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A11", "H&M Womens Everyday Basic Jersey", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A12", "Party & Occasion wear", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A15", "H&M Mama", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A20", "Womens Regional Assortment", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A25", "H&M Womens Casual", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A30", "H&M Jersey License", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A50", "H&M Womens Sport", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A51", "H&M Sport Women Extended", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A70", "Denim Ladies", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_A", "Ladieswear", "0_A90", "Other", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C10", "Womens Accessories", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C20", "Womens Small Accessories", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C21", "Womens Small Accessories Extended", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C60", "Womens Shoes", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C61", "Ladies Shoes Extended", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_01", "Ladieswear", "00_C", "Ladies Accessories", "0_C90", "Other", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S50", "H&M Sport Womens", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S51", "H&M Sport Womens Extended", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_06", "Others", "00_L", "Give aways", "0_L20", "Give aways", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_06", "Others", "00_W", "Projects", "0_W01", "Projects", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_06", "Others", "00_Y", "Not in use", "0_Y99", "Not in use", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_99", "Other Sale", "00_Z", "Other Sale", "0_Z80", "Other Sale and Misc Items", "X"],
    ["1HM_02", "H&M Ladies", "H&M", "00_99", "Other Sale", "00_Z", "Other Sale", "0_Z91", "HD SALE Area", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F05", "Contemporary Smart", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F06", "H&M Man Extended", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F07", "Mens Suit", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F10", "Contemporary Casual", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F11", "H&M Man Premium", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F15", "H&M Men Basics", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F16", "H&M Man Basics Extended", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F20", "H&M Man Trend", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F30", "Under / Socks / Swim", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F40", "Accessories", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F50", "H&M Sport Men", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F51", "H&M Sport Extended Men", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F60", "H&M Men Shoes", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F61", "H&M Men shoes extended", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F70", "Denim Men", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F80", "Contemporary Street", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F81", "Divided Grey", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F82", "Mens License", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_03", "Menswear", "00_F", "Menswear", "0_F90", "Other", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S60", "H&M Sport Mens", "X"],
    ["1HM_03", "H&M Men", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S61", "H&M Sport Mens Extended", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_G", "Baby Sizes 50-92", "0_G10", "Baby Sizes 50-98", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_G", "Baby Sizes 50-92", "0_G20", "Baby Underwear & Acc", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_G", "Baby Sizes 50-92", "0_G90", "Other", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H10", "Girl 92-140 H&M Kids", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H11", "Boy 92-140 H&M Kids", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H15", "Girl 92-140 Outdoor", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H16", "Boy 92-140 Outdoor", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H20", "Girl 92-128 H&M L.O.G.G.", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H21", "Boy 92-128 H&M L.O.G.G.", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H40", "Girl 92-140 Denim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H41", "Boy 92-140 Denim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H50", "Girl 92-140 Basic, NW, UW & Socks", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H51", "Boy 92-140 Basic, NW, UW & Socks", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H60", "Girl 92-128. Accessories, Swimwear, & Sh", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_H", "Children Sizes 92-128", "0_H61", "Boy 92-128. Accessories, Swimwear & Shoe", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I10", "Girl 134-170 H&M Young", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I11", "Boy 134-170 H&M Young", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I15", "Girl Outdoor 134-170", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I16", "Boy Outdoor 130-170", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I20", "Girl 134-170 H&M L.O.G.G.", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I21", "Boy 134-170 H&M L.O.G.G.", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I30", "H&M Young Girl", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I31", "H&M Young Boy", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I40", "Girl 134-170 Denim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I41", "Boy 134-170 Denim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I50", "Girl 134-170. Basic, NW, UW & Socks", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I51", "Boy 134-170. Basic, NW, UW & Socks", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I60", "Girl 134-170. Accessories, Swimwear & Sh", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I61", "Boy 134-170. Accessories, Swimwear & Sho", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_I", "Children Sizes 134-170", "0_I90", "Other", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J10", "Underwear 92-170", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J20", "Accessories 92-170", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J30", "Girl, 92-170 Functional outdoor all clim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J31", "Boy 92-170, Functional outdoor all clima", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J40", "Girl, 92-170, Functional outdoor cold cl", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J41", "Boy 92-170, Functional outdoor cold clim", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J50", "Girl, 92-170, H&M Sport Kids", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J51", "Boy, 92-170, H&M Sport Kids", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J60", "Girl, 92-170, H&M Sport Kids Extended", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J61", "Boy, 92-170, H&M Sport Kids extended", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J70", "Kids 92-140, Accessories & swimwear", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J71", "Boy 92-140 Swimwear", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J80", "Young 134-170, Accessories & swimwear", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J81", "Boy 134-170 Swimwear", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J85", "Kids 92-170 Shoes", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J86", "Boy 92-140 Shoes", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J90", "Girl extended shoes", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_04", "Baby/Children", "00_J", "Children Underwear / Accessories", "0_J91", "Boy extended shoes", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S70", "H&M Sport Kids, Girls 92-170", "X"],
    ["1HM_04", "H&M Kdis", "H&M", "00_26", "Sport", "00_S", "Sport", "0_S80", "H&M Sport Kids, Boys 92-170", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D10", "Divided Collection", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D11", "Divided Red", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D12", "Divided Selected", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D13", "Divided Projects", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D14", "Divided EQ", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D15", "Divided Basic", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D20", "Divided Blue", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D30", "Divided Underwear", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D40", "Divided Accessories", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D50", "Denim Ladies", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D60", "Divided Shoes", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D61", "Divided Shoes Extended", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D70", "Denim Destination", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_D", "Divided", "0_D90", "Other", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_E", "Denim", "0_E10", "Denim Ladies", "X"],
    ["1HM_05", "H&M Divided", "H&M", "00_02", "Divided", "00_E", "Denim", "0_E30", "Denim Men", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q10", "Sleep", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q20", "Bath", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q30", "Live", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q40", "Eat", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q70", "Storage", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q80", "Kids", "X"],
    ["1HM_06", "H&M Home", "H&M", "00_25", "Home", "00_Q", "Home", "0_Q90", "New Assortment", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K10", "Make Up & Tools", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K20", "Body & Hair", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K30", "Shop basket Core", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K31", "Shop basket Extended", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K40", "Body & Hair", "X"],
    ["1HM_07", "H&M Cosmetic", "H&M", "00_05", "Cosmetic", "00_K", "Cosmetic", "0_K50", "External Cosmetic", "X"]
  ];

  const oso = {
    view: 'MASTER', // 'MASTER' | 'DETAIL'
    filterStatus: 'ACTIVE', // 'ACTIVE' | 'ARCHIVED' | 'ALL'
    filterQuery: '',
    waveSummaries: [],

    // Detail state
    selectedWave: null, // { wavekey, is_archived }
    detailRows: [],
    detailSheetTab: 'ALL',
    detailSearch: '',
    detailStatusFilter: 'ALL',
    detailPage: 1,
    detailPageSize: 200,
    detailColFilters: {},  // { colKey: Set<string> }
    detailSortCol: '',     // '' | colKey
    detailSortDir: '',     // '' | 'asc' | 'desc'
    activeFilterCol: '',
    filterItems: [],
    detailColWidths: {},   // { colKey: number(px) }
    colResize: null,
    lastResizeAt: 0,

    // Master caches
    flagships: [],
    flagshipSet: new Set(),
    regions: [],
    regionMap: {},
    conceptIndex: [],
    conceptIndexEditIdx: -1,
    labelCfg: {
      label_w: 65,
      label_h: 30,
      use_qr: false,
      use_border: true,
      layout_data: DEFAULT_LAYOUT
    },

    // Bridge status & polling
    bridgeOnline: false,
    bridgeInfo: null,
    heartbeatTimer: null,
    activeJobTimer: null,
    activeJobId: null,

    // Label studio drag state
    studioMap: {},
    studioSelectedKey: null,
    studioDragKey: null,
    studioDragEl: null,
    studioOffsetX: 0,
    studioOffsetY: 0,
    studioPxPerMm: 5,

    // Phase 2.5: Master tab, Center-shared columns & break times, Edit mode, Dashboard
    masterTab: 'WAVES', // 'WAVES' | 'DASHBOARD'
    detailColumns: [
      'sheet_name', 'sort_seq', 'mark_for_key', 'region', 'concept',
      'loc', 'zone', 'sku', 'qty',
      'pick_status', 'picked_qty', 'short_qty', 'pick_worker',
      'sorted_qty', 'sort_status', 'sort_worker',
      'pc_pick_status', 'pc_pick_worker', 'descr'
    ],
    breakTimes: [
      { label: '오전 휴게', start: '10:40', end: '10:55', enabled: true },
      { label: '점심 시간', start: '12:00', end: '13:10', enabled: true },
      { label: '오후 휴게', start: '15:20', end: '15:40', enabled: true },
      { label: '추가 휴게', start: '18:00', end: '18:30', enabled: false }
    ],
    editMode: false,
    dirtyMap: {},      // rowId -> patch object
    selectedIds: new Set(),
    dashProcess: 'PICKING', // DETAIL tab: 'PICKING' | 'SORTING' | 'PC'
    dashSheetFilter: 'ALL',
    dashData: null,
    prodStartDate: '',
    prodEndDate: '',
    prodByProc: {
      PICKING: { groups: [], workers: [] },
      SORTING: { groups: [], workers: [] },
      PC: { groups: [], workers: [] }
    },
    prodWaveFilter: 'ALL',   // 'ALL' | 'PICKING' | 'SORTING' | 'PC'
    prodWorkerFilter: 'ALL', // 'ALL' | 'PICKING' | 'SORTING' | 'PC'
    prodGroups: [],
    prodWorkers: [],
    prodDaily: [],
    colDraft: []
  };

  const DETAIL_COL_CATALOG = [
    // 기본 / 매장
    { key: 'sheet_name',      label: '브랜드 시트',    group: '기본 / 매장' },
    { key: 'sort_seq',        label: '순번',          group: '기본 / 매장' },
    { key: 'wavekey',         label: 'Wavekey',       group: '기본 / 매장' },
    { key: 'loadkey',         label: 'Loadkey',       group: '기본 / 매장' },
    { key: 'brand',           label: 'Brand',         group: '기본 / 매장' },
    { key: 'mark_for_key',    label: '매장(Mark)',    group: '기본 / 매장' },
    { key: 'region',          label: '권역',          group: '기본 / 매장' },
    { key: 'concept',         label: '컨셉',          group: '기본 / 매장' },
    { key: 'order_date',      label: '주문일자',       group: '기본 / 매장' },
    // 로케이션 / 상품
    { key: 'loc',             label: 'LOC',           group: '로케이션 / 상품' },
    { key: 'zone',            label: 'Zone',          group: '로케이션 / 상품' },
    { key: 'pickzone',        label: 'Pickzone',      group: '로케이션 / 상품' },
    { key: 'logic_loc',       label: 'LogicLoc',      group: '로케이션 / 상품' },
    { key: 'sku',             label: 'SKU',           group: '로케이션 / 상품' },
    { key: 'manufacturersku', label: 'MfgSKU',        group: '로케이션 / 상품' },
    { key: 'lot',             label: 'LOT',           group: '로케이션 / 상품' },
    { key: 'it69',            label: 'IT69',          group: '로케이션 / 상품' },
    { key: 'lottable12',      label: 'O/N(Lottable12)', group: '로케이션 / 상품' },
    { key: 'db_status',       label: 'DB상태',        group: '로케이션 / 상품' },
    { key: 'descr',           label: '상품설명',       group: '로케이션 / 상품' },
    { key: 'qty',             label: '수량',          group: '로케이션 / 상품' },
    // 작업 / 실적
    { key: 'pick_status',     label: '피킹상태',       group: '작업 / 실적', editable: true },
    { key: 'picked_qty',      label: '피킹수량',       group: '작업 / 실적', editable: true },
    { key: 'short_qty',       label: '결품수량',       group: '작업 / 실적', editable: true },
    { key: 'pick_worker',     label: '피킹작업자',     group: '작업 / 실적', editable: true },
    { key: 'picked_at',       label: '피킹완료시각',    group: '작업 / 실적' },
    { key: 'sorted_qty',      label: '분류수량',       group: '작업 / 실적', editable: true },
    { key: 'sort_status',     label: '분류상태',       group: '작업 / 실적', editable: true },
    { key: 'sort_worker',     label: '분류작업자',     group: '작업 / 실적', editable: true },
    { key: 'sorted_at',       label: '분류완료시각',    group: '작업 / 실적' },
    { key: 'pc_pick_status',  label: '전산피킹',       group: '작업 / 실적', editable: true },
    { key: 'pc_pick_worker',  label: '전산작업자',     group: '작업 / 실적', editable: true },
    { key: 'pc_picked_at',    label: '전산완료시각',    group: '작업 / 실적' }
  ];
  const DETAIL_COL_MAP = {};
  DETAIL_COL_CATALOG.forEach((c) => { DETAIL_COL_MAP[c.key] = c; });
  const DEFAULT_DETAIL_COLS = [
    'sheet_name', 'sort_seq', 'mark_for_key', 'region', 'concept',
    'loc', 'zone', 'sku', 'qty',
    'pick_status', 'picked_qty', 'short_qty', 'pick_worker',
    'sorted_qty', 'sort_status', 'sort_worker',
    'pc_pick_status', 'pc_pick_worker', 'descr'
  ];
  const COL_WIDTH_STORAGE_KEY = 'DC11_OSO_DETAIL_COL_WIDTHS_V1';
  const DETAIL_COL_DEFAULT_WIDTHS = {
    sheet_name: 108, sort_seq: 76, wavekey: 115, loadkey: 110, brand: 82,
    mark_for_key: 96, region: 78, concept: 96, order_date: 104,
    loc: 112, zone: 88, pickzone: 92, logic_loc: 112, sku: 152,
    manufacturersku: 138, lot: 108, it69: 180, lottable12: 126, db_status: 76,
    descr: 220, qty: 72,
    pick_status: 92, picked_qty: 82, short_qty: 82, pick_worker: 108, picked_at: 134,
    sorted_qty: 82, sort_status: 88, sort_worker: 108, sorted_at: 134,
    pc_pick_status: 88, pc_pick_worker: 108, pc_picked_at: 134
  };

  function loadDetailColWidths() {
    try {
      const raw = localStorage.getItem(COL_WIDTH_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const clean = {};
        Object.keys(parsed).forEach((k) => {
          const n = parseInt(parsed[k], 10);
          if (DETAIL_COL_MAP[k] && n >= 48 && n <= 650) clean[k] = n;
        });
        oso.detailColWidths = clean;
      }
    } catch (e) {}
  }

  function saveDetailColWidths() {
    try {
      localStorage.setItem(COL_WIDTH_STORAGE_KEY, JSON.stringify(oso.detailColWidths || {}));
    } catch (e) {}
  }

  function getDetailColWidth(key) {
    const saved = oso.detailColWidths && oso.detailColWidths[key];
    if (saved && saved >= 48) return saved;
    return DETAIL_COL_DEFAULT_WIDTHS[key] || 100;
  }

  loadDetailColWidths();

  function canViewOsoProd() {
    const role = window.mwms && window.mwms.getUser() ? window.mwms.getUser().role : 'WORKER';
    return role === 'ADMIN' || role === 'MANAGER';
  }

  const esc = (s) => (window.escHtml ? window.escHtml(s) : String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'));
  const toast = (msg, type) => window.showToast ? window.showToast(msg, type) : alert(msg);

  // ================= 스타일 1회 주입 =================
  function ensureOsoStyles() {
    if (document.getElementById('oso-module-style')) return;
    const style = document.createElement('style');
    style.id = 'oso-module-style';
    style.textContent = `
      .oso-bridge-pill {
        display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
        border-radius: 99px; font-size: 11.5px; font-weight: 700; border: 1px solid var(--border);
        background: #fff; color: var(--text-sub); cursor: pointer;
      }
      .oso-bridge-pill:hover { filter: brightness(0.96); }
      .oso-bridge-pill.online { background: #ECFDF5; border-color: #A7F3D0; color: #065F46; }
      .oso-bridge-pill.offline { background: #FEF2F2; border-color: #FECACA; color: #991B1B; }
      .oso-dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; display: inline-block; }

      .oso-query-bar {
        display: flex; gap: 8px; align-items: center; flex-wrap: wrap;
        background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 5px;
        padding: 10px 12px; margin-bottom: 12px;
      }
      .oso-query-bar label { font-size: 12px; font-weight: 700; color: var(--ms-navy); white-space: nowrap; }
      .oso-query-bar input {
        height: 34px; width: 210px; padding: 0 10px; border: 1.5px solid #93C5FD;
        border-radius: 4px; font-size: 13px; font-weight: 700; background: #fff;
      }
      .oso-job-banner {
        display: none; padding: 10px 14px; border-radius: 5px; margin-bottom: 12px;
        font-size: 12.5px; font-weight: 600; align-items: center; justify-content: space-between; gap: 10px;
      }
      .oso-job-banner.running { display: flex; background: #FEF3C7; border: 1px solid #FDE68A; color: #92400E; }
      .oso-job-banner.done { display: flex; background: #DCFCE7; border: 1px solid #BBF7D0; color: #166534; }
      .oso-job-banner.error { display: flex; background: #FEE2E2; border: 1px solid #FECACA; color: #991B1B; }

      .oso-wave-row { cursor: pointer; }
      .oso-wave-row:hover td { background: #EDF6FB !important; }
      .oso-wk-link { color: #0284C7; font-weight: 800; font-size: 13.5px; text-decoration: none; }
      .oso-wk-link:hover { text-decoration: underline; }

      .oso-sheet-pill {
        display: inline-block; padding: 2px 7px; border-radius: 3px;
        font-size: 10.5px; font-weight: 700; color: #fff; margin: 1px 3px 1px 0; white-space: nowrap;
      }
      .oso-pbar-wrap { min-width: 105px; }
      .oso-pbar-txt { font-size: 11px; font-weight: 700; color: var(--text-main); margin-bottom: 3px; display: flex; justify-content: space-between; }
      .oso-pbar { width: 100%; height: 6px; background: #E2E8F0; border-radius: 99px; overflow: hidden; }
      .oso-pfill { height: 100%; border-radius: 99px; transition: width 0.2s; }
      .oso-pfill.pick { background: #10B981; }
      .oso-pfill.sort { background: #F59E0B; }
      .oso-pfill.pc { background: #3B82F6; }

      .oso-kpi-grid {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
        gap: 10px; margin-bottom: 14px;
      }
      .oso-kpi {
        background: #fff; border: 1px solid var(--border); border-radius: 5px;
        padding: 12px 14px; border-top: 3px solid var(--ms-topbar);
      }
      .oso-kpi .k { font-size: 11px; color: var(--text-sub); font-weight: 600; margin-bottom: 4px; }
      .oso-kpi .v { font-size: 18px; font-weight: 800; color: var(--ms-navy); }
      .oso-kpi .s { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

      .oso-tabs {
        display: flex; gap: 4px; flex-wrap: wrap; border-bottom: 2px solid var(--border);
        margin-bottom: 12px;
      }
      .oso-tab {
        padding: 8px 14px; background: #EEF2F6; border: 1px solid var(--border);
        border-bottom: none; border-radius: 5px 5px 0 0; font-size: 12.5px; font-weight: 700;
        color: var(--text-sub); cursor: pointer; margin-bottom: -2px;
      }
      .oso-tab:hover { background: #E2ECF5; color: var(--ms-navy); }
      .oso-tab.active {
        background: #fff; color: var(--ms-navy); border-color: var(--border);
        border-top: 3px solid var(--ms-topbar); padding-bottom: 10px;
      }

      .oso-st-chip {
        display: inline-block; padding: 2px 6px; border-radius: 3px; font-size: 11px; font-weight: 700;
      }
      .oso-st-y { background: #DCFCE7; color: #166534; }
      .oso-st-s { background: #FFEDD5; color: #9A3412; }
      .oso-st-w { background: #F1F5F9; color: #64748B; }
      .oso-st-pc { background: #DBEAFE; color: #1D4ED8; }

      /* Settings Modal Wide */
      .oso-modal-wide { max-width: 1080px !important; width: 96vw !important; }
      .oso-set-tabs { display: flex; gap: 6px; margin-bottom: 14px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
      .oso-set-tab {
        padding: 7px 14px; border-radius: 4px; border: 1px solid var(--border);
        background: #F8FAFC; color: var(--text-sub); font-weight: 700; font-size: 12.5px; cursor: pointer;
      }
      .oso-set-tab.active { background: var(--ms-navy); color: #fff; border-color: var(--ms-navy); }
      .oso-idx-form-grid {
        display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 8px; margin-bottom: 8px;
      }
      .oso-idx-form-grid label {
        display: block; font-size: 11px; font-weight: 700; color: var(--text-sub); margin-bottom: 3px;
      }
      .oso-idx-form-grid input {
        width: 100%; height: 30px; padding: 0 8px; font-size: 12px;
      }
      .oso-idx-tbl th, .oso-idx-tbl td {
        padding: 6px 8px; font-size: 12px; white-space: nowrap;
      }
      .oso-idx-tbl tr.oso-idx-editing td { background: #FEF3C7 !important; }

      /* Label Studio inside Modal */
      .oso-studio-toolbar {
        background: #F1F5F9; border: 1px solid var(--border); border-radius: 5px;
        padding: 10px 12px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
        margin-bottom: 14px; font-size: 12.5px;
      }
      .oso-studio-toolbar input[type="number"] {
        width: 58px; height: 28px; text-align: center; font-weight: 700;
        border: 1px solid var(--border); border-radius: 4px;
      }
      .oso-studio-body { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-start; }
      .oso-studio-left {
        flex: 1; min-width: 380px; background: #1E293B; border-radius: 6px;
        padding: 16px; overflow: auto; min-height: 360px; color: #CBD5E1;
      }
      .oso-studio-right {
        width: 280px; background: #F8FAFC; border: 1px solid var(--border);
        border-radius: 6px; padding: 12px;
      }
      .oso-workspace { position: relative; padding-top: 26px; padding-left: 26px; display: inline-block; margin-top: 8px; }
      .oso-ruler-x { position: absolute; top: 0; left: 26px; height: 26px; background: #E2E8F0; border: 1px solid #94A3B8; color: #334155; }
      .oso-ruler-y { position: absolute; top: 26px; left: 0; width: 26px; background: #E2E8F0; border: 1px solid #94A3B8; color: #334155; }
      .oso-tick-x { position: absolute; bottom: 0; border-left: 1px solid #64748B; height: 9px; font-size: 9px; padding-left: 2px; line-height: 9px; }
      .oso-tick-y { position: absolute; right: 0; border-top: 1px solid #64748B; width: 9px; font-size: 9px; text-align: right; padding-right: 2px; margin-top: -5px; }
      .oso-canvas { position: relative; background: #fff; overflow: hidden; box-sizing: border-box; }
      .oso-grid-layer { position: absolute; inset: 0; z-index: 1; pointer-events: none; }
      .oso-items-layer { position: absolute; inset: 0; z-index: 10; }
      .oso-drag-el {
        position: absolute; cursor: move; user-select: none; color: #000;
        white-space: nowrap; line-height: 1; font-weight: 900; z-index: 20; box-sizing: border-box;
      }
      .oso-drag-el:hover { outline: 1px dashed #EF4444; }
      .oso-drag-el.selected { outline: 2px solid #EF4444 !important; background: rgba(254, 226, 226, 0.55) !important; z-index: 99; }
      .oso-line-h { height: 10px; border-top: 2px solid #000; background: transparent; }
      .oso-line-v { width: 10px; border-left: 2px solid #000; background: transparent; }
      .oso-qr-box { background: #fff; border: 2px solid #111; text-align: center; overflow: hidden; }
      .oso-qr-finder { position: absolute; width: 22%; height: 22%; border: 2px solid #111; background: #fff; }
      .oso-qr-finder-in { position: absolute; top: 22%; left: 22%; width: 56%; height: 56%; background: #111; }
      .oso-qr-lbl { position: absolute; left: 0; width: 100%; top: 50%; margin-top: -10px; font-size: 10px; line-height: 1.1; color: #1D4ED8; background: rgba(255,255,255,0.85); }
      .oso-bc-box { background: #F1F5F9; border: 1px solid #334155; text-align: center; color: #1E293B; font-size: 10px; overflow: hidden; }
      .oso-pager { display: flex; align-items: center; gap: 8px; }

      /* Edit Mode */
      .oso-edit-bar {
        display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between;
        background: #FEF3C7; border: 1.5px solid #F59E0B; border-radius: 5px;
        padding: 9px 12px; margin-bottom: 10px; font-size: 12.5px; color: #92400E;
      }
      .oso-row-dirty td { background: #FEF9C3 !important; }
      .oso-in-sel, .oso-in-num, .oso-in-txt {
        height: 26px; padding: 0 5px; border: 1px solid #94A3B8; border-radius: 3px;
        font-size: 12px; background: #fff; color: #0F172A; font-weight: 600;
      }
      .oso-in-num { width: 58px; text-align: right; }
      .oso-in-txt { width: 88px; }
      .oso-in-sel { min-width: 68px; }

      /* Column Config Modal */
      .oso-col-layout { display: grid; grid-template-columns: 1.2fr 1fr; gap: 14px; }
      .oso-col-group { background: #F8FAFC; border: 1px solid var(--border); border-radius: 5px; padding: 10px; margin-bottom: 10px; }
      .oso-col-group h4 { font-size: 12px; color: var(--ms-navy); margin-bottom: 7px; border-bottom: 1px solid var(--border-light); padding-bottom: 4px; }
      .oso-col-order-list { max-height: 410px; overflow-y: auto; border: 1px solid var(--border); border-radius: 5px; background: #fff; }
      .oso-col-order-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 6px 10px; border-bottom: 1px solid var(--border-light); font-size: 12px;
      }

      /* Worker Dashboard */
      .oso-break-bar {
        background: #F8FAFC; border: 1px solid var(--border); border-radius: 5px;
        padding: 10px 12px; margin-bottom: 12px;
      }
      .oso-break-list { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 8px; }
      .oso-break-chip {
        display: inline-flex; align-items: center; gap: 5px; background: #fff;
        border: 1px solid #CBD5E1; border-radius: 5px; padding: 5px 8px; font-size: 12px;
      }
      .oso-break-chip.off { opacity: 0.55; background: #F1F5F9; }
      .oso-break-chip input[type="text"] { width: 72px; height: 24px; padding: 0 5px; border: 1px solid #CBD5E1; border-radius: 3px; font-size: 11.5px; font-weight: 700; }
      .oso-break-chip input[type="time"] { height: 24px; padding: 0 3px; border: 1px solid #CBD5E1; border-radius: 3px; font-size: 11.5px; }
      .oso-proc-tabs { display: flex; gap: 6px; margin-bottom: 10px; flex-wrap: wrap; align-items: center; }
      .oso-proc-btn {
        padding: 6px 13px; border-radius: 4px; border: 1px solid var(--border);
        background: #F1F5F9; color: var(--text-sub); font-weight: 700; font-size: 12.5px; cursor: pointer;
      }
      .oso-proc-btn.active { background: var(--ms-navy); color: #fff; border-color: var(--ms-navy); }
      .oso-uph-pill {
        display: inline-block; padding: 2px 8px; border-radius: 99px;
        background: #DBEAFE; color: #1D4ED8; font-weight: 800; font-size: 12px;
      }

      /* Detail Column Header Sort, Filter & Width Resize */
      #oso-detail-table {
        table-layout: fixed;
        border-collapse: collapse;
        min-width: 100%;
      }
      #oso-detail-table th,
      #oso-detail-table td {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        box-sizing: border-box;
      }
      #oso-detail-table .oso-in-sel,
      #oso-detail-table .oso-in-num,
      #oso-detail-table .oso-in-txt {
        width: 100%;
        min-width: 0;
        max-width: 100%;
        box-sizing: border-box;
      }
      #oso-detail-thead th {
        position: relative;
        border-right: 1px solid var(--border-light);
      }
      #oso-detail-thead th.oso-col-filterable {
        cursor: pointer; user-select: none;
      }
      #oso-detail-thead th.oso-col-filterable:hover {
        background: #E7F1F8; color: var(--ms-navy);
      }
      #oso-detail-thead th.oso-col-filterable.filtered {
        background: #E0F2FE; color: var(--ms-navy);
      }
      .oso-th-inner {
        display: flex; align-items: center; justify-content: space-between; gap: 5px;
        padding-right: 4px; overflow: hidden;
      }
      .oso-th-label {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .oso-th-icons {
        font-size: 10px; opacity: 0.78; white-space: nowrap; flex-shrink: 0;
      }
      .oso-col-resizer {
        position: absolute; top: 0; right: -3px; width: 7px; height: 100%;
        cursor: col-resize; z-index: 8; user-select: none;
      }
      .oso-col-resizer:hover::after,
      .oso-col-resizer.resizing::after {
        content: ''; position: absolute; top: 0; bottom: 0; left: 3px;
        width: 2px; background: var(--ms-topbar);
      }
      .oso-filter-pop {
        display: none; position: fixed; z-index: 600; width: 270px;
        background: #fff; border: 1px solid var(--border); border-top: 2px solid var(--ms-navy);
        border-radius: 5px; box-shadow: 0 12px 30px rgba(0,24,42,0.22); padding: 10px;
      }
      .oso-filter-pop.open { display: block; }
      .oso-fp-sort { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
      .oso-fp-search {
        width: 100%; height: 30px; padding: 0 9px; border: 1px solid var(--border);
        border-radius: 4px; font-size: 12px; margin-bottom: 7px;
      }
      .oso-fp-ctrl {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 6px; font-size: 12px;
      }
      .oso-fp-list {
        max-height: 210px; overflow-y: auto; border: 1px solid var(--border-light);
        border-radius: 4px; padding: 4px; margin-bottom: 8px; background: #FAFBFD;
      }
      .oso-fp-item {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        padding: 4px 6px; border-radius: 3px; cursor: pointer; font-size: 12px;
      }
      .oso-fp-item:hover { background: #EDF6FB; }
      .oso-fp-item label {
        display: flex; align-items: center; gap: 6px; cursor: pointer; flex: 1; overflow: hidden;
      }
      .oso-fp-item span.val { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .oso-fp-item span.cnt { color: var(--text-muted); font-size: 11px; flex-shrink: 0; }
      .oso-fp-ft { display: flex; justify-content: flex-end; gap: 6px; }
    `;
    document.head.appendChild(style);
  }

  // ================= 공통 헬퍼 =================
  function getDisplayZone(loc, pickzone) {
    const pz = String(pickzone || '').trim();
    const lc = String(loc || '').trim();
    if (pz && pz.toUpperCase().indexOf('RET') !== 0) return pz;
    return lc.length >= 4 ? lc.substring(0, 4) : lc;
  }

  function compareSortSeq(a, b) {
    const sa = String(a || '').trim();
    const sb = String(b || '').trim();
    if (!sa && !sb) return 0;
    if (!sa) return 1;
    if (!sb) return -1;
    const pa = sa.split('-'), pb = sb.split('-');
    const a1 = parseInt(pa[0], 10) || 0, b1 = parseInt(pb[0], 10) || 0;
    if (a1 !== b1) return a1 - b1;
    const a2 = pa.length > 1 ? (parseInt(pa[1], 10) || 0) : 0;
    const b2 = pb.length > 1 ? (parseInt(pb[1], 10) || 0) : 0;
    return a2 - b2;
  }

  function formatDT(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // 1,000건 초과 데이터 전체 페이지네이션 조회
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

  function getDefaultConceptIndexRows() {
    return DEFAULT_OSO_CONCEPT_INDEX.map((a) => ({
      putaway_zone: a[0] || '',
      concept: a[1] || '',
      brand: a[2] || '',
      index_group: a[3] || '',
      long_text: a[4] || '',
      index_code: a[5] || '',
      long_text2: a[6] || '',
      subindex: a[7] || '',
      long_text3: a[8] || '',
      haz: a[9] || ''
    }));
  }

  function normalizeConceptIndexRows(rawVal) {
    let list = rawVal;
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (e) { list = null; }
    }
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (Array.isArray(it)) {
        if (it.length >= 10) {
          out.push({
            putaway_zone: String(it[0] || '').trim(),
            concept: String(it[1] || '').trim(),
            brand: String(it[2] || '').trim(),
            index_group: String(it[3] || '').trim(),
            long_text: String(it[4] || '').trim(),
            index_code: String(it[5] || '').trim(),
            long_text2: String(it[6] || '').trim(),
            subindex: String(it[7] || '').trim().toUpperCase(),
            long_text3: String(it[8] || '').trim(),
            haz: String(it[9] || '').trim().toUpperCase()
          });
        } else if (it.length >= 2) {
          out.push({
            putaway_zone: String(it[1] || '').trim(),
            concept: '',
            brand: String(it[2] || '').trim(),
            index_group: '',
            long_text: '',
            index_code: '',
            long_text2: '',
            subindex: String(it[0] || '').trim().toUpperCase(),
            long_text3: String(it[3] || '').trim(),
            haz: 'X'
          });
        }
      } else if (it && typeof it === 'object') {
        out.push({
          putaway_zone: String(it.putaway_zone || it['Putaway Zone'] || '').trim(),
          concept: String(it.concept || it['Concept'] || '').trim(),
          brand: String(it.brand || it['Brand'] || '').trim(),
          index_group: String(it.index_group || it['Index Group'] || '').trim(),
          long_text: String(it.long_text || it['Long Text'] || '').trim(),
          index_code: String(it.index_code || it['Index'] || '').trim(),
          long_text2: String(it.long_text2 || it['Long Text2'] || '').trim(),
          subindex: String(it.subindex || it['Subindex'] || '').trim().toUpperCase(),
          long_text3: String(it.long_text3 || it['Long Text3'] || '').trim(),
          haz: String(it.haz || it['HAZ'] || '').trim().toUpperCase()
        });
      }
    }
    return out;
  }

  async function loadOsoMasters() {
    const [fsRows, regRows, lblRows, uiRows] = await Promise.all([
      window.sceFetch('oso_flagship_stores?order=store_code.asc').catch(() => []),
      window.sceFetch('oso_store_regions?order=store_code.asc').catch(() => []),
      window.sceFetch("oso_label_configs?config_key=eq.OSO_DEFAULT&limit=1").catch(() => []),
      window.sceFetch('oso_ui_configs?select=config_key,config_value').catch(() => [])
    ]);

    (uiRows || []).forEach((u) => {
      if (u.config_key === 'OSO_DETAIL_COLUMNS' && Array.isArray(u.config_value) && u.config_value.length) {
        const valid = u.config_value.filter((k) => !!DETAIL_COL_MAP[k]);
        if (valid.length) oso.detailColumns = valid;
      }
      if (u.config_key === 'OSO_BREAK_TIMES' && Array.isArray(u.config_value)) {
        oso.breakTimes = u.config_value.map((b) => ({
          label: String(b.label || '휴게'),
          start: String(b.start || '12:00'),
          end: String(b.end || '13:00'),
          enabled: b.enabled !== false
        }));
      }
      if (u.config_key === 'OSO_CONCEPT_INDEX') {
        const parsedIdx = normalizeConceptIndexRows(u.config_value);
        if (parsedIdx.length) oso.conceptIndex = parsedIdx;
      }
    });

    if (!oso.conceptIndex.length) {
      oso.conceptIndex = getDefaultConceptIndexRows();
    }

    oso.flagships = (fsRows || []).map((x) => String(x.store_code || '').trim().toUpperCase()).filter(Boolean);
    oso.flagshipSet = new Set(oso.flagships);

    oso.regions = (regRows || []).map((x) => ({
      store_code: String(x.store_code || '').trim().toUpperCase(),
      brand: x.brand || 'H&M',
      region: x.region || '수도권'
    }));
    oso.regionMap = {};
    oso.regions.forEach((r) => { oso.regionMap[r.store_code] = r.region; });

    if (lblRows && lblRows.length) {
      oso.labelCfg = {
        label_w: Number(lblRows[0].label_w) || 65,
        label_h: Number(lblRows[0].label_h) || 30,
        use_qr: !!lblRows[0].use_qr,
        use_border: lblRows[0].use_border !== false,
        layout_data: lblRows[0].layout_data || DEFAULT_LAYOUT
      };
    }
  }

  function getRegion(storeCode) {
    const k = String(storeCode || '').trim().toUpperCase();
    return oso.regionMap[k] || '미등록';
  }

  // ================= 브릿지 PC 생존 확인 =================
  async function checkBridgeStatus() {
    try {
      const rows = await window.sceFetch('bridge_heartbeats?bridge_id=eq.DC11_SQL_BRIDGE&limit=1');
      if (rows && rows.length) {
        const hb = rows[0];
        const ageSec = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
        oso.bridgeOnline = ageSec >= -30 && ageSec <= 150;
        oso.bridgeInfo = { host: hb.host_name, ageSec: Math.max(0, Math.round(ageSec)), lastSeen: hb.last_seen_at };
      } else {
        oso.bridgeOnline = false;
        oso.bridgeInfo = null;
      }
    } catch (e) {
      oso.bridgeOnline = false;
    }
    updateBridgePillUI();
  }

  function updateBridgePillUI() {
    const el = document.getElementById('oso-bridge-pill');
    if (!el) return;
    if (oso.bridgeOnline) {
      const host = oso.bridgeInfo && oso.bridgeInfo.host ? oso.bridgeInfo.host : '';
      el.className = 'oso-bridge-pill online';
      el.title = (host ? `동기화 (${host})` : '동기화') + ' — 클릭하여 상태 재확인';
      el.innerHTML = `<span class="oso-dot"></span><span>동기화</span>`;
    } else {
      el.className = 'oso-bridge-pill offline';
      el.title = '비동기화 — 클릭하여 상태 재확인';
      el.innerHTML = `<span class="oso-dot"></span><span>비동기화</span>`;
    }
  }

  function cleanupOsoTimers() {
    if (oso.heartbeatTimer) { clearInterval(oso.heartbeatTimer); oso.heartbeatTimer = null; }
    if (oso.activeJobTimer) { clearInterval(oso.activeJobTimer); oso.activeJobTimer = null; }
    osoCloseFilterPop();
  }
  window.cleanupOsoTimers = cleanupOsoTimers;

  // ================= 모듈 진입점 =================
  async function renderOsoPage() {
    ensureOsoStyles();
    cleanupOsoTimers();
    oso.view = 'MASTER';
    oso.selectedWave = null;

    await loadOsoMasters();
    renderMasterShell();
    await Promise.all([checkBridgeStatus(), loadWaveSummaries()]);
  }
  window.renderOsoPage = renderOsoPage;

  // ================= [1단] SCE 스타일 Wavekey 마스터 화면 =================
  function renderMasterShell() {
    const role = window.mwms && window.mwms.getUser() ? window.mwms.getUser().role : 'WORKER';
    const canManage = (role === 'ADMIN' || role === 'MANAGER');

    document.getElementById('workspace').innerHTML = `
      <div class="breadcrumb">
        <span>Home</span><span class="sep">&gt;</span><span>Outbound</span><span class="sep">&gt;</span><strong>OSO Manual Picking</strong>
      </div>
      <div class="page-header">
        <div class="page-title-row">
          <h2 class="page-title">OSO Manual Picking</h2>
          <span id="oso-bridge-pill" class="oso-bridge-pill" onclick="osoCheckBridgeClick()" title="클릭하여 동기화 상태 확인"><span class="oso-dot"></span><span>확인 중</span></span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${canManage ? '<button class="btn btn-outline" onclick="osoOpenSettings(\'flagship\')">설정</button>' : ''}
        </div>
      </div>

      <div class="oso-tabs" style="margin-bottom:14px;">
        <button class="oso-tab ${oso.masterTab === 'WAVES' ? 'active' : ''}" onclick="osoSwitchMasterTab('WAVES')">Wavekey 목록</button>
        <button class="oso-tab ${oso.masterTab === 'DASHBOARD' ? 'active' : ''}" onclick="osoSwitchMasterTab('DASHBOARD')">통합 작업 현황</button>
      </div>
      <div id="oso-master-waves-wrap" style="display:${oso.masterTab === 'WAVES' ? 'block' : 'none'};">
      <div class="search-panel" id="sp-oso-master">
        <div class="search-panel-hd" onclick="document.getElementById('sp-oso-master').classList.toggle('collapsed')">
          <span>Wavekey 조회</span>
          <span>▾</span>
        </div>
        <div class="search-panel-body">
          ${canManage ? `
          <div class="oso-query-bar">
            <label for="oso-wk-input">Wavekey</label>
            <input type="text" id="oso-wk-input" placeholder="Wavekey 입력" onkeydown="if(event.key==='Enter') osoRequestWaveQuery()">
            <button id="oso-btn-query" class="btn btn-primary" onclick="osoRequestWaveQuery()">조회</button>
          </div>
          <div id="oso-job-banner" class="oso-job-banner"></div>
          ` : ''}

          <div class="filter-grid" style="max-width:720px;">
            <div class="filter-field">
              <label>상태</label>
              <select id="oso-f-status" onchange="osoOnFilterChange()">
                <option value="ACTIVE" ${oso.filterStatus === 'ACTIVE' ? 'selected' : ''}>진행 중</option>
                <option value="ARCHIVED" ${oso.filterStatus === 'ARCHIVED' ? 'selected' : ''}>마감 완료</option>
                <option value="ALL" ${oso.filterStatus === 'ALL' ? 'selected' : ''}>전체</option>
              </select>
            </div>
            <div class="filter-field">
              <label>Wavekey 검색</label>
              <input type="text" id="oso-f-q" value="${esc(oso.filterQuery)}" placeholder="Wavekey 검색" oninput="osoRenderWaveTable()">
            </div>
          </div>
          <div class="search-actions">
            <div style="display:flex;gap:8px;">
              <button class="btn btn-primary" onclick="osoRefreshMaster()">조회</button>
            </div>
          </div>
        </div>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span id="oso-wave-count">Wavekey 목록 조회 중...</span>
          <button class="btn btn-outline btn-sm" onclick="osoRefreshMaster()">새로고침</button>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Wavekey</th>
                <th>포함 브랜드</th>
                <th>라인 수</th>
                <th>총 수량</th>
                <th>피킹 진행률</th>
                <th>분류 진행률</th>
                <th>전산 피킹</th>
                <th>조회 일시</th>
                <th>상태</th>
                <th style="width:170px;">빠른 작업</th>
              </tr>
            </thead>
            <tbody id="oso-wave-tbody">
              <tr><td colspan="10" class="empty-row">데이터를 불러오는 중입니다...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      </div>
      <div id="oso-master-dash-wrap" style="display:${oso.masterTab === 'DASHBOARD' ? 'block' : 'none'};"></div>
    `;
    updateBridgePillUI();
  }

  async function loadWaveSummaries() {
    try {
      const data = await window.sceFetch('rpc/oso_get_wave_summaries', {
        method: 'POST',
        body: JSON.stringify({ p_storerkey: 'HMOMNI', p_filter: oso.filterStatus })
      });
      oso.waveSummaries = Array.isArray(data) ? data : [];
      osoRenderWaveTable();
    } catch (err) {
      const tbody = document.getElementById('oso-wave-tbody');
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="10" class="empty-row" style="color:var(--danger);">조회 실패: ${esc(err.message)}</td></tr>`;
      }
    }
  }

  window.osoOnFilterChange = function() {
    oso.filterStatus = document.getElementById('oso-f-status').value;
    loadWaveSummaries();
  };

  window.osoCheckBridgeClick = async function() {
    await checkBridgeStatus();
    toast(oso.bridgeOnline ? '동기화 연결 정상' : '현재 비동기화 상태입니다.', oso.bridgeOnline ? 'ok' : 'err');
  };

  window.osoRefreshMaster = function() {
    checkBridgeStatus();
    loadWaveSummaries();
  };

  window.osoRenderWaveTable = function() {
    const qEl = document.getElementById('oso-f-q');
    oso.filterQuery = qEl ? qEl.value.trim().toLowerCase() : '';

    const rows = oso.waveSummaries.filter((w) => {
      if (oso.filterQuery && !String(w.wavekey || '').toLowerCase().includes(oso.filterQuery)) return false;
      return true;
    });

    const cntEl = document.getElementById('oso-wave-count');
    if (cntEl) cntEl.textContent = `총 ${rows.length}개 Wavekey`;

    const tbody = document.getElementById('oso-wave-tbody');
    if (!tbody) return;
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="10" class="empty-row">표시할 Wavekey가 없습니다. 상단에서 Wavekey를 조회해 주세요.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map((w) => {
      const totalQty = Number(w.total_qty) || 0;
      const pickedQty = Number(w.picked_qty) || 0;
      const shortQty = Number(w.short_qty) || 0;
      const targetSort = Number(w.target_sort_qty) || 0;
      const sortedQty = Number(w.sorted_qty) || 0;
      const rowCnt = Number(w.row_count) || 0;
      const pcDone = Number(w.pc_done_rows) || 0;

      const pickPct = totalQty > 0 ? Math.min(100, Math.round((pickedQty / totalQty) * 100)) : 0;
      const sortPct = targetSort > 0 ? Math.min(100, Math.round((sortedQty / targetSort) * 100)) : 0;
      const pcPct = rowCnt > 0 ? Math.min(100, Math.round((pcDone / rowCnt) * 100)) : 0;

      const sheetPills = OSO_SHEETS
        .filter((sn) => Array.isArray(w.sheets) && w.sheets.includes(sn))
        .map((sn) => `<span class="oso-sheet-pill" style="background:${SHEET_COLORS[sn] || '#475569'};">${esc(sn)}</span>`)
        .join('');

      const shortTag = shortQty > 0 ? ` <span style="color:#EA580C;font-size:10.5px;">(결품 ${shortQty})</span>` : '';
      const statusBadge = w.is_archived
        ? '<span class="badge badge-worker">마감됨</span>'
        : '<span class="badge badge-active">진행 중</span>';

      const wkEsc = esc(w.wavekey);
      return `<tr class="oso-wave-row" onclick="osoOpenWaveDetail('${wkEsc}', ${w.is_archived ? 'true' : 'false'})">
        <td><span class="oso-wk-link">${wkEsc}</span></td>
        <td>${sheetPills || '-'}</td>
        <td><strong>${rowCnt.toLocaleString()}</strong>건</td>
        <td><strong>${totalQty.toLocaleString()}</strong>개${shortTag}</td>
        <td>
          <div class="oso-pbar-wrap">
            <div class="oso-pbar-txt"><span>${pickedQty.toLocaleString()}/${totalQty.toLocaleString()}</span><span>${pickPct}%</span></div>
            <div class="oso-pbar"><div class="oso-pfill pick" style="width:${pickPct}%"></div></div>
          </div>
        </td>
        <td>
          <div class="oso-pbar-wrap">
            <div class="oso-pbar-txt"><span>${sortedQty.toLocaleString()}/${targetSort.toLocaleString()}</span><span>${sortPct}%</span></div>
            <div class="oso-pbar"><div class="oso-pfill sort" style="width:${sortPct}%"></div></div>
          </div>
        </td>
        <td>
          <div class="oso-pbar-wrap">
            <div class="oso-pbar-txt"><span>${pcDone.toLocaleString()}/${rowCnt.toLocaleString()}</span><span>${pcPct}%</span></div>
            <div class="oso-pbar"><div class="oso-pfill pc" style="width:${pcPct}%"></div></div>
          </div>
        </td>
        <td style="color:var(--text-sub);white-space:nowrap;">${esc(formatDT(w.created_at))}</td>
        <td>${statusBadge}</td>
        <td onclick="event.stopPropagation()">
          <div style="display:flex;gap:4px;">
            <button class="btn btn-primary btn-sm" onclick="osoOpenWaveDetail('${wkEsc}', ${w.is_archived ? 'true' : 'false'})">상세</button>
            <button class="btn btn-outline btn-sm" onclick="osoQuickExcel('${wkEsc}', ${w.is_archived ? 'true' : 'false'})">.xlsx</button>
          </div>
        </td>
      </tr>`;
    }).join('');
  };

  // ================= 원격 SQL 조회 요청 (bridge_jobs) =================
  function setJobBanner(mode, html) {
    const el = document.getElementById('oso-job-banner');
    if (!el) return;
    if (!mode) { el.className = 'oso-job-banner'; el.innerHTML = ''; return; }
    el.className = 'oso-job-banner ' + mode;
    el.innerHTML = html;
  }

  window.osoRequestWaveQuery = async function() {
    const inp = document.getElementById('oso-wk-input');
    const wk = (inp ? inp.value : '').trim();
    if (!wk) { toast('조회할 Wavekey를 입력해 주세요.', 'err'); return; }

    await checkBridgeStatus();
    if (!oso.bridgeOnline) {
      const go = confirm('현재 비동기화 상태입니다. 그래도 조회를 요청하시겠습니까?');
      if (!go) return;
    }

    // 중복 Wavekey 사전 확인
    let overwrite = false;
    try {
      const existing = await window.sceFetch(`oso_tasks?wavekey=eq.${encodeURIComponent(wk)}&select=id,is_archived,sheet_name&limit=1000`);
      const activeCnt = (existing || []).filter((r) => !r.is_archived).length;
      const archCnt = (existing || []).filter((r) => r.is_archived).length;

      if (activeCnt > 0) {
        const ok = confirm(`Wavekey [${wk}]는 이미 진행 중입니다.\n기존 데이터를 덮어쓰시겠습니까?`);
        if (!ok) return;
        overwrite = true;
      } else if (archCnt > 0) {
        const ok = confirm(`Wavekey [${wk}]는 마감 이력이 있습니다. 다시 조회하시겠습니까?`);
        if (!ok) return;
      }
    } catch (e) {
      toast('기존 데이터 확인 오류: ' + e.message, 'err');
      return;
    }

    const btn = document.getElementById('oso-btn-query');
    if (btn) btn.disabled = true;

    try {
      const user = window.mwms && window.mwms.getUser() ? window.mwms.getUser() : {};
      const created = await window.sceFetch('bridge_jobs', {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: JSON.stringify({
          storerkey: 'HMOMNI',
          job_type: 'OSO_WAVE_QUERY',
          payload: { wavekey: wk, overwrite },
          status: 'PENDING',
          requested_by: user.login_id || ''
        })
      });
      const job = Array.isArray(created) ? created[0] : created;
      oso.activeJobId = job.id;
      setJobBanner('running', `<span>Wavekey <strong>${esc(wk)}</strong> 조회 요청 중...</span>`);

      if (oso.activeJobTimer) clearInterval(oso.activeJobTimer);
      const startedAt = Date.now();

      oso.activeJobTimer = setInterval(async () => {
        try {
          const rows = await window.sceFetch(`bridge_jobs?id=eq.${job.id}&limit=1`);
          if (!rows || !rows.length) return;
          const j = rows[0];
          const sec = Math.round((Date.now() - startedAt) / 1000);

          if (j.status === 'PENDING') {
            setJobBanner('running', `<span>Wavekey <strong>${esc(wk)}</strong> 대기 중 (${sec}초)</span>`);
          } else if (j.status === 'RUNNING') {
            setJobBanner('running', `<span>Wavekey <strong>${esc(wk)}</strong> 조회 중 (${sec}초)</span>`);
          } else if (j.status === 'DONE') {
            clearInterval(oso.activeJobTimer);
            oso.activeJobTimer = null;
            if (btn) btn.disabled = false;
            const r = j.result || {};
            const sheetsStr = (r.sheets || []).join(', ');
            setJobBanner('done', `<span>Wavekey <strong>${esc(wk)}</strong> 조회 완료 · <strong>${(r.totalRows || 0).toLocaleString()}건</strong> (${esc(sheetsStr)})</span><button class="btn btn-primary btn-sm" onclick="osoOpenWaveDetail('${esc(wk)}', false)">상세 열기</button>`);
            toast(`Wavekey ${wk} 조회 완료 (${r.totalRows || 0}건)`);
            if (inp) inp.value = '';
            loadWaveSummaries();
          } else if (j.status === 'ERROR') {
            clearInterval(oso.activeJobTimer);
            oso.activeJobTimer = null;
            if (btn) btn.disabled = false;
            setJobBanner('error', `<span>조회 실패: ${esc(j.error_message || '오류')}</span><button class="btn btn-outline btn-sm" onclick="document.getElementById('oso-job-banner').className='oso-job-banner'">닫기</button>`);
            toast('조회 실패: ' + (j.error_message || ''), 'err');
          }
        } catch (pollErr) {
          // 일시적 네트워크 오류는 다음 주기에 재시도
        }
      }, 1200);
    } catch (err) {
      if (btn) btn.disabled = false;
      toast('작업 요청 등록 실패: ' + err.message, 'err');
    }
  };

  // ================= [2단] Wavekey 상세 펼침 화면 =================
  window.osoOpenWaveDetail = async function(wavekey, isArchived) {
    oso.view = 'DETAIL';
    oso.selectedWave = { wavekey, is_archived: !!isArchived };
    oso.detailSheetTab = 'ALL';
    oso.detailSearch = '';
    oso.detailStatusFilter = 'ALL';
    oso.detailPage = 1;
    oso.detailColFilters = {};
    oso.detailSortCol = '';
    oso.detailSortDir = '';
    oso.activeFilterCol = '';
    oso.filterItems = [];
    oso.detailRows = [];
    oso.editMode = false;
    oso.dirtyMap = {};
    oso.selectedIds = new Set();

    renderDetailShell();
    await loadDetailRows();
  };

  window.osoBackToMaster = async function() {
    osoCloseFilterPop();
    oso.view = 'MASTER';
    oso.selectedWave = null;
    renderMasterShell();
    await Promise.all([checkBridgeStatus(), loadWaveSummaries()]);
  };

  function renderDetailShell() {
    const w = oso.selectedWave;
    const role = window.mwms && window.mwms.getUser() ? window.mwms.getUser().role : 'WORKER';
    const canManage = (role === 'ADMIN' || role === 'MANAGER');
    const stBadge = w.is_archived
      ? '<span class="badge badge-worker">마감됨</span>'
      : '<span class="badge badge-active">진행 중</span>';

    document.getElementById('workspace').innerHTML = `
      <div class="breadcrumb">
        <span style="cursor:pointer;color:var(--ms-topbar);" onclick="osoBackToMaster()">OSO Manual Picking</span>
        <span class="sep">&gt;</span>
        <strong>Wavekey: ${esc(w.wavekey)}</strong>
      </div>

      <div class="page-header">
        <div class="page-title-row">
          <button class="btn btn-outline" onclick="osoBackToMaster()">← Wavekey 목록</button>
          <h2 class="page-title">${esc(w.wavekey)}</h2>
          ${stBadge}
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap;">
          ${canManage ? `<button id="oso-btn-edit-mode" class="btn ${oso.editMode ? 'btn-primary' : 'btn-outline'}" style="${oso.editMode ? 'background:#D97706;' : ''}" onclick="osoToggleEditMode()">${oso.editMode ? '편집 모드 ON' : '편집 모드'}</button>` : ''}
          <button class="btn btn-navy" onclick="osoPrintLabels()">매장 라벨 출력</button>
          <button class="btn btn-primary" style="background:#F59E0B;" onclick="osoOpenRdtNotice()">전산 피킹 (RDT)</button>
          <button class="btn btn-primary" style="background:#10B981;" onclick="osoOpenExcelModal()">엑셀(.xlsx)</button>
          ${canManage ? (w.is_archived
            ? '<button class="btn btn-outline" onclick="osoToggleArchiveWave(false)">진행 중 복구</button>'
            : '<button class="btn btn-outline" onclick="osoOpenArchiveModal()">마감 처리</button>') : ''}
          ${canManage ? '<button class="btn btn-outline" onclick="osoOpenSettings(\'label\')">설정</button>' : ''}
          <button class="btn btn-outline" onclick="osoReloadDetail()">새로고침</button>
        </div>
      </div>

      <div id="oso-detail-kpis" class="oso-kpi-grid"></div>
      <div id="oso-detail-tabs" class="oso-tabs"></div>

      <div id="oso-detail-list-wrap">
      <div id="oso-edit-bar-wrap"></div>
      <div class="search-panel" id="sp-oso-detail">
        <div class="search-panel-hd" onclick="document.getElementById('sp-oso-detail').classList.toggle('collapsed')">
          <span>상세 항목 필터</span>
          <span>▾</span>
        </div>
        <div class="search-panel-body">
          <div class="filter-grid" style="max-width:760px;margin-bottom:0;">
            <div class="filter-field">
              <label>통합 검색 (매장 / 컨셉 / LOC / SKU / 작업자 / 상품명)</label>
              <input type="text" id="oso-d-q" placeholder="검색어 입력" oninput="osoOnDetailFilter()">
            </div>
            <div class="filter-field">
              <label>작업 상태</label>
              <select id="oso-d-st" onchange="osoOnDetailFilter()">
                <option value="ALL">전체</option>
                <option value="PICK_WAIT">피킹 대기</option>
                <option value="PICK_DONE">피킹 완료 (Y)</option>
                <option value="PICK_SHORT">결품 (S)</option>
                <option value="SORT_WAIT">분류 미완료</option>
                <option value="PC_WAIT">전산 피킹 미완료</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span id="oso-detail-count">데이터 불러오는 중...</span>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <button id="oso-btn-clear-filter" class="btn btn-outline btn-sm" onclick="osoClearDetailFilters()">필터 초기화</button>
            <button class="btn btn-outline btn-sm" onclick="osoOpenColumnConfig()">컬럼 설정</button>
            <div id="oso-detail-pager" class="oso-pager"></div>
          </div>
        </div>
        <div class="table-scroll">
          <table id="oso-detail-table">
            <colgroup id="oso-detail-colgroup"></colgroup>
            <thead id="oso-detail-thead"></thead>
            <tbody id="oso-detail-tbody">
              <tr><td colspan="14" class="empty-row">상세 데이터를 불러오는 중입니다...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div id="oso-filter-pop" class="oso-filter-pop">
        <div class="oso-fp-sort">
          <button class="btn btn-outline btn-sm" onclick="osoApplyDetailSort('asc')">↑ 오름차순</button>
          <button class="btn btn-outline btn-sm" onclick="osoApplyDetailSort('desc')">↓ 내림차순</button>
        </div>
        <input type="text" id="oso-fp-search" class="oso-fp-search" placeholder="항목 검색..." oninput="osoRenderFilterList(this.value)" onkeydown="if(event.key==='Enter'){event.preventDefault();osoConfirmDetailFilter();}">
        <div class="oso-fp-ctrl">
          <label style="display:flex;align-items:center;gap:5px;cursor:pointer;font-weight:600;">
            <input type="checkbox" id="oso-fp-all" onchange="osoToggleFilterAll(this.checked)"> (전체 선택)
          </label>
          <button class="btn btn-outline btn-sm" onclick="osoClearCurrentColFilter()">이 열 해제</button>
        </div>
        <div id="oso-fp-list" class="oso-fp-list"></div>
        <div class="oso-fp-ft">
          <button class="btn btn-outline btn-sm" onclick="osoCloseFilterPop()">취소</button>
          <button class="btn btn-primary btn-sm" onclick="osoConfirmDetailFilter()">적용</button>
        </div>
      </div>
      </div>
      <div id="oso-detail-dash-wrap" style="display:none;"></div>
    `;
  }

  async function loadDetailRows() {
    const w = oso.selectedWave;
    if (!w) return;
    try {
      const path = `oso_tasks?wavekey=eq.${encodeURIComponent(w.wavekey)}&is_archived=eq.${w.is_archived ? 'true' : 'false'}&order=id.asc`;
      oso.detailRows = await sceFetchAll(path);
      renderDetailKpis();
      renderDetailTabs();
      renderDetailTable();
    } catch (err) {
      toast('상세 데이터 조회 실패: ' + err.message, 'err');
    }
  }

  window.osoReloadDetail = function() { loadDetailRows(); };

  function renderDetailKpis() {
    const rows = oso.detailRows;
    let totalQty = 0, pickedQty = 0, shortQty = 0, targetSort = 0, sortedQty = 0, pcDone = 0;
    for (const r of rows) {
      const q = Number(r.qty) || 0;
      const st = String(r.pick_status || '').toUpperCase();
      const pq = st === 'Y' ? q : (Number(r.picked_qty) || 0);
      totalQty += q;
      pickedQty += pq;
      shortQty += Number(r.short_qty) || 0;
      targetSort += (st === 'S') ? pq : q;
      sortedQty += Number(r.sorted_qty) || 0;
      if (String(r.pc_pick_status || '').toUpperCase() === 'Y') pcDone++;
    }
    const pPct = totalQty > 0 ? Math.round((pickedQty / totalQty) * 100) : 0;
    const sPct = targetSort > 0 ? Math.round((sortedQty / targetSort) * 100) : 0;
    const pcPct = rows.length > 0 ? Math.round((pcDone / rows.length) * 100) : 0;

    const el = document.getElementById('oso-detail-kpis');
    if (!el) return;
    el.innerHTML = `
      <div class="oso-kpi">
        <div class="k">총 물량 / 라인 수</div>
        <div class="v">${totalQty.toLocaleString()}개</div>
        <div class="s">총 ${rows.length.toLocaleString()} 라인</div>
      </div>
      <div class="oso-kpi" style="border-top-color:#10B981;">
        <div class="k">피킹 진행률</div>
        <div class="v" style="color:#059669;">${pPct}%</div>
        <div class="s">${pickedQty.toLocaleString()} / ${totalQty.toLocaleString()} 개</div>
      </div>
      <div class="oso-kpi" style="border-top-color:#EA580C;">
        <div class="k">결품 (Short Pick)</div>
        <div class="v" style="color:${shortQty > 0 ? '#EA580C' : '#64748B'};">${shortQty.toLocaleString()}개</div>
        <div class="s">Short Pick</div>
      </div>
      <div class="oso-kpi" style="border-top-color:#F59E0B;">
        <div class="k">분류(Sorting) 진행률</div>
        <div class="v" style="color:#D97706;">${sPct}%</div>
        <div class="s">${sortedQty.toLocaleString()} / ${targetSort.toLocaleString()} 개</div>
      </div>
      <div class="oso-kpi" style="border-top-color:#3B82F6;">
        <div class="k">전산 피킹 (RDT)</div>
        <div class="v" style="color:#2563EB;">${pcPct}%</div>
        <div class="s">${pcDone.toLocaleString()} / ${rows.length.toLocaleString()} 라인</div>
      </div>
    `;
  }

  function renderDetailTabs() {
    const counts = {};
    for (const r of oso.detailRows) {
      counts[r.sheet_name] = (counts[r.sheet_name] || 0) + 1;
    }
    const el = document.getElementById('oso-detail-tabs');
    if (!el) return;

    let html = `<button class="oso-tab ${oso.detailSheetTab === 'ALL' ? 'active' : ''}" onclick="osoSelectDetailTab('ALL')">전체 (${oso.detailRows.length.toLocaleString()})</button>`;
    for (const sName of OSO_SHEETS) {
      if (!counts[sName]) continue;
      html += `<button class="oso-tab ${oso.detailSheetTab === sName ? 'active' : ''}" onclick="osoSelectDetailTab('${esc(sName)}')">${esc(sName)} (${counts[sName].toLocaleString()})</button>`;
    }
    html += `<button class="oso-tab ${oso.detailSheetTab === 'DASHBOARD' ? 'active' : ''}" style="margin-left:auto;" onclick="osoSelectDetailTab('DASHBOARD')">작업 현황</button>`;
    el.innerHTML = html;
  }

  window.osoSelectDetailTab = function(tab) {
    osoCloseFilterPop();
    oso.detailSheetTab = tab;
    oso.detailPage = 1;
    renderDetailTabs();
    const listWrap = document.getElementById('oso-detail-list-wrap');
    const dashWrap = document.getElementById('oso-detail-dash-wrap');
    if (tab === 'DASHBOARD') {
      if (listWrap) listWrap.style.display = 'none';
      if (dashWrap) dashWrap.style.display = 'block';
      osoLoadAndRenderDashboard('DETAIL');
    } else {
      if (listWrap) listWrap.style.display = 'block';
      if (dashWrap) dashWrap.style.display = 'none';
      renderDetailTable();
    }
  };

  window.osoOnDetailFilter = function() {
    oso.detailSearch = (document.getElementById('oso-d-q')?.value || '').trim().toLowerCase();
    oso.detailStatusFilter = document.getElementById('oso-d-st')?.value || 'ALL';
    oso.detailPage = 1;
    renderDetailTable();
  };

  window.osoGoDetailPage = function(p) {
    oso.detailPage = p;
    renderDetailTable();
  };

  const NUMERIC_DETAIL_COLS = new Set(['qty', 'picked_qty', 'short_qty', 'sorted_qty']);

  function normDetailFilterVal(v) {
    const s = String(v == null ? '' : v).trim();
    return s === '' ? '(빈 셀)' : s;
  }

  function getDetailColVal(r, key) {
    const row = getEffectiveRow(r);
    const pst = String(row.pick_status || '').toUpperCase();
    const sst = String(row.sort_status || '').toUpperCase();
    const pcst = String(row.pc_pick_status || '').toUpperCase();

    if (key === 'region') return getRegion(row.mark_for_key);
    if (key === 'zone') return getDisplayZone(row.loc, row.pickzone);
    if (key === 'qty') return String(Number(row.qty) || 0);
    if (key === 'picked_qty') return String(pst === 'Y' ? (Number(row.picked_qty) || Number(row.qty) || 0) : (Number(row.picked_qty) || 0));
    if (key === 'short_qty') return String(Number(row.short_qty) || 0);
    if (key === 'sorted_qty') return String(Number(row.sorted_qty) || 0);
    if (key === 'pick_status') return pst === 'Y' ? 'Y(완료)' : (pst === 'S' ? 'S(결품)' : '대기');
    if (key === 'sort_status') return sst === 'Y' ? 'Y(완료)' : '대기';
    if (key === 'pc_pick_status') return pcst === 'Y' ? 'Y(완료)' : '미완료';
    if (key === 'picked_at' || key === 'sorted_at' || key === 'pc_picked_at') {
      return row[key] ? formatDT(row[key]) : '';
    }
    return String(row[key] == null ? '' : row[key]).trim();
  }

  function matchesBaseDetailFilters(r) {
    const row = getEffectiveRow(r);
    if (oso.detailSheetTab !== 'ALL' && row.sheet_name !== oso.detailSheetTab) return false;
    const st = String(row.pick_status || '').toUpperCase();
    const sSt = String(row.sort_status || '').toUpperCase();
    const pcSt = String(row.pc_pick_status || '').toUpperCase();

    if (oso.detailStatusFilter === 'PICK_WAIT' && (st === 'Y' || st === 'S')) return false;
    if (oso.detailStatusFilter === 'PICK_DONE' && st !== 'Y') return false;
    if (oso.detailStatusFilter === 'PICK_SHORT' && st !== 'S') return false;
    if (oso.detailStatusFilter === 'SORT_WAIT' && sSt === 'Y') return false;
    if (oso.detailStatusFilter === 'PC_WAIT' && pcSt === 'Y') return false;

    if (oso.detailSearch) {
      const hay = `${row.mark_for_key} ${row.concept} ${row.loc} ${row.pickzone} ${row.sku} ${row.descr} ${row.pick_worker} ${row.sort_worker} ${row.pc_pick_worker} ${row.sort_seq}`.toLowerCase();
      if (!hay.includes(oso.detailSearch)) return false;
    }
    return true;
  }

  function matchesDetailColFilters(r, skipCol) {
    const keys = Object.keys(oso.detailColFilters);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === skipCol) continue;
      const allowed = oso.detailColFilters[k];
      if (allowed && !allowed.has(normDetailFilterVal(getDetailColVal(r, k)))) return false;
    }
    return true;
  }

  function compareDetailValues(a, b, key) {
    if (key === 'sort_seq') return compareSortSeq(a, b);
    if (NUMERIC_DETAIL_COLS.has(key)) {
      return (Number(a) || 0) - (Number(b) || 0);
    }
    return String(a || '').localeCompare(String(b || ''), 'ko', { numeric: true, sensitivity: 'base' });
  }

  function getFilteredDetailRows() {
    let rows = oso.detailRows.filter((r) => matchesBaseDetailFilters(r) && matchesDetailColFilters(r, null));
    if (oso.detailSortCol && DETAIL_COL_MAP[oso.detailSortCol]) {
      const col = oso.detailSortCol;
      const dir = oso.detailSortDir === 'desc' ? -1 : 1;
      rows = rows.slice().sort((a, b) => {
        const va = getDetailColVal(a, col);
        const vb = getDetailColVal(b, col);
        if (va === '' && vb === '') return 0;
        if (va === '') return 1;
        if (vb === '') return -1;
        return compareDetailValues(va, vb, col) * dir;
      });
    }
    return rows;
  }

  function getEffectiveRow(r) {
    const patch = oso.dirtyMap[r.id];
    return patch ? Object.assign({}, r, patch) : r;
  }

  function renderEditBar(filteredTotal) {
    const wrap = document.getElementById('oso-edit-bar-wrap');
    if (!wrap) return;
    if (!oso.editMode) { wrap.innerHTML = ''; return; }

    const dirtyCount = Object.keys(oso.dirtyMap).length;
    const selCount = oso.selectedIds.size;
    const fTotal = typeof filteredTotal === 'number' ? filteredTotal : getFilteredDetailRows().length;
    wrap.innerHTML = `
      <div class="oso-edit-bar">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <strong>편집 모드</strong>
          <span>변경: <strong style="color:#B45309;">${dirtyCount}건</strong> · 선택: <strong>${selCount}건</strong></span>
          <button id="oso-btn-save-edits" class="btn btn-primary btn-sm" style="background:#10B981;" ${dirtyCount === 0 ? 'disabled' : ''} onclick="osoSaveEdits()">저장 (${dirtyCount}건)</button>
          <button class="btn btn-outline btn-sm" onclick="osoCancelEdits()">초기화</button>
          <button class="btn btn-outline btn-sm" ${fTotal === 0 ? 'disabled' : ''} onclick="osoSelectAllFiltered()">필터 전체 선택 (${fTotal.toLocaleString()})</button>
          ${selCount > 0 ? '<button class="btn btn-outline btn-sm" onclick="osoClearSelection()">선택 해제</button>' : ''}
        </div>
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
          <button class="btn btn-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('RELEASE')">배정 해제</button>
          <button class="btn btn-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('PICK_Y')">피킹 완료</button>
          <button class="btn btn-danger-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('PICK_RESET')">피킹 미완료</button>
          <button class="btn btn-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('SORT_Y')">분류 완료</button>
          <button class="btn btn-danger-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('SORT_RESET')">분류 미완료</button>
          <button class="btn btn-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('PC_Y')">전산 완료</button>
          <button class="btn btn-danger-outline btn-sm" ${selCount === 0 ? 'disabled' : ''} onclick="osoBulkAction('PC_RESET')">전산 미완료</button>
        </div>
      </div>
    `;
  }

  function renderDetailCell(r, key) {
    const row = getEffectiveRow(r);
    const id = r.id;
    const isEdit = oso.editMode;

    if (key === 'sheet_name') {
      const col = SHEET_COLORS[row.sheet_name] || '#475569';
      return `<span class="oso-sheet-pill" style="background:${col};">${esc(row.sheet_name)}</span>`;
    }
    if (key === 'sort_seq') return `<strong>${esc(row.sort_seq || '-')}</strong>`;
    if (key === 'wavekey') return `<span style="font-family:Consolas,monospace;">${esc(row.wavekey || '-')}</span>`;
    if (key === 'loadkey') return `<span style="font-family:Consolas,monospace;">${esc(row.loadkey || '-')}</span>`;
    if (key === 'brand') return esc(row.brand || '-');
    if (key === 'mark_for_key') return `<strong>${esc(row.mark_for_key)}</strong>`;
    if (key === 'region') return esc(getRegion(row.mark_for_key));
    if (key === 'concept') return esc(row.concept || '-');
    if (key === 'order_date') return esc(row.order_date || '-');
    if (key === 'loc') return `<span style="font-family:Consolas,monospace;font-weight:700;">${esc(row.loc)}</span>`;
    if (key === 'zone') return esc(getDisplayZone(row.loc, row.pickzone));
    if (key === 'pickzone') return esc(row.pickzone || '-');
    if (key === 'logic_loc') return `<span style="font-family:Consolas,monospace;">${esc(row.logic_loc || '-')}</span>`;
    if (key === 'sku') return `<span style="font-family:Consolas,monospace;">${esc(row.sku)}</span>`;
    if (key === 'manufacturersku') return `<span style="font-family:Consolas,monospace;">${esc(row.manufacturersku || '-')}</span>`;
    if (key === 'lot') return `<span style="font-family:Consolas,monospace;">${esc(row.lot || '-')}</span>`;
    if (key === 'it69') return `<span style="font-family:Consolas,monospace;font-size:11px;">${esc(row.it69 || '-')}</span>`;
    if (key === 'lottable12') return `<span style="font-family:Consolas,monospace;">${esc(row.lottable12 || '-')}</span>`;
    if (key === 'db_status') return esc(row.db_status || '-');
    if (key === 'qty') return `<strong>${Number(row.qty) || 0}</strong>`;
    if (key === 'descr') return `<span title="${esc(row.descr)}">${esc(row.descr)}</span>`;
    if (key === 'picked_at') return `<span style="font-size:11px;color:var(--text-sub);white-space:nowrap;">${esc(formatDT(row.picked_at))}</span>`;
    if (key === 'sorted_at') return `<span style="font-size:11px;color:var(--text-sub);white-space:nowrap;">${esc(formatDT(row.sorted_at))}</span>`;
    if (key === 'pc_picked_at') return `<span style="font-size:11px;color:var(--text-sub);white-space:nowrap;">${esc(formatDT(row.pc_picked_at))}</span>`;

    // Editable columns
    const pst = String(row.pick_status || '').toUpperCase();
    const sst = String(row.sort_status || '').toUpperCase();
    const pcst = String(row.pc_pick_status || '').toUpperCase();

    if (key === 'pick_status') {
      if (isEdit) {
        return `<select class="oso-in-sel" onchange="osoEditField(${id},'pick_status',this.value)">
          <option value="" ${pst === '' ? 'selected' : ''}>대기</option>
          <option value="Y" ${pst === 'Y' ? 'selected' : ''}>Y(완료)</option>
          <option value="S" ${pst === 'S' ? 'selected' : ''}>S(결품)</option>
        </select>`;
      }
      if (pst === 'Y') return '<span class="oso-st-chip oso-st-y">Y(완료)</span>';
      if (pst === 'S') return '<span class="oso-st-chip oso-st-s">S(결품)</span>';
      return '<span class="oso-st-chip oso-st-w">대기</span>';
    }
    if (key === 'picked_qty') {
      if (isEdit) return `<input type="number" class="oso-in-num" min="0" max="${row.qty}" value="${Number(row.picked_qty) || 0}" onchange="osoEditField(${id},'picked_qty',this.value)">`;
      return String(pst === 'Y' ? (Number(row.picked_qty) || Number(row.qty) || 0) : (Number(row.picked_qty) || 0));
    }
    if (key === 'short_qty') {
      if (isEdit) return `<input type="number" class="oso-in-num" min="0" max="${row.qty}" value="${Number(row.short_qty) || 0}" onchange="osoEditField(${id},'short_qty',this.value)">`;
      const sq = Number(row.short_qty) || 0;
      return sq > 0 ? `<strong style="color:#EA580C;">${sq}</strong>` : '0';
    }
    if (key === 'pick_worker') {
      if (isEdit) return `<input type="text" class="oso-in-txt" value="${esc(row.pick_worker || '')}" onchange="osoEditField(${id},'pick_worker',this.value)">`;
      return esc(row.pick_worker || '-');
    }
    if (key === 'sorted_qty') {
      if (isEdit) return `<input type="number" class="oso-in-num" min="0" max="${row.qty}" value="${Number(row.sorted_qty) || 0}" onchange="osoEditField(${id},'sorted_qty',this.value)">`;
      return String(Number(row.sorted_qty) || 0);
    }
    if (key === 'sort_status') {
      if (isEdit) {
        return `<select class="oso-in-sel" onchange="osoEditField(${id},'sort_status',this.value)">
          <option value="" ${sst === '' ? 'selected' : ''}>대기</option>
          <option value="Y" ${sst === 'Y' ? 'selected' : ''}>Y(완료)</option>
        </select>`;
      }
      return sst === 'Y' ? '<span class="oso-st-chip oso-st-y">Y</span>' : '<span class="oso-st-chip oso-st-w">-</span>';
    }
    if (key === 'sort_worker') {
      if (isEdit) return `<input type="text" class="oso-in-txt" value="${esc(row.sort_worker || '')}" onchange="osoEditField(${id},'sort_worker',this.value)">`;
      return esc(row.sort_worker || '-');
    }
    if (key === 'pc_pick_status') {
      if (isEdit) {
        return `<select class="oso-in-sel" onchange="osoEditField(${id},'pc_pick_status',this.value)">
          <option value="" ${pcst === '' ? 'selected' : ''}>미완료</option>
          <option value="Y" ${pcst === 'Y' ? 'selected' : ''}>Y(완료)</option>
        </select>`;
      }
      return pcst === 'Y' ? '<span class="oso-st-chip oso-st-pc">Y</span>' : '<span class="oso-st-chip oso-st-w">-</span>';
    }
    if (key === 'pc_pick_worker') {
      if (isEdit) return `<input type="text" class="oso-in-txt" value="${esc(row.pc_pick_worker || '')}" onchange="osoEditField(${id},'pc_pick_worker',this.value)">`;
      return esc(row.pc_pick_worker || '-');
    }
    return esc(row[key] == null ? '-' : row[key]);
  }

  function renderDetailTable() {
    const filtered = getFilteredDetailRows();
    renderEditBar(filtered.length);
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / oso.detailPageSize));
    if (oso.detailPage > totalPages) oso.detailPage = totalPages;

    const start = (oso.detailPage - 1) * oso.detailPageSize;
    const slice = filtered.slice(start, start + oso.detailPageSize);

    const cntEl = document.getElementById('oso-detail-count');
    if (cntEl) cntEl.textContent = `검색 결과 ${total.toLocaleString()}건 (페이지 ${oso.detailPage} / ${totalPages})`;

    const pagerEl = document.getElementById('oso-detail-pager');
    if (pagerEl) {
      pagerEl.innerHTML = totalPages > 1
        ? `<button class="btn btn-outline btn-sm" ${oso.detailPage <= 1 ? 'disabled' : ''} onclick="osoGoDetailPage(${oso.detailPage - 1})">이전</button>
           <span style="font-size:12px;font-weight:700;">${oso.detailPage} / ${totalPages}</span>
           <button class="btn btn-outline btn-sm" ${oso.detailPage >= totalPages ? 'disabled' : ''} onclick="osoGoDetailPage(${oso.detailPage + 1})">다음</button>`
        : '';
    }

    const cols = oso.detailColumns.filter((k) => !!DETAIL_COL_MAP[k]);
    const detailTable = document.getElementById('oso-detail-table');
    const colgroup = document.getElementById('oso-detail-colgroup');
    if (colgroup) {
      let totalW = oso.editMode ? 36 : 0;
      const chkCol = oso.editMode ? '<col style="width:36px;">' : '';
      const dataCols = cols.map((k) => {
        const w = getDetailColWidth(k);
        totalW += w;
        return `<col data-col-key="${esc(k)}" style="width:${w}px;">`;
      }).join('');
      colgroup.innerHTML = chkCol + dataCols;
      if (detailTable) detailTable.style.width = totalW + 'px';
    }

    const thead = document.getElementById('oso-detail-thead');
    if (thead) {
      const allPageChecked = slice.length > 0 && slice.every((r) => oso.selectedIds.has(r.id));
      const chkTh = oso.editMode
        ? `<th style="width:36px;text-align:center;"><input type="checkbox" ${allPageChecked ? 'checked' : ''} onchange="osoTogglePageCheck(this.checked)"></th>`
        : '';
      const thHtml = cols.map((k) => {
        const isFiltered = !!oso.detailColFilters[k];
        const sortMark = oso.detailSortCol === k ? (oso.detailSortDir === 'asc' ? '↑' : '↓') : '';
        const filterMark = isFiltered ? '▼' : '▽';
        return `<th class="oso-col-filterable ${isFiltered ? 'filtered' : ''}" onclick="osoOpenFilterPop(event, '${esc(k)}')">
          <div class="oso-th-inner">
            <span class="oso-th-label">${esc(DETAIL_COL_MAP[k].label)}</span>
            <span class="oso-th-icons">${sortMark} ${filterMark}</span>
          </div>
          <span class="oso-col-resizer" title="드래그: 너비 조절 · 더블클릭: 기본 너비" onmousedown="osoStartColResize(event, '${esc(k)}')" onclick="event.stopPropagation()" ondblclick="osoResetSingleColWidth(event, '${esc(k)}')"></span>
        </th>`;
      }).join('');
      thead.innerHTML = `<tr>${chkTh}${thHtml}</tr>`;
    }

    const fCnt = Object.keys(oso.detailColFilters).length;
    const clearBtn = document.getElementById('oso-btn-clear-filter');
    if (clearBtn) {
      const hasSort = !!oso.detailSortCol;
      if (fCnt > 0) clearBtn.textContent = `필터 초기화 (${fCnt})`;
      else if (hasSort) clearBtn.textContent = '정렬 초기화';
      else clearBtn.textContent = '필터 초기화';
    }

    const tbody = document.getElementById('oso-detail-tbody');
    if (!tbody) return;
    const colSpan = cols.length + (oso.editMode ? 1 : 0);
    if (!slice.length) {
      tbody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-row">조건에 맞는 작업 행이 없습니다.</td></tr>`;
      return;
    }

    tbody.innerHTML = slice.map((r) => {
      const dirtyCls = oso.dirtyMap[r.id] ? ' class="oso-row-dirty"' : '';
      const chkTd = oso.editMode
        ? `<td style="text-align:center;"><input type="checkbox" class="oso-row-chk" value="${r.id}" ${oso.selectedIds.has(r.id) ? 'checked' : ''} onchange="osoToggleRowCheck(${r.id}, this.checked)"></td>`
        : '';
      return `<tr${dirtyCls}>${chkTd}${cols.map((k) => `<td>${renderDetailCell(r, k)}</td>`).join('')}</tr>`;
    }).join('');
  }


  // ================= [기능] 엑셀 스타일 상세 컬럼 헤더 정렬 / 필터 =================
  function osoCloseFilterPop() {
    const pop = document.getElementById('oso-filter-pop');
    if (pop) pop.classList.remove('open');
  }
  window.osoCloseFilterPop = osoCloseFilterPop;

  window.osoOpenFilterPop = function(e, colKey) {
    e.stopPropagation();
    if (Date.now() - oso.lastResizeAt < 250) return;
    if (!oso.detailRows.length || !DETAIL_COL_MAP[colKey]) return;

    oso.activeFilterCol = colKey;
    const counts = new Map();
    for (let i = 0; i < oso.detailRows.length; i++) {
      const r = oso.detailRows[i];
      if (!matchesBaseDetailFilters(r) || !matchesDetailColFilters(r, colKey)) continue;
      const v = normDetailFilterVal(getDetailColVal(r, colKey));
      counts.set(v, (counts.get(v) || 0) + 1);
    }

    const keys = Array.from(counts.keys()).sort((a, b) => {
      if (a === '(빈 셀)') return 1;
      if (b === '(빈 셀)') return -1;
      return compareDetailValues(a, b, colKey);
    });

    const existing = oso.detailColFilters[colKey];
    oso.filterItems = keys.map((k) => ({
      val: k,
      cnt: counts.get(k),
      checked: !existing || existing.has(k)
    }));

    const searchInput = document.getElementById('oso-fp-search');
    if (searchInput) searchInput.value = '';
    osoRenderFilterList('');

    const pop = document.getElementById('oso-filter-pop');
    if (!pop) return;
    const rect = e.currentTarget.getBoundingClientRect();
    pop.classList.add('open');

    const popW = pop.offsetWidth || 270;
    const popH = pop.offsetHeight || 340;
    let left = rect.left;
    let top = rect.bottom + 2;
    if (left + popW > window.innerWidth - 12) left = window.innerWidth - popW - 12;
    if (left < 10) left = 10;
    if (top + popH > window.innerHeight - 12) top = Math.max(10, window.innerHeight - popH - 12);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    if (searchInput) searchInput.focus();
  };

  function osoRenderFilterList(query) {
    const q = String(query || '').trim().toLowerCase();
    const box = document.getElementById('oso-fp-list');
    if (!box) return;

    let shown = 0, checked = 0;
    const html = [];
    oso.filterItems.forEach((it, idx) => {
      if (q && !it.val.toLowerCase().includes(q)) return;
      shown++;
      const isChk = q ? true : it.checked;
      if (isChk) checked++;
      html.push(`
        <div class="oso-fp-item">
          <label>
            <input type="checkbox" class="oso-fp-chk" data-idx="${idx}" ${isChk ? 'checked' : ''} onchange="osoOnFilterItemToggle(${idx}, this.checked)">
            <span class="val" title="${esc(it.val)}">${esc(it.val)}</span>
          </label>
          <span class="cnt">${it.cnt}</span>
        </div>
      `);
    });
    box.innerHTML = html.join('') || '<div style="padding:12px;text-align:center;color:var(--text-muted);font-size:12px;">검색 결과 없음</div>';

    const allChk = document.getElementById('oso-fp-all');
    if (allChk) allChk.checked = shown > 0 && shown === checked;
  }
  window.osoRenderFilterList = osoRenderFilterList;

  window.osoOnFilterItemToggle = function(idx, checked) {
    if (oso.filterItems[idx]) oso.filterItems[idx].checked = checked;
    const chks = Array.from(document.querySelectorAll('#oso-fp-list .oso-fp-chk'));
    const allChk = document.getElementById('oso-fp-all');
    if (allChk) allChk.checked = chks.length > 0 && chks.every((c) => c.checked);
  };

  window.osoToggleFilterAll = function(checked) {
    const chks = document.querySelectorAll('#oso-fp-list .oso-fp-chk');
    chks.forEach((c) => {
      c.checked = checked;
      const idx = Number(c.dataset.idx);
      if (oso.filterItems[idx]) oso.filterItems[idx].checked = checked;
    });
  };

  window.osoConfirmDetailFilter = function() {
    const chks = Array.from(document.querySelectorAll('#oso-fp-list .oso-fp-chk:checked'));
    if (!chks.length) {
      toast('최소 1개 이상의 항목을 선택해 주세요.', 'err');
      return;
    }
    const q = (document.getElementById('oso-fp-search')?.value || '').trim();
    if (!q && chks.length === oso.filterItems.length) {
      delete oso.detailColFilters[oso.activeFilterCol];
    } else {
      const allowed = new Set();
      chks.forEach((c) => {
        const it = oso.filterItems[Number(c.dataset.idx)];
        if (it) allowed.add(it.val);
      });
      oso.detailColFilters[oso.activeFilterCol] = allowed;
    }
    oso.detailPage = 1;
    osoCloseFilterPop();
    renderDetailTable();
  };

  window.osoClearCurrentColFilter = function() {
    delete oso.detailColFilters[oso.activeFilterCol];
    oso.detailPage = 1;
    osoCloseFilterPop();
    renderDetailTable();
  };

  window.osoApplyDetailSort = function(dir) {
    oso.detailSortCol = oso.activeFilterCol;
    oso.detailSortDir = dir;
    oso.detailPage = 1;
    osoCloseFilterPop();
    renderDetailTable();
  };

  window.osoClearDetailFilters = function() {
    oso.detailColFilters = {};
    oso.detailSortCol = '';
    oso.detailSortDir = '';
    oso.detailPage = 1;
    osoCloseFilterPop();
    renderDetailTable();
  };

  document.addEventListener('click', (e) => {
    const pop = document.getElementById('oso-filter-pop');
    if (pop && pop.classList.contains('open') && !pop.contains(e.target) && !e.target.closest('.oso-col-filterable')) {
      pop.classList.remove('open');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') osoCloseFilterPop();
  });


  // ================= [기능] 상세 컬럼 너비 드래그 조절 =================
  window.osoStartColResize = function(e, colKey) {
    e.preventDefault();
    e.stopPropagation();
    osoCloseFilterPop();

    const tableEl = document.getElementById('oso-detail-table');
    const colgroup = document.getElementById('oso-detail-colgroup');
    if (!tableEl || !colgroup) return;
    const colEl = Array.from(colgroup.querySelectorAll('col[data-col-key]')).find((c) => c.dataset.colKey === colKey);
    if (!colEl) return;

    const handleEl = e.currentTarget;
    const thEl = handleEl ? handleEl.closest('th') : null;
    const startW = (thEl && thEl.offsetWidth) ? thEl.offsetWidth : getDetailColWidth(colKey);
    const startTableW = tableEl.offsetWidth || parseInt(tableEl.style.width, 10) || 1000;

    if (handleEl) handleEl.classList.add('resizing');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    oso.colResize = {
      key: colKey,
      startX: e.clientX,
      startW,
      curW: startW,
      startTableW,
      colEl,
      tableEl,
      handleEl
    };
  };

  window.osoResetSingleColWidth = function(e, colKey) {
    e.preventDefault();
    e.stopPropagation();
    oso.lastResizeAt = Date.now();
    delete oso.detailColWidths[colKey];
    saveDetailColWidths();
    renderDetailTable();
  };

  window.osoResetAllColWidths = function() {
    oso.detailColWidths = {};
    saveDetailColWidths();
    renderDetailTable();
    toast('컬럼 너비가 초기화되었습니다.');
  };

  document.addEventListener('mousemove', (e) => {
    if (!oso.colResize) return;
    const r = oso.colResize;
    const newW = Math.max(48, Math.min(650, Math.round(r.startW + (e.clientX - r.startX))));
    r.curW = newW;
    r.colEl.style.width = newW + 'px';
    r.tableEl.style.width = (r.startTableW + (newW - r.startW)) + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!oso.colResize) return;
    const r = oso.colResize;
    oso.colResize = null;
    oso.lastResizeAt = Date.now();
    if (r.handleEl) r.handleEl.classList.remove('resizing');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    oso.detailColWidths[r.key] = r.curW;
    saveDetailColWidths();
  });

  // ================= [기능] Edit 모드 핸들러 =================
  window.osoToggleEditMode = function() {
    if (oso.editMode && Object.keys(oso.dirtyMap).length > 0) {
      if (!confirm('저장하지 않은 변경사항이 있습니다. 편집 모드를 종료하고 취소할까요?')) return;
    }
    oso.editMode = !oso.editMode;
    oso.dirtyMap = {};
    oso.selectedIds = new Set();
    const btn = document.getElementById('oso-btn-edit-mode');
    if (btn) {
      btn.className = 'btn ' + (oso.editMode ? 'btn-primary' : 'btn-outline');
      btn.style.background = oso.editMode ? '#D97706' : '';
      btn.textContent = oso.editMode ? '편집 모드 ON' : '편집 모드';
    }
    if (oso.detailSheetTab === 'DASHBOARD') {
      osoSelectDetailTab('ALL');
    } else {
      renderDetailTable();
    }
  };

  window.osoCancelEdits = function() {
    oso.dirtyMap = {};
    oso.selectedIds = new Set();
    renderDetailTable();
  };

  window.osoToggleRowCheck = function(id, checked) {
    if (checked) oso.selectedIds.add(id);
    else oso.selectedIds.delete(id);
    renderEditBar();
  };

  window.osoTogglePageCheck = function(checked) {
    const filtered = getFilteredDetailRows();
    const start = (oso.detailPage - 1) * oso.detailPageSize;
    const slice = filtered.slice(start, start + oso.detailPageSize);
    slice.forEach((r) => {
      if (checked) oso.selectedIds.add(r.id);
      else oso.selectedIds.delete(r.id);
    });
    renderDetailTable();
  };

  window.osoSelectAllFiltered = function() {
    const filtered = getFilteredDetailRows();
    if (!filtered.length) return;
    filtered.forEach((r) => oso.selectedIds.add(r.id));
    renderDetailTable();
    toast(`필터 결과 전체 ${filtered.length.toLocaleString()}건 선택됨`);
  };

  window.osoClearSelection = function() {
    oso.selectedIds.clear();
    renderDetailTable();
  };

  window.osoEditField = function(id, field, rawVal) {
    const orig = oso.detailRows.find((x) => x.id === id);
    if (!orig) return;
    const cur = getEffectiveRow(orig);
    const patch = Object.assign({}, oso.dirtyMap[id] || {});
    const qty = Number(orig.qty) || 0;
    const nowIso = new Date().toISOString();
    const me = window.mwms && window.mwms.getUser() ? (window.mwms.getUser().display_name || window.mwms.getUser().login_id) : '';

    if (field === 'pick_status') {
      const st = String(rawVal || '').toUpperCase();
      patch.pick_status = st;
      if (st === 'Y') {
        patch.picked_qty = qty;
        patch.short_qty = 0;
        patch.picked_at = cur.picked_at || nowIso;
      } else if (st === '') {
        patch.picked_qty = 0;
        patch.short_qty = 0;
        patch.pick_worker = '';
        patch.picked_at = null;
      } else if (st === 'S') {
        const pq = Math.min(qty, Math.max(0, Number(cur.picked_qty) || 0));
        patch.picked_qty = pq;
        patch.short_qty = Math.max(0, qty - pq);
        patch.picked_at = cur.picked_at || nowIso;
      }
    } else if (field === 'picked_qty') {
      const pq = Math.min(qty, Math.max(0, parseInt(rawVal, 10) || 0));
      patch.picked_qty = pq;
      if (String(cur.pick_status || '').toUpperCase() === 'S' || pq < qty) {
        patch.short_qty = Math.max(0, qty - pq);
        if (pq === qty) { patch.pick_status = 'Y'; patch.short_qty = 0; }
      }
    } else if (field === 'short_qty') {
      const sq = Math.min(qty, Math.max(0, parseInt(rawVal, 10) || 0));
      patch.short_qty = sq;
      patch.picked_qty = Math.max(0, qty - sq);
      patch.pick_status = sq > 0 ? 'S' : 'Y';
    } else if (field === 'pick_worker') {
      patch.pick_worker = String(rawVal || '').trim();
    } else if (field === 'sorted_qty') {
      const target = String(cur.pick_status || '').toUpperCase() === 'S' ? (Number(cur.picked_qty) || 0) : qty;
      const sq = Math.min(qty, Math.max(0, parseInt(rawVal, 10) || 0));
      patch.sorted_qty = sq;
      patch.sort_status = (sq >= target && target > 0) ? 'Y' : '';
      patch.sorted_at = sq > 0 ? (cur.sorted_at || nowIso) : null;
    } else if (field === 'sort_status') {
      const sst = String(rawVal || '').toUpperCase();
      const target = String(cur.pick_status || '').toUpperCase() === 'S' ? (Number(cur.picked_qty) || 0) : qty;
      patch.sort_status = sst;
      if (sst === 'Y') {
        patch.sorted_qty = target;
        patch.sorted_at = cur.sorted_at || nowIso;
        if (!cur.sort_worker) patch.sort_worker = me;
      } else {
        patch.sorted_qty = 0;
        patch.sort_worker = '';
        patch.sorted_at = null;
      }
    } else if (field === 'sort_worker') {
      patch.sort_worker = String(rawVal || '').trim();
    } else if (field === 'pc_pick_status') {
      const pcst = String(rawVal || '').toUpperCase();
      patch.pc_pick_status = pcst;
      if (pcst === 'Y') {
        patch.pc_picked_at = cur.pc_picked_at || nowIso;
        if (!cur.pc_pick_worker) patch.pc_pick_worker = me;
      } else {
        patch.pc_pick_worker = '';
        patch.pc_picked_at = null;
      }
    } else if (field === 'pc_pick_worker') {
      patch.pc_pick_worker = String(rawVal || '').trim();
    }

    oso.dirtyMap[id] = patch;
    renderDetailTable();
  };

  window.osoBulkAction = function(action) {
    if (!oso.selectedIds.size) return;
    const nowIso = new Date().toISOString();
    const me = window.mwms && window.mwms.getUser() ? (window.mwms.getUser().display_name || window.mwms.getUser().login_id) : '';

    oso.selectedIds.forEach((id) => {
      const orig = oso.detailRows.find((x) => x.id === id);
      if (!orig) return;
      const patch = Object.assign({}, oso.dirtyMap[id] || {});
      if (action === 'RELEASE') {
        if (!orig.pick_status) patch.pick_worker = '';
      } else if (action === 'PICK_Y') {
        patch.pick_status = 'Y';
        patch.picked_qty = Number(orig.qty) || 0;
        patch.short_qty = 0;
        patch.picked_at = orig.picked_at || nowIso;
        if (!orig.pick_worker) patch.pick_worker = me;
      } else if (action === 'PICK_RESET') {
        patch.pick_status = '';
        patch.picked_qty = 0;
        patch.short_qty = 0;
        patch.pick_worker = '';
        patch.picked_at = null;
      } else if (action === 'SORT_Y') {
        const cur = getEffectiveRow(orig);
        const target = String(cur.pick_status || '').toUpperCase() === 'S'
          ? (Number(cur.picked_qty) || 0)
          : (Number(orig.qty) || 0);
        patch.sort_status = 'Y';
        patch.sorted_qty = target;
        patch.sorted_at = orig.sorted_at || nowIso;
        if (!orig.sort_worker) patch.sort_worker = me;
      } else if (action === 'SORT_RESET') {
        patch.sort_status = '';
        patch.sorted_qty = 0;
        patch.sort_worker = '';
        patch.sorted_at = null;
      } else if (action === 'PC_Y') {
        patch.pc_pick_status = 'Y';
        patch.pc_picked_at = orig.pc_picked_at || nowIso;
        if (!orig.pc_pick_worker) patch.pc_pick_worker = me;
      } else if (action === 'PC_RESET') {
        patch.pc_pick_status = '';
        patch.pc_pick_worker = '';
        patch.pc_picked_at = null;
      }
      oso.dirtyMap[id] = patch;
    });
    renderDetailTable();
    toast(`${oso.selectedIds.size}건 반영됨 — [저장]을 눌러 적용하세요.`);
  };

  window.osoSaveEdits = async function() {
    const ids = Object.keys(oso.dirtyMap);
    if (!ids.length) return;
    const saveBtn = document.getElementById('oso-btn-save-edits');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = '저장 중...'; }

    try {
      // 동일 패치 내용끼리 묶어 100건 단위로 일괄 PATCH (대량 되돌리기 고속 처리)
      const groups = new Map();
      for (const idStr of ids) {
        const patch = oso.dirtyMap[idStr];
        const key = JSON.stringify(patch);
        let g = groups.get(key);
        if (!g) { g = { patch, ids: [] }; groups.set(key, g); }
        g.ids.push(idStr);
      }

      for (const g of groups.values()) {
        const bodyStr = JSON.stringify(g.patch);
        for (let i = 0; i < g.ids.length; i += 100) {
          const chunk = g.ids.slice(i, i + 100);
          const filter = chunk.length === 1
            ? `id=eq.${encodeURIComponent(chunk[0])}`
            : `id=in.(${chunk.join(',')})`;
          await window.sceFetch(`oso_tasks?${filter}`, {
            method: 'PATCH',
            headers: { 'Prefer': 'return=minimal' },
            body: bodyStr
          });
        }
      }

      toast(`${ids.length}건이 저장되었습니다.`);
      oso.dirtyMap = {};
      oso.selectedIds = new Set();
      await loadDetailRows();
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
      renderEditBar();
    }
  };

  // ================= [기능] 센터 공용 컬럼 설정 모달 =================
  function ensureColumnConfigModal() {
    if (document.getElementById('modal-oso-cols')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-oso-cols';
    div.innerHTML = `
      <div class="modal" style="max-width:740px;width:95vw;">
        <div class="modal-hd">
          <span>상세 컬럼 설정</span>
          <button class="modal-close" onclick="closeModal('modal-oso-cols')">&times;</button>
        </div>
        <div class="modal-bd">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">
            <span style="font-size:12px;color:var(--text-sub);">표시할 컬럼과 순서를 설정합니다.</span>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-outline btn-sm" onclick="osoResetAllColWidths()">너비 초기화</button>
              <button class="btn btn-outline btn-sm" onclick="osoColPreset('DEFAULT')">기본 보기 복원</button>
              <button class="btn btn-outline btn-sm" onclick="osoColPreset('ALL')">전체 선택</button>
            </div>
          </div>
          <div class="oso-col-layout">
            <div id="oso-col-checks"></div>
            <div>
              <div style="font-size:12px;font-weight:700;color:var(--ms-navy);margin-bottom:6px;">표시 순서 (<span id="oso-col-cnt">0</span>개 선택됨)</div>
              <div id="oso-col-order" class="oso-col-order-list"></div>
            </div>
          </div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-oso-cols')">취소</button>
          <button class="btn btn-primary" onclick="osoSaveColumnConfig()">저장</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  window.osoOpenColumnConfig = function() {
    ensureColumnConfigModal();
    oso.colDraft = oso.detailColumns.slice();
    renderColumnConfigBody();
    openModal('modal-oso-cols');
  };

  function renderColumnConfigBody() {
    const groups = ['기본 / 매장', '로케이션 / 상품', '작업 / 실적'];
    const draftSet = new Set(oso.colDraft);

    const chkWrap = document.getElementById('oso-col-checks');
    chkWrap.innerHTML = groups.map((g) => {
      const items = DETAIL_COL_CATALOG.filter((c) => c.group === g);
      return `<div class="oso-col-group">
        <h4>${esc(g)}</h4>
        <div class="chk-grid" style="border:none;padding:0;background:transparent;">
          ${items.map((c) => `
            <label class="chk-item">
              <input type="checkbox" ${draftSet.has(c.key) ? 'checked' : ''} onchange="osoToggleColDraft('${c.key}', this.checked)">
              <span>${esc(c.label)}${c.editable ? ' <small style="color:#D97706;">(편집)</small>' : ''}</span>
            </label>
          `).join('')}
        </div>
      </div>`;
    }).join('');

    document.getElementById('oso-col-cnt').textContent = oso.colDraft.length;
    const ordWrap = document.getElementById('oso-col-order');
    ordWrap.innerHTML = oso.colDraft.map((k, i) => `
      <div class="oso-col-order-item">
        <span><strong>${i + 1}.</strong> ${esc(DETAIL_COL_MAP[k] ? DETAIL_COL_MAP[k].label : k)}</span>
        <div style="display:flex;gap:4px;">
          <button class="btn btn-outline btn-sm" ${i === 0 ? 'disabled' : ''} onclick="osoMoveColDraft(${i}, -1)">▲</button>
          <button class="btn btn-outline btn-sm" ${i === oso.colDraft.length - 1 ? 'disabled' : ''} onclick="osoMoveColDraft(${i}, 1)">▼</button>
        </div>
      </div>
    `).join('') || '<div style="padding:16px;text-align:center;color:var(--text-muted);">선택된 컬럼이 없습니다.</div>';
  }

  window.osoToggleColDraft = function(key, checked) {
    if (checked) {
      if (!oso.colDraft.includes(key)) oso.colDraft.push(key);
    } else {
      oso.colDraft = oso.colDraft.filter((k) => k !== key);
    }
    renderColumnConfigBody();
  };

  window.osoMoveColDraft = function(idx, delta) {
    const ni = idx + delta;
    if (ni < 0 || ni >= oso.colDraft.length) return;
    const tmp = oso.colDraft[idx];
    oso.colDraft[idx] = oso.colDraft[ni];
    oso.colDraft[ni] = tmp;
    renderColumnConfigBody();
  };

  window.osoColPreset = function(mode) {
    oso.colDraft = (mode === 'ALL') ? DETAIL_COL_CATALOG.map((c) => c.key) : DEFAULT_DETAIL_COLS.slice();
    renderColumnConfigBody();
  };

  window.osoSaveColumnConfig = async function() {
    if (!oso.colDraft.length) { toast('최소 1개 이상의 컬럼을 선택하세요.', 'err'); return; }
    try {
      const u = window.mwms && window.mwms.getUser() ? window.mwms.getUser().login_id : '';
      await window.sceFetch('oso_ui_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'OSO_DETAIL_COLUMNS',
          config_value: oso.colDraft,
          updated_by: u,
          updated_at: new Date().toISOString()
        })
      });
      oso.detailColumns = oso.colDraft.slice();
      const visibleColSet = new Set(oso.detailColumns);
      Object.keys(oso.detailColFilters).forEach((k) => {
        if (!visibleColSet.has(k)) delete oso.detailColFilters[k];
      });
      if (oso.detailSortCol && !visibleColSet.has(oso.detailSortCol)) {
        oso.detailSortCol = '';
        oso.detailSortDir = '';
      }
      closeModal('modal-oso-cols');
      renderDetailTable();
      toast('컬럼 설정이 저장되었습니다.');
    } catch (err) {
      toast('컬럼 설정 저장 실패: ' + err.message, 'err');
    }
  };

  // ================= [기능] 작업자 현황 대시보드 (통합 + Wavekey 상세) =================
  window.osoSwitchMasterTab = function(tab) {
    oso.masterTab = tab;
    renderMasterShell();
    if (tab === 'DASHBOARD') {
      osoLoadAndRenderDashboard('MASTER');
    } else {
      loadWaveSummaries();
    }
  };

  function calcBreakOverlapMinutes(startIso, endIso) {
    if (!startIso || !endIso) return 0;
    const s = new Date(startIso);
    const e = new Date(endIso);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) return 0;

    let overlapMs = 0;
    const dayCursor = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    const endDay = new Date(e.getFullYear(), e.getMonth(), e.getDate());

    while (dayCursor <= endDay) {
      for (const b of oso.breakTimes) {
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

  function fmtTimeHM(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function fmtMins(mins) {
    const m = Math.max(0, Math.round(mins));
    const h = Math.floor(m / 60), r = m % 60;
    return h > 0 ? `${h}시간 ${r}분` : `${r}분`;
  }

  function osoTodayYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function osoShiftYMD(delta) {
    const d = new Date();
    d.setDate(d.getDate() + delta);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function osoFirstMonthYMD() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  }

  function calcOsoGroupMetrics(g) {
    const workers = Array.isArray(g.workers) ? g.workers : [];
    const activeW = workers.filter((w) => (Number(w.net_qty) || 0) > 0);
    const workerCount = activeW.length;
    const scannedQty = Number(g.scanned_qty) || 0;
    const shortQty = Number(g.shortage_qty) || 0;
    const rawEl = (g.first_scan_at && g.last_scan_at)
      ? Math.max(1, Math.round((new Date(g.last_scan_at) - new Date(g.first_scan_at)) / 60000))
      : 0;
    const elBrk = calcBreakOverlapMinutes(g.first_scan_at, g.last_scan_at);
    const pureEl = rawEl > 0 ? Math.max(1, rawEl - elBrk) : 0;

    let totalManMin = 0;
    activeW.forEach((w) => {
      if (w.first_at && w.last_at) {
        const wt = Math.max(1, Math.round((new Date(w.last_at) - new Date(w.first_at)) / 60000));
        const wb = calcBreakOverlapMinutes(w.first_at, w.last_at);
        totalManMin += Math.max(1, wt - wb);
      }
    });
    const lineUph = pureEl > 0 ? Math.round((scannedQty / pureEl) * 60) : 0;
    const perUph = totalManMin > 0 ? Math.round((scannedQty / totalManMin) * 60) : 0;
    return {
      workerCount,
      workerNames: activeW.map((w) => `${w.worker_name}(${w.net_qty})`).join(', '),
      scannedQty,
      shortQty,
      pureEl,
      totalManMin,
      lineUph,
      perUph
    };
  }

  function calcOsoWorkerMetrics(w) {
    const totalMin = (w.start_at && w.end_at)
      ? Math.max(1, Math.round((new Date(w.end_at) - new Date(w.start_at)) / 60000))
      : 0;
    const breakMin = calcBreakOverlapMinutes(w.start_at, w.end_at);
    const pureMin = totalMin > 0 ? Math.max(1, totalMin - breakMin) : 0;
    const netQty = Number(w.net_qty) || 0;
    const uph = pureMin > 0 ? Math.round((netQty / pureMin) * 60) : 0;
    return { totalMin, breakMin, pureMin, netQty, uph };
  }

  function buildOsoDailyStats() {
    const dayMap = new Map();
    const ensure = (d) => {
      if (!dayMap.has(d)) {
        dayMap.set(d, {
          work_date: d,
          waveSet: new Set(),
          pick_qty: 0,
          sort_qty: 0,
          pc_qty: 0,
          shortage_qty: 0,
          workerSet: new Set(),
          total_man_min: 0
        });
      }
      return dayMap.get(d);
    };

    ['PICKING', 'SORTING', 'PC'].forEach((proc) => {
      const pack = oso.prodByProc[proc] || { groups: [], workers: [] };
      (pack.groups || []).forEach((g) => {
        const rec = ensure(g.work_date);
        if (g.wavekey) rec.waveSet.add(g.wavekey);
        if (proc === 'PICKING') rec.shortage_qty += Number(g.shortage_qty) || 0;
      });
      (pack.workers || []).forEach((w) => {
        const m = calcOsoWorkerMetrics(w);
        if (m.netQty <= 0) return;
        const rec = ensure(w.work_date);
        if (proc === 'PICKING') rec.pick_qty += m.netQty;
        else if (proc === 'SORTING') rec.sort_qty += m.netQty;
        else rec.pc_qty += m.netQty;
        rec.total_man_min += m.pureMin;
        rec.workerSet.add(String(w.worker_id || w.worker_name));
      });
    });

    const list = Array.from(dayMap.values()).map((r) => {
      const total_qty = r.pick_qty + r.sort_qty + r.pc_qty;
      return {
        work_date: r.work_date,
        wave_count: r.waveSet.size,
        pick_qty: r.pick_qty,
        sort_qty: r.sort_qty,
        pc_qty: r.pc_qty,
        total_qty,
        shortage_qty: r.shortage_qty,
        worker_count: r.workerSet.size,
        total_man_min: r.total_man_min,
        overall_uph: r.total_man_min > 0 ? Math.round((total_qty / r.total_man_min) * 60) : 0
      };
    });
    list.sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)));
    oso.prodDaily = list;
    return list;
  }

  function buildOsoWaveRows(procFilter) {
    if (procFilter !== 'ALL') {
      const pack = oso.prodByProc[procFilter] || { groups: [] };
      return (pack.groups || []).map((g) => {
        const m = calcOsoGroupMetrics(g);
        return Object.assign({}, g, {
          _procLabel: procFilter === 'SORTING' ? '분류' : (procFilter === 'PC' ? '전산' : '피킹'),
          _workerCount: m.workerCount,
          _workerNames: m.workerNames,
          _pureEl: m.pureEl,
          _totalManMin: m.totalManMin,
          _lineUph: m.lineUph,
          _perUph: m.perUph,
          _timeRange: `${fmtTimeHM(g.first_scan_at)} ~ ${fmtTimeHM(g.last_scan_at)}`
        });
      });
    }

    // ALL: (work_date, wavekey) 기준으로 피킹+분류+전산 통합
    const map = new Map();
    const ensure = (d, wk) => {
      const key = `${d}||${wk}`;
      if (!map.has(key)) {
        map.set(key, {
          work_date: d,
          wavekey: wk,
          sheetSet: new Set(),
          procSet: new Set(),
          total_lines: 0,
          pick_qty: 0,
          sort_qty: 0,
          pc_qty: 0,
          shortage_qty: 0,
          workerMap: new Map(),
          first_scan_at: null,
          last_scan_at: null,
          total_man_min: 0
        });
      }
      return map.get(key);
    };

    const procNameMap = { PICKING: '피킹', SORTING: '분류', PC: '전산' };
    ['PICKING', 'SORTING', 'PC'].forEach((proc) => {
      const pack = oso.prodByProc[proc] || { groups: [] };
      (pack.groups || []).forEach((g) => {
        const m = calcOsoGroupMetrics(g);
        const rec = ensure(g.work_date, g.wavekey || '-');
        if (g.sheet_name) rec.sheetSet.add(g.sheet_name);
        rec.procSet.add(procNameMap[proc]);
        rec.total_lines += Number(g.total_lines) || 0;
        if (proc === 'PICKING') { rec.pick_qty += m.scannedQty; rec.shortage_qty += m.shortQty; }
        else if (proc === 'SORTING') rec.sort_qty += m.scannedQty;
        else rec.pc_qty += m.scannedQty;
        rec.total_man_min += m.totalManMin;
        if (g.first_scan_at && (!rec.first_scan_at || g.first_scan_at < rec.first_scan_at)) rec.first_scan_at = g.first_scan_at;
        if (g.last_scan_at && (!rec.last_scan_at || g.last_scan_at > rec.last_scan_at)) rec.last_scan_at = g.last_scan_at;
        (g.workers || []).forEach((w) => {
          const q = Number(w.net_qty) || 0;
          if (q <= 0) return;
          const wn = String(w.worker_name || w.worker_id || '');
          rec.workerMap.set(wn, (rec.workerMap.get(wn) || 0) + q);
        });
      });
    });

    return Array.from(map.values()).map((r) => {
      const scanned_qty = r.pick_qty + r.sort_qty + r.pc_qty;
      const rawEl = (r.first_scan_at && r.last_scan_at)
        ? Math.max(1, Math.round((new Date(r.last_scan_at) - new Date(r.first_scan_at)) / 60000))
        : 0;
      const elBrk = calcBreakOverlapMinutes(r.first_scan_at, r.last_scan_at);
      const pureEl = rawEl > 0 ? Math.max(1, rawEl - elBrk) : 0;
      const lineUph = pureEl > 0 ? Math.round((scanned_qty / pureEl) * 60) : 0;
      const perUph = r.total_man_min > 0 ? Math.round((scanned_qty / r.total_man_min) * 60) : 0;
      const wNames = Array.from(r.workerMap.entries()).map(([n, q]) => `${n}(${q})`).join(', ');
      return {
        work_date: r.work_date,
        wavekey: r.wavekey,
        sheet_name: Array.from(r.sheetSet).join(', ') || '-',
        _procLabel: Array.from(r.procSet).join('·') || '전체',
        total_lines: r.total_lines,
        scanned_qty,
        pick_qty: r.pick_qty,
        sort_qty: r.sort_qty,
        pc_qty: r.pc_qty,
        shortage_qty: r.shortage_qty,
        _workerCount: r.workerMap.size,
        _workerNames: wNames,
        _timeRange: `${fmtTimeHM(r.first_scan_at)} ~ ${fmtTimeHM(r.last_scan_at)}`,
        _pureEl: pureEl,
        _totalManMin: r.total_man_min,
        _lineUph: lineUph,
        _perUph: perUph
      };
    }).sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)) || String(b.wavekey).localeCompare(String(a.wavekey)));
  }

  function buildOsoWorkerRows(procFilter) {
    if (procFilter !== 'ALL') {
      const pack = oso.prodByProc[procFilter] || { workers: [] };
      const procLbl = procFilter === 'SORTING' ? '분류' : (procFilter === 'PC' ? '전산' : '피킹');
      return (pack.workers || []).map((w) => {
        const m = calcOsoWorkerMetrics(w);
        return Object.assign({}, w, {
          _procLabel: procLbl,
          _sheetsTxt: (w.sheets || []).join(', ') || '-',
          _wkCnt: (w.wavekeys || []).length,
          _startHM: fmtTimeHM(w.start_at),
          _endHM: fmtTimeHM(w.end_at),
          _totalMin: m.totalMin,
          _breakMin: m.breakMin,
          _pureMin: m.pureMin,
          _uph: m.uph
        });
      });
    }

    // ALL: (work_date, worker_name) 기준으로 피킹+분류+전산 통합
    const map = new Map();
    const ensure = (d, wn) => {
      const key = `${d}||${wn}`;
      if (!map.has(key)) {
        map.set(key, {
          work_date: d,
          worker_name: wn,
          procSet: new Set(),
          sheetSet: new Set(),
          waveSet: new Set(),
          done_lines: 0,
          net_qty: 0,
          short_qty: 0,
          start_at: null,
          end_at: null,
          total_min: 0,
          break_min: 0,
          pure_min: 0
        });
      }
      return map.get(key);
    };

    const procNameMap = { PICKING: '피킹', SORTING: '분류', PC: '전산' };
    ['PICKING', 'SORTING', 'PC'].forEach((proc) => {
      const pack = oso.prodByProc[proc] || { workers: [] };
      (pack.workers || []).forEach((w) => {
        const m = calcOsoWorkerMetrics(w);
        if (m.netQty <= 0) return;
        const rec = ensure(w.work_date, String(w.worker_name || w.worker_id || '-'));
        rec.procSet.add(procNameMap[proc]);
        (w.sheets || []).forEach((s) => rec.sheetSet.add(s));
        (w.wavekeys || []).forEach((wk) => rec.waveSet.add(wk));
        rec.done_lines += Number(w.done_lines) || 0;
        rec.net_qty += m.netQty;
        if (proc === 'PICKING') rec.short_qty += Number(w.short_qty) || 0;
        if (w.start_at && (!rec.start_at || w.start_at < rec.start_at)) rec.start_at = w.start_at;
        if (w.end_at && (!rec.end_at || w.end_at > rec.end_at)) rec.end_at = w.end_at;
        rec.total_min += m.totalMin;
        rec.break_min += m.breakMin;
        rec.pure_min += m.pureMin;
      });
    });

    return Array.from(map.values()).map((r) => ({
      work_date: r.work_date,
      worker_name: r.worker_name,
      _procLabel: Array.from(r.procSet).join('·') || '전체',
      _sheetsTxt: Array.from(r.sheetSet).join(', ') || '-',
      _wkCnt: r.waveSet.size,
      done_lines: r.done_lines,
      net_qty: r.net_qty,
      short_qty: r.short_qty,
      _startHM: fmtTimeHM(r.start_at),
      _endHM: fmtTimeHM(r.end_at),
      _totalMin: r.total_min,
      _breakMin: r.break_min,
      _pureMin: r.pure_min,
      _uph: r.pure_min > 0 ? Math.round((r.net_qty / r.pure_min) * 60) : 0
    })).sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)) || (b.net_qty - a.net_qty));
  }

  async function osoLoadAndRenderDashboard(scope) {
    const containerId = (scope === 'MASTER') ? 'oso-master-dash-wrap' : 'oso-detail-dash-wrap';
    const el = document.getElementById(containerId);
    if (!el) return;
    const showProd = canViewOsoProd();
    el.innerHTML = `<div class="table-card" style="padding:28px;text-align:center;color:var(--text-muted);">${showProd ? '작업자 현황 및 3계층 생산성을 집계하는 중입니다...' : '현재 피킹 투입 현황을 불러오는 중입니다...'}</div>`;

    if (!oso.prodStartDate) oso.prodStartDate = osoTodayYMD();
    if (!oso.prodEndDate) oso.prodEndDate = oso.prodStartDate;

    try {
      const payload = {
        p_storerkey: 'HMOMNI',
        p_wavekey: (scope === 'DETAIL' && oso.selectedWave) ? oso.selectedWave.wavekey : null,
        p_is_archived: (scope === 'DETAIL' && oso.selectedWave) ? !!oso.selectedWave.is_archived : false,
        p_sheet_name: oso.dashSheetFilter === 'ALL' ? null : oso.dashSheetFilter
      };

      if (scope === 'MASTER') {
        if (showProd) {
          const baseProdPayload = (proc) => ({
            p_storerkey: 'HMOMNI',
            p_process: proc,
            p_start_date: oso.prodStartDate,
            p_end_date: oso.prodEndDate,
            p_sheet_name: oso.dashSheetFilter === 'ALL' ? null : oso.dashSheetFilter
          });
          const [dashRes, pPick, pSort, pPc] = await Promise.all([
            window.sceFetch('rpc/oso_get_worker_dashboard', {
              method: 'POST',
              body: JSON.stringify(payload)
            }),
            window.sceFetch('rpc/oso_get_productivity_report', { method: 'POST', body: JSON.stringify(baseProdPayload('PICKING')) }).catch(() => null),
            window.sceFetch('rpc/oso_get_productivity_report', { method: 'POST', body: JSON.stringify(baseProdPayload('SORTING')) }).catch(() => null),
            window.sceFetch('rpc/oso_get_productivity_report', { method: 'POST', body: JSON.stringify(baseProdPayload('PC')) }).catch(() => null)
          ]);
          oso.dashData = dashRes;
          oso.prodByProc = {
            PICKING: { groups: (pPick && Array.isArray(pPick.groups)) ? pPick.groups : [], workers: (pPick && Array.isArray(pPick.workers)) ? pPick.workers : [] },
            SORTING: { groups: (pSort && Array.isArray(pSort.groups)) ? pSort.groups : [], workers: (pSort && Array.isArray(pSort.workers)) ? pSort.workers : [] },
            PC:      { groups: (pPc   && Array.isArray(pPc.groups))   ? pPc.groups   : [], workers: (pPc   && Array.isArray(pPc.workers))   ? pPc.workers   : [] }
          };
          buildOsoDailyStats();
        } else {
          oso.dashData = await window.sceFetch('rpc/oso_get_worker_dashboard', {
            method: 'POST',
            body: JSON.stringify(payload)
          });
          oso.prodByProc = { PICKING: { groups: [], workers: [] }, SORTING: { groups: [], workers: [] }, PC: { groups: [], workers: [] } };
          oso.prodDaily = [];
        }
      } else {
        oso.dashData = await window.sceFetch('rpc/oso_get_worker_dashboard', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
      }
      renderDashboardUI(scope);
    } catch (err) {
      el.innerHTML = `<div class="table-card" style="padding:24px;text-align:center;color:var(--danger);">집계 실패: ${esc(err.message)}</div>`;
    }
  }
  window.osoRefreshDashboard = osoLoadAndRenderDashboard;

  function renderDashboardUI(scope) {
    const containerId = (scope === 'MASTER') ? 'oso-master-dash-wrap' : 'oso-detail-dash-wrap';
    const el = document.getElementById(containerId);
    if (!el) return;

    const d = oso.dashData || { activePickers: [], pickingStats: [], sortingStats: [], pcPickingStats: [] };
    const role = window.mwms && window.mwms.getUser() ? window.mwms.getUser().role : 'WORKER';
    const canManage = (role === 'ADMIN' || role === 'MANAGER');

    const activeRows = (d.activePickers || []).map((a) => `
      <tr>
        <td><strong>${esc(a.worker)}</strong></td>
        <td>${(a.zones || []).map((z) => `<span class="oso-sheet-pill" style="background:#0284C7;">${esc(z)}</span>`).join(' ') || '-'}</td>
        <td><strong>${Number(a.remain_lines || 0).toLocaleString()}</strong>건</td>
        <td><strong>${Number(a.remain_qty || 0).toLocaleString()}</strong>개</td>
        ${canManage ? `<td style="width:130px;"><button class="btn btn-danger-outline btn-sm" onclick="osoReleaseWorker('${esc(a.worker)}','${scope}')">배정 해제</button></td>` : ''}
      </tr>
    `).join('') || `<tr><td colspan="${canManage ? 5 : 4}" class="empty-row">현재 피킹 투입 중인 작업자가 없습니다.</td></tr>`;

    const sheetOpts = ['ALL', ...OSO_SHEETS].map((sn) =>
      `<option value="${esc(sn)}" ${oso.dashSheetFilter === sn ? 'selected' : ''}>${sn === 'ALL' ? '전체 브랜드' : sn}</option>`
    ).join('');

    if (scope === 'MASTER') {
      const showProd = canViewOsoProd();
      let prodAreaHtml = '';
      if (showProd) {
        const sumTotal = oso.prodDaily.reduce((a, r) => a + r.total_qty, 0);
        const sumPick = oso.prodDaily.reduce((a, r) => a + r.pick_qty, 0);
        const sumSort = oso.prodDaily.reduce((a, r) => a + r.sort_qty, 0);
        const sumPc = oso.prodDaily.reduce((a, r) => a + r.pc_qty, 0);
        const sumMan = oso.prodDaily.reduce((a, r) => a + r.total_man_min, 0);
        const periodUph = sumMan > 0 ? Math.round((sumTotal / sumMan) * 60) : 0;

        prodAreaHtml = `
          <div class="oso-proc-tabs" style="flex-wrap:wrap;gap:6px;margin-bottom:10px;justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:13px;color:var(--ms-navy);">생산성 조회 기간</strong>
              <input type="date" id="oso-pr-from" value="${esc(oso.prodStartDate)}" style="height:30px;padding:0 7px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
              <span style="color:var(--text-muted);font-weight:700;">~</span>
              <input type="date" id="oso-pr-to" value="${esc(oso.prodEndDate)}" style="height:30px;padding:0 7px;border:1px solid var(--border);border-radius:4px;font-size:12px;font-weight:700;">
              <button class="btn btn-primary btn-sm" onclick="osoApplyProdRange()">조회</button>
              <button class="btn btn-outline btn-sm" onclick="osoSetProdPreset('TODAY')">오늘</button>
              <button class="btn btn-outline btn-sm" onclick="osoSetProdPreset('WEEK')">7일</button>
              <button class="btn btn-outline btn-sm" onclick="osoSetProdPreset('MONTH')">이번 달</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <label style="font-size:12px;font-weight:700;color:var(--text-sub);">브랜드</label>
              <select class="form-control" style="height:30px;width:126px;" onchange="osoChangeDashSheet(this.value,'MASTER')">${sheetOpts}</select>
              <button class="btn btn-primary btn-sm" style="background:#10B981;" onclick="osoExportProdExcel()">생산성 엑셀(.xlsx)</button>
            </div>
          </div>

          <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:5px;padding:8px 12px;margin-bottom:12px;font-size:12px;color:var(--text-sub);display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <span><strong>[완전 전체]</strong> 총 <strong style="color:var(--ms-navy);">${sumTotal.toLocaleString()}개</strong> (피킹 ${sumPick.toLocaleString()} · 분류 ${sumSort.toLocaleString()} · 전산 ${sumPc.toLocaleString()}) · <strong style="color:#047857;">전체 ${periodUph.toLocaleString()} /h</strong></span>
            <span>※ 휴게/점심 시간 자동 차감 · 14일 경과 데이터 장기 아카이브 자동 병합</span>
          </div>

          <div id="oso-tbl-prod-daily" style="margin-bottom:14px;"></div>
          <div id="oso-tbl-prod-group" style="margin-bottom:14px;"></div>
          <div id="oso-tbl-prod-worker"></div>
        `;
      }

      el.innerHTML = `
        <div class="table-card" style="margin-bottom:14px;">
          <div class="table-toolbar">
            <strong>현재 피킹 투입 현황 (${(d.activePickers || []).length}명)</strong>
            <button class="btn btn-outline btn-sm" onclick="osoRefreshDashboard('MASTER')">새로고침</button>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>작업자</th>
                  <th>담당 구역</th>
                  <th>잔여 라인</th>
                  <th>잔여 수량</th>
                  ${canManage ? '<th>관리</th>' : ''}
                </tr>
              </thead>
              <tbody>${activeRows}</tbody>
            </table>
          </div>
        </div>
        ${prodAreaHtml}
      `;

      if (showProd) renderOsoMasterProdTables();
      return;
    }

    const statsList = oso.dashProcess === 'PICKING'
      ? (d.pickingStats || [])
      : (oso.dashProcess === 'SORTING' ? (d.sortingStats || []) : (d.pcPickingStats || []));

    const detailRows = statsList.map((s) => {
      const startIso = s.start_at, endIso = s.end_at;
      const totalMin = (startIso && endIso) ? Math.max(1, Math.round((new Date(endIso) - new Date(startIso)) / 60000)) : 0;
      const breakMin = calcBreakOverlapMinutes(startIso, endIso);
      const pureMin = totalMin > 0 ? Math.max(1, totalMin - breakMin) : 0;
      const qty = Number(s.done_qty) || 0;
      const uph = pureMin > 0 ? Math.round((qty / pureMin) * 60) : 0;
      return Object.assign({}, s, {
        _zonesTxt: (s.zones || []).join(', ') || '-',
        _qty: qty,
        _short: Number(s.short_qty) || 0,
        _startHM: fmtTimeHM(startIso),
        _endHM: fmtTimeHM(endIso),
        _totalMin: totalMin,
        _breakMin: breakMin,
        _pureMin: pureMin,
        _uph: uph
      });
    });

    const showDetailProd = canViewOsoProd();
    el.innerHTML = `
      <div class="table-card" style="margin-bottom:14px;">
        <div class="table-toolbar">
          <strong>현재 피킹 투입 현황 (${(d.activePickers || []).length}명)</strong>
          <button class="btn btn-outline btn-sm" onclick="osoRefreshDashboard('DETAIL')">새로고침</button>
        </div>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th>작업자</th>
                <th>담당 구역</th>
                <th>잔여 라인</th>
                <th>잔여 수량</th>
                ${canManage ? '<th>관리</th>' : ''}
              </tr>
            </thead>
            <tbody>${activeRows}</tbody>
          </table>
        </div>
      </div>

      ${showDetailProd ? `
      <div class="oso-proc-tabs">
        <button class="oso-proc-btn ${oso.dashProcess === 'PICKING' ? 'active' : ''}" onclick="osoSwitchDashProcess('PICKING','DETAIL')">피킹 실적 (${(d.pickingStats || []).length})</button>
        <button class="oso-proc-btn ${oso.dashProcess === 'SORTING' ? 'active' : ''}" onclick="osoSwitchDashProcess('SORTING','DETAIL')">분류 실적 (${(d.sortingStats || []).length})</button>
        <button class="oso-proc-btn ${oso.dashProcess === 'PC' ? 'active' : ''}" onclick="osoSwitchDashProcess('PC','DETAIL')">전산 피킹 실적 (${(d.pcPickingStats || []).length})</button>
        <div style="margin-left:auto;display:flex;align-items:center;gap:6px;">
          <label style="font-size:12px;font-weight:700;color:var(--text-sub);">브랜드</label>
          <select class="form-control" style="height:30px;width:130px;" onchange="osoChangeDashSheet(this.value,'DETAIL')">${sheetOpts}</select>
        </div>
      </div>

      <div id="oso-detail-dash-mt"></div>
      ` : ''}
    `;

    if (showDetailProd && window.MWMS_TABLE) {
      const cols = [
        { key: 'worker', label: '작업자', width: 130, renderHtml: (r) => `<strong>${esc(r.worker)}</strong>` }
      ];
      if (oso.dashProcess === 'PICKING') {
        cols.push({ key: '_zonesTxt', label: '담당 구역', width: 140 });
      }
      cols.push(
        { key: 'done_lines', label: '완료 라인', width: 92, sortType: 'num', renderHtml: (r) => `${Number(r.done_lines || 0).toLocaleString()}건` },
        { key: '_qty', label: '완료 수량', width: 120, sortType: 'num', renderHtml: (r) => `<strong>${r._qty.toLocaleString()}개</strong>${(oso.dashProcess === 'PICKING' && r._short > 0) ? ` <span style="color:#EA580C;font-size:11px;">(결품 ${r._short})</span>` : ''}` },
        { key: '_startHM', label: '시작', width: 72 },
        { key: '_endHM', label: '종료', width: 72 },
        { key: '_totalMin', label: '총 경과', width: 88, sortType: 'num', renderHtml: (r) => fmtMins(r._totalMin) },
        { key: '_breakMin', label: '휴게 차감', width: 86, sortType: 'num', renderHtml: (r) => `<span style="color:var(--text-sub);">${r._breakMin > 0 ? `-${r._breakMin}분` : '0분'}</span>` },
        { key: '_pureMin', label: '순수 작업시간', width: 102, sortType: 'num', renderHtml: (r) => `<strong>${fmtMins(r._pureMin)}</strong>` },
        { key: '_uph', label: '생산성 (UPH)', width: 108, sortType: 'num', renderHtml: (r) => `<span class="oso-uph-pill">${r._uph.toLocaleString()} /h</span>` }
      );
      window.MWMS_TABLE.render('oso-detail-dash-mt', {
        tableId: 'oso_detail_worker_dash',
        maxHeight: '420px',
        emptyText: '집계된 실적이 없습니다.',
        toolbarLeftHtml: '<strong style="color:var(--ms-navy);">공정별 작업자 생산성</strong>',
        rows: detailRows,
        columns: cols
      });
    }
  }

  function renderProcFilterChips(curVal, fnName) {
    const items = [
      { v: 'ALL', l: '전체' },
      { v: 'PICKING', l: '피킹' },
      { v: 'SORTING', l: '분류' },
      { v: 'PC', l: '전산' }
    ];
    return items.map((it) =>
      `<button type="button" class="btn ${curVal === it.v ? 'btn-navy' : 'btn-outline'} btn-sm" onclick="${fnName}('${it.v}')">${it.l}</button>`
    ).join('');
  }

  function renderOsoMasterProdTables() {
    if (!window.MWMS_TABLE) return;

    // 1. 일별 완전 전체 생산성 (피킹 + 분류 + 전산 통합)
    window.MWMS_TABLE.render('oso-tbl-prod-daily', {
      tableId: 'oso_prod_daily_all',
      maxHeight: '260px',
      emptyText: '해당 기간의 일별 전체 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">1. 일별 전체 생산성 (피킹 + 분류 + 전산 통합)</strong>',
      rows: oso.prodDaily,
      columns: [
        { key: 'work_date', label: '작업일자', width: 112, renderHtml: (r) => `<strong>${esc(r.work_date)}</strong>` },
        { key: 'wave_count', label: 'Wavekey 수', width: 94, sortType: 'num', renderHtml: (r) => `<strong>${r.wave_count}건</strong>` },
        { key: 'pick_qty', label: '피킹 수량', width: 100, sortType: 'num', renderHtml: (r) => `${r.pick_qty.toLocaleString()}개` },
        { key: 'sort_qty', label: '분류 수량', width: 100, sortType: 'num', renderHtml: (r) => `${r.sort_qty.toLocaleString()}개` },
        { key: 'pc_qty', label: '전산 수량', width: 100, sortType: 'num', renderHtml: (r) => `${r.pc_qty.toLocaleString()}개` },
        { key: 'total_qty', label: '총 처리 수량', width: 116, sortType: 'num', renderHtml: (r) => `<strong style="color:#0369A1;">${r.total_qty.toLocaleString()}개</strong>` },
        { key: 'shortage_qty', label: '결품', width: 72, sortType: 'num', renderHtml: (r) => `<span style="color:${r.shortage_qty > 0 ? '#EA580C' : 'var(--text-muted)'};font-weight:700;">${r.shortage_qty}</span>` },
        { key: 'worker_count', label: '실투입 인원', width: 92, sortType: 'num', renderHtml: (r) => `<strong>${r.worker_count}명</strong>` },
        { key: 'total_man_min', label: '총 투입 공수', width: 110, sortType: 'num', renderHtml: (r) => r.total_man_min > 0 ? fmtMins(r.total_man_min) : '-' },
        { key: 'overall_uph', label: '일별 전체 UPH', width: 125, sortType: 'num', renderHtml: (r) => `<span class="oso-uph-pill" style="background:#ECFDF5;color:#047857;">${r.overall_uph.toLocaleString()} /h</span>` }
      ]
    });

    // 2. Wavekey별 생산성 (전체 / 피킹 / 분류 / 전산 선택)
    const grpRows = buildOsoWaveRows(oso.prodWaveFilter);
    window.MWMS_TABLE.render('oso-tbl-prod-group', {
      tableId: 'oso_prod_group',
      maxHeight: '320px',
      emptyText: '해당 기간의 Wavekey별 생산성 기록이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">2. Wavekey별 생산성</strong>',
      toolbarRightHtml: `<div style="display:flex;gap:4px;">${renderProcFilterChips(oso.prodWaveFilter, 'osoSetWaveProdFilter')}</div>`,
      rows: grpRows,
      columns: [
        { key: 'work_date', label: '일자', width: 100 },
        { key: 'wavekey', label: 'Wavekey', width: 122, renderHtml: (r) => `<span style="font-family:Consolas,monospace;font-weight:800;">${esc(r.wavekey)}</span>` },
        { key: '_procLabel', label: '공정', width: 96, renderHtml: (r) => `<span class="oso-st-chip oso-st-pc">${esc(r._procLabel)}</span>` },
        { key: 'sheet_name', label: '브랜드', width: 128, renderHtml: (r) => oso.prodWaveFilter === 'ALL' ? `<span style="font-size:11.5px;">${esc(r.sheet_name)}</span>` : `<span class="oso-sheet-pill" style="background:${SHEET_COLORS[r.sheet_name] || '#334155'};">${esc(r.sheet_name)}</span>` },
        { key: 'total_lines', label: '완료 라인', width: 84, sortType: 'num', renderHtml: (r) => `${Number(r.total_lines || 0).toLocaleString()}건` },
        { key: 'scanned_qty', label: '처리 수량', width: 112, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.scanned_qty || 0).toLocaleString()}개</strong>${r.shortage_qty > 0 ? ` <span style="color:#EA580C;font-size:11px;">(결품 ${r.shortage_qty})</span>` : ''}` },
        { key: '_workerCount', label: '실투입 인원', width: 155, sortType: 'num', getTitle: (r) => r._workerNames || '-', renderHtml: (r) => `<strong>${r._workerCount}명</strong>${r._workerNames ? ` <span style="font-size:10.5px;color:var(--text-muted);">${esc(r._workerNames)}</span>` : ''}` },
        { key: '_timeRange', label: '작업 시간대', width: 108 },
        { key: '_pureEl', label: '순수 경과', width: 86, sortType: 'num', renderHtml: (r) => r._pureEl > 0 ? fmtMins(r._pureEl) : '-' },
        { key: '_totalManMin', label: '총 공수', width: 86, sortType: 'num', renderHtml: (r) => r._totalManMin > 0 ? fmtMins(r._totalManMin) : '-' },
        { key: '_lineUph', label: '그룹 전체 UPH', width: 110, sortType: 'num', renderHtml: (r) => `<span class="oso-uph-pill" style="background:#ECFDF5;color:#047857;">${r._lineUph.toLocaleString()} /h</span>` },
        { key: '_perUph', label: '인당 평균 UPH', width: 110, sortType: 'num', renderHtml: (r) => `<span class="oso-uph-pill">${r._perUph.toLocaleString()} /h</span>` }
      ]
    });

    // 3. 작업자별 생산성 (전체 / 피킹 / 분류 / 전산 선택)
    const wRows = buildOsoWorkerRows(oso.prodWorkerFilter);
    window.MWMS_TABLE.render('oso-tbl-prod-worker', {
      tableId: 'oso_prod_worker',
      maxHeight: '340px',
      emptyText: '해당 기간의 작업자별 실적이 없습니다.',
      toolbarLeftHtml: '<strong style="color:var(--ms-navy);">3. 작업자별 생산성 (개별)</strong>',
      toolbarRightHtml: `<div style="display:flex;gap:4px;">${renderProcFilterChips(oso.prodWorkerFilter, 'osoSetWorkerProdFilter')}</div>`,
      rows: wRows,
      columns: [
        { key: 'work_date', label: '일자', width: 100 },
        { key: 'worker_name', label: '작업자', width: 125, renderHtml: (r) => `<strong>${esc(r.worker_name)}</strong>` },
        { key: '_procLabel', label: '공정', width: 96, renderHtml: (r) => `<span class="oso-st-chip oso-st-pc">${esc(r._procLabel)}</span>` },
        { key: '_sheetsTxt', label: '담당 브랜드', width: 130 },
        { key: '_wkCnt', label: 'Wavekey 수', width: 88, sortType: 'num', renderHtml: (r) => `${r._wkCnt}건` },
        { key: 'done_lines', label: '완료 라인', width: 86, sortType: 'num', renderHtml: (r) => `${Number(r.done_lines || 0).toLocaleString()}건` },
        { key: 'net_qty', label: '처리 수량', width: 115, sortType: 'num', renderHtml: (r) => `<strong>${Number(r.net_qty || 0).toLocaleString()}개</strong>${r.short_qty > 0 ? ` <span style="color:#EA580C;font-size:11px;">(결품 ${r.short_qty})</span>` : ''}` },
        { key: '_startHM', label: '시작', width: 70 },
        { key: '_endHM', label: '종료', width: 70 },
        { key: '_breakMin', label: '휴게 차감', width: 82, sortType: 'num', renderHtml: (r) => `<span style="color:var(--text-sub);">${r._breakMin > 0 ? `-${r._breakMin}분` : '0분'}</span>` },
        { key: '_pureMin', label: '순수 작업시간', width: 98, sortType: 'num', renderHtml: (r) => `<strong>${fmtMins(r._pureMin)}</strong>` },
        { key: '_uph', label: '개인 UPH', width: 102, sortType: 'num', renderHtml: (r) => `<span class="oso-uph-pill">${r._uph.toLocaleString()} /h</span>` }
      ]
    });
  }

  window.osoSetWaveProdFilter = function(proc) {
    oso.prodWaveFilter = proc;
    renderOsoMasterProdTables();
  };

  window.osoSetWorkerProdFilter = function(proc) {
    oso.prodWorkerFilter = proc;
    renderOsoMasterProdTables();
  };

  window.osoApplyProdRange = function() {
    const s = document.getElementById('oso-pr-from')?.value || osoTodayYMD();
    const e = document.getElementById('oso-pr-to')?.value || s;
    oso.prodStartDate = s <= e ? s : e;
    oso.prodEndDate = s <= e ? e : s;
    osoLoadAndRenderDashboard('MASTER');
  };

  window.osoSetProdPreset = function(preset) {
    const today = osoTodayYMD();
    if (preset === 'WEEK') { oso.prodStartDate = osoShiftYMD(-6); oso.prodEndDate = today; }
    else if (preset === 'MONTH') { oso.prodStartDate = osoFirstMonthYMD(); oso.prodEndDate = today; }
    else { oso.prodStartDate = today; oso.prodEndDate = today; }
    osoLoadAndRenderDashboard('MASTER');
  };

  window.osoExportProdExcel = function() {
    if (!canViewOsoProd()) return;
    if (!window.MWMS_TABLE) return;
    const grpRows = buildOsoWaveRows(oso.prodWaveFilter);
    const wRows = buildOsoWorkerRows(oso.prodWorkerFilter);
    if (!oso.prodDaily.length && !grpRows.length && !wRows.length) {
      toast('다운로드할 OSO 생산성 데이터가 없습니다.', 'err');
      return;
    }
    const sh1 = oso.prodDaily.map((d) => [
      d.work_date, d.wave_count, d.pick_qty, d.sort_qty, d.pc_qty, d.total_qty,
      d.shortage_qty, d.worker_count, d.total_man_min, d.overall_uph
    ]);
    const sh2 = grpRows.map((g) => [
      g.work_date, String(g.wavekey || ''), String(g._procLabel || ''), String(g.sheet_name || ''),
      Number(g.total_lines) || 0, Number(g.scanned_qty) || 0, Number(g.shortage_qty) || 0,
      g._workerCount, g._workerNames, g._timeRange, g._pureEl, g._totalManMin, g._lineUph, g._perUph
    ]);
    const sh3 = wRows.map((w) => [
      w.work_date, String(w.worker_name || ''), String(w._procLabel || ''), String(w._sheetsTxt || ''),
      w._wkCnt, Number(w.done_lines) || 0, Number(w.net_qty) || 0, Number(w.short_qty) || 0,
      w._startHM, w._endHM, w._totalMin, w._breakMin, w._pureMin, w._uph
    ]);
    const fname = `OSO_전체생산성_${oso.prodStartDate}_${oso.prodEndDate}.xlsx`;
    const ok = window.MWMS_TABLE.exportSheetsXlsx(fname, [
      {
        name: '1_일별_완전전체',
        headers: ['작업일자', 'Wavekey 수', '피킹수량', '분류수량', '전산수량', '총 처리수량', '결품수량', '실투입 인원', '총 투입공수(분)', '일별 전체 UPH'],
        rows: sh1, textCols: [0], colWidths: [12, 11, 11, 11, 11, 12, 10, 11, 14, 14]
      },
      {
        name: '2_웨이브키별',
        headers: ['작업일자', 'Wavekey', '공정', '브랜드', '완료 라인', '처리수량', '결품수량', '실투입 인원', '참여 작업자', '작업 시간대', '순수경과(분)', '총공수(분)', '그룹 전체 UPH', '인당 평균 UPH'],
        rows: sh2, textCols: [0, 1], colWidths: [12, 14, 12, 16, 10, 10, 10, 11, 28, 14, 12, 12, 14, 14]
      },
      {
        name: '3_작업자별',
        headers: ['작업일자', '작업자', '공정', '담당 브랜드', 'Wavekey 수', '완료 라인', '처리수량', '결품수량', '시작시각', '종료시각', '총경과(분)', '휴게차감(분)', '순수시간(분)', '개인 UPH'],
        rows: sh3, textCols: [0], colWidths: [12, 12, 12, 20, 11, 10, 10, 10, 10, 10, 11, 12, 12, 12]
      }
    ]);
    if (ok) toast(`${fname} 다운로드 완료`);
  };

  window.osoSwitchDashProcess = function(proc, scope) {
    oso.dashProcess = proc;
    if (scope === 'MASTER') {
      osoLoadAndRenderDashboard('MASTER');
    } else {
      renderDashboardUI(scope);
    }
  };

  window.osoChangeDashSheet = function(val, scope) {
    oso.dashSheetFilter = val;
    osoLoadAndRenderDashboard(scope);
  };

  function refreshOpenDashIfVisible() {
    if (oso.view === 'MASTER' && oso.masterTab === 'DASHBOARD' && oso.dashData) {
      renderDashboardUI('MASTER');
    } else if (oso.view === 'DETAIL' && oso.detailSheetTab === 'DASHBOARD' && oso.dashData) {
      renderDashboardUI('DETAIL');
    }
  }

  window.osoChangeBreak = function(idx, field, val) {
    if (!oso.breakTimes[idx]) return;
    oso.breakTimes[idx][field] = val;
    renderSettingsBreakTimes();
  };

  window.osoAddBreakTime = function() {
    oso.breakTimes.push({ label: '추가 휴게', start: '18:00', end: '18:30', enabled: true });
    renderSettingsBreakTimes();
  };

  window.osoDelBreakTime = function(idx) {
    oso.breakTimes.splice(idx, 1);
    renderSettingsBreakTimes();
  };

  window.osoSaveBreakTimes = async function() {
    try {
      const u = window.mwms && window.mwms.getUser() ? window.mwms.getUser().login_id : '';
      await window.sceFetch('oso_ui_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'OSO_BREAK_TIMES',
          config_value: oso.breakTimes,
          updated_by: u,
          updated_at: new Date().toISOString()
        })
      });
      toast('휴게/점심 시간이 저장되었습니다.');
      refreshOpenDashIfVisible();
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  };

  window.osoReleaseWorker = async function(workerName, scope) {
    if (!confirm(`[${workerName}] 작업자에게 배정된 미피킹 작업을 모두 해제하시겠습니까?`)) return;
    try {
      let path = `oso_tasks?storerkey=eq.HMOMNI&pick_worker=eq.${encodeURIComponent(workerName)}&pick_status=eq.`;
      if (scope === 'DETAIL' && oso.selectedWave) {
        path += `&wavekey=eq.${encodeURIComponent(oso.selectedWave.wavekey)}&is_archived=eq.${oso.selectedWave.is_archived ? 'true' : 'false'}`;
      } else {
        path += `&is_archived=eq.false`;
      }
      await window.sceFetch(path, {
        method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: JSON.stringify({ pick_worker: '' })
      });
      toast(`[${workerName}] 미피킹 배정이 해제되었습니다.`);
      osoLoadAndRenderDashboard(scope);
    } catch (err) {
      toast('배정 해제 실패: ' + err.message, 'err');
    }
  };

  // ================= [기능] 엑셀(.xlsx) 다중 시트 다운로드 =================
  function ensureExcelModal() {
    if (document.getElementById('modal-oso-excel')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-oso-excel';
    div.innerHTML = `
      <div class="modal" style="max-width:440px;">
        <div class="modal-hd">
          <span>엑셀(.xlsx) 다운로드</span>
          <button class="modal-close" onclick="closeModal('modal-oso-excel')">&times;</button>
        </div>
        <div class="modal-bd">
          <p id="oso-xl-desc" style="font-size:12.5px;color:var(--text-sub);margin-bottom:12px;line-height:1.5;"></p>
          <div id="oso-xl-sheets" class="chk-grid" style="grid-template-columns:1fr;margin-bottom:14px;"></div>
          <label id="oso-xl-arch-wrap" style="display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;cursor:pointer;padding:9px;background:#FEF3C7;border:1px solid #FDE68A;border-radius:4px;color:#92400E;">
            <input type="checkbox" id="oso-xl-archive"> 다운로드와 동시에 선택한 브랜드 마감(아카이브) 처리
          </label>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-oso-excel')">취소</button>
          <button class="btn btn-primary" style="background:#10B981;" onclick="osoExecuteExcel()">.xlsx 파일 다운로드</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  let excelTargetRows = [];
  let excelTargetWave = null;

  window.osoQuickExcel = async function(wavekey, isArchived) {
    try {
      const path = `oso_tasks?wavekey=eq.${encodeURIComponent(wavekey)}&is_archived=eq.${isArchived ? 'true' : 'false'}&order=id.asc`;
      const rows = await sceFetchAll(path);
      openExcelModalWithData({ wavekey, is_archived: !!isArchived }, rows);
    } catch (err) {
      toast('데이터 조회 실패: ' + err.message, 'err');
    }
  };

  window.osoOpenExcelModal = function() {
    openExcelModalWithData(oso.selectedWave, oso.detailRows);
  };

  function openExcelModalWithData(waveObj, rows) {
    if (typeof XLSX === 'undefined') {
      toast('SheetJS 엑셀 라이브러리가 로드되지 않았습니다. 네트워크를 확인하세요.', 'err');
      return;
    }
    ensureExcelModal();
    excelTargetWave = waveObj;
    excelTargetRows = rows || [];

    const sheetCounts = {};
    excelTargetRows.forEach((r) => { sheetCounts[r.sheet_name] = (sheetCounts[r.sheet_name] || 0) + 1; });

    document.getElementById('oso-xl-desc').innerHTML =
      `Wavekey <strong>${esc(waveObj.wavekey)}</strong> 데이터를 1개의 엑셀(<code>.xlsx</code>) 파일에 브랜드별 탭으로 저장합니다.<br>` +
      `<small>※ SKU·IT69·순번(1-1) 등은 엑셀 텍스트 서식으로 자동 보호됩니다.</small>`;

    const box = document.getElementById('oso-xl-sheets');
    box.innerHTML = OSO_SHEETS.map((sn) => {
      const cnt = sheetCounts[sn] || 0;
      return `<label class="chk-item" style="${cnt === 0 ? 'opacity:0.45;' : ''}">
        <input type="checkbox" name="oso-xl-chk" value="${esc(sn)}" ${cnt > 0 ? 'checked' : 'disabled'}>
        <span>${esc(sn)} ${cnt > 0 ? `(${cnt.toLocaleString()}건)` : '(데이터 없음)'}</span>
      </label>`;
    }).join('');

    const archWrap = document.getElementById('oso-xl-arch-wrap');
    const archChk = document.getElementById('oso-xl-archive');
    archChk.checked = false;
    archWrap.style.display = waveObj.is_archived ? 'none' : 'flex';

    openModal('modal-oso-excel');
  }

  window.osoExecuteExcel = async function() {
    const selectedSheets = Array.from(document.querySelectorAll('input[name="oso-xl-chk"]:checked')).map((el) => el.value);
    if (!selectedSheets.length) { toast('다운로드할 브랜드를 1개 이상 선택하세요.', 'err'); return; }

    const wb = XLSX.utils.book_new();
    const headers = [
      'Wavekey', 'Loadkey', 'Brand', '순번(SortSeq)', '매장(Mark)', '권역', '컨셉',
      'LOC', 'Zone', 'Pickzone', 'SKU', '수량(QTY)', '주문일자', 'MfgSKU', 'LOT',
      'IT69', 'DB상태', 'Lottable12', 'LogicLoc', '상품설명',
      '피킹상태', '피킹수량', '결품수량', '피킹작업자',
      '분류수량', '분류상태', '분류작업자', '전산피킹'
    ];
    // 텍스트 서식 강제 적용 열 인덱스 (앞자리 0 및 1-1 날짜 변환 방지)
    const textColIndices = new Set([0, 1, 3, 4, 7, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18]);

    for (const sName of selectedSheets) {
      const sRows = excelTargetRows.filter((r) => r.sheet_name === sName);
      if (!sRows.length) continue;

      const aoa = [headers];
      for (const r of sRows) {
        const zone = getDisplayZone(r.loc, r.pickzone);
        const reg = getRegion(r.mark_for_key);
        aoa.push([
          String(r.wavekey || ''),
          String(r.loadkey || ''),
          String(r.brand || ''),
          String(r.sort_seq || ''),
          String(r.mark_for_key || ''),
          String(reg),
          String(r.concept || ''),
          String(r.loc || ''),
          String(zone),
          String(r.pickzone || ''),
          String(r.sku || ''),
          Number(r.qty) || 0,
          String(r.order_date || ''),
          String(r.manufacturersku || ''),
          String(r.lot || ''),
          String(r.it69 || ''),
          String(r.db_status || ''),
          String(r.lottable12 || ''),
          String(r.logic_loc || ''),
          String(r.descr || ''),
          String(r.pick_status || ''),
          Number(r.picked_qty) || 0,
          Number(r.short_qty) || 0,
          String(r.pick_worker || ''),
          Number(r.sorted_qty) || 0,
          String(r.sort_status || ''),
          String(r.sort_worker || ''),
          String(r.pc_pick_status || '')
        ]);
      }

      const ws = XLSX.utils.aoa_to_sheet(aoa);
      const range = XLSX.utils.decode_range(ws['!ref']);
      for (let R = 1; R <= range.e.r; R++) {
        for (const C of textColIndices) {
          const addr = XLSX.utils.encode_cell({ r: R, c: C });
          if (ws[addr]) {
            ws[addr].t = 's';
            ws[addr].z = '@';
          }
        }
      }
      ws['!cols'] = [
        { wch: 14 }, { wch: 13 }, { wch: 8 }, { wch: 11 }, { wch: 11 }, { wch: 8 }, { wch: 12 },
        { wch: 13 }, { wch: 10 }, { wch: 11 }, { wch: 18 }, { wch: 9 }, { wch: 12 }, { wch: 16 }, { wch: 12 },
        { wch: 30 }, { wch: 8 }, { wch: 14 }, { wch: 14 }, { wch: 28 },
        { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 12 },
        { wch: 9 }, { wch: 9 }, { wch: 12 }, { wch: 9 }
      ];
      XLSX.utils.book_append_sheet(wb, ws, sName);
    }

    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
    const fname = `OSO_Manual_Picking_${excelTargetWave.wavekey}_${stamp}.xlsx`;
    XLSX.writeFile(wb, fname);

    const shouldArchive = !excelTargetWave.is_archived && document.getElementById('oso-xl-archive').checked;
    closeModal('modal-oso-excel');

    if (shouldArchive) {
      await archiveSheets(excelTargetWave.wavekey, selectedSheets, true);
    } else {
      toast(`${fname} 다운로드 완료!`);
    }
  };

  // ================= 마감(아카이브) / 복구 =================
  window.osoOpenArchiveModal = async function() {
    const w = oso.selectedWave;
    if (!w) return;
    const sheets = Array.from(new Set(oso.detailRows.map((r) => r.sheet_name)));
    const ok = confirm(`Wavekey [${w.wavekey}] (${sheets.join(', ')}) 전체를 마감 처리하시겠습니까?`);
    if (!ok) return;
    await archiveSheets(w.wavekey, sheets, true);
  };

  window.osoToggleArchiveWave = async function(archiveFlag) {
    const w = oso.selectedWave;
    if (!w) return;
    const sheets = Array.from(new Set(oso.detailRows.map((r) => r.sheet_name)));
    const ok = confirm(archiveFlag ? `Wavekey [${w.wavekey}]를 마감 처리하시겠습니까?` : `Wavekey [${w.wavekey}]를 다시 [진행 중] 상태로 복구하시겠습니까?`);
    if (!ok) return;
    await archiveSheets(w.wavekey, sheets, archiveFlag);
  };

  async function archiveSheets(wavekey, sheets, archiveFlag) {
    try {
      for (const sName of sheets) {
        await window.sceFetch(
          `oso_tasks?wavekey=eq.${encodeURIComponent(wavekey)}&sheet_name=eq.${encodeURIComponent(sName)}&is_archived=eq.${archiveFlag ? 'false' : 'true'}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              is_archived: archiveFlag,
              archived_at: archiveFlag ? new Date().toISOString() : null
            })
          }
        );
      }
      toast(archiveFlag ? `Wavekey ${wavekey} 마감 처리 완료!` : `Wavekey ${wavekey} 진행 중 복구 완료!`);
      if (oso.view === 'DETAIL') {
        await osoBackToMaster();
      } else {
        await loadWaveSummaries();
      }
    } catch (err) {
      toast('상태 변경 실패: ' + err.message, 'err');
    }
  }

  // ================= [기능] 매장 라벨 인쇄 (AHK 디자인 100% 호환) =================
  window.osoPrintLabels = async function() {
    if (!oso.detailRows.length) { toast('출력할 데이터가 없습니다.', 'err'); return; }
    await loadOsoMasters();

    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const curDate = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;

    const targetRows = oso.detailSheetTab === 'ALL'
      ? oso.detailRows
      : oso.detailRows.filter((r) => r.sheet_name === oso.detailSheetTab);

    const orderedLabels = [];
    const summaryArr = [];

    for (const sName of OSO_SHEETS) {
      const sMap = {};
      for (const item of targetRows) {
        if (item.sheet_name !== sName) continue;
        const mKey = String(item.mark_for_key || '').trim().toUpperCase();
        if (!mKey) continue;
        const cKey = String(item.concept || '').trim();
        const sortCode = item.sort_code || ((oso.flagshipSet.has(mKey) && cKey) ? `${mKey} / ${cKey}` : mKey);

        if (!sMap[sortCode]) {
          sMap[sortCode] = {
            sheetName: sName,
            sortCode,
            seq: String(item.sort_seq || '').trim(),
            mark: mKey,
            concept: cKey,
            region: getRegion(mKey),
            brand_name: item.brand || '',
            date: curDate,
            loc: item.loc || '',
            sku: item.sku || '',
            mfgsku: item.manufacturersku || '',
            qty: 0
          };
        }
        if (!sMap[sortCode].seq && item.sort_seq) sMap[sortCode].seq = String(item.sort_seq).trim();
        sMap[sortCode].qty += Number(item.qty) || 0;
      }

      const list = Object.values(sMap).sort((a, b) => {
        const c = compareSortSeq(a.seq, b.seq);
        if (c !== 0) return c;
        return a.sortCode < b.sortCode ? -1 : 1;
      });

      if (list.length) {
        summaryArr.push(`${sName}: ${list[0].seq || '1'}~${list[list.length - 1].seq || list.length}번 (${list.length}장)`);
        orderedLabels.push(...list);
      }
    }

    if (!orderedLabels.length) { toast('출력할 매장 라벨이 없습니다.', 'err'); return; }

    const lW = oso.labelCfg.label_w || 65;
    const lH = oso.labelCfg.label_h || 30;
    const useQR = !!oso.labelCfg.use_qr;
    const useBorder = !!oso.labelCfg.use_border;
    const layoutData = oso.labelCfg.layout_data || DEFAULT_LAYOUT;

    const labelJson = JSON.stringify(orderedLabels.map((info) => ({
      seq: info.seq,
      concept: (oso.flagshipSet.has(info.mark) && info.concept) ? info.concept : '\u00A0',
      store: info.mark,
      brand: info.region,
      brand_name: info.brand_name,
      date: info.date,
      loc: info.loc,
      sku: info.sku,
      mfgsku: info.mfgsku,
      qty: 'QTY: ' + info.qty
    })));

    const printWin = window.open('', '_blank', 'width=900,height=720');
    if (!printWin) { toast('팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 눌러주세요.', 'err'); return; }

    const cdnTag = useQR
      ? '<script src="https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js"><\/script>'
      : '<script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.0/dist/JsBarcode.all.min.js"><\/script>';

    const html = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="UTF-8"><title>DC11 MWMS 매장 라벨 인쇄 (${esc(oso.selectedWave.wavekey)})</title>
${cdnTag}
<style>
  body { font-family: 'Malgun Gothic', sans-serif; background: #e2e8f0; margin: 0; padding: 20px; }
  .top-control { background: #fff; padding: 15px; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.08); text-align: center; margin-bottom: 20px; }
  .print-btn { background: #00243D; color: #fff; border: none; padding: 10px 22px; font-size: 16px; font-weight: bold; border-radius: 6px; cursor: pointer; }
  .print-btn:hover { background: #3196C4; }
  .seq-summary { margin-top: 10px; padding: 7px 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 6px; font-size: 13.5px; font-weight: bold; color: #0f172a; display: inline-block; }
  .grid { display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; }
  .qr-box img, .qr-box canvas { width: 100% !important; height: 100% !important; display: block; }
  .label-box { width: ${lW}mm; height: ${lH}mm; background: #fff; border: ${useBorder ? '1px solid #000' : 'none'}; box-sizing: border-box; position: relative; overflow: hidden; }
  @media print {
    body { padding: 0; background: #fff; }
    .top-control { display: none; }
    .grid { display: block; gap: 0; }
    .label-box { margin: 0; page-break-after: always; border: none !important; }
    @page { size: ${lW}mm ${lH}mm; margin: 0; }
  }
</style></head><body>
<div class="top-control">
  <button class="print-btn" onclick="window.print()">인쇄하기 (Ctrl + P) — 총 ${orderedLabels.length}장</button>
  <div><span class="seq-summary">시트별 순번: ${esc(summaryArr.join('  |  '))}</span></div>
  <p style="color:#64748b;font-size:13px;margin:8px 0 0;">프린터 용지 크기를 <b>[${lW}×${lH}mm]</b>, 여백을 <b>없음</b>으로 맞춰 주세요.</p>
</div>
<div class="grid" id="labels"></div>
<script>
  var lStr = ${JSON.stringify(layoutData)};
  var lMap = {};
  lStr.split('|').forEach(function(it) {
    if (!it) return;
    var p1 = it.split(':'), p2 = p1[1].split(',');
    lMap[p1[0]] = { use: parseInt(p2[0], 10), x: parseFloat(p2[1]), y: parseFloat(p2[2]), fs: parseInt(p2[3], 10) };
  });
  var data = ${labelJson};
  var useQR = ${useQR ? 'true' : 'false'};
  window.onload = function() {
    var container = document.getElementById('labels');
    var bcSizeMm = (lMap.barcode && lMap.barcode.fs >= 5) ? lMap.barcode.fs : (useQR ? 12 : 11);
    data.forEach(function(item, i) {
      var div = document.createElement('div');
      div.className = 'label-box';
      Object.keys(lMap).forEach(function(key) {
        if (lMap[key].use !== 1) return;
        var el = document.createElement('div');
        el.style.position = 'absolute';
        el.style.left = lMap[key].x + '%';
        el.style.top = lMap[key].y + '%';
        if (key === 'hline1' || key === 'hline2') {
          el.style.width = (lMap[key].fs || ${lW}) + 'mm';
          el.style.height = '0px';
          el.style.borderTop = '1.5px solid #000';
        } else if (key === 'vline1') {
          el.style.height = (lMap[key].fs || ${lH}) + 'mm';
          el.style.width = '0px';
          el.style.borderLeft = '1.5px solid #000';
        } else if (key === 'barcode') {
          el.id = 'bc-' + i;
          if (useQR) { el.className = 'qr-box'; el.style.width = bcSizeMm + 'mm'; el.style.height = bcSizeMm + 'mm'; }
        } else {
          el.style.whiteSpace = 'nowrap';
          el.style.fontWeight = '900';
          el.style.color = '#000';
          el.style.lineHeight = '1';
          el.style.fontSize = lMap[key].fs + 'px';
          el.textContent = item[key] || '';
        }
        div.appendChild(el);
      });
      container.appendChild(div);
      if (lMap.barcode && lMap.barcode.use === 1) {
        if (useQR && typeof QRCode !== 'undefined') {
          new QRCode(document.getElementById('bc-' + i), { text: item.store, width: 256, height: 256, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
        } else if (!useQR && typeof JsBarcode !== 'undefined') {
          var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.style.height = bcSizeMm + 'mm';
          svg.style.maxWidth = '${Math.max(10, lW - 10)}mm';
          document.getElementById('bc-' + i).appendChild(svg);
          JsBarcode(svg, item.store, { format: 'CODE128', displayValue: false, margin: 0, height: 40 });
        }
      }
    });
    setTimeout(function() { window.print(); }, 600);
  };
<\/script></body></html>`;

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
  };

  window.osoOpenRdtNotice = function() {
    const w = oso.selectedWave;
    if (!w || !w.wavekey) { toast('Wavekey 정보를 찾을 수 없습니다.', 'err'); return; }
    const url = `./oso_rdt.html?wavekey=${encodeURIComponent(w.wavekey)}&archived=${w.is_archived ? 'true' : 'false'}`;
    const pop = window.open(url, 'DC11_OSO_RDT', 'width=1360,height=820,resizable=yes,scrollbars=no');
    if (!pop) toast('팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 눌러주세요.', 'err');
  };

  // ================= [기능] 통합 설정 모달 (Flagship / 권역 / 라벨 스튜디오) =================
  function ensureSettingsModal() {
    if (document.getElementById('modal-oso-settings')) return;
    const div = document.createElement('div');
    div.className = 'modal-backdrop';
    div.id = 'modal-oso-settings';
    div.innerHTML = `
      <div class="modal oso-modal-wide">
        <div class="modal-hd">
          <span>OSO 설정</span>
          <button class="modal-close" onclick="closeModal('modal-oso-settings')">&times;</button>
        </div>
        <div class="modal-bd" style="max-height:82vh;">
          <div class="oso-set-tabs">
            <button id="ost-flagship" class="oso-set-tab" onclick="osoSwitchSettingsTab('flagship')">Flagship 매장</button>
            <button id="ost-region" class="oso-set-tab" onclick="osoSwitchSettingsTab('region')">매장별 권역</button>
            <button id="ost-index" class="oso-set-tab" onclick="osoSwitchSettingsTab('index')">INDEX</button>
            <button id="ost-label" class="oso-set-tab" onclick="osoSwitchSettingsTab('label')">라벨 스튜디오</button>
            <button id="ost-break" class="oso-set-tab" onclick="osoSwitchSettingsTab('break')">휴게 / 점심 시간</button>
          </div>
          <div id="oso-settings-body"></div>
        </div>
        <div class="modal-ft">
          <button class="btn btn-outline" onclick="closeModal('modal-oso-settings')">닫기</button>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  window.osoOpenSettings = async function(tab) {
    ensureSettingsModal();
    await loadOsoMasters();
    openModal('modal-oso-settings');
    osoSwitchSettingsTab(tab || 'flagship');
  };

  window.osoSwitchSettingsTab = function(tab) {
    ['flagship', 'region', 'index', 'label', 'break'].forEach((t) => {
      const btn = document.getElementById('ost-' + t);
      if (btn) btn.className = 'oso-set-tab' + (t === tab ? ' active' : '');
    });
    if (tab === 'flagship') renderSettingsFlagship();
    else if (tab === 'region') renderSettingsRegion();
    else if (tab === 'index') renderSettingsIndex();
    else if (tab === 'break') renderSettingsBreakTimes();
    else renderSettingsLabelStudio();
  };

  // --- Tab 4: 휴게 / 점심 시간 ---
  function renderSettingsBreakTimes() {
    const body = document.getElementById('oso-settings-body');
    if (!body) return;

    const rowsHtml = oso.breakTimes.length
      ? oso.breakTimes.map((b, i) => `
          <tr>
            <td style="text-align:center;width:54px;">
              <input type="checkbox" ${b.enabled ? 'checked' : ''} onchange="osoChangeBreak(${i},'enabled',this.checked)">
            </td>
            <td>
              <input type="text" class="form-control" style="height:30px;" value="${esc(b.label)}" onchange="osoChangeBreak(${i},'label',this.value)">
            </td>
            <td style="width:140px;">
              <input type="time" class="form-control" style="height:30px;" value="${esc(b.start)}" onchange="osoChangeBreak(${i},'start',this.value)">
            </td>
            <td style="width:140px;">
              <input type="time" class="form-control" style="height:30px;" value="${esc(b.end)}" onchange="osoChangeBreak(${i},'end',this.value)">
            </td>
            <td style="width:76px;text-align:center;">
              <button class="btn btn-danger-outline btn-sm" onclick="osoDelBreakTime(${i})">삭제</button>
            </td>
          </tr>
        `).join('')
      : '<tr><td colspan="5" class="empty-row">등록된 휴게 시간이 없습니다.</td></tr>';

    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;max-width:680px;gap:8px;flex-wrap:wrap;">
        <span style="font-size:12px;color:var(--text-sub);">체크된 구간은 작업자 순수 작업시간(UPH) 계산 시 자동 차감됩니다.</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-outline btn-sm" onclick="osoAddBreakTime()">+ 구간 추가</button>
          <button class="btn btn-primary btn-sm" onclick="osoSaveBreakTimes()">저장</button>
        </div>
      </div>
      <div class="table-card" style="max-width:680px;">
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th style="text-align:center;">적용</th>
                <th>구분명</th>
                <th>시작 시간</th>
                <th>종료 시간</th>
                <th style="text-align:center;">관리</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // --- Tab 1: Flagship ---
  function renderSettingsFlagship() {
    const body = document.getElementById('oso-settings-body');
    const rowsHtml = oso.flagships.length
      ? oso.flagships.map((code) => `
          <tr>
            <td><strong>${esc(code)}</strong></td>
            <td>${esc(getRegion(code))}</td>
            <td style="width:90px;"><button class="btn btn-danger-outline btn-sm" onclick="osoDelFlagship('${esc(code)}')">삭제</button></td>
          </tr>`).join('')
      : '<tr><td colspan="3" class="empty-row">등록된 Flagship 매장이 없습니다.</td></tr>';

    body.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:12px;max-width:460px;">
        <input type="text" id="oso-fs-inp" class="form-control" placeholder="매장코드 입력 (예: KR0008, 여러 개는 쉼표로 구분)" style="text-transform:uppercase;" onkeydown="if(event.key==='Enter') osoAddFlagship()">
        <button class="btn btn-primary" onclick="osoAddFlagship()">추가</button>
      </div>
      <div class="table-card" style="max-width:520px;">
        <div class="table-toolbar"><span>등록된 Flagship 매장 (${oso.flagships.length}개)</span></div>
        <div class="table-scroll" style="max-height:360px;">
          <table>
            <thead><tr><th>매장코드</th><th>권역</th><th>관리</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  window.osoAddFlagship = async function() {
    const inp = document.getElementById('oso-fs-inp');
    const raw = (inp ? inp.value : '').trim().toUpperCase();
    if (!raw) return;
    const codes = raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    try {
      await window.sceFetch('oso_flagship_stores', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(codes.map((c) => ({ store_code: c })))
      });
      await loadOsoMasters();
      renderSettingsFlagship();
      toast(`Flagship 매장 ${codes.length}건 저장 완료`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  };

  window.osoDelFlagship = async function(code) {
    try {
      await window.sceFetch(`oso_flagship_stores?store_code=eq.${encodeURIComponent(code)}`, { method: 'DELETE' });
      await loadOsoMasters();
      renderSettingsFlagship();
      toast(`${code} 삭제됨`);
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  };

  // --- Tab 2: Region ---
  function renderSettingsRegion() {
    const body = document.getElementById('oso-settings-body');
    body.innerHTML = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-bottom:12px;background:#F8FAFC;padding:10px;border:1px solid var(--border);border-radius:5px;">
        <div>
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">브랜드</label>
          <select id="oso-rg-brand" class="form-control" style="height:32px;width:110px;">
            <option value="H&M">H&M</option><option value="COS">COS</option><option value="Arket">Arket</option><option value="AOS">AOS</option><option value="기타">기타</option>
          </select>
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">매장코드</label>
          <input type="text" id="oso-rg-store" class="form-control" style="height:32px;width:140px;text-transform:uppercase;" placeholder="예: KR0008">
        </div>
        <div>
          <label style="display:block;font-size:11px;font-weight:700;color:var(--text-sub);margin-bottom:3px;">권역</label>
          <select id="oso-rg-region" class="form-control" style="height:32px;width:110px;">
            <option value="수도권">수도권</option><option value="지방">지방</option><option value="제주도">제주도</option>
          </select>
        </div>
        <button class="btn btn-primary" onclick="osoSaveRegion()">추가 / 수정</button>
        <div style="margin-left:auto;">
          <input type="text" id="oso-rg-search" class="form-control" style="height:32px;width:180px;" placeholder="매장/권역 검색" oninput="osoRenderRegionRows()">
        </div>
      </div>
      <div class="table-card">
        <div class="table-toolbar"><span id="oso-rg-cnt">총 ${oso.regions.length}개 매장</span><span style="font-size:11px;">행 클릭 시 상단 입력칸에 자동 채워집니다.</span></div>
        <div class="table-scroll" style="max-height:360px;">
          <table>
            <thead><tr><th>브랜드</th><th>매장코드</th><th>권역</th><th style="width:90px;">관리</th></tr></thead>
            <tbody id="oso-rg-tbody"></tbody>
          </table>
        </div>
      </div>
    `;
    osoRenderRegionRows();
  }

  window.osoRenderRegionRows = function() {
    const q = (document.getElementById('oso-rg-search')?.value || '').trim().toLowerCase();
    const list = oso.regions.filter((r) => !q || `${r.brand} ${r.store_code} ${r.region}`.toLowerCase().includes(q));
    const cnt = document.getElementById('oso-rg-cnt');
    if (cnt) cnt.textContent = `총 ${list.length}개 매장`;
    const tbody = document.getElementById('oso-rg-tbody');
    if (!tbody) return;
    tbody.innerHTML = list.map((r) => `
      <tr style="cursor:pointer;" onclick="osoPickRegion('${esc(r.brand)}','${esc(r.store_code)}','${esc(r.region)}')">
        <td>${esc(r.brand)}</td>
        <td><strong>${esc(r.store_code)}</strong></td>
        <td>${esc(r.region)}</td>
        <td onclick="event.stopPropagation()"><button class="btn btn-danger-outline btn-sm" onclick="osoDelRegion('${esc(r.store_code)}')">삭제</button></td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="empty-row">검색 결과가 없습니다.</td></tr>';
  };

  window.osoPickRegion = function(brand, store, region) {
    document.getElementById('oso-rg-brand').value = brand;
    document.getElementById('oso-rg-store').value = store;
    document.getElementById('oso-rg-region').value = region;
  };

  window.osoSaveRegion = async function() {
    const brand = document.getElementById('oso-rg-brand').value;
    const store_code = document.getElementById('oso-rg-store').value.trim().toUpperCase();
    const region = document.getElementById('oso-rg-region').value;
    if (!store_code) { toast('매장코드를 입력하세요.', 'err'); return; }
    try {
      await window.sceFetch('oso_store_regions', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ store_code, brand, region, updated_at: new Date().toISOString() })
      });
      await loadOsoMasters();
      document.getElementById('oso-rg-store').value = '';
      osoRenderRegionRows();
      toast(`${store_code} (${region}) 저장 완료`);
    } catch (err) {
      toast('저장 실패: ' + err.message, 'err');
    }
  };

  window.osoDelRegion = async function(code) {
    try {
      await window.sceFetch(`oso_store_regions?store_code=eq.${encodeURIComponent(code)}`, { method: 'DELETE' });
      await loadOsoMasters();
      osoRenderRegionRows();
      toast(`${code} 권역 삭제됨`);
    } catch (err) {
      toast('삭제 실패: ' + err.message, 'err');
    }
  };

  // --- Tab: INDEX (INDEX.xlsx 양식 그대로: 추가 / 수정 / 삭제) ---
  function renderSettingsIndex() {
    oso.conceptIndexEditIdx = -1;
    const body = document.getElementById('oso-settings-body');
    if (!body) return;

    body.innerHTML = `
      <div style="background:#F8FAFC;padding:10px 12px;border:1px solid var(--border);border-radius:5px;margin-bottom:10px;">
        <div class="oso-idx-form-grid">
          <div>
            <label>Putaway Zone *</label>
            <input type="text" id="oso-ix-pz" class="form-control" placeholder="예: 1HM_02">
          </div>
          <div>
            <label>Concept</label>
            <input type="text" id="oso-ix-concept" class="form-control" placeholder="예: H&M Ladies">
          </div>
          <div>
            <label>Brand</label>
            <input type="text" id="oso-ix-brand" class="form-control" placeholder="예: H&M">
          </div>
          <div>
            <label>Index Group</label>
            <input type="text" id="oso-ix-ig" class="form-control" placeholder="예: 00_01">
          </div>
          <div>
            <label>Long Text</label>
            <input type="text" id="oso-ix-lt1" class="form-control" placeholder="예: Ladies">
          </div>
          <div>
            <label>Index</label>
            <input type="text" id="oso-ix-idx" class="form-control" placeholder="예: 00_A">
          </div>
          <div>
            <label>Long Text2</label>
            <input type="text" id="oso-ix-lt2" class="form-control" placeholder="예: Ladies">
          </div>
          <div>
            <label>Subindex *</label>
            <input type="text" id="oso-ix-sub" class="form-control" placeholder="예: 0_A01" style="text-transform:uppercase;">
          </div>
          <div>
            <label>Long Text3</label>
            <input type="text" id="oso-ix-lt3" class="form-control" placeholder="예: H&M Womens Edition">
          </div>
          <div>
            <label>HAZ</label>
            <input type="text" id="oso-ix-haz" class="form-control" value="X" placeholder="X 또는 O" style="text-transform:uppercase;">
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button id="oso-ix-save-btn" class="btn btn-primary btn-sm" onclick="osoSaveIndexRow()">+ 추가</button>
          <button id="oso-ix-cancel-btn" class="btn btn-outline btn-sm" style="display:none;" onclick="osoResetIndexForm()">신규 입력</button>
          <span id="oso-ix-edit-badge" style="font-size:11.5px;color:#B45309;font-weight:700;"></span>
          <div style="margin-left:auto;display:flex;align-items:center;gap:6px;">
            <input type="text" id="oso-ix-search" class="form-control" style="height:28px;width:230px;font-size:12px;" placeholder="Putaway Zone / Brand / Subindex 검색" oninput="osoRenderIndexRows()">
          </div>
        </div>
      </div>

      <div class="table-card">
        <div class="table-toolbar">
          <span id="oso-ix-cnt">총 ${oso.conceptIndex.length}건</span>
          <span style="font-size:11px;color:var(--text-muted);">행 클릭 시 상단 입력칸에 채워져 수정할 수 있습니다.</span>
        </div>
        <div class="table-scroll" style="max-height:380px;">
          <table class="oso-idx-tbl">
            <thead>
              <tr>
                <th>Putaway Zone</th>
                <th>Concept</th>
                <th>Brand</th>
                <th>Index Group</th>
                <th>Long Text</th>
                <th>Index</th>
                <th>Long Text2</th>
                <th>Subindex</th>
                <th>Long Text3</th>
                <th>HAZ</th>
                <th style="width:96px;text-align:center;">관리</th>
              </tr>
            </thead>
            <tbody id="oso-ix-tbody"></tbody>
          </table>
        </div>
      </div>
    `;
    osoRenderIndexRows();
  }

  window.osoRenderIndexRows = function() {
    const q = (document.getElementById('oso-ix-search')?.value || '').trim().toLowerCase();
    const tbody = document.getElementById('oso-ix-tbody');
    const cntEl = document.getElementById('oso-ix-cnt');
    if (!tbody) return;

    const matched = [];
    for (let i = 0; i < oso.conceptIndex.length; i++) {
      const r = oso.conceptIndex[i];
      if (q) {
        const hay = `${r.putaway_zone} ${r.concept} ${r.brand} ${r.index_group} ${r.long_text} ${r.index_code} ${r.long_text2} ${r.subindex} ${r.long_text3} ${r.haz}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      matched.push({ r, i });
    }

    if (cntEl) {
      cntEl.textContent = q
        ? `검색 ${matched.length}건 / 전체 ${oso.conceptIndex.length}건`
        : `총 ${oso.conceptIndex.length}건`;
    }

    if (!matched.length) {
      tbody.innerHTML = '<tr><td colspan="11" class="empty-row">표시할 INDEX 항목이 없습니다.</td></tr>';
      return;
    }

    tbody.innerHTML = matched.map(({ r, i }) => {
      const cls = oso.conceptIndexEditIdx === i ? ' class="oso-idx-editing"' : '';
      return `<tr${cls} style="cursor:pointer;" onclick="osoPickIndexRow(${i})">
        <td><strong>${esc(r.putaway_zone)}</strong></td>
        <td>${esc(r.concept)}</td>
        <td>${esc(r.brand)}</td>
        <td>${esc(r.index_group)}</td>
        <td>${esc(r.long_text)}</td>
        <td>${esc(r.index_code)}</td>
        <td>${esc(r.long_text2)}</td>
        <td><strong style="font-family:Consolas,monospace;color:var(--ms-navy);">${esc(r.subindex)}</strong></td>
        <td>${esc(r.long_text3)}</td>
        <td style="text-align:center;">${esc(r.haz)}</td>
        <td style="text-align:center;" onclick="event.stopPropagation()">
          <button class="btn btn-outline btn-sm" onclick="osoPickIndexRow(${i})">수정</button>
          <button class="btn btn-danger-outline btn-sm" onclick="osoDelIndexRow(${i})">삭제</button>
        </td>
      </tr>`;
    }).join('');
  };

  window.osoPickIndexRow = function(idx) {
    const r = oso.conceptIndex[idx];
    if (!r) return;
    oso.conceptIndexEditIdx = idx;
    document.getElementById('oso-ix-pz').value = r.putaway_zone || '';
    document.getElementById('oso-ix-concept').value = r.concept || '';
    document.getElementById('oso-ix-brand').value = r.brand || '';
    document.getElementById('oso-ix-ig').value = r.index_group || '';
    document.getElementById('oso-ix-lt1').value = r.long_text || '';
    document.getElementById('oso-ix-idx').value = r.index_code || '';
    document.getElementById('oso-ix-lt2').value = r.long_text2 || '';
    document.getElementById('oso-ix-sub').value = r.subindex || '';
    document.getElementById('oso-ix-lt3').value = r.long_text3 || '';
    document.getElementById('oso-ix-haz').value = r.haz || '';

    const saveBtn = document.getElementById('oso-ix-save-btn');
    const cancelBtn = document.getElementById('oso-ix-cancel-btn');
    const badge = document.getElementById('oso-ix-edit-badge');
    if (saveBtn) saveBtn.textContent = '수정 저장';
    if (cancelBtn) cancelBtn.style.display = '';
    if (badge) badge.textContent = `수정 중: ${r.subindex} (${r.putaway_zone})`;
    osoRenderIndexRows();
  };

  window.osoResetIndexForm = function() {
    oso.conceptIndexEditIdx = -1;
    ['oso-ix-pz', 'oso-ix-concept', 'oso-ix-brand', 'oso-ix-ig', 'oso-ix-lt1', 'oso-ix-idx', 'oso-ix-lt2', 'oso-ix-sub', 'oso-ix-lt3'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const hazEl = document.getElementById('oso-ix-haz');
    if (hazEl) hazEl.value = 'X';

    const saveBtn = document.getElementById('oso-ix-save-btn');
    const cancelBtn = document.getElementById('oso-ix-cancel-btn');
    const badge = document.getElementById('oso-ix-edit-badge');
    if (saveBtn) saveBtn.textContent = '+ 추가';
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (badge) badge.textContent = '';
    osoRenderIndexRows();
  };

  async function persistConceptIndexToDb(nextList) {
    const u = window.mwms && window.mwms.getUser() ? window.mwms.getUser().login_id : '';
    await window.sceFetch('oso_ui_configs', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        config_key: 'OSO_CONCEPT_INDEX',
        config_value: nextList,
        updated_by: u,
        updated_at: new Date().toISOString()
      })
    });
  }

  window.osoSaveIndexRow = async function() {
    const row = {
      putaway_zone: (document.getElementById('oso-ix-pz')?.value || '').trim(),
      concept: (document.getElementById('oso-ix-concept')?.value || '').trim(),
      brand: (document.getElementById('oso-ix-brand')?.value || '').trim(),
      index_group: (document.getElementById('oso-ix-ig')?.value || '').trim(),
      long_text: (document.getElementById('oso-ix-lt1')?.value || '').trim(),
      index_code: (document.getElementById('oso-ix-idx')?.value || '').trim(),
      long_text2: (document.getElementById('oso-ix-lt2')?.value || '').trim(),
      subindex: (document.getElementById('oso-ix-sub')?.value || '').trim().toUpperCase(),
      long_text3: (document.getElementById('oso-ix-lt3')?.value || '').trim(),
      haz: (document.getElementById('oso-ix-haz')?.value || '').trim().toUpperCase()
    };

    if (!row.putaway_zone || !row.subindex) {
      toast('Putaway Zone과 Subindex는 필수 입력입니다.', 'err');
      return;
    }

    const nextList = oso.conceptIndex.slice();
    const isEdit = oso.conceptIndexEditIdx >= 0 && oso.conceptIndexEditIdx < nextList.length;
    if (isEdit) {
      nextList[oso.conceptIndexEditIdx] = row;
    } else {
      nextList.push(row);
    }

    try {
      await persistConceptIndexToDb(nextList);
      oso.conceptIndex = nextList;
      osoResetIndexForm();
      toast(isEdit ? `${row.subindex} → ${row.putaway_zone} 수정 저장 완료` : `${row.subindex} → ${row.putaway_zone} 추가 완료`);
    } catch (err) {
      toast('INDEX 저장 실패: ' + err.message, 'err');
    }
  };

  window.osoDelIndexRow = async function(idx) {
    const target = oso.conceptIndex[idx];
    if (!target) return;
    if (!confirm(`[${target.subindex} → ${target.putaway_zone}] 항목을 삭제하시겠습니까?`)) return;

    const nextList = oso.conceptIndex.filter((_, i) => i !== idx);
    try {
      await persistConceptIndexToDb(nextList);
      oso.conceptIndex = nextList;
      if (oso.conceptIndexEditIdx === idx) osoResetIndexForm();
      else {
        if (oso.conceptIndexEditIdx > idx) oso.conceptIndexEditIdx--;
        osoRenderIndexRows();
      }
      toast(`${target.subindex} 삭제 완료`);
    } catch (err) {
      toast('INDEX 삭제 실패: ' + err.message, 'err');
    }
  };

  // --- Tab 3: 라벨 스튜디오 ---
  function parseLayoutToMap(str) {
    const map = {};
    String(str || DEFAULT_LAYOUT).split('|').forEach((item) => {
      if (!item) return;
      const [k, v] = item.split(':');
      if (!k || !v) return;
      const p = v.split(',');
      map[k] = { use: parseInt(p[0], 10) || 0, x: parseFloat(p[1]) || 0, y: parseFloat(p[2]) || 0, fs: parseInt(p[3], 10) || 12 };
    });
    Object.keys(LABEL_FIELD_DEFS).forEach((k) => {
      if (!map[k]) {
        const defFs = k === 'barcode' ? 12 : (k === 'seq' ? 42 : (k === 'hline1' || k === 'hline2' ? 60 : (k === 'vline1' ? 30 : 13)));
        const defX = (k === 'hline1' || k === 'hline2') ? 0 : (k === 'vline1' ? 50 : 5);
        const defY = k === 'hline1' ? 50 : (k === 'hline2' ? 75 : (k === 'vline1' ? 0 : 5));
        map[k] = { use: 0, x: defX, y: defY, fs: defFs };
      }
    });
    return map;
  }

  function renderSettingsLabelStudio() {
    oso.studioMap = parseLayoutToMap(oso.labelCfg.layout_data);
    oso.studioSelectedKey = null;

    const body = document.getElementById('oso-settings-body');
    const fieldCheckHtml = Object.keys(LABEL_FIELD_DEFS).map((k) => `
      <label style="display:flex;align-items:center;gap:6px;margin-bottom:5px;font-size:12.5px;cursor:pointer;">
        <input type="checkbox" id="st-chk-${k}" ${oso.studioMap[k].use === 1 ? 'checked' : ''} onchange="osoStudioToggleField('${k}', this.checked)">
        <span>${esc(LABEL_FIELD_DEFS[k].label)}</span>
      </label>
    `).join('');

    body.innerHTML = `
      <div class="oso-studio-toolbar">
        <label>라벨 크기(mm): 가로 <input type="number" id="st-w" value="${oso.labelCfg.label_w}" onchange="osoStudioRefresh()"> × 세로 <input type="number" id="st-h" value="${oso.labelCfg.label_h}" onchange="osoStudioRefresh()"></label>
        <label style="cursor:pointer;"><input type="checkbox" id="st-qr" ${oso.labelCfg.use_qr ? 'checked' : ''} onchange="osoStudioRefresh()"> QR코드</label>
        <label style="cursor:pointer;"><input type="checkbox" id="st-bd" ${oso.labelCfg.use_border ? 'checked' : ''} onchange="osoStudioRefresh()"> 테두리</label>
        <label style="cursor:pointer;"><input type="checkbox" id="st-grid" checked onchange="osoStudioRefresh()"> 격자</label>
        <label style="cursor:pointer;"><input type="checkbox" id="st-snap" checked> 1mm 스냅</label>
        <button class="btn btn-primary" style="background:#10B981;margin-left:auto;" onclick="osoStudioSave()">저장</button>
      </div>
      <div class="oso-studio-body">
        <div class="oso-studio-left">
          <div style="font-size:11.5px;margin-bottom:6px;">격자: 1mm / 5mm / 10mm (드래그 이동)</div>
          <div class="oso-workspace">
            <div class="oso-ruler-x" id="st-rx"></div>
            <div class="oso-ruler-y" id="st-ry"></div>
            <div class="oso-canvas" id="st-canvas">
              <div class="oso-grid-layer" id="st-grid-layer"></div>
              <div class="oso-items-layer" id="st-items-layer"></div>
            </div>
          </div>
        </div>
        <div class="oso-studio-right">
          <div style="font-weight:700;color:var(--ms-navy);margin-bottom:8px;border-bottom:1px solid var(--border);padding-bottom:5px;">표시 항목</div>
          <div>${fieldCheckHtml}</div>
          <div id="st-prop-panel" style="display:none;margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
            <div id="st-prop-name" style="font-weight:700;color:#0284C7;margin-bottom:6px;font-size:12.5px;"></div>
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;">
              <span id="st-prop-lbl">크기</span>:
              <input type="number" id="st-prop-val" min="3" max="200" style="width:65px;height:28px;text-align:center;border:1px solid var(--border);border-radius:4px;" oninput="osoStudioUpdateProp()">
              <span id="st-prop-unit">px</span>
            </label>
          </div>
        </div>
      </div>
    `;

    osoStudioRefresh();
  }

  window.osoStudioToggleField = function(key, checked) {
    oso.studioMap[key].use = checked ? 1 : 0;
    osoStudioRenderItems();
  };

  window.osoStudioRefresh = function() {
    const w = parseInt(document.getElementById('st-w')?.value, 10) || 65;
    const h = parseInt(document.getElementById('st-h')?.value, 10) || 30;
    const px = oso.studioPxPerMm;
    const canvas = document.getElementById('st-canvas');
    if (!canvas) return;
    canvas.style.width = (w * px) + 'px';
    canvas.style.height = (h * px) + 'px';
    canvas.style.border = document.getElementById('st-bd').checked ? '2px solid #000' : '1px dashed #94A3B8';

    // Rulers
    const rx = document.getElementById('st-rx'), ry = document.getElementById('st-ry');
    rx.style.width = (w * px) + 'px'; ry.style.height = (h * px) + 'px';
    rx.innerHTML = ''; ry.innerHTML = '';
    for (let i = 0; i <= w; i += 10) rx.innerHTML += `<div class="oso-tick-x" style="left:${i * px}px">${i}</div>`;
    for (let i = 0; i <= h; i += 10) ry.innerHTML += `<div class="oso-tick-y" style="top:${i * px}px">${i}</div>`;

    // Grid
    const gl = document.getElementById('st-grid-layer');
    gl.innerHTML = '';
    if (document.getElementById('st-grid').checked) {
      let gHtml = '';
      for (let x = 1; x < w; x++) {
        const col = x % 10 === 0 ? '#3B82F6' : (x % 5 === 0 ? '#93C5FD' : '#E2E8F0');
        gHtml += `<div style="position:absolute;top:0;left:${x * px}px;height:${h * px}px;border-left:1px solid ${col};"></div>`;
      }
      for (let y = 1; y < h; y++) {
        const col = y % 10 === 0 ? '#3B82F6' : (y % 5 === 0 ? '#93C5FD' : '#E2E8F0');
        gHtml += `<div style="position:absolute;left:0;top:${y * px}px;width:${w * px}px;border-top:1px solid ${col};"></div>`;
      }
      gl.innerHTML = gHtml;
    }

    osoStudioRenderItems();
  };

  function osoStudioRenderItems() {
    const layer = document.getElementById('st-items-layer');
    if (!layer) return;
    layer.innerHTML = '';
    const isQR = document.getElementById('st-qr').checked;
    const w = parseInt(document.getElementById('st-w').value, 10) || 65;
    const h = parseInt(document.getElementById('st-h').value, 10) || 30;
    const px = oso.studioPxPerMm;

    Object.keys(oso.studioMap).forEach((key) => {
      const m = oso.studioMap[key];
      if (m.use !== 1 || !LABEL_FIELD_DEFS[key]) return;
      const el = document.createElement('div');
      el.className = 'oso-drag-el' + (oso.studioSelectedKey === key ? ' selected' : '');
      el.dataset.key = key;
      el.style.left = m.x + '%';
      el.style.top = m.y + '%';

      if (key === 'barcode') {
        const sz = m.fs >= 5 ? m.fs : (isQR ? 12 : 11);
        m.fs = sz;
        if (isQR) {
          el.classList.add('oso-qr-box');
          el.style.width = (sz * px) + 'px';
          el.style.height = (sz * px) + 'px';
          el.innerHTML = '<div class="oso-qr-finder" style="top:3px;left:3px;"><div class="oso-qr-finder-in"></div></div>' +
            '<div class="oso-qr-finder" style="top:3px;right:3px;"><div class="oso-qr-finder-in"></div></div>' +
            '<div class="oso-qr-finder" style="bottom:3px;left:3px;"><div class="oso-qr-finder-in"></div></div>' +
            `<div class="oso-qr-lbl">QR<br>${sz}mm</div>`;
        } else {
          const bcW = Math.max(80, Math.round((w - 14) * px * 0.75));
          el.classList.add('oso-bc-box');
          el.style.width = bcW + 'px';
          el.style.height = (sz * px) + 'px';
          el.style.lineHeight = (sz * px) + 'px';
          el.textContent = `||||| BARCODE (${sz}mm) |||||`;
        }
      } else if (key === 'hline1' || key === 'hline2') {
        const len = m.fs >= 3 ? m.fs : w;
        m.fs = len;
        el.classList.add('oso-line-h');
        el.style.width = (len * px) + 'px';
      } else if (key === 'vline1') {
        const len = m.fs >= 3 ? m.fs : h;
        m.fs = len;
        el.classList.add('oso-line-v');
        el.style.height = (len * px) + 'px';
      } else {
        el.textContent = LABEL_FIELD_DEFS[key].text;
        el.style.fontSize = m.fs + 'px';
      }

      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        oso.studioDragKey = key;
        oso.studioDragEl = el;
        oso.studioOffsetX = e.clientX - el.offsetLeft;
        oso.studioOffsetY = e.clientY - el.offsetTop;
        osoStudioSelect(key);
      });
      layer.appendChild(el);
    });
  }

  function osoStudioSelect(key) {
    oso.studioSelectedKey = key;
    document.querySelectorAll('#st-items-layer .oso-drag-el').forEach((el) => {
      el.classList.toggle('selected', el.dataset.key === key);
    });
    const panel = document.getElementById('st-prop-panel');
    if (!panel) return;
    panel.style.display = 'block';
    document.getElementById('st-prop-name').textContent = '선택됨: ' + LABEL_FIELD_DEFS[key].label;
    const isQR = document.getElementById('st-qr').checked;
    if (key === 'barcode') {
      document.getElementById('st-prop-lbl').textContent = isQR ? '가로×세로' : '높이';
      document.getElementById('st-prop-unit').textContent = 'mm';
    } else if (key === 'hline1' || key === 'hline2' || key === 'vline1') {
      document.getElementById('st-prop-lbl').textContent = '선 길이';
      document.getElementById('st-prop-unit').textContent = 'mm';
    } else {
      document.getElementById('st-prop-lbl').textContent = '글자 크기';
      document.getElementById('st-prop-unit').textContent = 'px';
    }
    document.getElementById('st-prop-val').value = oso.studioMap[key].fs;
  }

  window.osoStudioUpdateProp = function() {
    const key = oso.studioSelectedKey;
    if (!key) return;
    const val = parseInt(document.getElementById('st-prop-val').value, 10) || 12;
    oso.studioMap[key].fs = Math.max(3, val);
    osoStudioRenderItems();
  };

  document.addEventListener('mousemove', (e) => {
    if (!oso.studioDragEl) return;
    let nx = e.clientX - oso.studioOffsetX;
    let ny = e.clientY - oso.studioOffsetY;
    if (document.getElementById('st-snap')?.checked) {
      nx = Math.round(nx / oso.studioPxPerMm) * oso.studioPxPerMm;
      ny = Math.round(ny / oso.studioPxPerMm) * oso.studioPxPerMm;
    }
    oso.studioDragEl.style.left = nx + 'px';
    oso.studioDragEl.style.top = ny + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!oso.studioDragEl || !oso.studioDragKey) return;
    const canvas = document.getElementById('st-canvas');
    if (canvas && canvas.offsetWidth > 0 && canvas.offsetHeight > 0) {
      oso.studioMap[oso.studioDragKey].x = Number(((oso.studioDragEl.offsetLeft / canvas.offsetWidth) * 100).toFixed(1));
      oso.studioMap[oso.studioDragKey].y = Number(((oso.studioDragEl.offsetTop / canvas.offsetHeight) * 100).toFixed(1));
    }
    oso.studioDragEl = null;
    oso.studioDragKey = null;
  });

  window.osoStudioSave = async function() {
    const label_w = parseInt(document.getElementById('st-w').value, 10) || 65;
    const label_h = parseInt(document.getElementById('st-h').value, 10) || 30;
    const use_qr = document.getElementById('st-qr').checked;
    const use_border = document.getElementById('st-bd').checked;
    const layout_data = Object.keys(oso.studioMap)
      .map((k) => `${k}:${oso.studioMap[k].use},${oso.studioMap[k].x},${oso.studioMap[k].y},${oso.studioMap[k].fs}`)
      .join('|');

    try {
      await window.sceFetch('oso_label_configs', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          config_key: 'OSO_DEFAULT',
          label_w,
          label_h,
          use_qr,
          use_border,
          layout_data,
          updated_at: new Date().toISOString()
        })
      });
      oso.labelCfg = { label_w, label_h, use_qr, use_border, layout_data };
      toast('라벨 설정이 저장되었습니다.');
    } catch (err) {
      toast('라벨 저장 실패: ' + err.message, 'err');
    }
  };
})();
