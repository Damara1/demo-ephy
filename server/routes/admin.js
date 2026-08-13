const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const Election = require('../models/Election');
const Result = require('../models/Result');
const State = require('../models/State');
const Lga = require('../models/Lga');
const Ward = require('../models/Ward');
const PollingUnit = require('../models/PollingUnit');
const AuditLog = require('../models/AuditLog');
const LocationLog = require('../models/LocationLog');
const Settings = require('../models/Settings');
const Notification = require('../models/Notification');
const { authenticate, requireRoles } = require('../middleware/auth');
const { writeAudit } = require('../services/audit');
const { collateHierarchy } = require('../services/collation');

const router = express.Router();
router.use(authenticate, requireRoles('super_admin'));

function validate(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: 'Validation failed', details: errors.array() });
    return false;
  }
  return true;
}

router.get('/dashboard', async (_req, res) => {
  const [
    states,
    lgas,
    wards,
    pollingUnits,
    agents,
    supervisors,
    viewers,
    resultsSubmitted,
    resultsApproved,
    resultsPending,
    resultsRejected,
    locationAlerts,
    pendingRegistrations,
    elections,
  ] = await Promise.all([
    State.countDocuments({ isActive: true }),
    Lga.countDocuments({ isActive: true }),
    Ward.countDocuments({ isActive: true }),
    PollingUnit.countDocuments({ isActive: true }),
    User.countDocuments({ role: 'agent', isActive: true }),
    User.countDocuments({ role: 'supervisor', isActive: true }),
    User.countDocuments({ role: 'viewer', isActive: true }),
    Result.countDocuments({ isLatest: true }),
    Result.countDocuments({ isLatest: true, status: 'approved' }),
    Result.countDocuments({ isLatest: true, status: 'pending' }),
    Result.countDocuments({ isLatest: true, status: 'rejected' }),
    Result.countDocuments({ isLatest: true, locationStatus: 'flagged' }),
    User.countDocuments({ role: 'agent', approvalStatus: 'pending' }),
    Election.find().sort({ createdAt: -1 }).limit(10),
  ]);

  res.json({
    counts: {
      states,
      lgas,
      wards,
      pollingUnits,
      agents,
      supervisors,
      viewers,
      resultsSubmitted,
      resultsApproved,
      resultsPending,
      resultsRejected,
      locationAlerts,
      pendingRegistrations,
    },
    elections,
  });
});

router.get('/elections', async (_req, res) => {
  const elections = await Election.find().sort({ createdAt: -1 });
  res.json({ elections });
});

router.post(
  '/elections',
  body('title').trim().notEmpty(),
  body('electionDate').notEmpty(),
  body('candidates').isArray({ min: 1 }),
  async (req, res) => {
    if (!validate(req, res)) return;
    const election = await Election.create({
      title: req.body.title,
      description: req.body.description,
      electionType: req.body.electionType || 'presidential',
      electionDate: new Date(req.body.electionDate),
      status: req.body.status || 'draft',
      candidates: req.body.candidates,
      publicResultsEnabled: !!req.body.publicResultsEnabled,
      createdBy: req.user._id,
    });
    await writeAudit({
      actor: req.user,
      action: 'election_created',
      entityType: 'Election',
      entityId: election._id,
      details: { title: election.title },
      req,
    });
    res.status(201).json({ election });
  }
);

router.put('/elections/:id', async (req, res) => {
  const election = await Election.findById(req.params.id);
  if (!election) return res.status(404).json({ error: 'Election not found' });

  const fields = [
    'title',
    'description',
    'electionType',
    'status',
    'publicResultsEnabled',
    'candidates',
  ];
  for (const f of fields) {
    if (req.body[f] !== undefined) election[f] = req.body[f];
  }
  if (req.body.electionDate) election.electionDate = new Date(req.body.electionDate);
  await election.save();

  await writeAudit({
    actor: req.user,
    action: 'election_updated',
    entityType: 'Election',
    entityId: election._id,
    req,
  });
  res.json({ election });
});

