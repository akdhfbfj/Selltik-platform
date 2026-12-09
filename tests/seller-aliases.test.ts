import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  findAliasConflicts,
  getSheetNamesForShop,
  SELLER_SHEET_ALIASES,
} from "../lib/seller-aliases";

describe("getSheetNamesForShop (키 = DB shops.name)", () => {
  it("표에 있는 셀러는 등록된 표기 목록", () => {
    assert.deepEqual(getSheetNamesForShop("유승은"), ["유승은"]);
    assert.deepEqual(getSheetNamesForShop("이소영"), ["이소영"]);
    assert.deepEqual(getSheetNamesForShop("조유란"), ["조유란"]);
    assert.deepEqual(getSheetNamesForShop("주주네"), ["주주네", "주주픽"]);
    assert.deepEqual(getSheetNamesForShop("일품몰"), ["일품몰", "이슬기"]);
    assert.deepEqual(getSheetNamesForShop("띵동이네"), ["띵동이네"]);
  });

  it("잘샀네몰과 잘샀네몰(민경)은 별도 셀러", () => {
    assert.deepEqual(getSheetNamesForShop("잘샀네몰"), ["잘샀네몰"]);
    assert.deepEqual(getSheetNamesForShop("잘샀네몰(민경)"), ["잘샀네몰(민경)"]);
  });

  it("셀러명 공백 차이는 무시", () => {
    assert.deepEqual(getSheetNamesForShop(" 유 승은 "), ["유승은"]);
  });

  it("표에 없는 셀러는 shops.name 그대로", () => {
    assert.deepEqual(getSheetNamesForShop("블루베리몰"), ["블루베리몰"]);
  });

  it("표에 없는 셀러 이름이 남의 표기와 같으면 빈 목록", () => {
    assert.deepEqual(getSheetNamesForShop("주주픽"), []);
    assert.deepEqual(getSheetNamesForShop("이슬기"), []);
  });

  it("빈 이름은 빈 목록", () => {
    assert.deepEqual(getSheetNamesForShop(""), []);
    assert.deepEqual(getSheetNamesForShop("   "), []);
  });

  it("돌려준 배열을 고쳐도 원본 표는 그대로", () => {
    const names = getSheetNamesForShop("주주네");
    names.push("다른셀러");
    assert.deepEqual(getSheetNamesForShop("주주네"), ["주주네", "주주픽"]);
  });
});

describe("표 검사", () => {
  it("한 표기가 두 셀러에 등록되지 않았다", () => {
    assert.deepEqual(findAliasConflicts(), []);
  });

  it("겹침이 있으면 찾아낸다", () => {
    const conflicts = findAliasConflicts({ A몰: ["홍길동"], B몰: ["홍 길동"] });
    assert.equal(conflicts.length, 1);
    assert.deepEqual(conflicts[0].shops.sort(), ["A몰", "B몰"]);
  });

  it("15개 셀러가 등록돼 있다", () => {
    assert.equal(Object.keys(SELLER_SHEET_ALIASES).length, 15);
  });
});
