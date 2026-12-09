/**
 * Google Sheets 읽기 전용 (서버 전용).
 * 서비스 계정(JWT) → 액세스 토큰 → Sheets API values.get.
 * 권한 범위는 spreadsheets.readonly 하나만 쓴다. 시트에 쓰는 함수는 두지 않는다.
 *
 * 환경 변수 (NEXT_PUBLIC_ 금지):
 *   GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, ORDER_SHEET_ID
 */

import { JWT } from "google-auth-library";

if (typeof window !== "undefined") {
  throw new Error("lib/google-sheets.ts는 서버에서만 사용할 수 있습니다.");
}

export const SHEETS_READONLY_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
export const JONGHAP_TAB = "종합";
/** '종합' 탭 열 A~U */
export const JONGHAP_RANGE = a1Range(JONGHAP_TAB, "A", "U");
export const DEFAULT_CACHE_TTL_MS = 3 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20_000;

export type SheetsErrorCode =
  | "config"
  | "auth"
  | "forbidden"
  | "not_found"
  | "bad_range"
  | "quota"
  | "network"
  | "unknown";

export class SheetsReadError extends Error {
  constructor(
    public readonly code: SheetsErrorCode,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = "SheetsReadError";
  }
}

// ── 설정 ───────────────────────────────────────────────────

export interface SheetsConfig {
  clientEmail: string;
  privateKey: string;
  orderSheetId: string;
}

/** .env에 \n 글자로 저장된 키를 실제 줄바꿈으로. 감싼 따옴표도 제거 */
export function normalizePrivateKey(raw: string): string {
  let s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s.replace(/\\n/g, "\n");
}

/** 필요한 환경 변수 확인. 오류 메시지에는 변수 이름만 넣는다 (값은 절대 넣지 않음) */
export function getSheetsConfig(env: Record<string, string | undefined> = process.env): SheetsConfig {
  const missing = ["GOOGLE_SERVICE_ACCOUNT_EMAIL", "GOOGLE_PRIVATE_KEY", "ORDER_SHEET_ID"].filter(
    (name) => !env[name]?.trim()
  );
  if (missing.length) {
    throw new SheetsReadError("config", `환경 변수가 없습니다: ${missing.join(", ")} (.env 확인 후 서버 재시작)`);
  }
  const privateKey = normalizePrivateKey(env.GOOGLE_PRIVATE_KEY!);
  if (!privateKey.includes("BEGIN PRIVATE KEY")) {
    throw new SheetsReadError(
      "config",
      "GOOGLE_PRIVATE_KEY 형식이 올바르지 않습니다 (서비스 계정 JSON의 private_key 값, 줄바꿈은 \\n)."
    );
  }
  return {
    clientEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL!.trim(),
    privateKey,
    orderSheetId: env.ORDER_SHEET_ID!.trim(),
  };
}

// ── 범위·URL ───────────────────────────────────────────────

/** 탭 이름을 A1 표기로: '탭'!A:U (작은따옴표는 두 번) */
export function a1Range(tab: string, fromCol: string, toCol: string): string {
  return `'${tab.replace(/'/g, "''")}'!${fromCol}:${toCol}`;
}

