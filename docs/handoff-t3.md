# T3 Code 이관용 핸드오프 (BulkSite 대량 사이트 배포 자동화)

> 이 문서는 DSH 세션에서 T3 Code 새 스레드로 작업을 인수인계하기 위한 요약이다.
> 워크스페이스: `C:\Users\admin\Documents\deepseek-harness\default-workspace\bulk-site-automation`
> 저장소: https://github.com/O-Z-Z-Y/bulk-site-automation (main)

## 0. 한 줄 요약
Node.js+Express+Docker 기반 "대량 홈페이지 생성 → 배포 전 검증 → 배포 → 네이버 콘솔 등록/색인 → 모니터링/검수" 자동화 솔루션. 대시보드 http://localhost:8787. 현재 8개 사이트 배포·모니터링 정상, 커스터마이징 진행 중.

## 1. 실행/개발 방법

```bash
cd C:\Users\admin\Documents\deepseek-harness\default-workspace\bulk-site-automation
docker compose up -d --build          # 빌드+기동 (포트 127.0.0.1:8787)
curl http://localhost:8787/health
docker compose logs --tail=50
node --test test/*.test.js            # 테스트 (20개)
node --check src/server.js            # 문법 검사
```

- `.env` 에 키 저장 (커밋 금지, .gitignore). API 인증: `API_TOKEN` (헤더 `Authorization: Bearer`). 토큰 없으면 대시보드는 `/ui/*` 프록시/폴링 사용.
- 호스트 Aside 브리지: `node tools/aside-bridge.js` (기본 127.0.0.1:8790) — 컨테이너에서 `host.docker.internal:8790` 로 접근. **네이버 콘솔 자동화는 이 브리지가 켜져 있어야 동작**.

## 2. 주요 파일

| 파일 | 역할 |
|---|---|
| `src/server.js` | Express API + `/ui/*` 프록시 + snapshot/accounts/health |
| `src/config.js` | 작업 큐 핸들러(타입별 case) |
| `src/agents/team.js` | 파이프라인(플래너→라이터→QA→빌드→배포 전 검증→배포→등록→모니터링→검수) |
| `src/agents/roles.js` | LLM 역할/모델 |
| `src/llm.js` | OpenRouter 호출(JSON 재시도 포함) |
| `src/builder.js` | 정적 사이트 빌드 (템플릿 렌더) |
| `src/deployers/{index,cloudflare-pages,netlify,dothome}.js` | 배포 (계정 credentials 지원, Cloudflare는 wrangler) |
| `src/accounts.js` | 다중 배포계정 (`state/accounts.json`) |
| `src/companies.js` | 업체(업체명·전화번호·키워드) (`state/companies.json`) — 신규 |
| `src/aibulk.js` | AI 대량 등록 계획 (자연어 → 사이트 목록) — 신규 |
| `src/preview.js` | 배포 전 검증(미리보기 서버+디자인QA) / 배포 후 검수 |
| `src/naverconsole.js` | 네이버 서치어드바이저 콘솔 직접 조작 (Aside 브리지 경유) |
| `src/registrations.js` | 등록 오케스트레이션 (네이버는 콘솔 안내 중심, GSC 사이트맵, GA4) |
| `src/designqa.js` | Playwright 디자인 QA |
| `src/revision.js` | 본문 수정(단건) |
| `src/queue.js` | 작업 큐(동시성)`state/queue.json` |
| `src/settings.js` | 환경설정(.env 화이트리스트) + 연결테스트 |
| `public/{index.html,dashboard.js,dashboard.css,designs.js}` | 대시보드 UI |
| `tools/aside-bridge.js` | 호스트 Aside 브리지 |
| `docs/customization-plan.md` | **커스터마이징 확정안(작업 목록)** |
| `docs/review-brief-astra.md` | Astra GPT-6.3 설계 검토용 브리프 |

## 3. API (주요)

