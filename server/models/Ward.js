const mongoose = require('mongoose');

const wardSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    lga: { type: mongoose.Schema.Types.ObjectId, ref: 'Lga', required: true },
    state: { type: mongoose.Schema.Types.ObjectId, ref: 'State', required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

wardSchema.index({ lga: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('Ward', wardSchema);
