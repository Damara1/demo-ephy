const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const {
  signToken,
  setAuthCookie,
  clearAuthCookie,
  authenticate,
} = require('../middleware/auth');
const { writeAudit } = require('../services/audit');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Try again later.' },
});

router.post(
  '/login',
  loginLimiter,
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Invalid credentials format', details: errors.array() });
    }

    const { email, password } = req.body;
    const user = await User.findOne({ email: email.toLowerCase() });

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.isLocked()) {
      return res.status(423).json({ error: 'Account temporarily locked due to failed attempts' });
    }

    if (!user.isActive) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    const ok = await user.comparePassword(password);
    if (!ok) {
      user.failedLoginAttempts += 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = new Date(Date.now() + 30 * 60 * 1000);
      }
      await user.save();
      await writeAudit({
        actor: user,
        action: 'login_failed',
        entityType: 'User',
        entityId: user._id,
        req,
      });
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    user.lastLoginAt = new Date();
    user.lastLoginIp = req.ip;
    await user.save();

    const token = signToken(user);
    setAuthCookie(res, token);

    await writeAudit({
      actor: user,
      action: 'login_success',
      entityType: 'User',
      entityId: user._id,
      req,
    });

    return res.json({
      token,
      user: user.toSafeJSON(),
      redirect:
        user.role === 'super_admin'
          ? '/admin/'
          : user.role === 'supervisor'
            ? '/supervisor/'
            : user.role === 'agent'
              ? '/agent/'
              : '/viewer/',
    });
  }
);

router.post('/logout', authenticate, async (req, res) => {
  await writeAudit({
    actor: req.user,
    action: 'logout',
    entityType: 'User',
    entityId: req.user._id,
    req,
  });
  clearAuthCookie(res);
  return res.json({ ok: true });
});

router.get('/me', authenticate, async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate('assignedPollingUnit')
    .populate('assignedStates')
    .populate('assignedLgas')
    .populate('assignedWards');
  return res.json({ user: user.toSafeJSON(), populated: user });
});

module.exports = router;
