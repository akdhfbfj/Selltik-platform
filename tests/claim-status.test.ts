import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyClaim, lastClaimStep } from "../lib/claim-status";

// 기타(S) 칸 값은 실제 시트의 형태를 본뜬 것 (고객 정보 없음)
const c = (etc: string, orderFlag = "발주 요청", deposit: number | null = null) =>
  classifyClaim({ etc, orderFlag, deposit }).label;

describe("lastClaimStep", () => {
  it("'->'로 이어진 값은 마지막 단계, 공백 제거", () => {
    assert.equal(lastClaimStep("교환->교환취소->다시 교환요청(11/11)"), "다시교환요청(11/11)");
    assert.equal(lastClaimStep("교환"), "교환");
    assert.equal(lastClaimStep(""), "");
  });
});

describe("classifyClaim: 반품 단계", () => {
  it("발주 요청 → 업체 회신 대기", () => {
    assert.equal(c("변심반품"), "반품 · 업체 회신 대기");
    assert.equal(c("불량반품"), "반품 · 업체 회신 대기");
    assert.equal(c("반품"), "반품 · 업체 회신 대기");
  });

  it("발주 완료 (환불 표시 없음) → 발주 완료", () => {
    assert.equal(c("변심반품", "발주 완료"), "반품 · 발주 완료");
    assert.equal(c("변심반품", "발주완료"), "반품 · 발주 완료");
  });

  it("'환불완료'·'반품 완료' 글자 또는 입금 음수 → 환불 완료", () => {
    assert.equal(c("변심반품(11/30 환불완료)", "발주 완료"), "반품 · 환불 완료");
    assert.equal(c("변심반품(12/7 반품 완료)", "발주 완료"), "반품 · 환불 완료");
    assert.equal(c("불량반품", "발주 완료", -15000), "반품 · 환불 완료");
    assert.equal(c("불량반품", "발주 요청", -15000), "반품 · 환불 완료");
  });

  it("마지막 단계 기준: 교환 → 반품으로 바뀐 건은 반품", () => {
    assert.equal(c("교환->변심반품"), "반품 · 업체 회신 대기");
    assert.equal(c("교환->불량반품(11/30 환불완료)", "발주 완료"), "반품 · 환불 완료");
  });

  it("반품과 교환이 섞이면 반품 우선", () => {
    assert.equal(c("불량반품->일부 반품, 일부 교환"), "반품 · 업체 회신 대기");
  });

  it("앞 단계의 환불완료는 마지막 단계가 교환이면 쓰지 않음", () => {
    assert.equal(c("반품(환불완료)->다시 교환"), "교환 접수");
  });
});

describe("classifyClaim: 접수형", () => {
  it("교환 → 교환 접수 (오배송 교환, 교환 or AS 포함)", () => {
    assert.equal(c("교환"), "교환 접수");
    assert.equal(c("오배송 교환"), "교환 접수");
    assert.equal(c("교환 or AS"), "교환 접수");
    assert.equal(c("변심 교환"), "교환 접수");
    assert.equal(c("교환->교환취소->다시 교환요청(11/11)"), "교환 접수");
  });

  it("교환취소로 끝나면 교환 취소", () => {
    assert.equal(c("교환->교환취소"), "교환 취소");
  });

  it("배송누락 → 재발송 접수, 오배송만 → 교환 접수, AS만 → AS 접수", () => {
    assert.equal(c("배송누락"), "재발송 접수");
    assert.equal(c("오배송"), "교환 접수");
    assert.equal(c("AS"), "AS 접수");
  });

  it("비었거나 알 수 없으면 클레임 처리 중", () => {
    assert.equal(c(""), "클레임 처리 중");
    assert.equal(c("확인중"), "클레임 처리 중");
  });

  it("반품만 단계가 있다", () => {
    assert.equal(classifyClaim({ etc: "교환", orderFlag: "발주 완료", deposit: -1 }).stage, null);
    assert.equal(classifyClaim({ etc: "반품", orderFlag: "발주 완료", deposit: null }).stage, "발주 완료");
  });
});
