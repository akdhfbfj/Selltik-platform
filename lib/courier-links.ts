/**
 * 택배사 이름 → 배송 조회 링크.
 * 시트 표기가 조금씩 달라도('롯데', '롯데택배', 'CJ', '대한통운' …) 같은 택배사로 본다.
 * 조회 URL은 각 사 공개 조회 페이지 기준 — 출시 전 실제 송장번호로 한 번씩 확인 필요.
 */

export type CourierCode = "cj" | "lotte" | "hanjin" | "epost" | "logen" | "kdexp";

interface CourierInfo {
  code: CourierCode;
  name: string;
  /** 정규화된 표기에 이 중 하나가 들어 있으면 해당 택배사 */
  aliases: string[];
  url: (invoiceNo: string) => string;
}

const COURIERS: CourierInfo[] = [
  {
    code: "cj",
    name: "CJ대한통운",
    aliases: ["cj", "대한통운", "씨제이"],
    url: (n) => `https://trace.cjlogistics.com/next/tracking.html?wblNo=${n}`,
  },
  {
    code: "lotte",
    name: "롯데택배",
    aliases: ["롯데", "lotte", "현대택배"],
    url: (n) => `https://www.lotteglogis.com/home/reservation/tracking/linkView?InvNo=${n}`,
  },
  {
    code: "hanjin",
    name: "한진택배",
    aliases: ["한진", "hanjin"],
    url: (n) =>
      `https://www.hanjin.com/kor/CMS/DeliveryMgr/WaybillResult.do?mCode=MN038&schLang=KR&wblnumText2=${n}`,
  },
  {
    code: "epost",
    name: "우체국택배",
    aliases: ["우체국", "epost", "우편"],
    url: (n) => `https://service.epost.go.kr/trace.RetrieveDomRigiTraceList.comm?sid1=${n}`,
  },
  {
    code: "logen",
    name: "로젠택배",
    aliases: ["로젠", "logen"],
    url: (n) => `https://www.ilogen.com/web/personal/trace/${n}`,
  },
  {
    code: "kdexp",
    name: "경동택배",
    aliases: ["경동", "kdexp"],
    url: (n) => `https://kdexp.com/service/delivery/etc/delivery.do?barcode=${n}`,
  },
];

function normalizeCourierName(name: string): string {
  return name.replace(/[\s().\-·]/g, "").toLowerCase();
}

/** 표기 → 택배사 정보. 모르면 null */
export function resolveCourier(name: string): { code: CourierCode; name: string } | null {
  const n = normalizeCourierName(name);
  if (!n) return null;
  const hit = COURIERS.find((c) => c.aliases.some((a) => n.includes(a)));
  return hit ? { code: hit.code, name: hit.name } : null;
}

/**
 * 송장 칸 → 번호 목록. 9자리 이상 숫자 덩어리가 2개 이상이면 각각(하이픈 제거),
 * 아니면 칸 원문 하나(앞뒤 공백 제거). 빈 칸이면 [].
 */
export function splitInvoiceNumbers(invoiceNo: string): string[] {
  const text = invoiceNo.trim();
  if (!text) return [];
  const runs = text.replace(/[-‐‑–—]/g, "").match(/\d{9,}/g);
  return runs && runs.length >= 2 ? runs : [text];
}

export interface TrackingLink {
  invoiceNo: string;
  /** 모르는 택배사면 null */
  url: string | null;
}

/** 번호마다 조회 링크 (한 칸에 번호가 여러 개면 각각) */
export function getTrackingLinks(courierName: string, invoiceNo: string): TrackingLink[] {
  return splitInvoiceNumbers(invoiceNo).map((n) => ({ invoiceNo: n, url: getTrackingUrl(courierName, n) }));
}

/** 택배사 + 송장번호 → 조회 링크. 모르는 택배사이거나 송장번호가 비면 null */
export function getTrackingUrl(courierName: string, invoiceNo: string): string | null {
  const resolved = resolveCourier(courierName);
  if (!resolved) return null;
  // 한 칸에 번호가 여러 개면 첫 번호로 조회
  const runs = invoiceNo.replace(/[-‐‑–—]/g, "").match(/\d{9,}/g);
  const digits = runs && runs.length >= 2 ? runs[0] : invoiceNo.replace(/[\s\-‐‑–—]/g, "");
  if (!digits) return null;
  const info = COURIERS.find((c) => c.code === resolved.code)!;
  return info.url(encodeURIComponent(digits));
}
