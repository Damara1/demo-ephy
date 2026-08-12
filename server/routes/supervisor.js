const express = require('express');
const User = require('../models/User');
const Result = require('../models/Result');
const PollingUnit = require('../models/PollingUnit');
const Election = require('../models/Election');
const Notification = require('../models/Notification');
const LocationLog = require('../models/LocationLog');
const { authenticate, requireRoles } = require('../middleware/auth');
const { writeAudit } = require('../services/audit');
const { collateHierarchy } = require('../services/collation');

const router = express.Router();
router.use(authenticate, requireRoles('supervisor', 'super_admin'));

async function getSupervisorScope(user) {
  if (user.role === 'super_admin') {
    return {};
  }

  const filter = { $or: [] };
  if (user.assignedWards?.length) {
    filter.$or.push({ ward: { $in: user.assignedWards } });
  }
  if (user.assignedLgas?.length) {
    filter.$or.push({ lga: { $in: user.assignedLgas } });
  }
  if (user.assignedStates?.length) {
    filter.$or.push({ state: { $in: user.assignedStates } });
  }
  if (!filter.$or.length) {
    return { _id: null }; // no scope = empty
  }
  return filter;
}

async function getScopedPollingUnits(user) {
  if (user.role === 'super_admin') {
    return PollingUnit.find({ isActive: true });
  }
  const or = [];
  if (user.assignedWards?.length) or.push({ ward: { $in: user.assignedWards } });
  if (user.assignedLgas?.length) or.push({ lga: { $in: user.assignedLgas } });
  if (user.assignedStates?.length) or.push({ state: { $in: user.assignedStates } });
  if (!or.length) return [];
  return PollingUnit.find({ isActive: true, $or: or });
}

router.get('/dashboard', async (req, res) => {
  const units = await getScopedPollingUnits(req.user);
  const unitIds = units.map((u) => u._id);

  const agents = await User.find({
    role: 'agent',
    isActive: true,
    assignedPollingUnit: { $in: unitIds },
  }).populate('assignedPollingUnit', 'name code');

  const activeElection = await Election.findOne({ status: 'active' }).sort({ electionDate: -1 });
  const resultFilter = {
    isLatest: true,
    pollingUnit: { $in: unitIds },
  };
  if (activeElection) resultFilter.election = activeElection._id;

  const results = await Result.find(resultFilter)
    .populate('agent', 'fullName email')
    .populate('pollingUnit', 'name code');

  const byPu = Object.fromEntries(results.map((r) => [String(r.pollingUnit._id || r.pollingUnit), r]));

  const rows = units.map((pu) => {
    const agent = agents.find((a) => String(a.assignedPollingUnit?._id || a.assignedPollingUnit) === String(pu._id));
    const result = byPu[String(pu._id)];
    return {
      pollingUnit: { id: pu._id, name: pu.name, code: pu.code },
      agent: agent ? { id: agent._id, fullName: agent.fullName } : null,
      result: result
        ? {
            id: result._id,
            status: result.status,
            locationStatus: result.locationStatus,
            submittedAt: result.submittedAt,
          }
        : null,
      resultLabel: result ? 'Submitted' : 'Missing',
      locationLabel: result?.locationStatus || 'missing',
      statusLabel: result?.status || 'pending',
    };
  });

  const counts = {
    totalPollingUnits: units.length,
    agentsAssigned: agents.length,
    resultsSubmitted: results.length,
    resultsPending: results.filter((r) => r.status === 'pending').length,
    resultsApproved: results.filter((r) => r.status === 'approved').length,
    resultsRejected: results.filter((r) =>
      ['rejected', 'correction_requested'].includes(r.status)
    ).length,
    resultsMissing: units.length - results.length,
    locationVerified: results.filter((r) => r.locationStatus === 'verified').length,
    locationAlerts: results.filter((r) => r.locationStatus === 'flagged').length,
  };

  res.json({ counts, rows, election: activeElection });
});

