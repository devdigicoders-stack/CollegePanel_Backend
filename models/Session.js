const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  recordType: { type: String, default: 'session', immutable: true },
  name: { type: String, required: true, trim: true }, // e.g., "2026-27", "2024-2027"
  startDate: { type: Date, required: false },
  endDate: { type: Date, required: false },
  masterId: { type: mongoose.Schema.Types.ObjectId, required: false },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: false }, // Optional for Master sessions
  status: { type: String, enum: ['Active', 'Upcoming', 'Completed', 'Inactive'], default: 'Active' }
}, { timestamps: true, collection: 'semesters' });

// Keep Session scoped inside the existing 'semesters' collection (avoids Atlas 500-collection limit)
sessionSchema.pre(/^find|count|distinct|delete/, function () {
  this.where({ recordType: 'session' });
});

// Ensure session name is unique per college (and unique for masters where collegeId is null/absent)
sessionSchema.index(
  { name: 1, collegeId: 1 },
  { unique: true, partialFilterExpression: { recordType: 'session' } }
);
sessionSchema.index({ collegeId: 1, recordType: 1, status: 1, name: -1 });

module.exports = mongoose.model('Session', sessionSchema);
