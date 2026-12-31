# 대량 사이트 배포 자동화 (닷홈 · Cloudflare Pages · Netlify + OpenRouter 팀 에이전트)

> **전체 운영 순서 (체크리스트)**
> 1) 계정 — OpenRouter 키, Cloudflare 토큰/Account ID, Netlify 토큰, 닷홈 FTP 정보, Google 서비스 계정, 네이버 서치어드바이저 Open API 키
> 2) `.env` 채우기 → `npm run validate`
> 3) 브리프 작성 → `pipeline` (기획→작성→빌드→QA)
> 4) 배포 (`deploy` / `deploy-all` / `/api/bulk`)
> 5) Google Sheets 자동 기록 (Sites / Deployments / Registrations / Monitoring)
> 6) 네이버 서치어드바이저·GA4 등록 (`register`), GA4 측정 ID는 빌드 시 자동 삽입
> 7) 모니터링 (`monitor` / `MONITOR_INTERVAL_MIN`, `/api/monitor/run`, webhook 알림)

한 번의 호출로 **기획 → 카피 작성 → 빌드 → QA → 배포**까지 수행하는 로컬 오케스트레이터입니다.
OpenRouter API 키 하나로 여러 모델을 팀 에이전트(planner / writer / qa / deployer)로 나눠 굴리고,
결과물을 **Cloudflare Pages / Netlify / 닷홈(FTP·SFTP)** 중 지정한 곳으로 배포합니다.

```
브리프(업종·키워드·톤)
   │
   ├─ planner  (OpenRouter) → 사이트 구조/페이지 설계 JSON
   ├─ writer   (OpenRouter) → 페이지별 콘텐츠 JSON
   ├─ build    (로컬)       → dist/ 정적 사이트 (index.html, sitemap, robots, 404, _headers)
   ├─ qa       (OpenRouter) → 필수 요소 검사 (error 있으면 배포 중단)
   └─ deploy   (REST/FTP)   → cloudflare-pages | netlify | dothome
```

## 1. 요구 사항

- Node.js **20+** (권장 24)
- OpenRouter API 키: https://openrouter.ai/keys
- (선택) Cloudflare API 토큰 + Account ID
- (선택) Netlify Personal Access Token
- (선택) 닷홈 FTP/SFTP 계정 정보

## 2. 설치

```bash
cd bulk-site-automation
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
# .env 편집 후
npm run validate
```

## 3. 환경변수 (.env)

| 키 | 설명 |
|---|---|
| `OPENROUTER_API_KEY` | OpenRouter 키 (필수) |
| `MODEL_PLANNER` / `MODEL_WRITER` / `MODEL_QA` / `MODEL_DEPLOY` | 역할별 모델 ID (예: `openai/gpt-4o-mini`, `anthropic/claude-3.5-haiku`, `google/gemini-2.0-flash-001`) |
| `PORT` / `HOST` | 로컬 API 서버 (기본 8787) |
| `API_TOKEN` | API 호출 보호 토큰 (`Authorization: Bearer <token>`) |
| `MAX_CONCURRENCY` | 동시 작업 수 (기본 4) |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Pages Direct Upload 배포 |
| `NETLIFY_AUTH_TOKEN`, `NETLIFY_TEAM_ID`(선택) | Netlify 배포 |
| `DOTHOME_FTP_HOST` / `PORT` / `USER` / `PASSWORD` / `ROOT` | 닷홈 FTP 배포 (`ROOT` 기본 `/www`) |
| `DOTHOME_SFTP=true`, `DOTHOME_SFTP_PORT=22`, `DOTHOME_SFTP_PRIVATE_KEY_PATH` | 닷홈 SFTP 사용 시 |
| `DOTHOME_DOMAIN` | 닷홈 도메인 (결과 URL 표시용) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | 서비스 계정 JSON 경로 (시트/GA4/GSC 공통) |
| `GOOGLE_SHEETS_ID` | 기록용 스프레드시트 ID (서비스 계정 이메일을 편집자로 공유) |
| `NAVER_SA_ACCESS_LICENSE` / `NAVER_SA_SECRET_KEY` | 서치어드바이저 Open API 등록·검증 |
| `NAVER_VERIFICATION_CODE` | 소유확인 코드 기본값(사이트별 `naverVerificationCode` 우선) |
| `GA4_MEASUREMENT_ID` | 모든 페이지에 자동 삽입되는 GA4 측정 ID |
| `GA4_PROPERTY_ID` | GA4 Data API 속성 ID(숫자) — 모니터링에서 일일 지표 수집 |
| `MONITOR_INTERVAL_MIN` / `MONITOR_TIMEOUT_MS` / `MONITOR_SLOW_MS` | 모니터링 주기·타임아웃·느림 기준 |
| `MONITOR_WEBHOOK_URL` | 이상 시 알림(디스코드/슬랙) |

### 프로바이더별 준비

**Cloudflare Pages**
1. Cloudflare 대시보드 → My Profile → API Tokens → *Create Token* → 템플릿 **Edit Cloudflare Workers** 또는 커스텀으로 권한 `Account: Cloudflare Pages: Edit` 부여.
2. Account ID 는 Workers & Pages 우측 사이드바에서 확인.
3. 프로젝트는 배포 시 자동 생성됩니다(`<slug>` 이름). 결과 URL: `https://<slug>.pages.dev`.

**Netlify**
1. User settings → Applications → Personal access tokens → *New access token*.
2. 사이트는 `<slug>` 이름으로 자동 생성(없으면). 결과 URL: `https://<slug>.netlify.app`.

