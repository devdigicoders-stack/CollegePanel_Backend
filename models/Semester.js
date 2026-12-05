const mongoose = require('mongoose');

const semesterSchema = new mongoose.Schema({
  recordType: { type: String, default: 'semester' },
  semesterNumber: { type: Number, required: true },
  startDate: { type: Date, required: true },
  masterId: { type: mongoose.Schema.Types.ObjectId, required: false },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: false }, // Optional for Master semesters
  status: { type: String, enum: ['Active', 'Upcoming', 'Completed'], default: 'Upcoming' }
}, { timestamps: true });

// Exclude Session records that share the existing 'semesters' collection
semesterSchema.pre(/^find|count|distinct|delete/, function () {
  this.where({ recordType: { $ne: 'session' } });
});

semesterSchema.index({ collegeId: 1, semesterNumber: 1 });

module.exports = mongoose.model('Semester', semesterSchema);
