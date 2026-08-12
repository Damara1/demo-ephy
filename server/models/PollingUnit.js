const mongoose = require('mongoose');

const pollingUnitSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    ward: { type: mongoose.Schema.Types.ObjectId, ref: 'Ward', required: true },
    lga: { type: mongoose.Schema.Types.ObjectId, ref: 'Lga', required: true },
    state: { type: mongoose.Schema.Types.ObjectId, ref: 'State', required: true },
    address: { type: String, trim: true },
    latitude: { type: Number },
    longitude: { type: Number },
    registeredVoters: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

pollingUnitSchema.index({ ward: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('PollingUnit', pollingUnitSchema);
