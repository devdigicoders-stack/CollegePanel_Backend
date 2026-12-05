const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
  type: { type: String, enum: ['Leave', 'Outing'], required: true },
  fromDate: { type: Date, required: true },
  toDate: { type: Date, required: true },
  reason: { type: String, required: true },
  destination: { type: String, default: '' },
  emergencyContact: { type: String, default: '' },
  rejectionReason: { type: String, default: '' },
  remarks: { type: String, default: '' },
  actionBy: { type: String, default: '' },
  actionDate: { type: Date },
  status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

schema.index({ collegeId: 1, status: 1, createdAt: -1 });
schema.index({ collegeId: 1, studentId: 1, createdAt: -1 });

module.exports = mongoose.models.HostelLeaveOuting || mongoose.model('HostelLeaveOuting', schema);