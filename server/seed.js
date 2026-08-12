require('dotenv').config();

const { connectDB, disconnectDB } = require('./config/db');
const User = require('./models/User');
const State = require('./models/State');
const Lga = require('./models/Lga');
const Ward = require('./models/Ward');
const PollingUnit = require('./models/PollingUnit');
const Election = require('./models/Election');
const Settings = require('./models/Settings');
const Result = require('./models/Result');

async function seedIfEmpty() {
  const userCount = await User.countDocuments();
  if (userCount > 0) {
    console.log('Database already seeded');
    return { seeded: false };
  }
  return seed();
}

async function seed() {
  console.log('Seeding demo election data...');

  await Settings.create([
    { key: 'gpsMaxDistanceMeters', value: 500, description: 'Max GPS distance from PU' },
    { key: 'publicResultsEnabled', value: true, description: 'Allow public results page' },
    { key: 'sessionTimeoutMinutes', value: 60, description: 'Session timeout' },
  ]);

  const lagos = await State.create({ name: 'Lagos', code: 'LA' });
  const abuja = await State.create({ name: 'FCT Abuja', code: 'FC' });

  const ikeja = await Lga.create({ name: 'Ikeja', code: 'IKE', state: lagos._id });
  const etiosa = await Lga.create({ name: 'Eti-Osa', code: 'ETO', state: lagos._id });
  const amac = await Lga.create({ name: 'AMAC', code: 'AMC', state: abuja._id });

  const wardA = await Ward.create({
    name: 'Ikeja Ward 1',
    code: 'IKE-W01',
    lga: ikeja._id,
    state: lagos._id,
  });
  const wardB = await Ward.create({
    name: 'Ikeja Ward 2',
    code: 'IKE-W02',
    lga: ikeja._id,
    state: lagos._id,
  });
  const wardC = await Ward.create({
    name: 'VI Ward 1',
    code: 'ETO-W01',
    lga: etiosa._id,
    state: lagos._id,
  });
  const wardD = await Ward.create({
    name: 'Garki Ward',
    code: 'AMC-W01',
    lga: amac._id,
    state: abuja._id,
  });

  const units = await PollingUnit.insertMany([
    {
      name: 'PU Primary School A',
      code: 'PU-001',
      ward: wardA._id,
      lga: ikeja._id,
      state: lagos._id,
      address: 'Allen Avenue, Ikeja',
      latitude: 6.6018,
      longitude: 3.3515,
      registeredVoters: 850,
    },
    {
      name: 'PU Community Hall B',
      code: 'PU-002',
      ward: wardA._id,
      lga: ikeja._id,
      state: lagos._id,
      address: 'Opebi Road, Ikeja',
      latitude: 6.5892,
      longitude: 3.3621,
      registeredVoters: 720,
    },
    {
      name: 'PU Town Hall C',
      code: 'PU-003',
      ward: wardB._id,
      lga: ikeja._id,
      state: lagos._id,
      address: 'Maryland, Ikeja',
      latitude: 6.5712,
      longitude: 3.3701,
      registeredVoters: 640,
    },
    {
      name: 'PU Market Square D',
      code: 'PU-004',
      ward: wardC._id,
      lga: etiosa._id,
      state: lagos._id,
      address: 'Victoria Island',
      latitude: 6.4281,
      longitude: 3.4219,
      registeredVoters: 910,
    },
    {
      name: 'PU Civic Centre E',
      code: 'PU-005',
      ward: wardD._id,
      lga: amac._id,
      state: abuja._id,
      address: 'Garki Area 2',
      latitude: 9.0302,
      longitude: 7.4869,
      registeredVoters: 780,
    },
  ]);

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
  });

  const supervisor = await User.create({
    email: 'supervisor@election.local',
    passwordHash: supervisorHash,
    fullName: 'Lagos Area Supervisor',
    phone: '08010000002',
    role: 'supervisor',
    assignedStates: [lagos._id],
    assignedLgas: [ikeja._id, etiosa._id],
    assignedWards: [wardA._id, wardB._id, wardC._id],
  });

  const agents = [];
  const agentNames = ['John Adeyemi', 'Peter Okoro', 'Musa Ibrahim', 'David Nwosu', 'Grace Eze'];
  for (let i = 0; i < units.length; i += 1) {
    const agent = await User.create({
      email: `agent${i + 1}@election.local`,
      passwordHash: agentHash,
      fullName: agentNames[i],
      phone: `0802000000${i + 1}`,
      role: 'agent',
      assignedPollingUnit: units[i]._id,
    });
    agents.push(agent);
  }

  await User.create({
    email: 'viewer@election.local',
    passwordHash: viewerHash,
    fullName: 'Election Observer',
    phone: '08010000009',
    role: 'viewer',
  });

  election.createdBy = admin._id;
  await election.save();

  // Seed one approved and one pending result for demo dashboards
  const c = election.candidates;
  await Result.create({
    election: election._id,
    pollingUnit: units[0]._id,
    ward: units[0].ward,
    lga: units[0].lga,
    state: units[0].state,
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
    latitude: 6.6019,
    longitude: 3.3516,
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
    pollingUnit: units[1]._id,
    ward: units[1].ward,
    lga: units[1].lga,
    state: units[1].state,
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
    latitude: 6.62,
    longitude: 3.4,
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

module.exports = { seed, seedIfEmpty };