router.get('/users', async (req, res) => {
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  const users = await User.find(filter)
    .populate('assignedPollingUnit')
    .populate('assignedStates')
    .populate('assignedLgas')
    .populate('assignedWards')
    .sort({ createdAt: -1 });
  res.json({ users: users.map((u) => u.toSafeJSON()) });
});

router.post(
  '/users',
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 8 }),
  body('fullName').trim().notEmpty(),
  body('role').isIn(['super_admin', 'supervisor', 'agent', 'viewer']),
  async (req, res) => {
    if (!validate(req, res)) return;
    const exists = await User.findOne({ email: req.body.email.toLowerCase() });
    if (exists) return res.status(409).json({ error: 'Email already registered' });

    const passwordHash = await User.hashPassword(req.body.password);
    const user = await User.create({
      email: req.body.email.toLowerCase(),
      passwordHash,
      fullName: req.body.fullName,
      phone: req.body.phone,
      role: req.body.role,
      assignedStates: req.body.assignedStates || [],
      assignedLgas: req.body.assignedLgas || [],
      assignedWards: req.body.assignedWards || [],
      assignedPollingUnit: req.body.assignedPollingUnit || undefined,
    });

    await writeAudit({
      actor: req.user,
      action: 'user_created',
      entityType: 'User',
      entityId: user._id,
      details: { email: user.email, role: user.role },
      req,
    });

    res.status(201).json({ user: user.toSafeJSON() });
  }
);

router.put('/users/:id', async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (req.body.fullName !== undefined) user.fullName = req.body.fullName;
  if (req.body.phone !== undefined) user.phone = req.body.phone;
  if (req.body.isActive !== undefined) user.isActive = req.body.isActive;
  if (req.body.assignedStates !== undefined) user.assignedStates = req.body.assignedStates;
  if (req.body.assignedLgas !== undefined) user.assignedLgas = req.body.assignedLgas;
  if (req.body.assignedWards !== undefined) user.assignedWards = req.body.assignedWards;
  if (req.body.assignedPollingUnit !== undefined) {
    user.assignedPollingUnit = req.body.assignedPollingUnit || undefined;
  }
  if (req.body.password) {
    user.passwordHash = await User.hashPassword(req.body.password);
  }

  await user.save();
  await writeAudit({
    actor: req.user,
    action: 'user_updated',
    entityType: 'User',
    entityId: user._id,
    req,
  });
  res.json({ user: user.toSafeJSON() });
});

// ---- Agent registration approvals ----
router.get('/agent-registrations', async (req, res) => {
  const status = req.query.status || 'pending';
  const filter = { role: 'agent' };
  if (status !== 'all') filter.approvalStatus = status;

  const agents = await User.find(filter)
    .populate({
      path: 'assignedPollingUnit',
      select: 'name code',
      populate: [
        { path: 'ward', select: 'name code' },
        { path: 'lga', select: 'name code' },
        { path: 'state', select: 'name code' },
      ],
    })
    .sort({ createdAt: -1 })
    .limit(500);

  res.json({ agents: agents.map((a) => ({ ...a.toSafeJSON(), assignedPollingUnit: a.assignedPollingUnit })) });
});

router.post('/agent-registrations/:id/approve', async (req, res) => {
  const agent = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  agent.approvalStatus = 'approved';
  agent.isActive = true;
  agent.approvedBy = req.user._id;
  agent.approvedAt = new Date();
  agent.rejectionReason = undefined;
  await agent.save();

  await Notification.create({
    user: agent._id,
    title: 'Registration approved',
    message: 'Your agent registration has been approved. You can now submit results.',
    type: 'success',
  });

  await writeAudit({
    actor: req.user,
    action: 'agent_registration_approved',
    entityType: 'User',
    entityId: agent._id,
    details: { email: agent.email },
    req,
  });

  res.json({ agent: agent.toSafeJSON() });
});

router.post('/agent-registrations/:id/reject', async (req, res) => {
  const agent = await User.findOne({ _id: req.params.id, role: 'agent' });
  if (!agent) return res.status(404).json({ error: 'Agent not found' });

  agent.approvalStatus = 'rejected';
  agent.rejectionReason = req.body.reason || 'Registration rejected by administrator';
  await agent.save();

  await Notification.create({
    user: agent._id,
    title: 'Registration rejected',
    message: agent.rejectionReason,
    type: 'correction',
  });

  await writeAudit({
    actor: req.user,
    action: 'agent_registration_rejected',
    entityType: 'User',
    entityId: agent._id,
    details: { email: agent.email, reason: agent.rejectionReason },
    req,
  });

  res.json({ agent: agent.toSafeJSON() });
});

