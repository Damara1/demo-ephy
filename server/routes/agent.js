const express = require('express');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const Election = require('../models/Election');
const Result = require('../models/Result');
const PollingUnit = require('../models/PollingUnit');
const LocationLog = require('../models/LocationLog');
const Notification = require('../models/Notification');
const Settings = require('../models/Settings');
const { authenticate, requireRoles } = require('../middleware/auth');
const { upload } = require('../middleware/upload');
const { evaluateLocation } = require('../services/gps');
const { writeAudit } = require('../services/audit');

const router = express.Router();
router.use(authenticate, requireRoles('agent'));

// A self-registered agent can log in but cannot perform any action until an
// admin approves their registration.
function requireApprovedAgent(req, res, next) {
  if (req.user.approvalStatus !== 'approved') {
    return res.status(403).json({
      error:
        req.user.approvalStatus === 'rejected'
          ? 'Your agent registration was rejected. Please contact the administrator.'
          : 'Your agent registration is pending admin approval.',
      approvalStatus: req.user.approvalStatus,
    });
  }
  return next();
}
router.use(requireApprovedAgent);

async function getGpsMaxDistance() {
  const setting = await Settings.findOne({ key: 'gpsMaxDistanceMeters' });
  return setting?.value ?? Number(process.env.GPS_MAX_DISTANCE_METERS || 500);
}

router.get('/dashboard', async (req, res) => {
  const agent = await User.findById(req.user._id).populate({
    path: 'assignedPollingUnit',
    populate: [
      { path: 'ward', select: 'name code' },
      { path: 'lga', select: 'name code' },
      { path: 'state', select: 'name code' },
    ],
  });

  const pu = agent.assignedPollingUnit;
  const activeElection = await Election.findOne({ status: 'active' }).sort({ electionDate: -1 });

  let latestResult = null;
  if (activeElection && pu) {
    latestResult = await Result.findOne({
      election: activeElection._id,
      pollingUnit: pu._id,
      agent: agent._id,
      isLatest: true,
    });
  }

  const notifications = await Notification.find({ user: agent._id })
    .sort({ createdAt: -1 })
    .limit(10);

  res.json({
    agent: agent.toSafeJSON(),
    assignment: pu
      ? {
          pollingUnit: { id: pu._id, name: pu.name, code: pu.code },
          ward: pu.ward,
          lga: pu.lga,
          state: pu.state,
          latitude: pu.latitude,
          longitude: pu.longitude,
        }
      : null,
    election: activeElection,
    submission: latestResult
      ? {
          id: latestResult._id,
          status: latestResult.status,
          locationStatus: latestResult.locationStatus,
          submittedAt: latestResult.submittedAt,
          correctionNote: latestResult.correctionNote,
        }
      : { status: 'pending', locationStatus: 'not_captured' },
    notifications,
  });
});

router.get('/assignment', async (req, res) => {
  const agent = await User.findById(req.user._id).populate({
    path: 'assignedPollingUnit',
    populate: [{ path: 'ward' }, { path: 'lga' }, { path: 'state' }],
  });
  if (!agent.assignedPollingUnit) {
    return res.status(404).json({ error: 'No polling unit assigned' });
  }
  res.json({ assignment: agent.assignedPollingUnit });
});

router.post(
  '/location/check-in',
  body('latitude').isFloat({ min: -90, max: 90 }),
  body('longitude').isFloat({ min: -180, max: 180 }),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Invalid coordinates', details: errors.array() });
    }

    const pu = await PollingUnit.findById(req.user.assignedPollingUnit);
    if (!pu) return res.status(400).json({ error: 'No polling unit assigned' });

    const maxDistance = await getGpsMaxDistance();
    const evaluation = evaluateLocation(
      pu.latitude,
      pu.longitude,
      req.body.latitude,
      req.body.longitude,
      maxDistance
    );

    const log = await LocationLog.create({
      agent: req.user._id,
      pollingUnit: pu._id,
      eventType: 'check_in',
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      accuracy: req.body.accuracy,
      distanceFromPuMeters: evaluation.distanceFromPuMeters,
      status: evaluation.status,
      disclosedToAgent: true,
      ipAddress: req.ip,
      deviceInfo: req.headers['user-agent'],
    });

    await writeAudit({
      actor: req.user,
      action: 'location_check_in',
      entityType: 'LocationLog',
      entityId: log._id,
      details: evaluation,
      req,
    });

    res.json({
      disclosure:
        'Location is collected only for this authorized election check-in and is compared to your assigned polling unit coordinates.',
      evaluation,
      log,
    });
  }
);

router.get('/submissions', async (req, res) => {
  const results = await Result.find({ agent: req.user._id })
    .populate('election', 'title')
    .populate('pollingUnit', 'name code')
    .sort({ submittedAt: -1 });
  res.json({ results });
});

router.get('/corrections', async (req, res) => {
  const results = await Result.find({
    agent: req.user._id,
    isLatest: true,
    status: { $in: ['rejected', 'correction_requested'] },
  })
    .populate('election', 'title')
    .populate('pollingUnit', 'name code');
  res.json({ results });
});

