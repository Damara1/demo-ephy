const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const State = require('../models/State');
const Lga = require('../models/Lga');
const Ward = require('../models/Ward');
const PollingUnit = require('../models/PollingUnit');
const Notification = require('../models/Notification');
const { verifyNin, isValidFormat } = require('../services/nin');
const { writeAudit } = require('../services/audit');

const router = express.Router();

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Try again later.' },
});

// ---- Public cascading geography lookups (no auth) for the registration form ----
router.get('/geo/states', async (_req, res) => {
  const states = await State.find({ isActive: true }).select('name code').sort({ name: 1 });
  res.json({ states });
});

router.get('/geo/states/:stateId/lgas', async (req, res) => {
  const lgas = await Lga.find({ state: req.params.stateId, isActive: true })
    .select('name code')
    .sort({ name: 1 });
  res.json({ lgas });
});

router.get('/geo/lgas/:lgaId/wards', async (req, res) => {
  const wards = await Ward.find({ lga: req.params.lgaId, isActive: true })
    .select('name code')
    .sort({ name: 1 });
  res.json({ wards });
});

router.get('/geo/wards/:wardId/polling-units', async (req, res) => {
  const units = await PollingUnit.find({ ward: req.params.wardId, isActive: true })
    .select('name code')
    .sort({ name: 1 });
  res.json({ pollingUnits: units });
});

// ---- Agent self-registration ----
router.post(
  '/agent',
  registerLimiter,
  body('fullName').trim().notEmpty().withMessage('Full name is required'),
  body('email').isEmail().withMessage('Valid email is required').normalizeEmail(),
  body('phone').trim().notEmpty().withMessage('Phone number is required'),
  body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
  body('nin').custom((v) => isValidFormat(v)).withMessage('NIN must be exactly 11 digits'),
  body('dateOfBirth').notEmpty().withMessage('Date of birth is required'),
  body('gender').isIn(['male', 'female', 'other']).withMessage('Gender is required'),
  body('address').trim().notEmpty().withMessage('Address is required'),
  body('pollingUnitId').notEmpty().withMessage('Polling unit is required'),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: errors.array()[0].msg, details: errors.array() });
    }

    try {
      const nin = String(req.body.nin).trim();

      const [emailTaken, ninTaken] = await Promise.all([
        User.findOne({ email: req.body.email.toLowerCase() }),
        User.findOne({ nin }),
      ]);
      if (emailTaken) return res.status(409).json({ error: 'Email is already registered' });
      if (ninTaken) {
        return res.status(409).json({ error: 'This NIN has already been used to register an agent' });
      }

      const pu = await PollingUnit.findById(req.body.pollingUnitId);
      if (!pu) return res.status(400).json({ error: 'Selected polling unit was not found' });

      // Validate NIN (real provider if configured, otherwise offline format check).
      const ninResult = await verifyNin(nin, {
        fullName: req.body.fullName,
        dateOfBirth: req.body.dateOfBirth,
      });
      if (!ninResult.ok) {
        return res.status(400).json({ error: ninResult.error || 'NIN validation failed' });
      }

      const passwordHash = await User.hashPassword(req.body.password);
      const user = await User.create({
        email: req.body.email.toLowerCase(),
        passwordHash,
        fullName: req.body.fullName,
        phone: req.body.phone,
        role: 'agent',
        nin,
        ninVerified: ninResult.verified,
        dateOfBirth: new Date(req.body.dateOfBirth),
        gender: req.body.gender,
        address: req.body.address,
        assignedPollingUnit: pu._id,
        approvalStatus: 'pending',
        registrationSource: 'self',
        isActive: true,
      });

      // Notify all admins of the pending registration.
      const admins = await User.find({ role: 'super_admin', isActive: true }).select('_id');
      for (const a of admins) {
        await Notification.create({
          user: a._id,
          title: 'New agent registration',
          message: `${user.fullName} registered as an agent and is awaiting approval.`,
          type: 'info',
        });
      }

      await writeAudit({
        actor: user,
        action: 'agent_self_registered',
        entityType: 'User',
        entityId: user._id,
        details: { email: user.email, ninVerified: ninResult.verified, provider: ninResult.provider },
        req,
      });

      return res.status(201).json({
        ok: true,
        message:
          'Registration submitted. Your account is pending admin approval. You can log in to check your status.',
        ninVerified: ninResult.verified,
      });
    } catch (err) {
      console.error(err);
      if (err.code === 11000) {
        return res.status(409).json({ error: 'Email or NIN already registered' });
      }
      return res.status(500).json({ error: 'Registration failed' });
    }
  }
);

module.exports = router;