**닷홈**
1. 닷홈 MY페이지 → 웹호스팅 관리 → FTP/SFTP 접속 정보 확인.
2. `DOTHOME_FTP_USER`, `DOTHOME_FTP_PASSWORD`, `DOTHOME_FTP_ROOT`(보통 `/www` 또는 `/html`) 설정.
3. 업로드 시 `_headers`, `_redirects` 는 자동 제외됩니다. 결과 도메인은 `https://<아이디>.dothome.co.kr`.

## 4. 빠른 시작 (CLI)

```bash
# 단건 생성+배포 (브리프 JSON 파일 사용)
node src/cli.js pipeline seoul-plumbing --brieffile sites/seoul-plumbing/brief.json

# 배포 없이 생성만
node src/cli.js pipeline seoul-plumbing --brieffile sites/seoul-plumbing/brief.json --skip-deploy

# 이미 만든 사이트 빌드만 / 배포만
node src/cli.js build seoul-plumbing --base https://seoul-plumbing.pages.dev
node src/cli.js deploy seoul-plumbing --provider cloudflare-pages

# 여러 사이트 일괄(순차) 배포
node src/cli.js bulk site.config.json

# 전체 사이트 재배포
node src/cli.js deploy-all --provider netlify

# 검색/애널리틱스 등록 (네이버 서치어드바이저 + GSC 사이트맵)
node src/cli.js register seoul-plumbing

# 모니터링 1회 실행 (인자 없으면 전체 사이트)
node src/cli.js monitor
node src/cli.js monitor seoul-plumbing
```

브리프 예시 (`sites/<slug>/brief.json`):

```json
{
  "name": "서울 배관 24시",
  "industry": "배관/누수 수리",
  "keywords": ["서울 누수 수리", "강남 배관 막힘", "24시 출장 배관"],
  "tone": "신뢰감 있고 간결한",
  "language": "ko",
  "pages": 3,
  "provider": "cloudflare-pages",
  "domain": "",
  "baseUrl": "https://seoul-plumbing.pages.dev"
}
```

## 5. API 서버 모드 (팀 에이전트/봇 연동)

```bash
npm start
# ▶ http://localhost:8787
```

모든 `/api/*` 요청에는 `Authorization: Bearer <API_TOKEN>` 헤더가 필요합니다(토큰 미설정 시 로컬 개발 허용).

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/health` | 상태 + 환경변수 설정 여부 + 큐 통계 |
| POST | `/api/pipeline` | 단건 생성+배포. `{ brief, slug?, provider?, skipDeploy?, wait? }` |
| POST | `/api/bulk` | 대량 큐 등록. `{ sites: [{ brief, slug?, provider? }], provider? }` → `202 {tasks}` |
| POST | `/api/plan` \| `/api/write` \| `/api/qa` \| `/api/build` \| `/api/deploy` | 단계별 수동 호출 |
| POST | `/api/deploy-all` | 등록된 전체 사이트 재배포 |
| POST | `/api/register` | `{ slug }` 네이버 서치어드바이저·GSC 등록 실행 |
| POST | `/api/monitor/run` | `{ slugs? }` 모니터링 즉시 실행 |
| GET | `/api/queue` \| `/api/queue/:id` | 작업 상태/결과 |
| GET | `/api/sites` \| `/api/sites/:slug` | 사이트 목록/상세(+dist 파일 목록) |
| GET | `/api/monitor` | 마지막 모니터링 결과(state/monitor.json) |
| GET | `/api/openrouter/models` | OpenRouter 모델 ID 목록 |

예시:

```bash
curl -X POST http://localhost:8787/api/bulk \
  -H "Authorization: Bearer change-me" -H "Content-Type: application/json" \
  -d '{"provider":"cloudflare-pages","sites":[
        {"slug":"site-a","brief":{"name":"A 업체","industry":"카페","keywords":["강남 카페"],"pages":2}},
        {"slug":"site-b","brief":{"name":"B 업체","industry":"미용실","keywords":["홍대 미용실"],"pages":2}}
      ]}'
```

```bash
# 큐에 등록만 하고 완료 확인은 폴링
curl -X POST http://localhost:8787/api/pipeline -H "Authorization: Bearer change-me" \
  -H "Content-Type: application/json" -d '{"brief":{"name":"테스트","keywords":["키워드"]},"wait":false}'
