const mongoose = require('mongoose');

const hostelAllocationSchema = new mongoose.Schema({
  roomId: { type: mongoose.Schema.Types.ObjectId, ref: 'HostelRoom', required: true },
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  allotmentDate: { type: Date, required: true, default: Date.now },
  status: { type: String, enum: ['Active', 'Vacated'], default: 'Active' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

hostelAllocationSchema.index({ collegeId: 1, studentId: 1, status: 1 });
hostelAllocationSchema.index({ collegeId: 1, roomId: 1, status: 1 });

module.exports = mongoose.model('HostelAllocation', hostelAllocationSchema);
