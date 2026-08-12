const AuditLog = require('../models/AuditLog');

async function writeAudit({
  actor,
  action,
  entityType,
  entityId,
  details,
  req,
}) {
  try {
    await AuditLog.create({
      actor: actor?._id || actor,
      actorName: actor?.fullName,
      actorRole: actor?.role,
      action,
      entityType,
      entityId: entityId ? String(entityId) : undefined,
      details,
      ipAddress: req?.ip || req?.headers?.['x-forwarded-for'],
      userAgent: req?.headers?.['user-agent'],
    });
  } catch (err) {
    console.error('Audit log failed:', err.message);
  }
}

module.exports = { writeAudit };
