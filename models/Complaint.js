const mongoose = require('mongoose');

const complaintSchema = new mongoose.Schema({
  complaintId: { type: String, required: true },
  subject: { type: String, required: true },
  category: { type: String, required: true, enum: ['Hostel', 'Maintenance', 'Academics', 'Library', 'IT', 'Transport', 'Food', 'Other'] },
  submittedBy: { type: String, required: true },
  submittedById: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
  submittedByRole: { type: String, default: 'Student' },
  studentCode: { type: String, default: '' },
  course: { type: String, default: '' },
  branch: { type: String, default: '' },
  department: { type: String, default: '' },
  targetDepartment: { type: String, default: '' },
  year: { type: String, default: '' },
  semester: { type: String, default: '' },
  status: { type: String, enum: ['Pending', 'In Progress', 'Resolved', 'Rejected'], default: 'Pending' },
  description: { type: String, required: true },
  adminReply: { type: String },
  updatedByName: { type: String, default: '' },
  updatedByRole: { type: String, default: '' },
  priority: { type: String, enum: ['Low', 'Medium', 'High', 'Urgent'], default: 'Medium' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

complaintSchema.index({ complaintId: 1, collegeId: 1 }, { unique: true });
complaintSchema.index({ collegeId: 1, status: 1, createdAt: -1 });
complaintSchema.index({ collegeId: 1, category: 1, status: 1, createdAt: -1 });
complaintSchema.index({ collegeId: 1, submittedById: 1, createdAt: -1 });

module.exports = mongoose.model('Complaint', complaintSchema);