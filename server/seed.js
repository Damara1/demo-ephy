require('dotenv').config();

const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('./config/db');
const User = require('./models/User');
const State = require('./models/State');
const Lga = require('./models/Lga');
const Ward = require('./models/Ward');
const PollingUnit = require('./models/PollingUnit');
const Election = require('./models/Election');
const Settings = require('./models/Settings');
const Result = require('./models/Result');
const { loadGeography, stateCode } = require('./data/nigeria');

// Polling units are generated per ward (no public dataset of all ~176k PUs
// exists). Configurable so tests/dev can keep the volume small if needed.
const PUS_PER_WARD = Math.max(1, Number(process.env.PUS_PER_WARD || 3));

function pad(n, len = 2) {
  return String(n).padStart(len, '0');
}

async function insertInBatches(Model, docs, size = 5000) {
  for (let i = 0; i < docs.length; i += size) {
    await Model.insertMany(docs.slice(i, i + size), { ordered: false });
  }
}

/**
 * Seed the full Nigerian administrative hierarchy: all 37 states, 774 LGAs,
 * 8,809 wards (real names + coordinates) and generated polling units.
 * Returns in-memory doc arrays so callers can anchor demo data without re-querying.
 */
async function seedGeography() {
  const geo = loadGeography();
  const stateDocs = [];
  const lgaDocs = [];
  const wardDocs = [];
  const puDocs = [];

  geo.forEach((s, si) => {
    const sId = new mongoose.Types.ObjectId();
    const sCode = stateCode(s.state, si);
    stateDocs.push({ _id: sId, name: s.state, code: sCode, isActive: true });

    (s.lgas || []).forEach((l, li) => {
      const lId = new mongoose.Types.ObjectId();
      const lCode = `${sCode}-L${pad(li + 1)}`;
      lgaDocs.push({ _id: lId, name: l.name, code: lCode, state: sId, isActive: true });

      (l.wards || []).forEach((w, wi) => {
        const wId = new mongoose.Types.ObjectId();
        const wCode = `${lCode}-W${pad(wi + 1)}`;
        wardDocs.push({ _id: wId, name: w.name, code: wCode, lga: lId, state: sId, isActive: true });

        const baseLat = Number(w.latitude) || 0;
        const baseLng = Number(w.longitude) || 0;
        for (let p = 1; p <= PUS_PER_WARD; p += 1) {
          puDocs.push({
            _id: new mongoose.Types.ObjectId(),
            name: `${w.name} PU ${pad(p, 3)}`,
            code: `${wCode}/${pad(p, 3)}`,
            ward: wId,
            lga: lId,
            state: sId,
            address: `${w.name}, ${l.name}, ${s.state}`,
            latitude: baseLat ? baseLat + (Math.random() - 0.5) * 0.008 : undefined,
            longitude: baseLng ? baseLng + (Math.random() - 0.5) * 0.008 : undefined,
            registeredVoters: 300 + Math.floor(Math.random() * 700),
            isActive: true,
          });
        }
      });
    });
  });

  await insertInBatches(State, stateDocs);
  await insertInBatches(Lga, lgaDocs);
  await insertInBatches(Ward, wardDocs);
  await insertInBatches(PollingUnit, puDocs);

  console.log(
    `Geography seeded: ${stateDocs.length} states, ${lgaDocs.length} LGAs, ` +
      `${wardDocs.length} wards, ${puDocs.length} polling units`
  );

  return { stateDocs, lgaDocs, wardDocs, puDocs };
}

async function seedIfEmpty() {
  const userCount = await User.countDocuments();
  if (userCount > 0) {
    console.log('Database already seeded');
    return { seeded: false };
  }
  return seed();
}