export function buildValuesUrl(spreadsheetId: string, range: string): string {
  const params = new URLSearchParams({
    majorDimension: "ROWS",
    valueRenderOption: "FORMATTED_VALUE",
  });
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?${params}`;
}

// ── 오류 ───────────────────────────────────────────────────

/** 오류 문구에 키가 섞여 들어가지 않도록 */
export function redactSecrets(message: string): string {
  return message
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[REDACTED KEY]")
    .replace(/ya29\.[\w.-]+/g, "[REDACTED TOKEN]");
}

export function describeHttpError(status: number, apiMessage = ""): SheetsReadError {
  const detail = apiMessage ? ` (${redactSecrets(apiMessage).slice(0, 200)})` : "";
  switch (status) {
    case 400:
      return new SheetsReadError("bad_range", `범위를 읽을 수 없습니다. 탭 이름·범위를 확인하세요${detail}`, status);
    case 401:
      return new SheetsReadError("auth", `인증이 거부되었습니다. 서비스 계정 키를 확인하세요${detail}`, status);
    case 403:
      return new SheetsReadError(
        "forbidden",
        `시트 접근 권한이 없습니다. 시트를 서비스 계정 이메일에 '보기'로 공유했는지, Sheets API가 켜져 있는지 확인하세요${detail}`,
        status
      );
    case 404:
      return new SheetsReadError("not_found", `시트를 찾을 수 없습니다. ORDER_SHEET_ID를 확인하세요${detail}`, status);
    case 429:
      return new SheetsReadError("quota", `Sheets API 요청 한도를 넘었습니다. 잠시 뒤 다시 시도하세요${detail}`, status);
    default:
      return new SheetsReadError("unknown", `Sheets API 오류 ${status}${detail}`, status);
  }
}

// ── 캐시 ───────────────────────────────────────────────────

export class TtlCache<V> {
  private store = new Map<string, { value: V; expiresAt: number }>();

  get(key: string, now: number): V | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  set(key: string, value: V, ttlMs: number, now: number): void {
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}

// ── 읽기 ───────────────────────────────────────────────────

export type SheetRows = string[][];

export interface ReadRangeOptions {
  spreadsheetId?: string;
  ttlMs?: number;
  /** true면 캐시를 무시하고 새로 읽는다 (결과는 다시 캐시) */
  fresh?: boolean;
}

export interface SheetsReaderDeps {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  defaultSpreadsheetId: () => string;
}

/** 토큰 발급·fetch·시계를 주입받는 읽기 함수 (테스트는 가짜 deps로) */
export function createSheetsReader(deps: SheetsReaderDeps) {
  const cache = new TtlCache<SheetRows>();
  const inflight = new Map<string, Promise<SheetRows>>();
  const now = deps.now ?? Date.now;
  const fetchImpl = deps.fetchImpl ?? fetch;

  /** GET 한 번 (읽기 전용). 오류는 SheetsReadError로 */
  async function getJson<T>(url: string): Promise<T> {
    const token = await deps.getAccessToken();
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new SheetsReadError("network", `Sheets API에 연결하지 못했습니다: ${redactSecrets(msg)}`);
    }
    if (!res.ok) {
      let apiMessage = "";
      try {
        const body = (await res.json()) as { error?: { message?: string; status?: string } };
        apiMessage = [body.error?.status, body.error?.message].filter(Boolean).join(": ");
      } catch {
        // 본문 없음
      }
      throw describeHttpError(res.status, apiMessage);
    }
    return (await res.json()) as T;
  }

  function toRows(values: unknown[][] | undefined): SheetRows {
    return (values ?? []).map((row) => row.map((c) => (c == null ? "" : String(c))));
  }

  /** 캐시 + 같은 요청 동시 호출 1회로 묶기 */
  function cached<V>(store: TtlCache<V>, pendingMap: Map<string, Promise<V>>, key: string,
    options: ReadRangeOptions, load: () => Promise<V>): Promise<V> {
    const ttl = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    if (!options.fresh) {
      const hit = store.get(key, now());
      if (hit) return Promise.resolve(hit);
      const pending = pendingMap.get(key);
      if (pending) return pending;
    }
    const p = load()
      .then((v) => {
        store.set(key, v, ttl, now());
        return v;
      })
      .finally(() => pendingMap.delete(key));
    pendingMap.set(key, p);
    return p;
  }

  async function readRange(range: string, options: ReadRangeOptions = {}): Promise<SheetRows> {
    const spreadsheetId = options.spreadsheetId ?? deps.defaultSpreadsheetId();
    return cached(cache, inflight, `${spreadsheetId}\u0000${range}`, options, async () =>
      toRows((await getJson<{ values?: unknown[][] }>(buildValuesUrl(spreadsheetId, range))).values)
    );
  }

  const batchCache = new TtlCache<SheetRows[]>();
  const batchInflight = new Map<string, Promise<SheetRows[]>>();

  /** 여러 범위를 요청 한 번으로 (values:batchGet, 읽기 전용). 결과는 ranges 순서 그대로 */
  async function readRanges(ranges: readonly string[], options: ReadRangeOptions = {}): Promise<SheetRows[]> {
    if (ranges.length === 0) return [];
    const spreadsheetId = options.spreadsheetId ?? deps.defaultSpreadsheetId();
    return cached(batchCache, batchInflight, `${spreadsheetId}\u0000${ranges.join("\u0001")}`, options, async () => {
      const body = await getJson<{ valueRanges?: { values?: unknown[][] }[] }>(
        buildBatchGetUrl(spreadsheetId, ranges)
      );
      const vr = body.valueRanges ?? [];
      return ranges.map((_, i) => toRows(vr[i]?.values));
    });
  }

  /** 탭 목록 (제목·숨김 여부·순서). 읽기 전용 spreadsheets.get, fields 제한 */
  async function listTabs(options: { spreadsheetId?: string } = {}): Promise<SheetTab[]> {
    const spreadsheetId = options.spreadsheetId ?? deps.defaultSpreadsheetId();
    const body = await getJson<{
      sheets?: { properties?: { title?: string; hidden?: boolean; index?: number } }[];
    }>(buildTabsUrl(spreadsheetId));
    return (body.sheets ?? []).map((s) => ({
      title: s.properties?.title ?? "",
      hidden: s.properties?.hidden === true,
      index: s.properties?.index ?? 0,
    }));
  }

  return {
    readRange,
    readRanges,
    listTabs,
    clearCache: () => {
      cache.clear();
      batchCache.clear();
    },
  };
}

export function buildBatchGetUrl(spreadsheetId: string, ranges: readonly string[]): string {
  const params = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "FORMATTED_VALUE" });
  for (const r of ranges) params.append("ranges", r);
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params}`;
}