- `GET /health`, `GET /api/snapshot`, `GET /api/health`, `GET /api/queue`, `GET /api/sites`, `GET /api/issues`, `GET /api/monitor`
- `POST /api/pipeline {brief, slug?, provider?, skipDeploy?, deployOptions?}` — 생성+배포
- `POST /api/deploy {slug, provider?, options?}`, `POST /api/deploy-all {provider?, slugs?}`
- `POST /api/revise {slug, instruction, pages?, redeploy?}`, `POST /api/revise-bulk {slugs[], instruction, pages?}`
- `POST /api/verify {slug}` (배포 전 검증), `POST /api/inspect {slug}` (배포 후 검수)
- `POST /api/register {slug}`, `POST /api/naver/register {slug}`, `GET /api/naver/check/:slug`
- `GET/POST /api/accounts/manage` (다중 배포계정), `POST /api/accounts/create` (자동생성 시도)
- `GET/POST /api/companies` (업체), `POST /api/ai-bulk {instruction, companyId?, count?}`
- `GET/POST /api/settings`, `POST /api/settings/test {which}`
- UI 프록시: 동일 경로를 `/ui/...` 로도 제공

## 4. 현재 상태 (2027-01-02 기준)

- 컨테이너 `Up (healthy)`, 127.0.0.1:8787
- 사이트 8개: `busan-pension`, `example-test`, `gangnam-dental`, `ref-guide-test`, `ref-guide-test2`, `seoul-plumbing`, `songdo-food`, `test-deploy`
  - 6 Netlify + 2 Cloudflare Pages, 전부 배포 완료, 모니터링 8/8 정상
- 네이버 서치어드바이저: 5개 사이트 소유확인 + 사이트맵 + 수집요청 완료 (`songdo-food`, `busan-pension`, `gangnam-dental`, `seoul-plumbing`, `ref-guide-test2`)
- 이슈: 열린 이슈 0
- 배포계정: `state/accounts.json` 2개 (Netlify 테스트 계정 / Cloudflare HUSHBAG 계정)
- 업체: 1개 (`바로24시`, 010-1234-5678) — 테스트 등록됨

### ⚠️ 알려진 문제(미해결)
1. **Netlify 계정 크레딧 소진**: 재배포 시 `403 Account credit usage exceeded - new deploys are blocked` (테스트 계정 `d91lk…@inbox.testmail.app`). 토큰 만료 2027-01-07 임박. → 새 계정/크레딧 또는 Cloudflare로 전환 필요.
2. **`busan-pension`·`example-test` 수정분 미배포**: 대량 수정은 됐지만 위 크레딧 문제로 재배포 실패.
3. **네이버 계정 1개뿐** (`lounge12423`) — 2~3개 서브프로필 세팅 필요.
4. **Aside 브리지 상시 실행 아님** — PC 재부팅 시 `node tools/aside-bridge.js` 재실행 필요(작업 스케줄러 등록 권장).
5. Cloudflare Pages **계정당 프로젝트 100개 한도** (대량 확장 시 문제).
6. **SQLite 전환 미완** — 현재 `state/*.json` (동시성/재시작 복구 한계).

## 5. 확정된 커스터마이징 작업 (아직 미구현 다수)

전체: `docs/customization-plan.md`. 핵심 요약:

1. **업체 관리 UI** — `src/companies.js` API는 있으나 **환경설정/계정 세팅에 화면 없음** (업체 추가/수정/삭제 폼 필요). 사이트/큐 등록 시 업체 선택.
2. **템플릿 변수 치환** — `{{company.name}}`, `{{company.phone}}`, `{{company.telHref}}`, `{{company.smsHref}}`, `{{company.keywords}}`, `{{company.favicon}}`, `{{assets.carousel}}`, `{{site.primaryKeyword}}` → 이미지·링크·본문 자동 반영.
3. **전화/문자 버튼 + 하단 고정바** — `tel:`/`sms:` 2버튼, PC/모바일 동일(크기만 반응형), `env(safe-area-inset-bottom)`, 44px+ 터치. 참고 gift-card.imweb.me.
4. **클릭 추적 + 텔레그램 알림** — 모든 문의 버튼 클릭 시 공개 HTTPS 이벤트 API(Cloudflare Workers 등)로 전송 → 텔레그램 알림.
   - `navigator.sendBeacon()` 우선, `tel:/sms:` 기본동작 차단 금지, 이벤트에 `eventId/siteId/companyId/pagePath/pageTitle/channel/buttonId/buttonLabel/device/referrerHost`
   - 알림 예시:
     ```
     💬 카톡 클릭 · 01-01 01:50:43
     ■ 사이트: 네이버 블로그 · 바로24시
     ■ 쪽 제목: 컨텐츠이용료 매입, 입금은 됐는데 휴대폰 요금은 왜 그대로일까요?
     ■ 버튼: 상단 5번 이미지 · PC
     ■ 들어온 곳: blog.naver.com
     ```
   - 텔레그램 초당 1건 제한 → 알림 큐. 스팸/Origin 검증, 리퍼러 도메인만 저장.
