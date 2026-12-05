const mongoose = require('mongoose');

const designationSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String },
  level: { type: String },
  masterId: { type: mongoose.Schema.Types.ObjectId, required: false },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: false }, // Optional for Master designations
  status: { type: String, default: 'Active', enum: ['Active', 'Inactive'] }
}, { timestamps: true });

// Ensure name is unique per college
designationSchema.index({ name: 1, collegeId: 1 }, { unique: true });
designationSchema.index({ collegeId: 1, status: 1, level: 1, name: 1 });

module.exports = mongoose.model('Designation', designationSchema);