curl http://localhost:8787/api/queue/<taskId> -H "Authorization: Bearer change-me"
```

## 6. 팀 에이전트 구성

| 역할 | 담당 | 모델 env | 출력 |
|---|---|---|---|
| planner | 사이트 구조/페이지/SEO 설계 | `MODEL_PLANNER` | JSON plan |
| writer | 페이지별 카피·FAQ·CTA 작성 | `MODEL_WRITER` | JSON pages |
| qa | 배포 전 품질검사 | `MODEL_QA` | `{pass, issues}` |
| deployer | 배포 결과 해설·보고 | `MODEL_DEPLOY` | `{status, message}` |

- 실제 배포("손발")는 `src/deployers/*` 가 수행하고, 에이전트는 판단·요약을 담당합니다.
- QA 에서 `severity: "error"` 가 하나라도 나오면 해당 사이트는 배포를 건너뜁니다.
- 모든 LLM 응답은 JSON 강제(`response_format: json_object`) + 코드펜스 제거 파싱 + 3회 재시도(429/5xx) 적용.

### 추가 에이전트 붙이기

`src/agents/roles.js` 에 역할을 추가하고, `src/agents/team.js` 파이프라인에 단계를 끼우면 됩니다.
외부 에이전트(별도 서버/봇)에서도 위 `/api/*` 엔드포인트로 그대로 작업을 위임할 수 있습니다.

## 7. 폴더 구조

```
bulk-site-automation/
├─ src/
│  ├─ server.js            # HTTP API (node:http)
│  ├─ cli.js               # CLI
│  ├─ config.js            # 큐 + 작업 핸들러 등록
│  ├─ queue.js             # 동시성 큐(state/queue.json)
│  ├─ llm.js               # OpenRouter 클라이언트(재시도/JSON)
│  ├─ builder.js           # 정적 사이트 빌더
│  ├─ template.js          # 경량 템플릿 엔진
│  ├─ sites.js             # 사이트 매니페스트 관리
│  ├─ files.js / env.js / logger.js
│  ├─ agents/{roles.js, team.js}
│  └─ deployers/{index.js, cloudflare-pages.js, netlify.js, dothome.js}
│  ├─ sheets.js           # Google Sheets 기록(JWT+Sheets API)
│  ├─ registrations.js    # 네이버 서치어드바이저·GSC·GA4 상태
│  └─ monitor.js          # HTTP/콘텐츠/sitemap/GA4 모니터링 + webhook
│  ├─ templates.js        # 템플릿 레지스트리(내장+커스텀, LLM 생성)
│  ├─ references.js       # 레퍼런스 수집(제목/메타/헤딩/요약)
│  └─ revision.js         # 본문 수정(revise) + 재빌드/재배포
├─ templates/static-site/page.html
├─ templates/static-site/{landing.html, clean.html}
├─ public/index.html      # 작업 모니터링 대시보드(SSE)
├─ sites/<slug>/{site.json, dist/, brief.json}
├─ site.config.json        # 일괄 배포 목록 예시
└─ .env.example
```

## 8. 주의/확장 팁

- **외부 노출**: 서버는 기본 `0.0.0.0:8787`. VPS/ECS 에 띄울 경우 리버스 프록시(Nginx/Caddy) + HTTPS + `API_TOKEN` 강제를 권장합니다.
- **모델 비용**: 대량 배포 시 planner/writer 를 저렴한 모델로, QA/배포 요약만 고성능 모델로 쓰는 혼합이 효율적입니다.
- **도메인 연결**: Cloudflare Pages 커스텀 도메인 / Netlify custom domain / 닷홈 도메인 설정은 대시보드에서 1회 연결 후 `site.customDomain`만 바꾸면 됩니다.
- **재배포**: `src/`에 원본 HTML/에셋을 넣으면 빌드 시 `dist/`로 복사되고, 페이지 템플릿 결과가 그 위에 렌더됩니다.
- **높은 안정성**: 배포 실패 시 작업은 1회 재시도 후 `failed` 로 기록되고 `logs/automation-YYYY-MM-DD.log` 에 남습니다.

## 9. Google Sheets 기록 · 네이버 등록 · GA4 · 모니터링

### Google 서비스 계정 준비 (1회)
1. Google Cloud Console → 새 프로젝트 → **Google Sheets API / Google Analytics Data API / Google Search Console API** 사용 설정.
2. IAM → 서비스 계정 생성 → 키(JSON) 생성 → 파일을 `C:\keys\google-service-account.json` 등으로 저장 → `.env`의 `GOOGLE_SERVICE_ACCOUNT_JSON`에 경로 지정.
3. 서비스 계정 이메일(`xxx@xxx.iam.gserviceaccount.com`)을:
   - 기록용 **스프레드시트에 편집자**로 공유 → `GOOGLE_SHEETS_ID` 지정
   - GA4 속성 → 관리 → 속성 액세스 관리 → **뷰어**로 추가 → `GA4_PROPERTY_ID` 지정
   - Search Console 속성 → 사용자 관리 → **소유자/전체 권한**으로 추가 (사이트맵 제출용)

시트 탭은 첫 기록 시 자동 생성됩니다: `Sites`, `Deployments`, `Registrations`, `Monitoring` (헤더 포함).

#### 방법 A — 서비스 계정으로 자동 생성 (권장)
```bash
node src/cli.js sheets:create --title "Bulk Site Automation"
# → 출력된 spreadsheetId 를 .env 의 GOOGLE_SHEETS_ID 에 넣고 restart
```
대시보드 「계정 현황」 → **Google Sheets 기록** 카드의 「새 시트 생성」 버튼 또는 `POST /api/sheets/create` 로도 가능. 생성된 시트는 서비스 계정 소유이므로(내 드라이브 목록에 안 보임) 서비스 계정 이메일을 **편집자로 공유**하거나, 시트 URL을 앱에 등록해 사용하면 됩니다. 내 드라이브에 보이게 하려면 직접 시트를 만들어 서비스 계정과 공유하는 방법 B(수동)를 쓰면 됩니다.

#### 방법 B — 내가 만든 시트에 쓰기 (수동, 가장 직관적)
1. https://sheets.new 로 시트 하나 생성 → 제목 지정.
2. **공유** → 서비스 계정 이메일(`xxx@xxx.iam.gserviceaccount.com`)을 **편집자**로 추가.
3. 시트 URL(https://docs.google.com/spreadsheets/d/**여기**/edit)의 ID를 `.env`의 `GOOGLE_SHEETS_ID`에 입력.
4. `docker compose restart` → 첫 기록 시 `Sites/Deployments/Monitoring/Registrations` 탭이 없으면 자동 생성됩니다.

