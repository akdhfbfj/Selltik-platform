import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  a1Range,
  buildValuesUrl,
  createSheetsReader,
  describeHttpError,
  getSheetsConfig,
  JONGHAP_RANGE,
  normalizePrivateKey,
  redactSecrets,
  SheetsReadError,
  TtlCache,
} from "../lib/google-sheets";

// 네트워크 없음. 키는 형식만 흉내 낸 가짜 값.
const FAKE_KEY = "-----BEGIN PRIVATE KEY-----\nFAKEFAKEFAKE\n-----END PRIVATE KEY-----\n";
const FAKE_KEY_ENV = FAKE_KEY.replace(/\n/g, "\\n");

describe("설정", () => {
  it("normalizePrivateKey: \\n 글자·따옴표 처리", () => {
    assert.equal(normalizePrivateKey(FAKE_KEY_ENV), FAKE_KEY);
    assert.equal(normalizePrivateKey(`"${FAKE_KEY_ENV}"`), FAKE_KEY);
    // 이미 실제 줄바꿈인 키: 앞뒤 공백만 정리 (끝 줄바꿈 유무는 PEM 해석에 영향 없음)
    assert.equal(normalizePrivateKey(FAKE_KEY), FAKE_KEY.trim());
  });

  it("getSheetsConfig: 값이 있으면 정리해서 돌려줌", () => {
    const c = getSheetsConfig({
      GOOGLE_SERVICE_ACCOUNT_EMAIL: " reader@example.iam.gserviceaccount.com ",
      GOOGLE_PRIVATE_KEY: FAKE_KEY_ENV,
      ORDER_SHEET_ID: "SHEET123",
    });
    assert.equal(c.clientEmail, "reader@example.iam.gserviceaccount.com");
    assert.equal(c.privateKey, FAKE_KEY);
    assert.equal(c.orderSheetId, "SHEET123");
  });

  it("getSheetsConfig: 빠진 변수 이름만 알려 주고 값은 넣지 않음", () => {
    assert.throws(
      () => getSheetsConfig({ GOOGLE_PRIVATE_KEY: FAKE_KEY_ENV }),
      (e: unknown) =>
        e instanceof SheetsReadError &&
        e.code === "config" &&
        e.message.includes("GOOGLE_SERVICE_ACCOUNT_EMAIL") &&
        e.message.includes("ORDER_SHEET_ID") &&
        !e.message.includes("FAKEFAKE")
    );
  });

  it("getSheetsConfig: 빈 문자열·공백도 빠진 것으로 본다", () => {
    assert.throws(
      () => getSheetsConfig({ GOOGLE_SERVICE_ACCOUNT_EMAIL: "  ", GOOGLE_PRIVATE_KEY: "", ORDER_SHEET_ID: "x" }),
      (e: unknown) => e instanceof SheetsReadError && e.code === "config"
    );
  });

  it("getSheetsConfig: 키 형식이 아니면 config 오류 (값 노출 없음)", () => {
    assert.throws(
      () => getSheetsConfig({
        GOOGLE_SERVICE_ACCOUNT_EMAIL: "a@b", GOOGLE_PRIVATE_KEY: "SECRETVALUE", ORDER_SHEET_ID: "x",
      }),
      (e: unknown) => e instanceof SheetsReadError && e.code === "config" && !e.message.includes("SECRETVALUE")
    );
  });
});

describe("범위·URL", () => {
  it("탭 이름을 작은따옴표로 감싼다", () => {
    assert.equal(JONGHAP_RANGE, "'종합'!A:U");
    assert.equal(a1Range("셀러's 탭", "A", "C"), "'셀러''s 탭'!A:C");
  });

  it("values.get URL (읽기 전용, 인코딩)", () => {
    const url = buildValuesUrl("SHEET123", "'종합'!A:U");
    assert.ok(url.startsWith("https://sheets.googleapis.com/v4/spreadsheets/SHEET123/values/"));
    assert.ok(url.includes(encodeURIComponent("'종합'!A:U")));
    assert.ok(url.includes("valueRenderOption=FORMATTED_VALUE"));
    assert.ok(!url.includes(":batchUpdate") && !url.includes(":append"));
  });
});

describe("오류", () => {
  it("상태 코드별 원인 안내", () => {
    assert.equal(describeHttpError(403).code, "forbidden");
    assert.ok(describeHttpError(403).message.includes("공유"));
    assert.equal(describeHttpError(404).code, "not_found");
    assert.equal(describeHttpError(400).code, "bad_range");
    assert.equal(describeHttpError(401).code, "auth");
    assert.equal(describeHttpError(429).code, "quota");
    assert.equal(describeHttpError(500).code, "unknown");
  });

  it("오류 문구에서 키·토큰 가림", () => {
    const msg = redactSecrets(`bad ${FAKE_KEY} and ya29.abc-DEF_123 end`);
    assert.ok(!msg.includes("FAKEFAKE"));
    assert.ok(!msg.includes("ya29.abc"));
    const e = describeHttpError(400, `oops ${FAKE_KEY}`);
    assert.ok(e.message.includes("[REDACTED KEY]"));
    assert.ok(!e.message.includes("FAKEFAKE"));
  });

  it("끝 표시 없이 잘린 키도 가림", () => {
    assert.ok(!redactSecrets("x -----BEGIN PRIVATE KEY-----\nFAKEFAKE").includes("FAKEFAKE"));
  });
});

