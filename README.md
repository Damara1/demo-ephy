# BallotWatch — Election Result Collection & Monitoring System

HTML/CSS/JavaScript frontend with a Node.js + MongoDB backend for collecting, verifying, and collating election results from polling units.

## Features

- **Roles:** Super Admin, Supervisor, Election Agent, Viewer/Observer
- **Full Nigeria geography:** all 37 states (36 + FCT), 774 LGAs and 8,809 wards (real names + coordinates), with polling units generated per ward. See "Geography data" below.
- **Agent self-registration:** public `/register.html` collects bio info + NIN + State → LGA → Ward → Polling Unit. One NIN per agent (unique), NIN validated via provider API (or offline format check). New agents are **pending** and cannot use any agent feature until a Super Admin approves them.
- **Agent portal:** assignment, GPS check-in/submission, result sheet upload, corrections
- **Location policy:** event-based GPS only (check-in / submit), disclosed to agents, compared to PU coordinates
- **Verification workflow:** pending → approve / reject / request correction → resubmit with version history
- **Automatic collation:** approved results roll up PU → Ward → LGA → State → Final
- **Real-time observer monitor:** read-only Live Monitor drills National → State → LGA → Ward → Polling Unit with per-candidate columns, auto-refresh, and print.
- **Security:** bcrypt passwords, JWT sessions, RBAC, rate-limited login, upload validation, audit logs

## Geography data

The administrative hierarchy is loaded from `server/data/nigeria-full.json` (open dataset:
37 states, 774 LGAs, 8,809 wards with coordinates). Polling units are not part of any
public dataset (there are ~176k nationwide), so they are **generated deterministically per
ward** at seed time. Set `PUS_PER_WARD` (default 3) to control how many are created.

## Agent registration & NIN validation

Agents register at `/register.html`. Each NIN may be used once. NIN validation lives in
`server/services/nin.js`: it calls a real provider when `NIN_API_URL` and `NIN_API_KEY` are
configured, otherwise it validates the 11-digit format offline. Registrations are approved
or rejected by a Super Admin under Admin → Agent Registrations.

## Quick start

```bash
npm install
cp .env.example .env
npm start
```

Open http://localhost:3000

By default `USE_MEMORY_DB=true` starts an in-memory MongoDB (no external MongoDB required). Set `USE_MEMORY_DB=false` and `MONGODB_URI` to use a real MongoDB instance.

## Demo accounts

| Role | Email | Password |
|------|-------|----------|
| Super Admin | admin@election.local | Admin@12345 |
| Supervisor | supervisor@election.local | Super@12345 |
| Agent | agent1@election.local | Agent@12345 |
| Viewer | viewer@election.local | Viewer@12345 |

Demo data (states, LGAs, wards, polling units, one active election, sample results) is seeded automatically on first boot.

## Main URLs

- Public: `/`, `/about.html`, `/login.html`, `/contact.html`, `/results.html`
- Agent: `/agent/`
- Supervisor: `/supervisor/`
- Admin: `/admin/`
- Observer: `/viewer/`

## API overview

- `POST /api/auth/login` — login
- `GET /api/auth/me` — current user
- `POST /api/register/agent` — public agent self-registration (pending approval)
- `GET /api/register/geo/*` — public cascading State/LGA/Ward/PU lookups for the registration form
- `GET/POST /api/admin/agent-registrations*` — admin review & approve/reject agent registrations
- `GET/POST /api/geo/*` — geographic structure
- `GET/POST /api/admin/*` — admin operations
- `GET/POST /api/supervisor/*` — supervisor review & monitoring
- `GET/POST /api/agent/*` — agent submissions & GPS
- `GET /api/viewer/*` — read-only dashboards
- `GET /api/public/*` — public results & contact

## Tests

```bash
npm test
```
