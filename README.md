# CodeSangam

A secure collaborative coding platform where users share private rooms, edit code live with visible cursors, execute Python and C++ in an isolated Docker sandbox, and get server-guarded AI assistance.

## Tech Stack
- **Frontend**: React 19 + Vite, Monaco Editor (custom `graphite-lime` theme), Yjs (`y-monaco`, `y-websocket`), Three.js (landing page only; Earth uses public-domain NASA Blue Marble `earth_atmos_2048.jpg` in `client/src/assets/earth-blue-marble.jpg`, and solar system planets/Sun/rings use Solar System Scope 2K textures under CC BY 4.0 in `client/src/assets/planets/`)
- **Backend**: Node.js + Express, WebSocket (`ws` + `y-protocols`), PostgreSQL (`pg`)
- **Execution Sandbox**: Self-hosted Piston (Docker) — isolated from the app server, database, and network
- **AI Assistant**: Server-side Gemini / OpenAI integration with untrusted-code framing, per-user rate limits, daily caps, and explicit diff approval

## Project Structure
```text
CodeSangam/
├── client/                 # React + Vite frontend
│   └── src/
│       ├── components/     # Landing, AuthPanel, RoomsDashboard, CollaborativeEditor, ExecutionPanel, AiAssistantPanel
│       ├── services/       # Cookie + CSRF-aware fetch client
│       ├── styles/         # Graphite & Lime CSS tokens and layouts
│       └── utils/          # Monaco theme & worker setup
├── server/                 # Node + Express API & Yjs WebSocket server
│   ├── config/             # Env validation, PostgreSQL pool, SQL migrations
│   ├── controllers/        # Auth, room, execution, and AI controllers
│   ├── middleware/         # JWT cookie auth, room RBAC, Helmet/CORS/CSRF/rate-limit, Zod validation
│   ├── routes/             # Express routers
│   └── services/           # Auth, rooms, Yjs sync/persistence, Piston sandbox, AI service
├── docs/                   # Architecture & stage plan
├── tests/                  # Integration & security tests (Stages 3–6)
├── docker-compose.yml      # Local PostgreSQL 16 + Piston sandbox
├── .env.example            # Environment variable template (no real secrets)
└── README.md
```

---

## Setup & Running Locally

### Prerequisites
- Node.js 20+ (tested on v24.16.0)
- Docker Desktop (for PostgreSQL and Piston)

### 1. Configure Environment Variables
Copy `.env.example` to `.env` and fill in strong random 64-char hex strings for `JWT_SECRET`, `COOKIE_SECRET`, and `CSRF_SECRET` (plus `AI_API_KEY` if using the AI assistant):
```powershell
Copy-Item .env.example .env
```

### 2. Start PostgreSQL & Piston in Docker
```powershell
docker compose up -d
```
Wait a few seconds for Piston to start, then install the **Python** and **C++ (`gcc`)** runtimes inside Piston:
```powershell
$pkgs = Invoke-RestMethod -Uri "http://127.0.0.1:2000/api/v2/packages"
$py = $pkgs | Where-Object { $_.language -eq "python" } | Select-Object -First 1
$cpp = $pkgs | Where-Object { $_.language -eq "gcc" } | Select-Object -First 1

Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:2000/api/v2/packages" -ContentType "application/json" -Body (@{ language = $py.language; version = $py.language_version } | ConvertTo-Json)
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:2000/api/v2/packages" -ContentType "application/json" -Body (@{ language = $cpp.language; version = $cpp.language_version } | ConvertTo-Json)

# Verify installed runtimes
Invoke-RestMethod -Uri "http://127.0.0.1:2000/api/v2/runtimes"
```

### 3. Install Dependencies & Apply Database Migrations
```powershell
Set-Location server
npm.cmd install
npm.cmd run migrate
```

```powershell
Set-Location ../client
npm.cmd install
```

### 4. Start Backend and Frontend
In terminal 1:
```powershell
Set-Location server
npm.cmd run dev
```
In terminal 2:
```powershell
Set-Location client
npm.cmd run dev
```
Open `http://localhost:5173`.

---

## Environment Variables

