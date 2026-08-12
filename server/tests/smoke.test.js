/**
 * Smoke tests against an in-process server with memory MongoDB.
 */
process.env.USE_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test-secret';
process.env.GPS_MAX_DISTANCE_METERS = '500';
process.env.PUBLIC_RESULTS_ENABLED = 'true';
process.env.NODE_ENV = 'test';

const { connectDB, disconnectDB } = require('../config/db');
const { seed } = require('../seed');
const { app } = require('../index');
const { evaluateLocation } = require('../services/gps');
const { collateByScope } = require('../services/collation');
const Election = require('../models/Election');
const Result = require('../models/Result');
const User = require('../models/User');
const http = require('http');

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

function request(server, method, path, { body, token, form } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const addr = server.address();
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (token) headers.Authorization = `Bearer ${token}`;

    const req = http.request(
      {
        host: '127.0.0.1',
        port: addr.port,
        path,
        method,
        headers,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => {
          let json = {};
          try { json = JSON.parse(data || '{}'); } catch (_) { json = { raw: data }; }
          resolve({ status: res.statusCode, body: json, headers: res.headers });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function login(server, email, password) {
  const res = await request(server, 'POST', '/api/auth/login', {
    body: { email, password },
  });
  assert(res.status === 200, `Login failed for ${email}: ${res.body.error}`);
  return res.body.token;
}

async function run() {
  await connectDB();
  await seed();

  // GPS unit checks
  const near = evaluateLocation(6.6018, 3.3515, 6.6019, 3.3516, 500);
  assert(near.status === 'verified', 'Nearby GPS should verify');
  const far = evaluateLocation(6.6018, 3.3515, 6.7, 3.5, 500);
  assert(far.status === 'flagged', 'Far GPS should flag');

  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));

  try {
    const health = await request(server, 'GET', '/api/public/health');
    assert(health.status === 200 && health.body.ok, 'Health check failed');

    const adminToken = await login(server, 'admin@election.local', 'Admin@12345');
    const agentToken = await login(server, 'agent3@election.local', 'Agent@12345');
    const supervisorToken = await login(server, 'supervisor@election.local', 'Super@12345');
    const viewerToken = await login(server, 'viewer@election.local', 'Viewer@12345');

    const adminDash = await request(server, 'GET', '/api/admin/dashboard', { token: adminToken });
    assert(adminDash.status === 200, 'Admin dashboard failed');
    assert(adminDash.body.counts.states >= 2, 'Expected seeded states');

    const agentDash = await request(server, 'GET', '/api/agent/dashboard', { token: agentToken });
    assert(agentDash.status === 200, 'Agent dashboard failed');
    assert(agentDash.body.assignment, 'Agent should have assignment');

    const election = await Election.findOne({ status: 'active' });
    assert(election, 'Active election required');

    // Agent 3 has no seed result — submit one
    const agent = await User.findOne({ email: 'agent3@election.local' });
    const submit = await request(server, 'POST', '/api/agent/results', {
      token: agentToken,
      body: {
        electionId: String(election._id),
        accreditedVoters: 400,
        totalVotesCast: 380,
        rejectedVotes: 5,
        latitude: agentDash.body.assignment.latitude,
        longitude: agentDash.body.assignment.longitude,
        gpsAccuracy: 10,
        candidateVotes: election.candidates.map((c, i) => ({
          candidateId: String(c._id),
          candidateName: c.name,
          party: c.party,
          votes: [120, 100, 90, 65][i],
        })),
      },
    });
    assert(submit.status === 201, `Submit failed: ${submit.body.error}`);
    assert(submit.body.result.status === 'pending', 'New result should be pending');
    assert(submit.body.result.locationStatus === 'verified', 'Location should verify near PU');

    const resultId = submit.body.result._id || submit.body.result.id;
    const approve = await request(server, 'POST', `/api/supervisor/results/${resultId}/verify`, {
      token: supervisorToken,
      body: { action: 'approve', comments: 'Looks good' },
    });
    assert(approve.status === 200, `Approve failed: ${approve.body.error}`);
    assert(approve.body.result.status === 'approved', 'Should be approved');

    const totals = await collateByScope(election._id, {});
    assert(totals.approvedCount >= 2, 'Collation should include approved results');
    assert(totals.candidates.every((c) => typeof c.votes === 'number'), 'Candidate tallies required');

    // Viewer cannot see pending-only modifications path — approved results ok
    const viewerResults = await request(server, 'GET', `/api/viewer/results?electionId=${election._id}`, {
      token: viewerToken,
    });
    assert(viewerResults.status === 200, 'Viewer results failed');
    assert(viewerResults.body.results.every((r) => r.status === 'approved'), 'Viewer should only get approved');

    // Agent forbidden from admin
    const forbidden = await request(server, 'GET', '/api/admin/dashboard', { token: agentToken });
    assert(forbidden.status === 403, 'Agent must not access admin');

    // Public results
    const pub = await request(server, 'GET', `/api/public/results/${election._id}`);
    assert(pub.status === 200, 'Public results failed');

    // Correction workflow: reject agent2 pending seed and ensure history path works
    const pending = await Result.findOne({ status: 'pending', isLatest: true });
    if (pending) {
      const reject = await request(server, 'POST', `/api/supervisor/results/${pending._id}/verify`, {
        token: supervisorToken,
        body: { action: 'request_correction', comments: 'Recount rejected ballots' },
      });
      assert(reject.status === 200, 'Correction request failed');
      assert(reject.body.result.status === 'correction_requested', 'Status should be correction_requested');
    }

    console.log('All smoke tests passed');
  } finally {
    server.close();
    await disconnectDB();
  }
}

run().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