router.get('/results', async (req, res) => {
  const scope = await getSupervisorScope(req.user);
  const filter = { isLatest: true, ...scope };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.electionId) filter.election = req.query.electionId;

  const results = await Result.find(filter)
    .populate('election', 'title')
    .populate('pollingUnit', 'name code')
    .populate('ward', 'name code')
    .populate('lga', 'name code')
    .populate('state', 'name code')
    .populate('agent', 'fullName email phone')
    .sort({ submittedAt: -1 });

  res.json({ results });
});

router.get('/results/:id', async (req, res) => {
  const result = await Result.findById(req.params.id)
    .populate('election')
    .populate('pollingUnit')
    .populate('ward')
    .populate('lga')
    .populate('state')
    .populate('agent', 'fullName email phone');

  if (!result) return res.status(404).json({ error: 'Result not found' });
  res.json({ result });
});

router.post('/results/:id/verify', async (req, res) => {
  const { action, comments } = req.body;
  if (!['approve', 'reject', 'request_correction'].includes(action)) {
    return res.status(400).json({ error: 'Invalid action' });
  }

  const result = await Result.findById(req.params.id);
  if (!result || !result.isLatest) return res.status(404).json({ error: 'Result not found' });

  // Scope check for supervisors
  if (req.user.role === 'supervisor') {
    const units = await getScopedPollingUnits(req.user);
    const allowed = units.some((u) => String(u._id) === String(result.pollingUnit));
    if (!allowed) return res.status(403).json({ error: 'Result outside your assigned area' });
  }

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
      `Your submission was marked as ${statusMap[action].replace('_', ' ')}.`,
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

router.get('/agents', async (req, res) => {
  const units = await getScopedPollingUnits(req.user);
  const agents = await User.find({
    role: 'agent',
    assignedPollingUnit: { $in: units.map((u) => u._id) },
  }).populate('assignedPollingUnit', 'name code latitude longitude');

  const latestLogs = await LocationLog.aggregate([
    { $match: { agent: { $in: agents.map((a) => a._id) } } },
    { $sort: { createdAt: -1 } },
    {
      $group: {
        _id: '$agent',
        status: { $first: '$status' },
        distanceFromPuMeters: { $first: '$distanceFromPuMeters' },
        createdAt: { $first: '$createdAt' },
        latitude: { $first: '$latitude' },
        longitude: { $first: '$longitude' },
      },
    },
  ]);
  const logMap = Object.fromEntries(latestLogs.map((l) => [String(l._id), l]));

  res.json({
    agents: agents.map((a) => ({
      ...a.toSafeJSON(),
      gps: logMap[String(a._id)] || null,
    })),
  });
});

router.get('/missing', async (req, res) => {
  const units = await getScopedPollingUnits(req.user);
  const activeElection = await Election.findOne({ status: 'active' }).sort({ electionDate: -1 });
  if (!activeElection) return res.json({ missing: [] });

  const submitted = await Result.find({
    election: activeElection._id,
    isLatest: true,
    pollingUnit: { $in: units.map((u) => u._id) },
  }).select('pollingUnit');

  const submittedSet = new Set(submitted.map((r) => String(r.pollingUnit)));
  const agents = await User.find({
    role: 'agent',
    assignedPollingUnit: { $in: units.map((u) => u._id) },
  });

  const missing = units
    .filter((u) => !submittedSet.has(String(u._id)))
    .map((u) => {
      const agent = agents.find(
        (a) => String(a.assignedPollingUnit) === String(u._id)
      );
      return {
        pollingUnit: { id: u._id, name: u.name, code: u.code },
        agent: agent ? { id: agent._id, fullName: agent.fullName } : null,
      };
    });

  res.json({ missing, election: activeElection });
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

router.get('/notifications', async (req, res) => {
  const notifications = await Notification.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50);
  res.json({ notifications });
});

module.exports = router;
