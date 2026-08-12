const express = require('express');
const { body, param, validationResult } = require('express-validator');
const State = require('../models/State');
const Lga = require('../models/Lga');
const Ward = require('../models/Ward');
const PollingUnit = require('../models/PollingUnit');
const { authenticate, requireRoles } = require('../middleware/auth');
const { writeAudit } = require('../services/audit');

const router = express.Router();

function validate(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: 'Validation failed', details: errors.array() });
    return false;
  }
  return true;
}

// Public-ish read endpoints for cascading selects (authenticated)
router.get('/states', authenticate, async (_req, res) => {
  const states = await State.find({ isActive: true }).sort({ name: 1 });
  res.json({ states });
});

router.get('/states/:stateId/lgas', authenticate, async (req, res) => {
  const lgas = await Lga.find({ state: req.params.stateId, isActive: true }).sort({ name: 1 });
  res.json({ lgas });
});

router.get('/lgas/:lgaId/wards', authenticate, async (req, res) => {
  const wards = await Ward.find({ lga: req.params.lgaId, isActive: true }).sort({ name: 1 });
  res.json({ wards });
});

router.get('/wards/:wardId/polling-units', authenticate, async (req, res) => {
  const units = await PollingUnit.find({ ward: req.params.wardId, isActive: true }).sort({
    name: 1,
  });
  res.json({ pollingUnits: units });
});

// Admin create endpoints
router.post(
  '/states',
  authenticate,
  requireRoles('super_admin'),
  body('name').trim().notEmpty(),
  body('code').trim().notEmpty(),
  async (req, res) => {
    if (!validate(req, res)) return;
    const state = await State.create({
      name: req.body.name,
      code: req.body.code.toUpperCase(),
    });
    await writeAudit({
      actor: req.user,
      action: 'state_created',
      entityType: 'State',
      entityId: state._id,
      details: { name: state.name },
      req,
    });
    res.status(201).json({ state });
  }
);

router.post(
  '/lgas',
  authenticate,
  requireRoles('super_admin'),
  body('name').trim().notEmpty(),
  body('code').trim().notEmpty(),
  body('stateId').notEmpty(),
  async (req, res) => {
    if (!validate(req, res)) return;
    const state = await State.findById(req.body.stateId);
    if (!state) return res.status(404).json({ error: 'State not found' });
    const lga = await Lga.create({
      name: req.body.name,
      code: req.body.code,
      state: state._id,
    });
    await writeAudit({
      actor: req.user,
      action: 'lga_created',
      entityType: 'Lga',
      entityId: lga._id,
      details: { name: lga.name, state: state.name },
      req,
    });
    res.status(201).json({ lga });
  }
);

router.post(
  '/wards',
  authenticate,
  requireRoles('super_admin'),
  body('name').trim().notEmpty(),
  body('code').trim().notEmpty(),
  body('lgaId').notEmpty(),
  async (req, res) => {
    if (!validate(req, res)) return;
    const lga = await Lga.findById(req.body.lgaId);
    if (!lga) return res.status(404).json({ error: 'LGA not found' });
    const ward = await Ward.create({
      name: req.body.name,
      code: req.body.code,
      lga: lga._id,
      state: lga.state,
    });
    await writeAudit({
      actor: req.user,
      action: 'ward_created',
      entityType: 'Ward',
      entityId: ward._id,
      details: { name: ward.name },
      req,
    });
    res.status(201).json({ ward });
  }
);

router.post(
  '/polling-units',
  authenticate,
  requireRoles('super_admin'),
  body('name').trim().notEmpty(),
  body('code').trim().notEmpty(),
  body('wardId').notEmpty(),
  async (req, res) => {
    if (!validate(req, res)) return;
    const ward = await Ward.findById(req.body.wardId);
    if (!ward) return res.status(404).json({ error: 'Ward not found' });
    const unit = await PollingUnit.create({
      name: req.body.name,
      code: req.body.code,
      ward: ward._id,
      lga: ward.lga,
      state: ward.state,
      address: req.body.address,
      latitude: req.body.latitude,
      longitude: req.body.longitude,
      registeredVoters: req.body.registeredVoters || 0,
    });
    await writeAudit({
      actor: req.user,
      action: 'polling_unit_created',
      entityType: 'PollingUnit',
      entityId: unit._id,
      details: { name: unit.name, code: unit.code },
      req,
    });
    res.status(201).json({ pollingUnit: unit });
  }
);

router.put(
  '/polling-units/:id',
  authenticate,
  requireRoles('super_admin'),
  param('id').isMongoId(),
  async (req, res) => {
    if (!validate(req, res)) return;
    const unit = await PollingUnit.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          name: req.body.name,
          address: req.body.address,
          latitude: req.body.latitude,
          longitude: req.body.longitude,
          registeredVoters: req.body.registeredVoters,
          isActive: req.body.isActive,
        },
      },
      { new: true }
    );
    if (!unit) return res.status(404).json({ error: 'Polling unit not found' });
    await writeAudit({
      actor: req.user,
      action: 'polling_unit_updated',
      entityType: 'PollingUnit',
      entityId: unit._id,
      req,
    });
    res.json({ pollingUnit: unit });
  }
);

router.get('/tree', authenticate, requireRoles('super_admin', 'supervisor', 'viewer'), async (_req, res) => {
  const states = await State.find({ isActive: true }).sort({ name: 1 }).lean();
  const lgas = await Lga.find({ isActive: true }).lean();
  const wards = await Ward.find({ isActive: true }).lean();
  const units = await PollingUnit.find({ isActive: true }).lean();

  const tree = states.map((s) => ({
    ...s,
    lgas: lgas
      .filter((l) => String(l.state) === String(s._id))
      .map((l) => ({
        ...l,
        wards: wards
          .filter((w) => String(w.lga) === String(l._id))
          .map((w) => ({
            ...w,
            pollingUnits: units.filter((u) => String(u.ward) === String(w._id)),
          })),
      })),
  }));

  res.json({ tree });
});

module.exports = router;