#### 방법 C — OAuth(내 구글 로그인) 토큰으로 쓰기
서비스 계정 대신 내 계정 권한으로 쓰고 싶을 때: Google Cloud 콘솔에서 **데스크톱 앱 OAuth 클라이언트** 생성 → 스코프 `https://www.googleapis.com/auth/spreadsheets` 로 refresh token 발급 → `.env`에 `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN` 입력(시트는 내 드라이브에 있으면 됨). `GOOGLE_SHEETS_ID`만 지정하면 됩니다.

#### 연결 확인
- 대시보드 「계정 현황」의 **Google Sheets 기록** 카드(연결됨/미연결, spreadsheetId, auth 방식, 탭 상태).
- `GET /api/sheets/status` · `node src/cli.js sheets:status`
- 권한 오류 403 은 대부분 "서비스 계정 이메일을 시트에 편집자로 공유하지 않음" 입니다.

### 네이버 서치어드바이저
1. https://searchadvisor.naver.com → Open API 관리에서 **액세스 라이선스 / 비밀키** 발급 → `.env` 입력.
2. 사이트별 소유확인 코드를 `sites/<slug>/site.json`의 `naverVerificationCode`에 넣으면 빌드 시 `<meta name="naver-site-verification">`가 자동 삽입됩니다.
3. 배포 후 `node src/cli.js register <slug>` 또는 `POST /api/register` → 검증·사이트 등록·사이트맵 제출을 순서대로 시도하고 결과를 `Registrations` 탭에 기록합니다.

### GA4
- `GA4_MEASUREMENT_ID`(예: `G-ABCD1234`)를 `.env`에 넣으면 빌드되는 모든 페이지 `<head>`에 gtag 스니펫이 자동 삽입됩니다.
- `GA4_PROPERTY_ID`가 있으면 모니터링이 Data API로 오늘 페이지뷰/세션/사용자를 조회해 `Monitoring` 탭과 `state/monitor.json`에 기록합니다.

### 모니터링
- `MONITOR_INTERVAL_MIN=60` 이면 서버 기동 시 자동으로 60분마다 전체 사이트를 점검합니다(0이면 수동만).
- 점검 항목: HTTP 상태, 응답시간(기본 5초 초과 시 경고), `<title>` 존재, `/robots.txt`·`/sitemap.xml` 200 여부, GA4 지표.
- 이상이 있으면 `MONITOR_WEBHOOK_URL`(디스코드/슬랙 Incoming Webhook)로 요약 알림을 보냅니다.
- 결과는 `state/monitor.json`과 시트 `Monitoring` 탭에 누적됩니다. 즉시 실행: `node src/cli.js monitor` 또는 `POST /api/monitor/run`.

## 10. 템플릿 · 레퍼런스 · 본문 수정

- **템플릿 레지스트리**: `templates/static-site/*.html` (기본 `page.html`=local, `landing`, `clean`). 사이트별 `site.json` 의 `template` 필드로 선택. 빌더가 해당 템플릿으로 모든 페이지를 렌더링.
  - 목록: `GET /api/templates` · CLI `node src/cli.js templates`
  - 새 템플릿 HTML 생성: `POST /api/templates { name }` (LLM 생성) 또는 `{ name, html }` · CLI `template:create <name> [--html file.html]`
  - 사이트에 적용+재빌드: `POST /api/template-set { slug, template }` (UI: 사이트 상태 카드 → 「템플릿」)
- **레퍼런스 수집**: URL 목록에서 title/meta/헤딩/텍스트 샘플을 뽑아 `sites/<slug>/references.json` 로 저장.
  - `POST /api/references { slug, urls: [...] }` · CLI `node src/cli.js references <slug> <url> [<url2> ...]`
  - 브리프에 `referenceUrls: [...]` 를 넣으면 pipeline 실행 시 자동 수집되고 planner/writer 프롬프트에 반영.
  - 조회: `GET /api/references/:slug`
- **본문 수정(revise)**: 지시문을 주면 LLM 이 대상 페이지를 수정 → `site.json` 저장 → 재빌드 → (이미 배포된 사이트면) 재배포까지.
  - `POST /api/revise { slug, instruction, pages?: ["/"], redeploy? }` · CLI `node src/cli.js revise <slug> --instruction "..." [--pages /,/service]`
  - 수정 이력은 `site.json` 의 `revisions[]` 에 쌓이고 UI 사이트 카드에 「수정 N회」 칩으로 표시.

## 11. 작업 모니터링 대시보드 (웹 UI)

`npm start` 후 브라우저에서 `http://localhost:8787/` 를 열면 됩니다.

