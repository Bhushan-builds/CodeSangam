# CodeSangam — Architecture & Stage Plan

## 1. System Architecture

```text
Browser (React + Vite + Monaco + Yjs)
   │
   ├── HTTPS / REST (httpOnly Cookie + CSRF Token) ──► Express API (/server)
   │                                                      ├── PostgreSQL (users, rooms, room_members, snapshots)
   │                                                      ├── Sandbox Runner (Piston / Judge0, no network, CPU/mem/output limits)
   │                                                      └── AI Service (server-side API key, untrusted-code framing)
   │
   └── WSS (Cookie-authenticated upgrade) ────────────► Yjs WebSocket Server (/server)
                                                          └── Room permission check on upgrade + Y.Doc persistence
```

## 2. Theme: "Graphite and Lime"
- Background: `#0B0D10`
- Panels: `#17181A`
- Primary Text: `#F4F5F7`
- Accent: `#E9F056`
- Warning: `#FFB347`
- Strict constraint: **No blue, violet, or purple anywhere**, including Monaco syntax tokens, focus rings, selection highlights, or Three.js shaders/lights.
- Motion: Respect `prefers-reduced-motion` across UI transitions and the single lightweight Three.js 3D element on the landing page.

## 3. Security Controls
1. **Secrets**: Zero secrets in code, client bundle, or git history. Strict startup env validation in `server/config/env.js`.
2. **Authentication**: `bcrypt` password hashing (cost >= 12); signed JWT in `httpOnly`, `SameSite=Lax` (or `Strict`), `Secure` (in prod) cookie.
3. **Authorization**: Server verifies authentication and `room_members` role (`owner`, `editor`, `viewer`) on every HTTP request and every WebSocket upgrade/room join.
4. **Input & Transport Hardening**: `zod` schema validation, parameterized `pg` queries only, `helmet`, strict `cors` origin allowlist, double-submit/synchronizer CSRF protection on state-changing requests, and `express-rate-limit` (stricter on auth, execution, and AI endpoints).
5. **Code Execution Sandbox**: User code is never executed via `child_process` on the app server. Sent to Piston/Judge0 with strict CPU time, memory, and stdout/stderr byte limits, and network disabled.
6. **AI Safety**: AI calls happen only on the server. User code and compiler errors are wrapped as untrusted data (never system instructions). AI responses return structured explanations or proposed diffs; the client never auto-applies edits without explicit user approval.

## 4. Database Schema (PostgreSQL — Planned for Stage 3 & 4)
- `users`: `id (UUID PK)`, `username (TEXT UNIQUE)`, `email (TEXT UNIQUE)`, `password_hash (TEXT)`, `created_at (TIMESTAMPTZ)`
- `rooms`: `id (UUID PK)`, `slug (TEXT UNIQUE)`, `title (TEXT)`, `language (TEXT CHECK IN ('python','cpp'))`, `owner_id (UUID FK -> users)`, `invite_code_hash (TEXT)`, `created_at (TIMESTAMPTZ)`, `updated_at (TIMESTAMPTZ)`
- `room_members`: `room_id (UUID FK)`, `user_id (UUID FK)`, `role (TEXT CHECK IN ('owner','editor','viewer'))`, `joined_at (TIMESTAMPTZ)`, `PRIMARY KEY (room_id, user_id)`
- `room_documents`: `room_id (UUID PK FK -> rooms)`, `yjs_state (BYTEA)`, `plain_text (TEXT)`, `updated_at (TIMESTAMPTZ)`

## 5. Stage-by-Stage Delivery Plan
- **Stage 1**: Folder structure, `.gitignore`, `.env.example`, `README.md`, and `docs/architecture.md`.
- **Stage 2**: Initialize `/client` (Vite + React + Three.js), implement "Graphite and Lime" CSS tokens, custom Monaco theme definition, and responsive landing page with reduced-motion support.
- **Stage 3**: Initialize `/server` + PostgreSQL schema/migrations, `bcrypt` auth with `httpOnly` cookies, CSRF, Helmet, CORS, rate limiting, and private room creation/joining/RBAC.
- **Stage 4**: Integrate Monaco + `y-monaco` + `y-websocket` with authenticated WS upgrade, remote cursor awareness (using non-blue/purple/violet palette), and debounced PostgreSQL Y.Doc snapshot saving.
- **Stage 5**: Integrate Piston (with Docker Compose) / Judge0 adapter in `server/services/executionService.js` for Python and C++ with strict resource limits and output truncation.
- **Stage 6**: Integrate server-side AI error explainer & code suggestion endpoint with diff preview UI and explicit user "Apply" / "Dismiss" controls.
- **Stage 7**: Full security audit, automated unit/integration tests in `/tests`, `npm audit` on client & server, and final `README.md` runbook.