| Variable | Description | Default / Example |
|---|---|---|
| `NODE_ENV` | `development`, `test`, or `production` | `development` |
| `PORT` | Express + WebSocket port | `4000` |
| `CLIENT_ORIGIN` | Allowed CORS & WebSocket `Origin` | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://codesangam:...@localhost:5432/codesangam` |
| `JWT_SECRET` | Secret for signing `cs_session` JWT cookies | *(required)* |
| `COOKIE_SECRET` | Cookie signing secret | *(required)* |
| `CSRF_SECRET` | HMAC secret for `cs_csrf` double-submit tokens | *(required)* |
| `COOKIE_SECURE` | Set `true` behind HTTPS in production; `false` on localhost | `false` |
| `PISTON_URL` | Local Piston sandbox URL | `http://127.0.0.1:2000` |
| `AI_PROVIDER` | `gemini` or `openai` | `gemini` |
| `AI_API_KEY` | Server-side API key (never exposed to client) | *(optional; required for AI)* |
| `AI_MODEL` | Model ID (`gemini-3.5-flash-lite`, `gpt-4o-mini`, etc.) | `gemini-3.5-flash-lite` |
| `AI_DAILY_CAP` | Max AI requests per user per day (stored in PostgreSQL) | `50` |
| `AI_TIMEOUT_MS` | Upstream AI request timeout in ms | `20000` |
| `RATE_LIMIT_WINDOW_MS` | General API rate-limit window | `900000` |
| `RATE_LIMIT_MAX_REQUESTS` | General API requests per window | `100` |
| `EXEC_RATE_LIMIT_MAX` | Code executions per user per 15 min | `15` |
| `AI_RATE_LIMIT_MAX` | AI requests per user per 15 min | `20` |

---

## Architecture & Security Controls
- **Authentication**: `bcrypt` (cost 12) password hashing; JWT stored in `httpOnly`, `SameSite=Lax`, `Secure` (in prod) cookies. Login errors never reveal whether an email exists.
- **Authorization**: Every HTTP room endpoint and WebSocket upgrade verifies the session cookie, `Origin`, and `room_members` membership in PostgreSQL. Server overwrites Yjs awareness `user.id` and `user.name`. Removing a member or logging out immediately closes their WebSocket.
- **HTTP Hardening**: `helmet` CSP, strict `cors` allowlist, Zod input validation, parameterized `pg` queries, HMAC double-submit CSRF protection, and `express-rate-limit`.
- **Sandbox Isolation**: User code never runs on the app server. Piston runs in its own container on `sandbox_net` (separate from `db_net`), bound to `127.0.0.1:2000`, with 3s run timeout, 128MB run memory limit, 16-process cap, 16KB output cap, and network disabled inside execution.
- **AI Safety**: AI calls run only on the server. Code and errors are wrapped in `<UNTRUSTED_CODE>` / `<UNTRUSTED_ERROR>` delimiters with zero tools or DB access. Suggested code is shown in a preview and applied only when the user clicks **Accept** (with a stale-code warning if the editor changed).

---

## Testing & Auditing

Run all integration tests (requires PostgreSQL and Piston running):
```powershell
Set-Location server
npm.cmd test
```

Build the frontend production bundle:
```powershell
Set-Location client
npm.cmd run build
```

Run dependency vulnerability audits:
```powershell
Set-Location client; npm.cmd audit
Set-Location ../server; npm.cmd audit
```

---

## Known Limitations
- **Git repository**: This workspace is not initialized as a Git repository yet (`.gitignore` is in place for when you run `git init`).
- **Piston `privileged: true`**: Self-hosted Piston uses `nsjail` inside Docker, which requires `privileged: true` on Docker Desktop/Linux cgroups. In production, isolate Piston on a dedicated VM or rootless/Kata host with no access to internal VPC resources.
- **Room roles**: `room_members` supports `owner`, `editor`, and `viewer`, and `yjsService.js` blocks writes from `viewer`, though the UI currently joins all invitees as `editor` and does not yet expose a role-switcher.
- **WebGL & browser E2E**: Automated tests cover HTTP, WebSocket, PostgreSQL, Piston, and AI server flows; UI rendering, Monaco cursors, and Three.js reduced-motion behavior are verified via manual browser testing.
