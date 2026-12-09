import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatClaimNumber } from "../lib/claim-number";

describe("formatClaimNumber", () => {
  it("YYYY-MM-DD 문자열 + 순번", () => {
    assert.equal(formatClaimNumber("2026-12-07", 1), "CL-1207-001");
    assert.equal(formatClaimNumber("2026-01-05", 42), "CL-0105-042");
    assert.equal(formatClaimNumber("2026-3-9", 999), "CL-0309-999");
  });

  it("Date는 한국 시간 기준 날짜", () => {
    // UTC 12/7 15:30 = KST 12/8 00:30
    assert.equal(formatClaimNumber(new Date("2026-12-07T15:30:00Z"), 3), "CL-1208-003");
    // UTC 12/7 14:59 = KST 12/7 23:59
    assert.equal(formatClaimNumber(new Date("2026-12-07T14:59:00Z"), 3), "CL-1207-003");
  });

  it("순번 범위 밖·정수 아님은 오류", () => {
    assert.throws(() => formatClaimNumber("2026-12-07", 0), RangeError);
    assert.throws(() => formatClaimNumber("2026-12-07", 1000), RangeError);
    assert.throws(() => formatClaimNumber("2026-12-07", 1.5), RangeError);
  });

  it("잘못된 날짜는 오류", () => {
    assert.throws(() => formatClaimNumber("12/07", 1), RangeError);
    assert.throws(() => formatClaimNumber("2026-13-01", 1), RangeError);
    assert.throws(() => formatClaimNumber(new Date("invalid"), 1), RangeError);
  });
});
