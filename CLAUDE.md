# CLAUDE.md

셀틱 플랫폼(Selltik) — 신상품·발주 모듈이 붙은 **Next.js 15 (App Router) + React 19 + TypeScript + Tailwind + Supabase** 풀스택 프로젝트. Vercel 단일 배포.
자세한 페이지·API 맵, 인증 흐름, 진행 상황은 `PROJECT_GUIDE.md`를 참고한다 (이 파일은 작업 규칙 요약).

## 명령어

| 명령 | 용도 |
|------|------|
| `npm run dev` | 개발 서버 (`:3000`, 페이지 + API 한 프로세스) |
| `npm run build` | 프로덕션 빌드 검증 |
| `npm test` | 단위 테스트 (`tsx --test tests/*.test.ts`, Vitest 아님) |
| `npm run lint` | ESLint |

`.env` 수정·`npm install` 후에는 dev 서버 재시작 필요. SQL 마이그레이션 실행 후에는 재시작 불필요.

## 사용자 역할과 인증 (이중 구조)

- **셀틱(어드민)**: `/login` → `ADMIN_PIN` → `admin_session` 쿠키(`SESSION_SECRET`). `lib/auth.ts`의 `isAuthenticated()`. 보호 대상: `/`, `/inbox`, `/admin/*`, `/api/admin/*`, 대부분의 `/api/*`.
- **셀러**: `/seller/login` → Supabase Auth (`signInWithPassword`, SSR 쿠키). 보호 대상: `/seller/*`, `/api/seller/*`.
- **공개**: `/recommend`, `/login`, `/seller/login`, `POST /api/recommendations`, `POST /api/recommendations/[id]/images`, `POST /api/auth/login`.

규칙:
- UI만 막고 API를 열어두지 않는다 (이중 방어). 권한은 `middleware.ts`에서 확인.
- 새 셀러 API는 `/api/seller/` 아래에 둔다 (middleware가 자동 보호).
- 새 어드민 API는 `middleware.ts`의 `isAdminApi`에 포함되는지 확인.
- 공개 API가 필요하면 `isPublicApi`에 **명시적으로** 추가한다.

## 아키텍처 규칙

```
middleware.ts → app/api/**/route.ts (얇게: 입력 검증·JSON 응답) → lib/*.ts (비즈니스 로직) → createServerClient() (service_role) → Supabase
```

- Route Handler 안에 SQL·복잡한 로직을 길게 쓰지 않고 `lib/`로 내린다.
- 공통 타입은 `lib/types.ts`. 순수 함수(파싱·가격 계산 등)는 DB 의존 없이 `lib/`에 두고 `tests/`에 테스트를 추가한다.
- 프론트 API 호출 목표 패턴: 페이지에서 `fetch` 직접 호출 대신 `lib/api/client.ts`(`apiClient`) + `lib/api/<도메인>.ts`. 현재는 대부분 inline `fetch`이므로 **손대는 페이지부터 점진적으로** 옮긴다.
- **처음부터 다시 만들거나 한 번에 전면 리팩터하지 않는다.** 이미 완성된 기능은 다시 만들지 않고, 수정하는 파일 범위에서만 조금씩 개선한다.
- 파일 업로드: Supabase Storage `uploads` 버킷(Public). DB에는 URL/storage path만 저장. 삭제 시 Storage와 DB row를 함께 정리 (`lib/upload.ts`).

## 기능 추가 5단계

1. 스키마 → `supabase/migrations/NNN_설명.sql` **+ `supabase/schema.sql`에도 반영** (신규 설치용 전체 스키마 유지)
2. 타입 + 로직 → `lib/types.ts`, `lib/<도메인>.ts`
3. API Route → `app/api/.../route.ts` (lib 호출만) + `middleware.ts` 권한 분류 확인
4. UI → `app/.../page.tsx`, `components/`, 필요 시 `AdminNav` / `SellerNav` 링크
5. 테스트 → `tests/*.test.ts` + 브라우저 수동 확인

## DB 마이그레이션

- 마이그레이션 번호는 `supabase/migrations/`의 마지막 번호 다음으로 매긴다 (PROJECT_GUIDE의 목록표는 최신이 아닐 수 있으니 폴더를 직접 확인).
- 운영 DB에는 자동 적용되지 않는다. 사용자가 **Supabase SQL Editor에서 수동 실행**해야 하므로, 마이그레이션이 생기면 반드시 알리고 커밋 메시지/PR에도 명시한다.

## 환경 변수

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PIN`, `SESSION_SECRET`, (선택) `KAKAO_REST_API_KEY`.
- `NEXT_PUBLIC_*`는 브라우저에 노출된다. **service_role 키·PIN·SESSION_SECRET에는 절대 `NEXT_PUBLIC_`를 붙이지 않는다.**
- `.env`는 커밋하지 않는다. 배포 환경은 Vercel Environment Variables에 동일하게 등록.

## Git · 배포

- **사용자가 명시적으로 요청하기 전까지 commit/push 하지 않는다.**
- 원격: `https://github.com/akdhfbfj/Selltik-platform.git`, 브랜치 `main` → push 시 Vercel 자동 배포 (`https://selltik-platform.vercel.app`).
- 커밋 메시지는 한국어 한 줄 (기존 로그 스타일 참고: `git log --oneline`).

### 코드 수정 후 작업을 마칠 때 항상 안내할 것

1. **현재 git 상태** — `git status` 기준 변경 파일, 스테이징 여부, 커밋 필요 여부
2. **배포 명령어** — 사용자가 직접 실행할 수 있도록:
   ```bash
   git add .
   git commit -m "커밋 메시지"
   git push
   ```
3. **커밋 메시지 제안** — 변경 내용에 맞는 한국어 한 줄
4. **배포 확인** — push 후 Vercel 자동 배포, `https://selltik-platform.vercel.app`에서 확인할 페이지/기능
5. **Supabase SQL** — 마이그레이션/스키마 변경이 있으면 SQL Editor 실행 필요 여부와 대상 파일

변경이 없으면 "배포할 변경 없음, 최신 커밋: `해시` 메시지" 형태로 알린다.

배포 후 기본 확인 URL: `/login`(셀틱 PIN), `/`(업체 컨택), `/seller/login`(셀러), `/recommend`(공개 추천).
