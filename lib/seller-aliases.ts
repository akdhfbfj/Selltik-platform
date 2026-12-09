/**
 * DB 셀러명(shops.name) → 발주·송장 시트 '종합' 탭의 업체명 표기 목록.
 *
 * ※ 임시 상수. D단계에서 DB 테이블(예: shop_sheet_names)로 옮기고,
 *   키도 shops.name이 아닌 shops.id 기준으로 바꾼다 (이름 변경·중복에 안전하도록).
 *   옮긴 뒤에는 운영진 화면에서 표기를 추가·수정하고, 이 파일은 지운다.
 *
 * 규칙
 * - 키는 DB shops.name 그대로 (2026-12 DB 확인). 쇼핑몰명이 다르면 주석으로 적는다.
 * - 표에 있는 셀러: 그 표기 목록만 쓴다.
 * - 표에 없는 셀러: [shops.name] 그대로 쓴다.
 *   단, 그 이름이 다른 셀러의 표기로 등록돼 있으면 빈 목록 (남의 행을 보지 않도록).
 * - 시트 표기는 정확히 일치해야 한다 (공백·대소문자만 무시, 부분 일치 없음).
 */

export const SELLER_SHEET_ALIASES: Readonly<Record<string, readonly string[]>> = {
  주주네: ["주주네", "주주픽"],
  유승은: ["유승은"], // 쇼핑몰명: 리빙유마켓
  조유란: ["조유란"], // 쇼핑몰명: 짠주부
  일품몰: ["일품몰", "이슬기"],
  이소영: ["이소영"], // 쇼핑몰명: 밝은집
  잘샀네몰: ["잘샀네몰"],
  "잘샀네몰(민경)": ["잘샀네몰(민경)"], // 잘샀네몰과 다른 별도 셀러
  // 시트 표기 = 셀러명
  띵동이네: ["띵동이네"],
  부자소리: ["부자소리"],
  모두다해: ["모두다해"],
  복덩이몰: ["복덩이몰"],
  망고몰: ["망고몰"],
  슬생마켓: ["슬생마켓"],
  경사났네몰: ["경사났네몰"],
  모두의키친: ["모두의키친"],
};

function norm(s: string): string {
  return s.replace(/\s+/g, "").toLowerCase();
}

/** DB 셀러명 → 시트 표기 목록 */
export function getSheetNamesForShop(
  shopName: string,
  aliases: Readonly<Record<string, readonly string[]>> = SELLER_SHEET_ALIASES
): string[] {
  const key = norm(shopName);
  if (!key) return [];

  for (const [shop, names] of Object.entries(aliases)) {
    if (norm(shop) === key) return [...names];
  }

  // 표에 없는 셀러: 다른 셀러의 표기와 겹치면 아무것도 보여 주지 않는다
  for (const names of Object.values(aliases)) {
    if (names.some((n) => norm(n) === key)) return [];
  }
  return [shopName.trim()];
}

/**
 * 시트 업체명 표기 → DB 셀러명. 표에 없으면 표기 그대로 (운영진 집계용).
 * 같은 셀러의 여러 표기(주주네·주주픽)를 한 셀러로 묶을 때 쓴다.
 */
export function shopNameForSheetLabel(
  label: string,
  aliases: Readonly<Record<string, readonly string[]>> = SELLER_SHEET_ALIASES
): string {
  const key = norm(label);
  if (!key) return "";
  for (const [shop, names] of Object.entries(aliases)) {
    if (names.some((n) => norm(n) === key)) return shop;
  }
  return label.trim();
}

/** 한 표기가 두 셀러에 등록된 경우 목록 (있으면 안 됨) */
export function findAliasConflicts(
  aliases: Readonly<Record<string, readonly string[]>> = SELLER_SHEET_ALIASES
): { sheetName: string; shops: string[] }[] {
  const owners = new Map<string, Set<string>>();
  for (const [shop, names] of Object.entries(aliases)) {
    for (const n of names) {
      const k = norm(n);
      if (!owners.has(k)) owners.set(k, new Set());
      owners.get(k)!.add(shop);
    }
  }
  return [...owners]
    .filter(([, shops]) => shops.size > 1)
    .map(([sheetName, shops]) => ({ sheetName, shops: [...shops] }));
}