5. **캐러셀 이미지 AI** — Nano Banana 3(모델 `gemini-nano-banana-3`) 기본, GPT-Image 대체, 실패 시 SVG 폴백. **AI가 한글/전화번호를 그리게 하지 말고 Sharp/SVG로 텍스트 합성**. 1024×1024, 사이트당 기본 3장, WebP.
6. **파비콘** — 브랜드당 1개(512²→16/32/180 파생), 이니셜+브랜드색.
7. **AI 대화창** — 시안 A(벌크 상단 입력창) **구현됨**; B(오른쪽 패널)·C(전용 작업실)는 남음. 엔진은 `src/aibulk.js` 하나.
8. **네이버 2~3계정 + 페이지별 색인** — 계정별 서브프로필, 페이지별 상태(`사이트등록/소유확인/사이트맵/수집요청/수집성공/색인확인/노출`), 중복 방지, 재시도, 비밀번호는 **Windows Credential Manager + 인증 프로그램**(AI가 못 읽게).
9. **SQLite(WAL) 전환**, 단계별 Job 큐(BRIEF→…→MONITORING), 단계적 배포(1→5→20→전체)+롤백, AI 예산 상한.

## 6. 계정/키 상태 (값은 세션에만, 여기엔 이름만)
- `.env`: OPENROUTER_API_KEY(설정), CLOUDFLARE_API_TOKEN/ACCOUNT_ID(설정), NETLIFY_AUTH_TOKEN(설정, 7일만료), DOTHOME_*, GA4_MEASUREMENT_ID, API_TOKEN, ASIDE_BRIDGE_URL
- **네이버 키(NAVER_SA_*)는 삭제됨** — 서치어드바이저는 공개 API가 없어 콘솔 직접 조작(Aside 브리지)으로 통일
- 환경설정 새 그룹: 이미지 AI(IMAGE_*, GOOGLE_AI_API_KEY, OPENAI_API_KEY), 클릭 추적(CLICK_*), 네이버 계정(NAVER_*), 배포·비용·안전(DAILY_DEPLOY_LIMIT, AI_*_BUDGET_USD, ROLLOUT_STAGES)

## 7. 이어서 할 일 (권장 순서)
1. Netlify 크레딧/계정 문제 해결(새 계정 또는 Cloudflare 전환) → 수정분 재배포
2. **업체 관리 UI**(환경설정) + 템플릿 변수 치환
3. 전화·문자 버튼 + 하단 고정바 + 파비콘
4. 클릭 추적 API(Workers) + 텔레그램 알림
5. 이미지 AI(Nano Banana 3) + Sharp 텍스트 합성
6. AI 대화창 B/C, 네이버 계정 2~3개 + 페이지별 색인, SQLite/Job 큐

## 8. T3 Code에서 시작하기

```bash
t3 app                                   # 데스크톱 앱
# 워크스페이스: C:\Users\admin\Documents\deepseek-harness\default-workspace\bulk-site-automation
t3 project add "C:\Users\admin\Documents\deepseek-harness\default-workspace\bulk-site-automation"
t3 thread start --project <projectId> "docs/handoff-t3.md 와 docs/customization-plan.md 를 읽고 이어서 작업"
```
- 새 스레드에 이 문서와 `docs/customization-plan.md` 를 붙여넣으면 맥락이 이어집니다.
- 세션 기록 자체(DSH 대화)는 자동 이관되지 않으니, 추가 맥락이 필요하면 이 문서에 덧붙이세요.
