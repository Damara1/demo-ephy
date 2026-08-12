const mongoose = require('mongoose');

const locationLogSchema = new mongoose.Schema(
  {
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    pollingUnit: { type: mongoose.Schema.Types.ObjectId, ref: 'PollingUnit' },
    result: { type: mongoose.Schema.Types.ObjectId, ref: 'Result' },
    eventType: {
      type: String,
      enum: ['check_in', 'submission', 'correction'],
      required: true,
    },
    latitude: { type: Number, required: true },
    longitude: { type: Number, required: true },
    accuracy: { type: Number },
    distanceFromPuMeters: { type: Number },
    status: { type: String, enum: ['verified', 'flagged'], required: true },
    disclosedToAgent: { type: Boolean, default: true },
    ipAddress: { type: String },
    deviceInfo: { type: String },
  },
  { timestamps: true }
);

locationLogSchema.index({ agent: 1, createdAt: -1 });
locationLogSchema.index({ pollingUnit: 1, createdAt: -1 });

module.exports = mongoose.model('LocationLog', locationLogSchema);
