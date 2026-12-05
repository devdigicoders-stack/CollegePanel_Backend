const mongoose = require('mongoose');

const hostelRoomSchema = new mongoose.Schema({
  blockName: { type: String, default: '' },
  roomNumber: { type: String, required: true },
  capacity: { type: Number, required: true },
  occupancy: { type: Number, default: 0 },
  type: { type: String, enum: ['AC', 'Non-AC'], default: 'Non-AC' },
  status: { type: String, enum: ['Available', 'Full', 'Maintenance'], default: 'Available' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

hostelRoomSchema.index({ collegeId: 1, blockName: 1, roomNumber: 1 });
hostelRoomSchema.index({ collegeId: 1, status: 1 });

module.exports = mongoose.model('HostelRoom', hostelRoomSchema);
