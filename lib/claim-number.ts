/** 클레임 접수번호 'CL-MMDD-NNN' (예: CL-1207-001) */

const MAX_SEQ = 999;

/** Date → 한국 시간 기준 { month, day } */
function kstMonthDay(date: Date): { month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { month: get("month"), day: get("day") };
}

function parseIsoDate(value: string): { month: number; day: number } {
  const m = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) throw new RangeError(`날짜 형식이 아닙니다 (YYYY-MM-DD): ${value}`);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    throw new RangeError(`날짜 범위가 잘못되었습니다: ${value}`);
  }
  return { month, day };
}

/**
 * @param date 접수일. 'YYYY-MM-DD' 문자열은 그대로, Date는 한국 시간(Asia/Seoul)으로 날짜를 정한다.
 * @param seq  그날의 순번 (1~999). 순번 발급(중복 방지)은 DB 쪽 책임.
 */
export function formatClaimNumber(date: Date | string, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1 || seq > MAX_SEQ) {
    throw new RangeError(`순번은 1~${MAX_SEQ} 사이 정수여야 합니다: ${seq}`);
  }
  let md: { month: number; day: number };
  if (typeof date === "string") {
    md = parseIsoDate(date);
  } else {
    if (Number.isNaN(date.getTime())) throw new RangeError("유효하지 않은 Date입니다.");
    md = kstMonthDay(date);
  }
  const mm = String(md.month).padStart(2, "0");
  const dd = String(md.day).padStart(2, "0");
  return `CL-${mm}${dd}-${String(seq).padStart(3, "0")}`;
}
