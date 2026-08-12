# BallotWatch — Election Result Collection & Monitoring System

HTML/CSS/JavaScript frontend with a Node.js + MongoDB backend for collecting, verifying, and collating election results from polling units.

## Features

- **Roles:** Super Admin, Supervisor, Election Agent, Viewer/Observer
- **Geography:** State → LGA → Ward → Polling Unit hierarchy
- **Agent portal:** assignment, GPS check-in/submission, result sheet upload, corrections
- **Location policy:** event-based GPS only (check-in / submit), disclosed to agents, compared to PU coordinates
- **Verification workflow:** pending → approve / reject / request correction → resubmit with version history
- **Automatic collation:** approved results roll up PU → Ward → LGA → State → Final
- **Security:** bcrypt passwords, JWT sessions, RBAC, rate-limited login, upload validation, audit logs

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
