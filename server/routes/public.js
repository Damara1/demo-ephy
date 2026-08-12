const express = require('express');
const { body, validationResult } = require('express-validator');
const Election = require('../models/Election');
const Result = require('../models/Result');
const Settings = require('../models/Settings');
const { collateByScope } = require('../services/collation');
const { writeAudit } = require('../services/audit');

const router = express.Router();

async function publicResultsAllowed(election) {
  const setting = await Settings.findOne({ key: 'publicResultsEnabled' });
  const globalEnabled =
    setting?.value ?? process.env.PUBLIC_RESULTS_ENABLED === 'true';
  if (!globalEnabled) return false;
  if (election) return !!election.publicResultsEnabled || election.status === 'closed';
  return true;
}

router.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'election-result-system' });
});

router.get('/elections', async (_req, res) => {
  const allowed = await publicResultsAllowed();
  if (!allowed) return res.json({ enabled: false, elections: [] });

  const elections = await Election.find({
    $or: [{ publicResultsEnabled: true }, { status: 'closed' }],
    status: { $in: ['active', 'closed'] },
  })
    .select('title electionType electionDate status candidates publicResultsEnabled')
    .sort({ electionDate: -1 });

  res.json({ enabled: true, elections });
});

router.get('/results/:electionId', async (req, res) => {
  const election = await Election.findById(req.params.electionId);
  if (!election) return res.status(404).json({ error: 'Election not found' });

  const allowed = await publicResultsAllowed(election);
  if (!allowed) return res.status(403).json({ error: 'Public results are not enabled' });

  const totals = await collateByScope(election._id, {
    stateId: req.query.stateId,
    lgaId: req.query.lgaId,
    wardId: req.query.wardId,
  });

  const approvedCount = await Result.countDocuments({
    election: election._id,
    isLatest: true,
    status: 'approved',
  });

  res.json({
    election: {
      id: election._id,
      title: election.title,
      electionType: election.electionType,
      electionDate: election.electionDate,
      status: election.status,
      candidates: election.candidates,
    },
    approvedCount,
    totals,
  });
});

router.post(
  '/contact',
  body('name').trim().notEmpty(),
  body('email').isEmail(),
  body('message').trim().isLength({ min: 10, max: 2000 }),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Validation failed', details: errors.array() });
    }

    await writeAudit({
      action: 'contact_message',
      entityType: 'Contact',
      details: {
        name: req.body.name,
        email: req.body.email,
        message: req.body.message,
      },
      req,
    });

    res.json({ ok: true, message: 'Thank you. Your message has been received.' });
  }
);

module.exports = router;
