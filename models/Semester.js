const mongoose = require('mongoose');

const semesterSchema = new mongoose.Schema({
  semesterNumber: { type: Number, required: true },
  startDate: { type: Date, required: true },
  masterId: { type: mongoose.Schema.Types.ObjectId, required: false },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: false }, // Optional for Master semesters
  status: { type: String, enum: ['Active', 'Upcoming', 'Completed'], default: 'Upcoming' }
}, { timestamps: true });

module.exports = mongoose.model('Semester', semesterSchema);