- **실시간(SSE)**: `/api/events` 스트림으로 작업 큐 상태·사이트·모니터링 스냅샷을 푸시. 서버가 8초마다 스냅샷 재전송 + 큐 변경 즉시 브로드캐스트.
- **폴백**: SSE 가 막히면 10초 폴링으로 전환.
- **화면 구성**: KPI(대기/실행/완료/실패/사이트/모니터링 이상) · 작업 큐 표(상태·유형·진행·경과·결과) · 사이트 카드(배포·모니터링·네이버·템플릿·수정·레퍼런스 칩) · 모니터링 표 · 이벤트 로그 · 환경 설정 칩.
- **계정 현황**: 헤더의 「계정 현황」 버튼 → 호스팅(Cloudflare/Netlify/닷홈)·검색/분석(네이버/GA4/Google/OpenRouter) 키 설정 여부(마스킹 표시)와 사이트별 등록 상태(네이버 검증/등록/사이트맵, GA4 측정 ID, 배포 프로젝트)를 한 화면에 표시. 미설정 항목을 상단에 경고로 표시. (`GET /api/accounts` 또는 `/ui/accounts`)
- **액션**: ① 대량 등록(JSON) ② 모니터링 실행 ③ 본문 수정 ④ 레퍼런스 수집 ⑤ 템플릿 적용/생성.
- **인증**: `API_TOKEN` 이 있으면 우측 상단 「토큰」에서 입력 → 브라우저 localStorage 에 저장되며 `/api/*` 와 SSE(`/api/events?token=`)로 연결. 비어 있으면 서버의 `/ui/*` 프록시로 동작.
- 정적 파일은 `public/index.html` 하나이며 외부 라이브러리 없음.

## 12. 도커 실행 (로컬 테스트 / VPS·ECS 배포)

```bash
# 1) .env 준비
cp .env.example .env    # 값 입력

# 2) 빌드 + 실행 (127.0.0.1:8787 에만 노출)
docker compose up -d --build
docker compose logs -f

# 3) 확인
curl http://localhost:8787/health
# 브라우저: http://localhost:8787/
docker compose down
```

- 이미지: `node:24-alpine` 기반, `npm ci --omit=dev`, 8787 노출, `/health` 헬스체크 내장.
- 볼륨: `./sites`, `./state`, `./logs` 를 호스트에 바인드 → 컨테이너 재생성 후에도 생성물/큐/모니터링 보존. (`Dockerfile` 안에서도 VOLUME 선언)
- 이미지에는 `src/ public/ templates/ site.config.json` 만 포함(`.dockerignore` 로 `.env`·`docs`·`dist` 제외). `.env` 는 `env_file` 로 런타임 주입.
- 외부 노출 시: compose `ports` 를 `0.0.0.0:8787:8787` 로 바꾸고 Nginx/Caddy(HTTPS) + `API_TOKEN` 강제 + 방화벽.
- Google 서비스 계정 JSON 은 호스트 경로를 마운트하고 `GOOGLE_SERVICE_ACCOUNT_JSON` 을 컨테이너 내부 경로(예: `/app/secrets/sa.json`)로 지정.
- 단일 이미지 빌드: `docker build -t bulk-site-automation .` / 실행: `docker run -p 8787:8787 --env-file .env bulk-site-automation`

## 13. 이슈 트래킹

파이프라인·배포·모니터링에서 생긴 문제를 자동으로 이슈로 만들어 추적합니다. 저장소는 `state/issues.json` (컨테이너 볼륨으로 보존).

- **자동 생성 지점**
  - `pipeline` 배포 실패 → source `pipeline`, severity `high`
  - `revise` 수정 후 재배포 실패 → source `revise`, `high`
  - `monitor` 이상(HTTP 4xx/5xx, fetch 실패, title 없음, robots/sitemap 실패, 느림) → source `monitor`, `high`/`medium`
  - `register` 네이버 등록 실패 → source `register`, `medium`
  - QA error 로 배포 보류 → source `qa`, `medium`
- **중복 방지(dedupe)**: 같은 사이트·출처·제목(또는 `dedupeKey`)의 이슈가 열려 있으면 새로 만들지 않고 `occurrences++`, `lastSeenAt` 갱신. 해결된 이슈가 같은 원인으로 다시 발생하면 자동 재오픈.
- **상태**: `open` → `in_progress` → `resolved` (또는 `wontfix`), 해결 시 `resolvedAt/resolvedBy/resolution` 및 `events[]` 이력 기록.
- **화면**: 대시보드 헤더 「이슈」 버튼 → 이슈 표(ID·상태·심각도·사이트·출처·제목·발생횟수·최근시각) + 수동 등록 입력 + 상태 필터 + [해결]/[진행중]/[재오픈] 버튼. KPI 에 「열린 이슈」 카운트.
- **API**: `GET /api/issues?status=&slug=` · `POST /api/issues {title, slug?, source?, severity?, detail?}` · `POST /api/issues/:id { status? | action: resolve|reopen|comment, resolution?, comment? }` (UI 프록시: `/ui/issues`)
- **CLI**:
  ```bash
  node src/cli.js issues [--status open]
  node src/cli.js issue:create --title "..." --slug seoul-plumbing --source manual --severity medium
  node src/cli.js issue:resolve ISS-XXXXXX --resolution "수정 완료"
  node src/cli.js issue:reopen ISS-XXXXXX
  node src/cli.js issue:comment ISS-XXXXXX --text "확인 중"
  ```
- **Slack/Discord 연동**은 `MONITOR_WEBHOOK_URL` 로 모니터링 알림과 동일하게 볼 수 있습니다(이슈 상세는 대시보드/시트에서 확인).

## 14. 이슈 해결 에이전트 팀 (자동 대응)

이슈가 생기면 **이슈 추적 → 수정 → 심사(5명) → 과반수 통과 시 실서버 반영** 순서로 자동 해결합니다. (`src/agents/responder.js`)

