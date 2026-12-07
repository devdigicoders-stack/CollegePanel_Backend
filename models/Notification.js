const mongoose = require('mongoose');

const notificationSchema = new mongoose.Schema({
  notificationId: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, default: '' },
  audience: {
    type: String,
    enum: [
      'All',
      'All Students',
      'All Staff',
      'All Parents',
      'Specific Department',
      'Specific Course',
      'Specific Class',
      'Specific Branch',
      'Specific Semester',
      'Targeted Students',
      'Hostel Residents'
    ],
    required: true
  },
  type: { type: String, enum: ['Announcement', 'SMS / Email', 'Notification', 'Urgent Alert'], default: 'Announcement' },
  targetCourse: { type: String, default: '' },
  targetBranch: { type: String, default: '' },
  targetSemester: { type: String, default: '' },
  targetDepartment: { type: String, default: '' },
  link: { type: String, default: '' },
  recipientCount: { type: Number, default: 0 },
  pushSentCount: { type: Number, default: 0 },
  publishedBy: { type: String, required: true },
  publishedById: { type: mongoose.Schema.Types.ObjectId },
  dateOfPublishing: { type: Date, default: Date.now, required: true },
  status: { type: String, enum: ['Published', 'Draft'], default: 'Draft' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

notificationSchema.index({ notificationId: 1, collegeId: 1 }, { unique: true });
notificationSchema.index({ collegeId: 1, status: 1, type: 1, createdAt: -1 });

module.exports = mongoose.model('Notification', notificationSchema);
