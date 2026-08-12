const mongoose = require('mongoose');

const candidateSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    party: { type: String, required: true, trim: true },
    abbreviation: { type: String, trim: true },
    photoUrl: { type: String },
    order: { type: Number, default: 0 },
  },
  { _id: true }
);

const electionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    electionType: {
      type: String,
      enum: ['presidential', 'gubernatorial', 'senatorial', 'house', 'local', 'other'],
      default: 'presidential',
    },
    electionDate: { type: Date, required: true },
    status: {
      type: String,
      enum: ['draft', 'active', 'closed', 'archived'],
      default: 'draft',
    },
    candidates: [candidateSchema],
    publicResultsEnabled: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Election', electionSchema);