router.post(
  '/results',
  upload.array('documents', 3),
  async (req, res) => {
    try {
      const pu = await PollingUnit.findById(req.user.assignedPollingUnit);
      if (!pu) return res.status(400).json({ error: 'No polling unit assigned' });

      const election = await Election.findById(req.body.electionId);
      if (!election || election.status !== 'active') {
        return res.status(400).json({ error: 'No active election found for submission' });
      }

      let candidateVotes;
      try {
        candidateVotes =
          typeof req.body.candidateVotes === 'string'
            ? JSON.parse(req.body.candidateVotes)
            : req.body.candidateVotes;
      } catch {
        return res.status(400).json({ error: 'Invalid candidate votes payload' });
      }

      if (!Array.isArray(candidateVotes) || candidateVotes.length === 0) {
        return res.status(400).json({ error: 'Candidate votes are required' });
      }

      const accreditedVoters = Number(req.body.accreditedVoters);
      const totalVotesCast = Number(req.body.totalVotesCast);
      const rejectedVotes = Number(req.body.rejectedVotes);

      if ([accreditedVoters, totalVotesCast, rejectedVotes].some((n) => Number.isNaN(n) || n < 0)) {
        return res.status(400).json({ error: 'Vote counts must be non-negative numbers' });
      }

      const candidateTotal = candidateVotes.reduce((sum, c) => sum + Number(c.votes || 0), 0);
      if (candidateTotal + rejectedVotes > totalVotesCast) {
        return res.status(400).json({
          error: 'Candidate votes plus rejected votes cannot exceed total votes cast',
        });
      }

      const existing = await Result.findOne({
        election: election._id,
        pollingUnit: pu._id,
        isLatest: true,
      });

      if (existing && !['rejected', 'correction_requested'].includes(existing.status)) {
        return res.status(409).json({
          error: 'A result already exists for this polling unit. Wait for rejection/correction request.',
        });
      }

      const latitude = req.body.latitude !== undefined ? Number(req.body.latitude) : null;
      const longitude = req.body.longitude !== undefined ? Number(req.body.longitude) : null;
      const gpsAccuracy =
        req.body.gpsAccuracy !== undefined ? Number(req.body.gpsAccuracy) : undefined;

      let locationStatus = 'not_captured';
      let distanceFromPuMeters;
      if (latitude !== null && longitude !== null && !Number.isNaN(latitude) && !Number.isNaN(longitude)) {
        const maxDistance = await getGpsMaxDistance();
        const evaluation = evaluateLocation(
          pu.latitude,
          pu.longitude,
          latitude,
          longitude,
          maxDistance
        );
        locationStatus = evaluation.status;
        distanceFromPuMeters = evaluation.distanceFromPuMeters;
      } else {
        locationStatus = 'missing';
      }

      const documents = (req.files || []).map((f) => ({
        filename: f.filename,
        originalName: f.originalname,
        mimeType: f.mimetype,
        size: f.size,
      }));

      const normalizedVotes = candidateVotes.map((cv) => {
        const match = election.candidates.id(cv.candidateId) ||
          election.candidates.find((c) => String(c._id) === String(cv.candidateId));
        return {
          candidateId: match?._id || cv.candidateId,
          candidateName: match?.name || cv.candidateName,
          party: match?.party || cv.party,
          votes: Number(cv.votes) || 0,
        };
      });

      let version = 1;
      if (existing) {
        existing.history.push({
          version: existing.version,
          accreditedVoters: existing.accreditedVoters,
          totalVotesCast: existing.totalVotesCast,
          rejectedVotes: existing.rejectedVotes,
          candidateVotes: existing.candidateVotes,
          documents: existing.documents,
          submittedAt: existing.submittedAt,
          submittedBy: existing.agent,
          reason: existing.correctionNote || 'Superseded by correction',
        });
        existing.isLatest = false;
        await existing.save();
        version = existing.version + 1;
      }

      const result = await Result.create({
        election: election._id,
        pollingUnit: pu._id,
        ward: pu.ward,
        lga: pu.lga,
        state: pu.state,
        agent: req.user._id,
        accreditedVoters,
        totalVotesCast,
        rejectedVotes,
        candidateVotes: normalizedVotes,
        documents,
        status: 'pending',
        locationStatus,
        latitude,
        longitude,
        gpsAccuracy,
        distanceFromPuMeters,
        submittedAt: new Date(),
        ipAddress: req.ip,
        deviceInfo: req.headers['user-agent'],
        version,
        isLatest: true,
      });

      if (latitude !== null && longitude !== null) {
        await LocationLog.create({
          agent: req.user._id,
          pollingUnit: pu._id,
          result: result._id,
          eventType: version > 1 ? 'correction' : 'submission',
          latitude,
          longitude,
          accuracy: gpsAccuracy,
          distanceFromPuMeters,
          status: locationStatus === 'verified' ? 'verified' : 'flagged',
          disclosedToAgent: true,
          ipAddress: req.ip,
          deviceInfo: req.headers['user-agent'],
        });
      }

      // Notify supervisors in area
      const supervisors = await User.find({
        role: 'supervisor',
        isActive: true,
        $or: [
          { assignedWards: pu.ward },
          { assignedLgas: pu.lga },
          { assignedStates: pu.state },
        ],
      });
      for (const s of supervisors) {
        await Notification.create({
          user: s._id,
          title: 'New result submitted',
          message: `${req.user.fullName} submitted a result for ${pu.name} (${pu.code})`,
          type: locationStatus === 'flagged' ? 'warning' : 'info',
          relatedResult: result._id,
        });
      }

      await writeAudit({
        actor: req.user,
        action: version > 1 ? 'result_resubmitted' : 'result_submitted',
        entityType: 'Result',
        entityId: result._id,
        details: { locationStatus, version },
        req,
      });

      res.status(201).json({
        result,
        disclosure:
          'GPS was captured only for this authorized election submission and compared with your assigned polling unit.',
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message || 'Submission failed' });
    }
  }
);

router.get('/notifications', async (req, res) => {
  const notifications = await Notification.find({ user: req.user._id })
    .sort({ createdAt: -1 })
    .limit(50);
  res.json({ notifications });
});

router.post('/notifications/:id/read', async (req, res) => {
  await Notification.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id },
    { isRead: true }
  );
  res.json({ ok: true });
});

module.exports = router;
