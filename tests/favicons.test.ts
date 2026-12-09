import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

// npm test는 프로젝트 루트에서 실행된다
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("운영진·셀러 파비콘 (app/<구역>/icon.svg)", () => {
  const cases = [
    { path: "app/admin/icon.svg", color: "#2563eb", name: "운영진 파랑" },
    { path: "app/seller/icon.svg", color: "#059669", name: "셀러 초록" },
  ];

  for (const c of cases) {
    it(`${c.path}: ${c.name} 둥근 사각형 + 흰 'S' (32x32, 굵게)`, () => {
      const svg = read(c.path);
      assert.match(svg, /^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      assert.match(svg, /viewBox="0 0 32 32"/);
      assert.match(svg, new RegExp(`<rect [^>]*rx="\\d+"[^>]*fill="${c.color}"`));
      // 글꼴에 기대지 않도록 'S'는 흰 굵은 선(path)
      const stroke = svg.match(/<path [^>]*stroke="#fff"[^>]*stroke-width="([\d.]+)"/);
      assert.ok(stroke, "흰 S 선 없음");
      assert.ok(Number(stroke[1]) >= 3, "32x32에서 보이게 선 굵기 3 이상");
      assert.ok(svg.trim().endsWith("</svg>"));
    });
  }

  it("두 아이콘은 색만 다름", () => {
    const strip = (s: string) => s.replace(/#2563eb|#059669/g, "COLOR");
    assert.equal(strip(read("app/admin/icon.svg")), strip(read("app/seller/icon.svg")));
  });
});
