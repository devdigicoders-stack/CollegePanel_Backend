const mongoose = require('mongoose');

const studyMaterialSchema = new mongoose.Schema({
  title: { type: String, required: true },
  subject: { type: String, required: true },
  course: { type: String, required: true },
  branch: { type: String }, // Branch name
  type: { type: String, required: true }, // e.g., 'PDF', 'Video', 'PPT'
  size: { type: String, default: 'Unknown' },
  fileUrl: { type: String, required: true }, // URL or path to download
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee' },
  uploadedByName: { type: String, default: '' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

studyMaterialSchema.index({ collegeId: 1, createdAt: -1 });

module.exports = mongoose.model('StudyMaterial', studyMaterialSchema);
