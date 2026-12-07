const mongoose = require('mongoose');

const noticeSchema = new mongoose.Schema({
  noticeId: { type: String, required: true },
  title: { type: String, required: true },
  targetAudience: {
    type: String,
    enum: [
      'All',
      'All Students',
      'All Staff',
      'All Parents',
      'Specific Department',
      'Specific Course',
      'Specific Class',
      'Targeted Students',
      'Hostel Residents'
    ],
    required: true
  },
  postedBy: { type: String, default: 'College Admin' },
  postedById: { type: mongoose.Schema.Types.ObjectId, refPath: 'postedByRole' },
  postedByRole: { type: String, default: 'College Admin' },
  department: { type: String, default: '' },
  targetCourse: { type: String, default: '' },
  targetBranch: { type: String, default: '' },
  targetSemester: { type: String, default: '' },
  dateOfPublishing: { type: Date, default: Date.now },
  details: { type: String, required: true },
  status: { type: String, enum: ['Published', 'Draft'], default: 'Published' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true },
  pdfs: [{ type: String }],
  images: [{ type: String }],
  link: { type: String }
}, { timestamps: true });

noticeSchema.index({ noticeId: 1, collegeId: 1 });
noticeSchema.index({ collegeId: 1, status: 1, dateOfPublishing: -1 });
noticeSchema.index({ collegeId: 1, status: 1, targetAudience: 1, createdAt: -1 });

module.exports = mongoose.model('Notice', noticeSchema);