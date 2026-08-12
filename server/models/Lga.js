const mongoose = require('mongoose');

const lgaSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true },
    state: { type: mongoose.Schema.Types.ObjectId, ref: 'State', required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

lgaSchema.index({ state: 1, code: 1 }, { unique: true });
lgaSchema.index({ state: 1, name: 1 });

module.exports = mongoose.model('Lga', lgaSchema);
