const mongoose = require('mongoose');

const RESULT_STATUSES = ['pending', 'approved', 'rejected', 'correction_requested'];
const LOCATION_STATUSES = ['verified', 'flagged', 'missing', 'not_captured'];

const candidateVoteSchema = new mongoose.Schema(
  {
    candidateId: { type: mongoose.Schema.Types.ObjectId, required: true },
    candidateName: { type: String, required: true },
    party: { type: String, required: true },
    votes: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const documentSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true },
    originalName: { type: String },
    mimeType: { type: String },
    size: { type: Number },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const verificationSchema = new mongoose.Schema(
  {
    action: { type: String, enum: ['approve', 'reject', 'request_correction'], required: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reviewerName: { type: String },
    comments: { type: String },
    reviewedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const versionSnapshotSchema = new mongoose.Schema(
  {
    version: { type: Number, required: true },
    accreditedVoters: Number,
    totalVotesCast: Number,
    rejectedVotes: Number,
    candidateVotes: [candidateVoteSchema],
    documents: [documentSchema],
    submittedAt: Date,
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reason: String,
  },
  { _id: false }
);

const resultSchema = new mongoose.Schema(
  {
    election: { type: mongoose.Schema.Types.ObjectId, ref: 'Election', required: true },
    pollingUnit: { type: mongoose.Schema.Types.ObjectId, ref: 'PollingUnit', required: true },
    ward: { type: mongoose.Schema.Types.ObjectId, ref: 'Ward', required: true },
    lga: { type: mongoose.Schema.Types.ObjectId, ref: 'Lga', required: true },
    state: { type: mongoose.Schema.Types.ObjectId, ref: 'State', required: true },
    agent: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    accreditedVoters: { type: Number, required: true, min: 0 },
    totalVotesCast: { type: Number, required: true, min: 0 },
    rejectedVotes: { type: Number, required: true, min: 0 },
    candidateVotes: { type: [candidateVoteSchema], required: true },
    documents: [documentSchema],
    status: { type: String, enum: RESULT_STATUSES, default: 'pending' },
    locationStatus: { type: String, enum: LOCATION_STATUSES, default: 'not_captured' },
    latitude: { type: Number },
    longitude: { type: Number },
    gpsAccuracy: { type: Number },
    distanceFromPuMeters: { type: Number },
    submittedAt: { type: Date, default: Date.now },
    ipAddress: { type: String },
    deviceInfo: { type: String },
    version: { type: Number, default: 1 },
    history: [versionSnapshotSchema],
    verifications: [verificationSchema],
    correctionNote: { type: String },
    isLatest: { type: Boolean, default: true },
  },
  { timestamps: true }
);

resultSchema.index({ election: 1, pollingUnit: 1, isLatest: 1 });
resultSchema.index({ election: 1, status: 1 });
resultSchema.index({ agent: 1, election: 1 });
resultSchema.index({ state: 1, lga: 1, ward: 1 });

module.exports = mongoose.model('Result', resultSchema);
module.exports.RESULT_STATUSES = RESULT_STATUSES;
module.exports.LOCATION_STATUSES = LOCATION_STATUSES;