```
이슈(open) ──▶ triage (이슈 추적 에이전트)
                 ├─ 유형 분류(content/template/deploy/other) + 원인 + 수정 지시
                 ▼
               fixer (수정 에이전트)
                 ├─ content: 페이지 본문/FAQ/CTA 수정
                 └─ template: 템플릿 교체
                 ▼
               reviewer ×5 (심사 에이전트: seo/copy/accuracy/ux/tech) → yes/no
                 ▼
               과반수(3/5 이상) 통과 ? ── 예 ──▶ build → deploy(실서버 반영) → 이슈 resolved
                                        └── 아니오 ─▶ 수정 폐기(저장 안 함) → 이슈 open 유지 + 반려 사유 comment
```

- **심사관 5명**: `seo`(검색), `copy`(카피), `accuracy`(팩트), `ux`(접근성/전환), `tech`(구조) — 각자 다른 시스템 프롬프트로 독립 투표. 3표 이상 `yes`면 통과.
- **자동 트리거**: 서버가 새 이슈를 감지하면(사이트 slug 있고 수동 이슈가 아닌 경우) 큐에 `respond` 작업을 자동 등록. `ISSUE_AUTO_RESPOND=false` 로 끌 수 있음.
- **수동 실행**: 대시보드 이슈 행의 「에이전트 해결」 버튼 / 「열린 이슈 전체 자동 해결」 / API / CLI.
  ```bash
  node src/cli.js issue:respond ISS-XXXXXX
  node src/cli.js issue:respond-open
  ```
  - `POST /api/issues/respond { issueId, redeploy? }` · `POST /api/issues/respond-auto` (UI: `/ui/issues/respond`, `/ui/issues/respond-auto`)
- **기록**: triage/fixer/심사 결과가 이슈 `events[]`(comment)에 남고, 통과 시 `resolution`에 `N/5 통과 → 반영 및 배포` 저장. 실패 시 이슈는 `open` 상태로 복귀해 재시도 가능.
- **비용/시간**: 이슈 1건당 LLM 호출 7회(triage 1 + fixer 1 + reviewer 5). 많은 이슈가 동시에 열리면 큐 우선순위(1)로 순차 처리.
- **주의**: 심사는 LLM 5명의 판단이라 100%는 아닙니다. `redeploy:false` 로 먼저 미리보기(로컬 빌드만) 후 수동 배포도 가능.

## 15. 타겟 키워드 관리 · 노출(랭크) 체크

- **키워드 관리**: `site.keywords` = `[{keyword, priority, required}]` (문자열 배열도 허용). 브리프 `keywords` 가 있으면 그대로 타겟 키워드가 됩니다.
  - CLI: `keywords:list <slug>`, `keywords:set <slug> "a","b"`, `keywords:add <slug> 키워드 [--required]`
  - API: `GET /api/keywords/:slug` · `POST /api/keywords {slug, action: set|add|remove, keywords?, keyword?}`
  - UI: 헤더 **「키워드」** → 사이트 선택 → 추가/목록 설정/삭제 + 「노출 체크 (네이버)」 버튼
- **노출 체크 (`src/rankcheck.js`)**: 외부 API 없이 검색 결과 HTML을 파싱해 내 도메인(`customDomain`/`baseUrl`/배포 URL/`slug.pages.dev` 등)이 상위 N위 안에 있는지 확인.
  - 결과: `{ keyword, engine, rank, appeared, topUrl, checkedAt }` → `site.rankHistory[]`(최근 20회) + 시트 **Keywords** 탭
  - `required: true` 키워드가 미노출이면 이슈 자동 생성(`source: rank`) → 해결 에이전트 팀이 이어서 처리
  - 모니터링(`runMonitorOnce`) 실행 시 URL이 있는 사이트는 자동으로 키워드 체크도 수행 (`RANKCHECK_ENABLED`, `RANKCHECK_ENGINE`, `RANKCHECK_MAX_RANK`)
  - CLI: `rankcheck <slug> [--engine naver|google] [--maxrank 30]` · API: `POST /api/rankcheck {slug, engine?, maxRank?}`
  - 주의: 검색엔진 HTML 구조 변경/차단(CAPTCHA) 시 `blocked: true` 또는 `error` 로 기록되며 순위는 null 처리.

## 16. 카드뉴스 생성 API

사이트 주제/키워드로 카드뉴스 슬라이드 문구(LLM) + 슬라이드 HTML/SVG(1080×1080)를 생성합니다.

```bash
# 주제만 주면 LLM이 슬라이드 문구를 만들고 카드 파일 생성
node src/cli.js cards:create seoul-plumbing --topic "겨울철 배관 동파 예방 5가지" --count 5 --style bold --name winter-pipe

# 목록
node src/cli.js cards:list seoul-plumbing
```

- 산출물: `sites/<slug>/cards/<name>/card.json`, `slide-01.html`, `slide-01.svg` … (스타일: `bold` / `clean` / `warm` / `green`)
- API: `POST /api/cards {slug, topic?, keyword?, count?, style?, name?, slides?, render?}` — `slides` 를 직접 넘기면 LLM 없이 렌더만 수행
  `GET /api/cards/:slug` (목록) · `GET /api/cards/:slug/:name` (상세). UI: 헤더 **「카드뉴스」** 버튼
- HTML 슬라이드 파일을 브라우저에서 열어 그대로 캡처하거나, SVG를 이미지로 변환해 사용하면 됩니다(외부 이미지 라이브러리 없이 생성).

## 17. 1차 템플릿 레퍼런스 (sources-1차)

`references/sources-1차.json` 에 226개 도메인 목록이 등록되어 있고, 수집기는 **실패를 정상 케이스로 처리**합니다.

