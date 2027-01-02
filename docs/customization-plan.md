# 커스터마이징 작업 목록 (확정안)

기준: 사용자 요구사항 + GPT-6.3 Astra 독립 검토 (docs/review-brief-astra.md)
상태: **확정 — 구현 대기**

---

## 0. 공통 기반 (먼저)

### 0-1. 상태 저장을 SQLite(WAL)로 전환
- `state/*.json`(queue, accounts, sites, issues, monitor, companies 등) → **SQLite(WAL)** 저장
- 동시 저장 덮어쓰기/컨테이너 재시작 시 진행 상태 유실 방지
- 마이그레이션: 기존 JSON → SQLite 1회 이관, `state/` 볼륨 유지

### 0-2. 작업 큐를 단계별 Job으로
- 사이트 1건 = 아래 Job 체인으로 상태 관리
  `BRIEF → PLAN → WRITE → IMAGE → QA → BUILD → PRE_DEPLOY_QA → DEPLOY → LIVE_QA → NAVER_OWNERSHIP → NAVER_SITEMAP → NAVER_PAGE_REQUEST → MONITORING`
- 상태: `PENDING / RUNNING / SUCCEEDED / RETRY_WAIT / ACTION_REQUIRED / BLOCKED / FAILED / CANCELLED`
- 실패 시 **재시작 지점부터** 재개 (본문/이미지 재생성 방지)
- 초기 동시성: 기획·본문 5~10 / 이미지 2~4 / 빌드 4 / Playwright QA 2 / 배포(공급자별 2) / 네이버 콘솔(계정별 1)

### 0-3. 업체(company) 데이터 모델
- `state/companies.json` → (SQLite) `companies`
- 필드: **`id`, `name`(업체명), `phone`(전화번호), `keywords[]`**, `faviconId`, `active`, `version`, `createdAt`, `updatedAt`
- **주소/영업시간/대표이미지/로고는 없음**
- 사이트: `companyId` 로 연결. 계정(배포계정/네이버계정)과 **별도 개념**으로 관리

### 0-4. 공통 템플릿 변수 치환
- `{{company.name}}`, `{{company.phone}}`, `{{company.phoneDisplay}}`, `{{company.telHref}}`, `{{company.smsHref}}`, `{{company.keywords}}`, `{{company.favicon}}`, `{{site.primaryKeyword}}`, `{{assets.carousel}}`
- 전화번호는 서버가 형식 검증, **AI가 생성/변경 불가**

### 0-5. 배포 전 검증 강화
- 다른 업체명/전화번호 잔존, 전화·문자 링크 불일치, 치환 안 된 템플릿 변수, 파비콘 누락, 비활성 업체 → **배포 보류**

### 0-6. 배포 버전 관리 + 단계적 배포/롤백
- 배포본 보관: `siteId, revisionId, companyVersion, templateVersion, contentVersion, imageVersion, deploymentId, 배포 ZIP, QA 결과`
- 대량 변경 시 **1 → 5 → 20 → 전체** 단계적 배포, 문제 시 중지·롤백
- 업체 정보 변경 시: 영향 사이트 수/비용/이미지 재합성 수를 먼저 보여주고 승인 후 일괄 반영

### 0-7. AI 비용 상한
- 일일/월간 예산, 사이트당 최대 비용, 이미지 최대 생성·재생성 수, 본문 재생성 수
- 80% 알림, 100% 시 유료 작업 정지

---

## 1. 업체 관리 (환경설정 안)

- 환경설정에 **업체 관리** 섹션: 업체 추가/수정/삭제, 업체명·전화번호·키워드, 파비콘 자동 생성(브랜드당 1개)
- 사이트/큐/템플릿 등록 시 **업체 선택** → 업체명·전화번호·키워드가 이미지·링크·본문에 자동 반영
- 업체 변경 시 영향 범위 미리보기 → 승인 → 기존 사이트 부분 재빌드·재배포

## 2. 홈페이지 공통 요소 (템플릿)

