const mongoose = require('mongoose');

const messDailyConsumptionSchema = new mongoose.Schema({
  date: { type: Date, default: Date.now },
  mealType: { type: String, enum: ['Breakfast', 'Lunch', 'Snacks', 'Dinner', 'General'], default: 'Lunch' },
  item: { type: String, required: true, trim: true },
  quantityUsed: { type: Number, required: true, min: 0 },
  unit: { type: String, required: true, trim: true },
  estimatedCost: { type: Number, default: 0 },
  studentsServed: { type: Number, default: 0 },
  wastage: { type: Number, default: 0 },
  remarks: { type: String, default: '' },
  recordedBy: { type: String, default: 'Mess Manager' },
  collegeId: { type: mongoose.Schema.Types.ObjectId, ref: 'College', required: true }
}, { timestamps: true });

module.exports = mongoose.model('MessDailyConsumption', messDailyConsumptionSchema);