router.get('/results', async (req, res) => {
  const filter = { isLatest: true };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.electionId) filter.election = req.query.electionId;
  if (req.query.locationStatus) filter.locationStatus = req.query.locationStatus;

  const results = await Result.find(filter)
    .populate('election', 'title')
    .populate('pollingUnit', 'name code')
    .populate('ward', 'name code')
    .populate('lga', 'name code')
    .populate('state', 'name code')
    .populate('agent', 'fullName email')
    .sort({ submittedAt: -1 })
    .limit(500);

  res.json({ results });
});

router.post('/results/:id/verify', async (req, res) => {
  const { action, comments } = req.body;
  if (!['approve', 'reject', 'request_correction'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action' });
  }

  const result = await Result.findById(req.params.id);
  if (!result || !result.isLatest) return res.status(404).json({ error: 'Result not found' });

  const statusMap = {
    approve: 'approved',
    reject: 'rejected',
    request_correction: 'correction_requested',
  };
  result.status = statusMap[action];
  result.correctionNote = comments || '';
  result.verifications.push({
    action,
    reviewedBy: req.user._id,
    reviewerName: req.user.fullName,
    comments,
  });
  await result.save();

  await Notification.create({
    user: result.agent,
    title: `Result ${statusMap[action].replace('_', ' ')}`,
    message:
      comments ||
      `Your submission for polling unit was marked as ${statusMap[action].replace('_', ' ')}.`,
    type: action === 'approve' ? 'success' : 'correction',
    relatedResult: result._id,
  });

  await writeAudit({
    actor: req.user,
    action: `result_${action}`,
    entityType: 'Result',
    entityId: result._id,
    details: { comments },
    req,
  });

  res.json({ result });
});

router.get('/location-alerts', async (_req, res) => {
  const alerts = await Result.find({ isLatest: true, locationStatus: 'flagged' })
    .populate('agent', 'fullName email')
    .populate('pollingUnit', 'name code latitude longitude')
    .sort({ submittedAt: -1 })
    .limit(200);
  const logs = await LocationLog.find({ status: 'flagged' })
    .populate('agent', 'fullName')
    .populate('pollingUnit', 'name code')
    .sort({ createdAt: -1 })
    .limit(100);
  res.json({ alerts, logs });
});

router.get('/audit-logs', async (req, res) => {
  const logs = await AuditLog.find()
    .sort({ createdAt: -1 })
    .limit(Number(req.query.limit) || 200);
  res.json({ logs });
});

router.get('/settings', async (_req, res) => {
  const settings = await Settings.find();
  const map = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  res.json({
    settings: {
      gpsMaxDistanceMeters: map.gpsMaxDistanceMeters ?? Number(process.env.GPS_MAX_DISTANCE_METERS || 500),
      publicResultsEnabled: map.publicResultsEnabled ?? process.env.PUBLIC_RESULTS_ENABLED === 'true',
      sessionTimeoutMinutes: map.sessionTimeoutMinutes ?? Number(process.env.SESSION_TIMEOUT_MINUTES || 60),
      ...map,
    },
  });
});

router.put('/settings', async (req, res) => {
  const entries = Object.entries(req.body || {});
  for (const [key, value] of entries) {
    await Settings.findOneAndUpdate(
      { key },
      { key, value },
      { upsert: true, new: true }
    );
  }
  await writeAudit({
    actor: req.user,
    action: 'settings_updated',
    entityType: 'Settings',
    details: req.body,
    req,
  });
  res.json({ ok: true });
});

router.get('/collation/:electionId', async (req, res) => {
  try {
    const data = await collateHierarchy(req.params.electionId, {
      stateId: req.query.stateId,
      lgaId: req.query.lgaId,
      wardId: req.query.wardId,
    });
    res.json(data);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