- **전화상담(`tel:`) · 문자상담(`sms:`) 버튼** — 홈페이지 전반(상단/히어로/본문/푸터/캐러셀)
- **하단 고정바** (gift-card.imweb.me 스타일): 전화·문자 2버튼, PC/모바일 동일 내용(크기만 반응형)
  - `position:fixed; bottom:0`, `env(safe-area-inset-bottom)`, 콘텐츠 하단 여백, 44px+ 터치, z-index
- **파비콘**: 브랜드당 1개 원본 512² → 16/32/180 파생. 업체명 이니셜+브랜드 색 심볼형

## 3. 문의 버튼 클릭 추적 + 텔레그램 알림

- **모든 문의 버튼** 추적: 고정 ID(`header-tel`, `floating-sms`, `carousel-01` …) + 표시 라벨
- 클릭 시 **공개 HTTPS 이벤트 API** 로 전송 (localhost 는 방문자가 접근 불가 → **Cloudflare Workers** 수집 API)
- `navigator.sendBeacon()` 우선, 실패 시 `fetch keepalive`, `tel:/sms:` 기본동작 차단 금지
- 이벤트 스키마: `eventId, eventType, siteId, companyId, revisionId, siteName, companyName, pagePath, pageTitle, channel, buttonId, buttonLabel, device, referrerHost, receivedAt`
- 텔레그램 알림 형식(사용자 예시 그대로):
```
💬 카톡 클릭 · 01-01 01:50:43
■ 사이트: 네이버 블로그 · 바로24시
■ 쪽 제목: 컨텐츠이용료 매입, 입금은 됐는데 휴대폰 요금은 왜 그대로일까요?
■ 버튼: 상단 5번 이미지 · PC
■ 들어온 곳: blog.naver.com
```
- 스팸/보안: Origin·사이트 화이트리스트, 버튼ID 허용목록, 요청 크기·빈도 제한, IP 원문·UA 장기 저장 금지, 리퍼러는 도메인만
- 텔레그램 초당 1건 제한 → **알림 큐**(429 대기시간 준수), 중복은 `eventId` 로 제거

## 4. 캐러셀 이미지 AI

- 캐러셀 이미지 = **AI 이미지(배경·인물·사물) + Sharp/SVG 텍스트 합성**(업체명·전화번호·키워드)
  - **AI에게 한글/전화번호를 그리게 하지 않음** (오타·틀림 방지)
- 모델: **Nano Banana 3** 기본, GPT-Image 계열 대체 옵션, 실패 시 기존 SVG(`topic-art.js`) 폴백
- 연동: OpenRouter 경유로 시작 → 장기적으로 Google/OpenAI 직접 API
- **ChatGPT 구독은 이미지 자동화에 미사용** (약관·미지원 확인). 구독은 기획/검토용
- 캐러셀 규격: 원본 1024×1024, 1:1, 사이트당 기본 3장(최대 5), WebP 480/768/1024, 스타일은 사이트 단위 통일
- 구성: ①핵심 서비스 ②이용 절차 ③상담 유도

## 5. AI 대화창 (AI 등록)

- 내부 **엔진은 하나**(자연어 → 구조화된 작업 계획 JSON → 서버 검증 → 큐 등록), 화면만 3시안
- 시안 **A. 벌크 상단 입력창 (1순위)** / B. 오른쪽 슬라이드 패널 / C. 전용 AI 작업실 — A 먼저, 이후 B/C
- AI 동작 범위: 업체 검색/자동매칭(확정 일치 자동), 신규 업체는 **초안→승인**, 키워드 추출·분배, 브리프 생성, 템플릿 추천, 이미지 비용 계산(서버), 큐 등록은 **배치 단위 승인**
- 금지: 비밀번호 조회, 계정 삭제, QA 강제 통과, 수량/전화번호/한도/비용의 AI 임의 결정(서버가 확정)

## 6. 네이버 계정 2~3개 + 콘솔 직접 작업

