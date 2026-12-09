import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { NextRequest } from "next/server";

// 가짜 PIN·세션 값 (실제 값 아님). Supabase 환경 변수는 비워 셀러 로그인은 항상 없음으로.
const FAKE_SESSION = "test-session-secret";

let middleware: (req: NextRequest) => Promise<Response>;

before(async () => {
  process.env.ADMIN_PIN = "0000";
  process.env.SESSION_SECRET = FAKE_SESSION;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  ({ middleware } = await import("../middleware"));
});

function req(path: string, cookie?: string) {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

describe("운영진 송장 미리보기 — middleware 보호 (기존 방식 그대로)", () => {
  it("API: 로그인 없이 401", async () => {
    const res = await middleware(req("/api/admin/shipments?shopId=x"));
    assert.equal(res.status, 401);
  });

  it("API: 틀린 세션 쿠키도 401", async () => {
    const res = await middleware(req("/api/admin/shipments?shopId=x", "admin_session=wrong"));
    assert.equal(res.status, 401);
  });

  it("API: 셀러 쿼리로 우회 불가 (셀러 API 경로가 아님)", async () => {
    const res = await middleware(req("/api/admin/shipments?seller=1"));
    assert.equal(res.status, 401);
  });

  it("API: 올바른 세션이면 통과", async () => {
    const res = await middleware(req("/api/admin/shipments?shopId=x", `admin_session=${FAKE_SESSION}`));
    assert.notEqual(res.status, 401);
  });

  it("페이지: 로그인 없이 /login 으로 이동", async () => {
    const res = await middleware(req("/admin/shipments"));
    assert.equal(res.status, 307);
    assert.ok(res.headers.get("location")?.includes("/login"));
  });

  it("셀러 송장 API: 셀러 로그인 없이 401", async () => {
    const res = await middleware(req("/api/seller/shipments"));
    assert.equal(res.status, 401);
  });
});

describe("운영진 클레임 현황·송장 누락 — middleware 보호 (기존 admin_session 그대로)", () => {
  for (const api of ["/api/admin/claims", "/api/admin/missing-invoices"]) {
    it(`${api}: 로그인 없이 401`, async () => {
      assert.equal((await middleware(req(api))).status, 401);
    });

    it(`${api}: 틀린 세션 쿠키도 401`, async () => {
      assert.equal((await middleware(req(api, "admin_session=wrong"))).status, 401);
    });

    it(`${api}: 셀러 쿠키 흉내로 우회 불가`, async () => {
      assert.equal((await middleware(req(api, "sb-access-token=x; seller=1"))).status, 401);
    });

    it(`${api}: 올바른 세션이면 통과`, async () => {
      assert.notEqual((await middleware(req(api, `admin_session=${FAKE_SESSION}`))).status, 401);
    });
  }

  for (const page of ["/admin/claims", "/admin/missing-invoices"]) {
    it(`페이지 ${page}: 로그인 없이 /login 으로 이동`, async () => {
      const res = await middleware(req(page));
      assert.equal(res.status, 307);
      assert.ok(res.headers.get("location")?.includes("/login"));
    });
  }
});
