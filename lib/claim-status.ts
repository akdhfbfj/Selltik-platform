/**
 * 클레임 상태 판정 (순수 함수).
 *
 * 근거: '종합' 클레임 행의 기타(S) 칸 (2026-12 실제 값 확인)
 *   '교환', '변심반품', '배송누락', '불량반품(11/30 환불완료)', '교환->교환취소', '교환->변심반품(12/4 환불완료)' …
 * - '->'로 이어진 값은 마지막 단계로 판단한다.
 * - 한 단계에 반품과 교환이 섞이면 반품 우선 (환불 진행을 보여 줘야 하므로).
 * - 반품만 단계 표시: 업체 회신 대기(발주 칸 '발주 요청') → 발주 완료(발주 칸 '발주 완료') → 환불 완료
 *   (기타에 '환불완료'·'반품완료' 글자, 또는 입금 칸이 음수).
 * - 교환·재발송·AS는 송장을 다시 받지 않으므로 단계 없이 접수로만 표시.
 * 셀러 화면에는 label만 나가고 기타 칸 원문은 나가지 않는다.
 */

export type ClaimKind = "반품" | "교환" | "재발송" | "교환 취소" | "AS" | "불명";
export type ReturnStage = "업체 회신 대기" | "발주 완료" | "환불 완료";

export interface ClaimStatus {
  kind: ClaimKind;
  /** 반품일 때만 */
  stage: ReturnStage | null;
  /** 화면 표시 문구 */
  label: string;
}

export interface ClaimInput {
  /** 기타(S) */
  etc: string;
  /** 발주(R): '발주 요청' / '발주 완료' */
  orderFlag: string;
  /** 입금(P) 숫자 (음수 = 환불) */
  deposit: number | null;
}

export const RETURN_STAGES: readonly ReturnStage[] = ["업체 회신 대기", "발주 완료", "환불 완료"];

/** 화면 필터·집계용 상태 문구 순서 */
export const CLAIM_LABELS: readonly string[] = [
  "반품 · 업체 회신 대기",
  "반품 · 발주 완료",
  "반품 · 환불 완료",
  "교환 접수",
  "재발송 접수",
  "AS 접수",
  "교환 취소",
  "클레임 처리 중",
];

const compact = (s: string) => s.replace(/\s+/g, "");

/** '교환->교환취소->다시 교환요청(11/11)' → '다시교환요청(11/11)' */
export function lastClaimStep(etc: string): string {
  const steps = etc.split(/->|→|=>/).map(compact).filter(Boolean);
  return steps[steps.length - 1] ?? "";
}

export function classifyClaim(input: ClaimInput): ClaimStatus {
  const last = lastClaimStep(input.etc);

  if (/반품|환불/.test(last)) {
    const refunded = /환불완료|반품완료/.test(last) || (input.deposit !== null && input.deposit < 0);
    const ordered = compact(input.orderFlag) === "발주완료";
    const stage: ReturnStage = refunded ? "환불 완료" : ordered ? "발주 완료" : "업체 회신 대기";
    return { kind: "반품", stage, label: `반품 · ${stage}` };
  }
  if (/교환취소/.test(last)) return { kind: "교환 취소", stage: null, label: "교환 취소" };
  if (/교환/.test(last)) return { kind: "교환", stage: null, label: "교환 접수" };
  if (/누락/.test(last)) return { kind: "재발송", stage: null, label: "재발송 접수" };
  if (/오배송|오발송/.test(last)) return { kind: "교환", stage: null, label: "교환 접수" };
  if (/as|a\/s/i.test(last)) return { kind: "AS", stage: null, label: "AS 접수" };
  return { kind: "불명", stage: null, label: "클레임 처리 중" };
}
