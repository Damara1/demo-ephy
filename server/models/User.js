const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const ROLES = ['super_admin', 'supervisor', 'agent', 'viewer'];

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    role: { type: String, enum: ROLES, required: true },
    isActive: { type: Boolean, default: true },
    // Supervisor scope
    assignedStates: [{ type: mongoose.Schema.Types.ObjectId, ref: 'State' }],
    assignedLgas: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Lga' }],
    assignedWards: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Ward' }],
    // Agent assignment
    assignedPollingUnit: { type: mongoose.Schema.Types.ObjectId, ref: 'PollingUnit' },
    // Security
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date },
    lastLoginAt: { type: Date },
    lastLoginIp: { type: String },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = async function comparePassword(password) {
  return bcrypt.compare(password, this.passwordHash);
};

userSchema.statics.hashPassword = async function hashPassword(password) {
  return bcrypt.hash(password, 12);
};

userSchema.methods.isLocked = function isLocked() {
  return !!(this.lockUntil && this.lockUntil > Date.now());
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    email: this.email,
    fullName: this.fullName,
    phone: this.phone,
    role: this.role,
    isActive: this.isActive,
    assignedStates: this.assignedStates,
    assignedLgas: this.assignedLgas,
    assignedWards: this.assignedWards,
    assignedPollingUnit: this.assignedPollingUnit,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
module.exports.ROLES = ROLES;
