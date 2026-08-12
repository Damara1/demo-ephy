const jwt = require('jsonwebtoken');
const User = require('../models/User');

const JWT_COOKIE = 'election_token';

function signToken(user) {
  const timeoutMinutes = Number(process.env.SESSION_TIMEOUT_MINUTES || 60);
  return jwt.sign(
    { sub: user._id.toString(), role: user.role, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: `${timeoutMinutes}m` }
  );
}

function setAuthCookie(res, token) {
  const timeoutMinutes = Number(process.env.SESSION_TIMEOUT_MINUTES || 60);
  res.cookie(JWT_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: timeoutMinutes * 60 * 1000,
  });
}

function clearAuthCookie(res) {
  res.clearCookie(JWT_COOKIE);
}

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization;
    const token =
      (header && header.startsWith('Bearer ') && header.slice(7)) ||
      req.cookies?.[JWT_COOKIE];

    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) {
      clearAuthCookie(res);
      return res.status(401).json({ error: 'Invalid or inactive account' });
    }

    req.user = user;
    req.auth = payload;
    return next();
  } catch (err) {
    clearAuthCookie(res);
    return res.status(401).json({ error: 'Session expired or invalid' });
  }
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    return next();
  };
}

function optionalAuth(req, res, next) {
  const header = req.headers.authorization;
  const token =
    (header && header.startsWith('Bearer ') && header.slice(7)) ||
    req.cookies?.[JWT_COOKIE];

  if (!token) return next();

  jwt.verify(token, process.env.JWT_SECRET, async (err, payload) => {
    if (err) return next();
    try {
      const user = await User.findById(payload.sub);
      if (user && user.isActive) {
        req.user = user;
        req.auth = payload;
      }
    } catch (_) {
      /* ignore */
    }
    next();
  });
}

module.exports = {
  JWT_COOKIE,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  authenticate,
  requireRoles,
  optionalAuth,
};
