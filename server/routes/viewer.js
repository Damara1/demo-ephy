const express = require('express');
const Election = require('../models/Election');
const Result = require('../models/Result');
const State = require('../models/State');
const Lga = require('../models/Lga');
const Ward = require('../models/Ward');
const PollingUnit = require('../models/PollingUnit');
const { authenticate, requireRoles } = require('../middleware/auth');
const { collateHierarchy, collateByScope } = require('../services/collation');

const router = express.Router();
router.use(authenticate, requireRoles('viewer', 'supervisor', 'super_admin'));

router.get('/dashboard', async (_req, res) => {
  const election = await Election.findOne({
    status: { $in: ['active', 'closed'] },
  }).sort({ electionDate: -1 });

  if (!election) {
    return res.json({
      election: null,
      counts: {
        states: await State.countDocuments({ isActive: true }),
        lgas: await Lga.countDocuments({ isActive: true }),
        wards: await Ward.countDocuments({ isActive: true }),
        pollingUnits: await PollingUnit.countDocuments({ isActive: true }),
        approved: 0,
        pending: 0,
      },
      totals: null,
    });
  }

  const [approved, pending, totals] = await Promise.all([
    Result.countDocuments({ election: election._id, isLatest: true, status: 'approved' }),
    Result.countDocuments({ election: election._id, isLatest: true, status: 'pending' }),
    collateByScope(election._id, {}),
  ]);

  res.json({
    election,
    counts: {
      states: await State.countDocuments({ isActive: true }),
      lgas: await Lga.countDocuments({ isActive: true }),
      wards: await Ward.countDocuments({ isActive: true }),
      pollingUnits: await PollingUnit.countDocuments({ isActive: true }),
      approved,
      pending,
    },
    totals,
  });
});

router.get('/results', async (req, res) => {
  const filter = { isLatest: true, status: 'approved' };
  if (req.query.electionId) filter.election = req.query.electionId;
  if (req.query.stateId) filter.state = req.query.stateId;
  if (req.query.lgaId) filter.lga = req.query.lgaId;
  if (req.query.wardId) filter.ward = req.query.wardId;

  const results = await Result.find(filter)
    .populate('election', 'title')
    .populate('pollingUnit', 'name code latitude longitude')
    .populate('ward', 'name code')
    .populate('lga', 'name code')
    .populate('state', 'name code')
    .sort({ submittedAt: -1 })
    .limit(500);

  res.json({ results });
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

router.get('/map/:electionId', async (req, res) => {
  const results = await Result.find({
    election: req.params.electionId,
    isLatest: true,
    status: 'approved',
  })
    .populate('pollingUnit', 'name code latitude longitude')
    .populate('state', 'name code')
    .lean();

  const points = results
    .filter((r) => r.pollingUnit?.latitude != null && r.pollingUnit?.longitude != null)
    .map((r) => ({
      id: r._id,
      name: r.pollingUnit.name,
      code: r.pollingUnit.code,
      lat: r.pollingUnit.latitude,
      lng: r.pollingUnit.longitude,
      state: r.state?.name,
      totalVotesCast: r.totalVotesCast,
      candidates: r.candidateVotes,
    }));

  res.json({ points });
});

router.get('/elections', async (_req, res) => {
  const elections = await Election.find({
    status: { $in: ['active', 'closed'] },
  }).sort({ electionDate: -1 });
  res.json({ elections });
});

module.exports = router;