- 네이버 서치어드바이저 계정 **2~3개**. 한 계정당 사이트 **100개 한도** (3계정=300개)
- **사람이 콘솔에 직접 들어가 작업하듯** (API 아님): 사이트 등록 → 소유확인 → 사이트맵 제출 → **사이트 색인 + 페이지별 색인(모든 페이지)**
- 상태 분리: `사이트 등록 / 소유확인 / 사이트맵 접수 / 페이지 수집 요청 / 수집 성공 / 색인 확인 / 검색 노출`
- 페이지별 큐: `siteId, accountId, url, contentHash, requestStatus, crawlStatus, indexStatus, attemptCount, lastRequestedAt, nextRetryAt`
- 중복 방지: 사이트+정규화 URL+콘텐츠 버전. 단순 재배포로 전체 재요청 안 함
- 예외: 네트워크 재시도(1/5/30분), 로그인 만료 시 해당 계정 일시정지, CAPTCHA/2FA는 `ACTION_REQUIRED`, 한도 도달 시 보류
- 계정 소유 관계 고정(한 사이트를 다른 계정으로 돌려 피하지 않음)
- **비밀번호는 AI가 읽을 수 없게**:
  - **Windows Credential Manager** (또는 DPAPI/1Password/Bitwarden)에 저장, 대시보드엔 `credentialRef`·`username`·`profileId`·상태만
  - 별도 **Windows 인증 프로그램**이 비밀번호 입력/로그인 대행, AI는 파일·명령·화면 접근 불가
- 브라우저: **Windows 영속 프로필(userDataDir 분리) 권장** — 단기 Aside 유지, 장기 이전
- 계정 관리 UI: 계정별 아이디·비밀번호 상태(확인 불가 표시)·인증 상태·등록 사이트 수(한도 대비)·[로그인 확인][브라우저 열기]

## 7. 구현 순서

| 순서 | 항목 | 예상 |
|---|---|---|
| 0 | 기존 코드 분석·백업·SQLite 데이터 설계 | 1~2일 |
| 1 | **업체 관리 + companyId 연결 + 템플릿 변수** | 2~3일 |
| 2 | SQLite + 단계별 Job 큐 | 3~5일 |
| 3 | 전화·문자 버튼, 하단바, 파비콘 | 1~2일 |
| 4 | 클릭 수집 API(Workers) + 텔레그램 알림 | 2~4일 |
| 5 | 이미지 AI(Nano Banana 3) + Sharp 텍스트 합성 | 3~5일 |
| 6 | AI 대화창 시안 A | 3~5일 |
| 7 | AI 사이드 패널 B | 2~4일 |
| 8 | AI 작업실 C | 3~6일 |
| 9 | Windows 계정·인증 실행기 | 4~7일 |
| 10 | 네이버 페이지별 상태·큐 관리 | 3~6일 |
| 11 | 통합 검증·부하 테스트·복구 | 3~5일 |

**1차 완료 기준**: 업체 하나만 지정하면 모든 페이지·링크·이미지에 정확한 업체 정보가 반영된다.
**2차**: 생성 사이트에서 모든 상담 진입점이 동작하고 클릭 위치별 알림이 확인된다.
**3차**: 자연어 지시 한 번으로 100건의 검증 가능한 작업 목록이 생성된다.
**4차**: 인증 문제가 생겨도 해당 계정만 정지하고 나머지 제작·배포는 계속된다.

## 8. 리스크·유의 (구현 시 반영)

- **Cloudflare Pages 계정당 프로젝트 100개 한도** → 100개 초과 시 멀티테넌트/다른 호스팅 검토
- 유사 사이트 대량 생성은 검색엔진 도어웨이/어뷰징 정책 위험 → 유사도·중복 QA 추가
- 업종 법적 검토(민감 업종), 클릭 ≠ 실제 문의(성과 지표 분리), 개인정보(리퍼러 도메인만, IP 미저장)
- PC 종료·Docker 재시작 대비 큐 복구, 외부 배포는 결과 확인 후 재시도
- 설정값: 일일 배포 한도, 네이버 계정별 일일 요청 한도 등 **환경설정에 노출**