describe("TtlCache", () => {
  it("만료 전에는 값, 만료 후에는 undefined", () => {
    const c = new TtlCache<number>();
    c.set("k", 1, 1000, 0);
    assert.equal(c.get("k", 999), 1);
    assert.equal(c.get("k", 1000), undefined);
  });
});

describe("createSheetsReader (가짜 토큰·fetch)", () => {
  function setup(responses: Array<{ status: number; body: unknown }>) {
    let clock = 0;
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer TEST_TOKEN");
      assert.ok(!init?.method || init.method === "GET");
      const r = responses.shift() ?? { status: 200, body: { values: [] } };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as typeof fetch;
    const reader = createSheetsReader({
      getAccessToken: async () => "TEST_TOKEN",
      fetchImpl,
      now: () => clock,
      defaultSpreadsheetId: () => "SHEET123",
    });
    return { reader, calls, tick: (ms: number) => { clock += ms; } };
  }

  it("값을 문자열 2차원 배열로, 빈 값은 ''", async () => {
    const { reader } = setup([{ status: 200, body: { values: [["a", 1, null], ["b"]] } }]);
    assert.deepEqual(await reader.readRange("'종합'!A:U"), [["a", "1", ""], ["b"]]);
  });

  it("values가 없으면 빈 배열", async () => {
    const { reader } = setup([{ status: 200, body: {} }]);
    assert.deepEqual(await reader.readRange("'종합'!A:U"), []);
  });

  it("캐시: TTL 안에는 다시 부르지 않고, 지나면 다시 부름. fresh는 캐시 무시", async () => {
    const { reader, calls, tick } = setup([]);
    await reader.readRange("R", { ttlMs: 1000 });
    await reader.readRange("R", { ttlMs: 1000 });
    assert.equal(calls.length, 1);
    tick(1000);
    await reader.readRange("R", { ttlMs: 1000 });
    assert.equal(calls.length, 2);
    await reader.readRange("R", { fresh: true });
    assert.equal(calls.length, 3);
  });

  it("동시에 같은 범위를 부르면 한 번만 요청", async () => {
    const { reader, calls } = setup([]);
    await Promise.all([reader.readRange("R"), reader.readRange("R"), reader.readRange("R")]);
    assert.equal(calls.length, 1);
  });

  it("HTTP 오류 → SheetsReadError, 실패는 캐시하지 않음", async () => {
    const { reader, calls } = setup([
      { status: 403, body: { error: { status: "PERMISSION_DENIED", message: "caller does not have permission" } } },
    ]);
    await assert.rejects(reader.readRange("R"), (e: unknown) =>
      e instanceof SheetsReadError && e.code === "forbidden" && e.message.includes("PERMISSION_DENIED")
    );
    await reader.readRange("R");
    assert.equal(calls.length, 2);
  });

  it("탭 목록: 제목·숨김·순서만 (fields 제한)", async () => {
    let calledUrl = "";
    const reader = createSheetsReader({
      getAccessToken: async () => "TEST_TOKEN",
      fetchImpl: (async (url: string | URL | Request) => {
        calledUrl = String(url);
        return new Response(JSON.stringify({
          sheets: [
            { properties: { title: "종합", index: 0 } },
            { properties: { title: "코르의 사본", hidden: true, index: 1 } },
          ],
        }), { status: 200 });
      }) as typeof fetch,
      defaultSpreadsheetId: () => "SHEET123",
    });
    assert.deepEqual(await reader.listTabs(), [
      { title: "종합", hidden: false, index: 0 },
      { title: "코르의 사본", hidden: true, index: 1 },
    ]);
    assert.ok(calledUrl.includes("fields="));
    assert.ok(!calledUrl.includes("includeGridData"));
  });

  it("일괄 읽기(batchGet): 한 번 요청, 범위 순서대로, 캐시", async () => {
    const { reader, calls } = setup([
      { status: 200, body: { valueRanges: [{ values: [["a"]] }, {}, { values: [["c", 3]] }] } },
    ]);
    const ranges = ["'퍼스트'!A:U", "'코르'!A:U", "'KLJ'!A:U"];
    assert.deepEqual(await reader.readRanges(ranges), [[["a"]], [], [["c", "3"]]]);
    await reader.readRanges(ranges);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes("values:batchGet"));
    assert.equal(new URL(calls[0]).searchParams.getAll("ranges").length, 3);
    assert.deepEqual(await reader.readRanges([]), []);
  });

  it("연결 실패 → network 오류", async () => {
    const reader = createSheetsReader({
      getAccessToken: async () => "TEST_TOKEN",
      fetchImpl: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch,
      defaultSpreadsheetId: () => "SHEET123",
    });
    await assert.rejects(reader.readRange("R"), (e: unknown) => e instanceof SheetsReadError && e.code === "network");
  });
});
