<div align="center">

# 🔭 Uptimer

**서버리스 업타임 모니터.** Cloudflare Worker 크론이 등록된 URL들을 주기적으로 핑하고,
비밀번호로 보호되는 웹 어드민에서 모든 모니터를 관리합니다.

서버도, 데이터베이스도, 월 고정비도 없습니다 — Worker 하나로 끝.

![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![KV](https://img.shields.io/badge/Storage-Workers_KV-F38020?logo=cloudflare&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

</div>

---

## ✨ 특징

- ⏱️ **분 단위 정밀 스케줄링** — Worker 크론은 매 분 실행되고, 각 모니터는 자기만의 주기(1분·5분·1시간 등)로 핑됩니다.
- 🔒 **비밀번호 보호 어드민** — `ADMIN_PASSWORD` 시크릿 하나로 보호. 비밀번호는 SHA-256 토큰화 후 `HttpOnly · Secure · SameSite=Strict` 쿠키에 저장, 비교는 timing-safe.
- 🖥️ **깔끔한 대시보드** — 등록 / 수정 / 삭제 / 시작·중지 / **지금 실행** + 15초 자동 새로고침. 모니터별 상태·응답코드·응답시간·오류를 한눈에.
- 🌐 **메서드 & 상태코드 검증** — `GET` / `HEAD` / `POST` 지원. 기대 상태코드 지정 가능(`0`이면 2xx·3xx를 정상 처리), 15초 타임아웃.
- 💸 **무료 티어로 충분** — Worker + KV 무료 한도 안에서 수십 개 모니터를 돌릴 수 있습니다.
- 📦 **의존성 제로** — 런타임 라이브러리 없음. 표준 Web API와 Workers 런타임만 사용.

## 🧭 동작 원리

```mermaid
flowchart LR
    Cron["⏰ Cron Trigger<br/>* * * * * (매 분)"] --> Sched["scheduled()"]
    Sched --> Due{"주기 도달한<br/>모니터?"}
    Due -->|Yes| Ping["fetch() 핑 →<br/>결과 기록"]
    Due -->|No| Skip["건너뜀"]
    Ping --> KV[("Workers KV")]
    Admin["🖥️ 웹 어드민 /"] -->|로그인| Auth["🔒 쿠키 인증"]
    Auth --> API["/api/monitors"]
    API --> KV
```

크론은 **매 분 한 번만** 실행되지만, 모니터마다 저장된 `intervalMinutes`를 보고 "실행할 때가 됐는지"를
매 tick마다 판단합니다. 덕분에 모니터별로 자유로운 주기를 줄 수 있습니다.

## 🚀 빠른 시작

> 사전 준비: [Cloudflare 계정](https://dash.cloudflare.com/sign-up) · Node.js 18+

```bash
# 1. 클론 & 설치
git clone https://github.com/<your-username>/uptimer.git
cd uptimer
npm install

# 2. Cloudflare 로그인
npx wrangler login

# 3. KV 네임스페이스 생성 → 출력된 id를 wrangler.jsonc에 반영
npx wrangler kv namespace create UPTIMER_KV

# 4. 어드민 비밀번호 설정
npx wrangler secret put ADMIN_PASSWORD

# 5. 배포 🚀
npm run deploy
```

배포가 끝나면 출력된 `https://uptimer.<account>.workers.dev` 로 접속 → 로그인 → 모니터를 등록하세요.

## 🛠️ 로컬 개발

```bash
cp .dev.vars.example .dev.vars   # ADMIN_PASSWORD 수정
npm run dev
```

`wrangler dev`에서 크론을 수동으로 한 번 트리거하려면:

```bash
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"
```

## 📡 API

모든 엔드포인트는 로그인 쿠키 인증이 필요합니다.

| 메서드 | 경로 | 설명 |
|:--|:--|:--|
| `GET` | `/api/monitors` | 모니터 목록 조회 |
| `POST` | `/api/monitors` | 등록 |
| `PUT` | `/api/monitors/:id` | 수정 |
| `DELETE` | `/api/monitors/:id` | 삭제 |
| `POST` | `/api/monitors/:id/toggle` | 시작/중지 토글 |
| `POST` | `/api/monitors/:id/run` | 즉시 1회 실행 |

**모니터 필드**

| 필드 | 타입 | 설명 |
|:--|:--|:--|
| `name` | string | 모니터 이름 |
| `url` | string | 핑할 대상 URL (http/https) |
| `intervalMinutes` | number | 핑 주기(분, 최소 1) |
| `method` | `GET`·`HEAD`·`POST` | 요청 메서드 |
| `expectStatus` | number | 기대 HTTP 상태코드 (`0` = 2xx·3xx 정상 처리) |

## 📂 프로젝트 구조

```
uptimer/
├── wrangler.jsonc      # Worker 설정 — cron "* * * * *" + KV 바인딩
├── src/
│   ├── index.ts        # 라우터 · 인증 · scheduled 핸들러 · 핑 로직
│   └── ui.ts           # 어드민 대시보드 HTML
├── .dev.vars.example   # 로컬 시크릿 템플릿
└── README.md
```

## 🧰 기술 스택

| | |
|:--|:--|
| **런타임** | Cloudflare Workers |
| **스케줄** | Cron Triggers |
| **저장소** | Workers KV |
| **언어** | TypeScript (의존성 제로) |
| **빌드/배포** | Wrangler |

## 📄 라이선스

[MIT](./LICENSE)

<div align="center">
<sub>Built with ☁️ Cloudflare Workers</sub>
</div>