export interface SheetTab {
  title: string;
  hidden: boolean;
  index: number;
}

export function buildTabsUrl(spreadsheetId: string): string {
  const params = new URLSearchParams({ fields: "sheets.properties(title,hidden,index)" });
  return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?${params}`;
}

// ── 기본 인스턴스 (환경 변수 + 서비스 계정) ─────────────────

let jwtClient: JWT | null = null;

async function serviceAccountToken(): Promise<string> {
  const config = getSheetsConfig();
  if (!jwtClient) {
    jwtClient = new JWT({
      email: config.clientEmail,
      key: config.privateKey,
      scopes: [SHEETS_READONLY_SCOPE],
    });
  }
  try {
    const { token } = await jwtClient.getAccessToken();
    if (!token) throw new Error("빈 토큰");
    return token;
  } catch (e) {
    jwtClient = null;
    const err = e as { message?: string; response?: { data?: { error?: string; error_description?: string } } };
    const reason =
      [err.response?.data?.error, err.response?.data?.error_description].filter(Boolean).join(": ") ||
      err.message ||
      String(e);
    throw new SheetsReadError(
      "auth",
      `서비스 계정 토큰 발급 실패. 이메일·키·PC 시계를 확인하세요 (${redactSecrets(reason).slice(0, 200)})`
    );
  }
}

const defaultReader = createSheetsReader({
  getAccessToken: serviceAccountToken,
  defaultSpreadsheetId: () => getSheetsConfig().orderSheetId,
});

/** 발주·송장 시트(기본 ORDER_SHEET_ID)의 범위를 읽는다. 기본 3분 캐시 */
export function readSheetRange(range: string, options?: ReadRangeOptions): Promise<SheetRows> {
  return defaultReader.readRange(range, options);
}

/** '종합' 탭 A~U 전체 (머리글 포함) */
export function readJonghapRows(options?: ReadRangeOptions): Promise<SheetRows> {
  return defaultReader.readRange(JONGHAP_RANGE, options);
}

/** 여러 범위를 요청 한 번으로 읽는다. 기본 3분 캐시 */
export function readSheetRanges(ranges: readonly string[], options?: ReadRangeOptions): Promise<SheetRows[]> {
  return defaultReader.readRanges(ranges, options);
}

/** 발주·송장 시트의 탭 목록 */
export function listSheetTabs(options?: { spreadsheetId?: string }): Promise<SheetTab[]> {
  return defaultReader.listTabs(options);
}

export function clearSheetsCache(): void {
  defaultReader.clearCache();
}