async function seed() {
  console.log('Seeding election system data...');

  await Settings.create([
    { key: 'gpsMaxDistanceMeters', value: 500, description: 'Max GPS distance from PU' },
    { key: 'publicResultsEnabled', value: true, description: 'Allow public results page' },
    { key: 'sessionTimeoutMinutes', value: 60, description: 'Session timeout' },
  ]);

  const { stateDocs, lgaDocs, wardDocs, puDocs } = await seedGeography();

  // Anchor the demo (election, agents, sample results) to real Lagos geography.
  const lagos = stateDocs.find((s) => s.name === 'Lagos') || stateDocs[0];
  const demoLga = lgaDocs.find((l) => String(l.state) === String(lagos._id));
  const demoWard = wardDocs.find((w) => String(w.lga) === String(demoLga._id));
  const demoUnits = puDocs
    .filter((p) => String(p.ward) === String(demoWard._id))
    .slice(0, 5);

  const election = await Election.create({
    title: '2026 General Election Demo',
    description: 'Demo presidential election for system walkthrough',
    electionType: 'presidential',
    electionDate: new Date(),
    status: 'active',
    publicResultsEnabled: true,
    candidates: [
      { name: 'Ada Okonkwo', party: 'Progressive Unity Party', abbreviation: 'PUP', order: 1 },
      { name: 'Chinedu Bello', party: 'National Democratic Alliance', abbreviation: 'NDA', order: 2 },
      { name: 'Fatima Yusuf', party: 'People First Movement', abbreviation: 'PFM', order: 3 },
      { name: 'Ibrahim Danjuma', party: 'Civic Renewal Party', abbreviation: 'CRP', order: 4 },
    ],
  });

  const adminHash = await User.hashPassword('Admin@12345');
  const supervisorHash = await User.hashPassword('Super@12345');
  const agentHash = await User.hashPassword('Agent@12345');
  const viewerHash = await User.hashPassword('Viewer@12345');

  const admin = await User.create({
    email: 'admin@election.local',
    passwordHash: adminHash,
    fullName: 'System Super Admin',
    phone: '08010000001',
    role: 'super_admin',
    approvalStatus: 'approved',
  });

  const supervisor = await User.create({
    email: 'supervisor@election.local',
    passwordHash: supervisorHash,
    fullName: 'Lagos Area Supervisor',
    phone: '08010000002',
    role: 'supervisor',
    approvalStatus: 'approved',
    // Scoped to the demo LGA/ward so the supervisor dashboard stays focused.
    assignedLgas: [demoLga._id],
    assignedWards: [demoWard._id],
  });

  const agents = [];
  const agentNames = ['John Adeyemi', 'Peter Okoro', 'Musa Ibrahim', 'David Nwosu', 'Grace Eze'];
  for (let i = 0; i < demoUnits.length; i += 1) {
    const agent = await User.create({
      email: `agent${i + 1}@election.local`,
      passwordHash: agentHash,
      fullName: agentNames[i],
      phone: `0802000000${i + 1}`,
      role: 'agent',
      approvalStatus: 'approved',
      registrationSource: 'admin',
      assignedPollingUnit: demoUnits[i]._id,
    });
    agents.push(agent);
  }

  await User.create({
    email: 'viewer@election.local',
    passwordHash: viewerHash,
    fullName: 'Election Observer',
    phone: '08010000009',
    role: 'viewer',
    approvalStatus: 'approved',
  });

  election.createdBy = admin._id;
  await election.save();

  // One approved and one pending result for demo dashboards.
  const c = election.candidates;
  const u0 = demoUnits[0];
  const u1 = demoUnits[1];

  await Result.create({
    election: election._id,
    pollingUnit: u0._id,
    ward: u0.ward,
    lga: u0.lga,
    state: u0.state,
    agent: agents[0]._id,
    accreditedVoters: 620,
    totalVotesCast: 580,
    rejectedVotes: 12,
    candidateVotes: [
      { candidateId: c[0]._id, candidateName: c[0].name, party: c[0].party, votes: 210 },
      { candidateId: c[1]._id, candidateName: c[1].name, party: c[1].party, votes: 180 },
      { candidateId: c[2]._id, candidateName: c[2].name, party: c[2].party, votes: 110 },
      { candidateId: c[3]._id, candidateName: c[3].name, party: c[3].party, votes: 68 },
    ],
    status: 'approved',
    locationStatus: 'verified',
    latitude: u0.latitude,
    longitude: u0.longitude,
    gpsAccuracy: 12,
    distanceFromPuMeters: 18,
    ipAddress: '127.0.0.1',
    deviceInfo: 'seed',
    verifications: [
      {
        action: 'approve',
        reviewedBy: supervisor._id,
        reviewerName: supervisor.fullName,
        comments: 'Figures match result sheet',
      },
    ],
  });

  await Result.create({
    election: election._id,
    pollingUnit: u1._id,
    ward: u1.ward,
    lga: u1.lga,
    state: u1.state,
    agent: agents[1]._id,
    accreditedVoters: 510,
    totalVotesCast: 490,
    rejectedVotes: 8,
    candidateVotes: [
      { candidateId: c[0]._id, candidateName: c[0].name, party: c[0].party, votes: 150 },
      { candidateId: c[1]._id, candidateName: c[1].name, party: c[1].party, votes: 160 },
      { candidateId: c[2]._id, candidateName: c[2].name, party: c[2].party, votes: 95 },
      { candidateId: c[3]._id, candidateName: c[3].name, party: c[3].party, votes: 77 },
    ],
    status: 'pending',
    locationStatus: 'flagged',
    latitude: (u1.latitude || 6.5) + 0.05,
    longitude: (u1.longitude || 3.3) + 0.05,
    gpsAccuracy: 25,
    distanceFromPuMeters: 4200,
    ipAddress: '127.0.0.1',
    deviceInfo: 'seed',
  });

  console.log('Seed complete');
  console.log('Demo accounts:');
  console.log('  admin@election.local / Admin@12345');
  console.log('  supervisor@election.local / Super@12345');
  console.log('  agent1@election.local / Agent@12345');
  console.log('  viewer@election.local / Viewer@12345');

  return {
    seeded: true,
    electionId: election._id,
    adminId: admin._id,
  };
}

async function runCli() {
  await connectDB();
  await seed();
  await disconnectDB();
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { seed, seedIfEmpty, seedGeography };