```bash
node src/cli.js firstrefs:list --limit 20       # 목록 확인
node src/cli.js firstrefs:collect --sample 40   # 40개씩 추가 수집(기존 결과 누적, dead 도메인은 재시도 안 함)
node src/cli.js firstrefs:status                # 수집 현황
```

- **결과 파일**: `references/sources-1차.results.json` (url·httpStatus·error·dead·title·headings…), `references/sources-1차.summary.json` (성공분만 요약)
- **실패 처리**: DNS 실패(ENOTFOUND 등) → `dead: true` 로 표시하고 재시도 스킵, HTTP 404/403 → `httpFail` 로 기록(재시도 가능). 성공한 사이트만 제목/헤딩 요약에 사용.
- **현재 수집 결과** (2026-12-30): 전체 226개 · 샘플 226개 · **성공 143** · **dead 83** · HTTP 실패 0
- **프롬프트 반영**: planner 프롬프트에 `firstRefsSummary`(1차 레퍼런스 제목/헤딩 구조 요약)가 자동 주입되어 템플릿·섹션 구조 설계에 참고됩니다. 문구 복제 금지 지시 포함.
- **API/UI**: `GET /api/firstrefs` · `POST /api/firstrefs/collect {sample?, concurrency?}` (UI 프록시 `/ui/firstrefs`) · 헤더 **「1차 레퍼런스」** 패널(성공/dead/HTTP 실패·대표 제목·헤딩 구조·추가 수집 버튼)
- 도커: `references/` 가 `/app/references` 로 마운트됨 (`docker-compose.yml`).

## 18. 대시보드 환경설정 (.env 편집)

헤더 **「환경설정」** 버튼 → `.env` 항목을 UI에서 직접 입력·저장합니다 (인증서·키 파일을 열 필요 없음).

- **항목 (27개)**: OpenRouter 키/모델 4개, Cloudflare 토큰·Account ID, Netlify 토큰·팀 ID, 닷홈 FTP 5개, 네이버 4개, GA4 2개, 웹훅·모니터링 주기·랭크체크·Sheets ID·API_TOKEN
- **값 표시**: 비밀값은 `sk-o…dba7` 형태로 마스킹. 변경하지 않고 저장하면 기존 값 유지(마스킹 문자열은 쓰기 무시). 새 값만 입력하면 반영.
- **즉시 반영**: 저장 시 호스트 `.env`에 기록되고 `process.env`도 즉시 갱신 → 대부분 재시작 없이 동작. (모델·토큰 변경도 즉시)
- **연결 테스트** 버튼: OpenRouter(실제 호출) · Cloudflare(Pages 프로젝트 조회) · Netlify(사이트 조회) · Google Sheets(탭 조회) · 네이버(키 유효성) 각각 ✅/❌ 결과 표시.
- **API**: `GET /api/settings` (마스킹된 값) · `POST /api/settings {patch:{KEY:value}}` · `POST /api/settings/test {which?: 'all'|'openrouter'|...}` (UI 프록시 `/ui/settings`)
- **도커**: `./.env:/app/.env` 마운트 추가 → 컨테이너에서 편집해도 호스트 `.env`에 바로 저장됨. (마운트 전에는 컨테이너 내부 임시 파일에 쓰여 사라졌음)
- 화이트리스트에 있는 키만 수정 가능(임의 환경변수 주입 방지).

## 19. 브라우저 지문(Antidetect) · Dolphin Anty 연동

### 자체 경량 stealth (src/fingerprint.js)
- 사이트별 지문 프로필(site.json 의 ingerprint)을 생성/저장: UA, platform, locale, timezone, viewport/screen, hardwareConcurrency, deviceMemory, WebGL vendor/renderer, Canvas/Audio 노이즈 시드, WebRTC 정책, plugins
- launchStealth() / launchForSite(slug) → Playwright 컨텍스트 옵션 + init script(webdriver 숨김, canvas/webgl/audio 노이즈, 언어/플러그인 위장)로 브라우저 기동
- API: GET /api/fingerprint/:slug, POST /api/fingerprint { slug?, action: 'regenerate' } (UI 프록시 /ui/fingerprint/...)
- 환경변수: BROWSER_STEALTH=true, PROXY_POOL=url1,url2(요청마다 선택), SITE_PROXY(사이트 고정)
- 한계: Playwright 수준의 위장. TLS/JA3·커널 수준 지문·프로필 격리는 Dolphin 같은 상용 브라우저가 더 강함

