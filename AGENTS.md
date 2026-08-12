# BallotWatch — Election Result Collection & Monitoring System

Node.js + Express backend with a static HTML/CSS/JS frontend and MongoDB storage. See `README.md` for the full feature list, API overview, demo accounts, and main URLs.

## Cursor Cloud specific instructions

### Services

There is a single service: the Express server in `server/index.js`. It serves both the JSON API (`/api/*`) and the static frontend from `public/`.

### Setup / running

- Requires a `.env` file. Create it with `cp .env.example .env` before starting (it is gitignored, so it will not exist on a fresh clone). The defaults work as-is.
- `USE_MEMORY_DB=true` (the default) starts an in-memory MongoDB via `mongodb-memory-server`; no external MongoDB is needed. The mongod binary is downloaded on first run/test and cached, so the very first `npm test`/`npm start` after a fresh dependency install needs network access and takes a little longer.
- Demo data (states, LGAs, wards, polling units, an active election, sample results, and the demo accounts listed in `README.md`) is auto-seeded on first boot when the DB is empty.
- With the in-memory DB, all data is reset every restart (the memory server is ephemeral), so seeding re-runs each boot.

### Commands

- Run (dev, hot reload): `npm run dev` (uses `node --watch`). Production-style run: `npm start`. Serves on http://localhost:3000.
- Test: `npm test` (in-process smoke tests in `server/tests/smoke.test.js` covering auth, RBAC, GPS verification, result submission/approval, and collation).
- No lint script or linter is configured in this repo.
