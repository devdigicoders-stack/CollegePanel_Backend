const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const collegeSchema = new mongoose.Schema({
  // College Information
  collegeName: { type: String, required: true },
  collegeCode: { type: String, required: true, unique: true },
  collegeType: { type: String, required: true, enum: ['Government', 'Private', 'Aided', 'PPP'] },
  aicteCode: { type: String, default: '' },
  affiliationNumber: { type: String, default: '' },
  establishedYear: { type: String, default: '' },
  contactNumber: { type: String, default: '' },
  website: { type: String, default: '' },
  officialEmail: { type: String, default: '' },
  collegeLogo: { type: String, default: '' },

  // Address Information
  address: { type: String, default: '' },
  city: { type: String, default: '' },
  district: { type: String, default: '' },
  state: { type: String, default: '' },
  pinCode: { type: String, default: '' },
  
  // College Location
  location: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null }
  },

  // Principal Information
  principalName: { type: String, default: '' },
  principalEmail: { type: String, default: '' },
  principalQualification: { type: String, default: '' },

  // Admin Information
  adminName: { type: String, required: true },
  adminEmail: { type: String, required: true, unique: true },
  adminMobile: { type: String, default: '' },
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  rawPassword: { type: String }, // Storing plaintext password as requested by user
  isActive: { type: Boolean, default: true },
  fcmTokens: [{ type: String }],

  // Dynamic Premium Licensing & Modules
  isPremiumUnlocked: { type: Boolean, default: false },
  unlockedModules: [{ 
    type: String, 
    enum: ['hostel', 'mess', 'library', 'complaints', 'security', 'all'] 
  }],

  // Embedded Upgrade Requests (Zero new collections required)
  upgradeRequests: [{
    contactPerson: { type: String, required: true },
    phone: { type: String, required: true },
    moduleName: { type: String, required: true },
    moduleKey: { type: String, required: true },
    moduleKeys: [{ type: String }],
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected', 'Locked', 'Inactive'], default: 'Pending' },
    notes: { type: String, default: '' },
    approvedAt: { type: Date },
    rejectedAt: { type: Date },
    lockedAt: { type: Date },
    actionBy: { type: String, default: 'SuperAdmin' },
    createdAt: { type: Date, default: Date.now }
  }],

  // Embedded Public Teacher Onboarding Applications (Zero new collections required)
  teacherApplications: [{
    appNo: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    mobile: { type: String, required: true, trim: true },
    profileImage: { type: String, default: null },
    dateOfBirth: { type: Date },
    gender: { type: String, enum: ['Male', 'Female', 'Other'], default: 'Male' },
    department: { type: String, required: true, trim: true },
    designation: { type: String, default: '', trim: true },
    qualification: { type: String, default: '' },
    experience: { type: String, default: '' },
    address: { type: String, default: '' },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending' },
    remarks: { type: String, default: '' },
    teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'Teacher', default: null },
    empId: { type: String, default: '' },
    username: { type: String, default: '' },
    defaultPassword: { type: String, default: 'Teacher@123' },
    reviewedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
  }]
}, { timestamps: true });

// Hash password before saving
collegeSchema.pre('save', async function () {
  if (!this.isModified('password')) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

// Match user entered password to hashed password in database
collegeSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model('College', collegeSchema);