### Dolphin Anty(유료 플랜) 연동 (src/dolphin.js)
- Dolphin Anty 앱 실행(로컬 API http://localhost:3001/api/v1) + 계정 설정에서 API 토큰 발급
- .env: DOLPHIN_USE=true, DOLPHIN_API_TOKEN=...
- 흐름: ensureProfile(site, fingerprint) (slug → sa-<slug> 프로필 생성/재사용) → startProfile(id) (CDP ws) → Playwright connectOverCDP → stopProfile(id)
- 상태 확인: GET /api/dolphin/status — { enabled, profiles, error }
- 주의: Docker 컨테이너에서 실행 중이면 DOLPHIN_API_URL을 호스트(http://host.docker.internal:3001/api/v1)로 지정해야 앱 API에 접근 가능
- 필요 시 playwright 패키지 설치: 
pm install playwright (또는 playwright-core — 로컬 Chrome/Dolphin 연결용)

### Dolphin Anty 연동 (2026-12-31 검증 완료)
- 로컬 API: `http://host.docker.internal:3001/v1.0` (컨테이너에서 Host 헤더를 `localhost:3001` 로 강제)
- 인증: `POST /v1.0/auth/login-with-token {token: JWT}` → 세션 확보 후 호출 (Authorization:Bearer 는 로컬 API가 무시)
- 클라우드: `https://dolphin-anty-api.com` (Bearer JWT). 목록 `GET /browser_profiles/list-cursor?query[]=...`
- 프로필 생성: `POST /browser_profiles` 에 `/fingerprints/fingerprint` 응답을 fingerprint 로 전달 (+ platformVersion, useragent 필수)
- 시작: `POST /v1.0/browser_profiles/{id}/start {automation:true, headless?:true}` → `{automation:{port, wsEndpoint}}`
- CDP: wsEndpoint 는 상대경로 + CDP 가 Host 127.0.0.1 만 허용 → 로컬 TCP 포워더(127.0.0.1:0→host:port) 경유해 `playwright-core connectOverCDP`
- 검증: 시작→CDP→example.com 로드(제목 Example Domain), navigator.webdriver=false, UA/screen/cores 20/plugins 5 (프로필 지문)
- `npm install playwright-core` 필요 (Dockerfile 포함됨)
- 이슈: 로컬 API 의 3001 포트는 앱이 다른 포트를 잡을 수 있음(설정→Health). DOLPHIN_API_URL 로 조정

## 20. 서버 Playwright (Chromium headless) + 디자인 QA

PC 리소스를 아끼기 위해 브라우저 실행을 컨테이너(서버)로 옮겼습니다. (playwright + Chromium 은 Dockerfile 에 포함, 이미지 ~2.2GB)

- **스텔스 컨텍스트**: src/fingerprint.js 의 launchStealth() (지문 프로필: UA/타임존/로케일/Canvas/WebGL/Audio/WebRTC 위장, webdriver 숨김)
- **랭크체크**: RANKCHECK_BROWSER=true 면 checkKeywordRank() 가 Playwright 로 검색 결과 HTML 수집(실패 시 fetch 폴백). 네이버/구글 모두 지원.
- **디자인 QA** (src/designqa.js):
  - 데스크톱(1280×800) / 모바일(375×812) 렌더 → 스크린샷 sites/<slug>/shots/YYYY-MM-DD/{desktop-1280,mobile-375}.png
  - 점검: HTTP 200 / title / meta description / h1 1개 / h2 존재 / viewport / @media / img alt / 빈 링크 / 모바일 가로 오버플로 / 콘솔 에러 / 본문 텍스트 길이 (12항목 → 100점)
  - 결과: site.json 의 lastDesignQa, designQa[] (최근 10회). 이슈가 있으면 이슈 트래커(source: design)에 등록 → 해결 에이전트가 이어서 처리.
  - API: POST /api/design-qa {slug, url?, wait?} · GET /api/design-qa/:slug (UI 프록시 /ui/design-qa)
  - CLI: 
ode src/cli.js designqa <slug> [--url ...]
- **Dolphin Anty**는 PC에서 수동 QA용으로만 유지 (DOLPHIN_USE=false 기본). 서버형 자동화는 Playwright로 완결.
- **주의**: 컨테이너 메모리 (Chromium 1개 ~300MB). 동시 실행은 MAX_CONCURRENCY·작업 우선순위로 제한.

## 21. 배포 전 검증 / 배포 후 검수 · 배포계정/네이버계정 관리

### 홈페이지 검증 (배포 전) · 검수 (배포 후)
- **배포 전 검증** POST /api/verify {slug} (UI: 사이트 관리 → 사이트 펼침 → 「배포 전 검증」)
  - 최신 상태로 빌드 → dist/ 를 로컬 미리보기 서버(임시 포트)로 서빙 → Playwright(디자인 QA) 검증
  - 결과: {ok, score, passed, total, issues, previewUrl} → site.preDeployVerify 에 저장
  - score < 70 또는 HTTP/title/h1/viewport 실패면 ok=false → 파이프라인은 **배포 보류**(이슈 자동 등록)
  - 파이프라인: deployOptions.skipPreVerify=true 로 끌 수 있음
- **배포 후 검수** POST /api/inspect {slug} (UI: 「배포 후 검수」)
  - 공개 URL 로 designqa + monitor 실행 → {ok, score, issues, monitor} → site.postDeployInspect
- 미리보기 서버: startPreview/stopPreview (컨테이너 내부 127.0.0.1) — 다른 PC에서 미리보기 하려면 docker-compose 에 포트 매핑 추가 필요
- 코드: src/preview.js, src/config.js(preview/inspect 작업), src/agents/team.js(배포 전 검증 후 배포)
- API/CLI: /api/verify, /api/inspect, /api/preview (UI 프록시 /ui/verify, /ui/inspect)

### 배포 계정 · 네이버 계정 관리
- GET /api/accounts 응답에 추가:
  - deployAccounts[] — 프로바이더별 계정 정보(토큰 마스킹/Account ID/팀 ID/FTP) + **해당 프로바이더의 사이트 매핑(배포 상태)**
  - 
averAccounts — 네이버 키 설정 여부, 기본 siteId, **사이트별 소유확인/등록/사이트맵 상태**
- UI: 사이드바 「계정 현황」 → **배포 계정 (Cloudflare·Netlify·닷홈)** / **네이버 계정 · GA4 · 에이전트** / **배포 계정별 사이트 매핑** / **네이버 서치어드바이저 계정** 섹션
