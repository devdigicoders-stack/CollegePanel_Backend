const mongoose = require('mongoose');
const Admission = require('../models/Admission');
const Student = require('../models/Student');
const College = require('../models/College');


const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @desc    Get all admissions for a specific college with pagination and filters
// @route   GET /api/admissions
// @access  Private (College Admin)
exports.getAdmissions = async (req, res) => {
  try {
    const { page = 1, limit = 10, stage, status, startDate, endDate, search } = req.query;
    const skip = (page - 1) * limit;

    // Build filter object
    let filter = { collegeId: req.college._id };

    if (stage) filter.stage = stage;
    if (status) filter.status = status;

    // Date range filter
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = end;
      }
    }

    // Search filter (name, mobile, or appNo)
    if (search) {
      const safeSearch = escapeRegex(search);
      filter.$or = [
        { name: { $regex: safeSearch, $options: 'i' } },
        { mobile: { $regex: safeSearch, $options: 'i' } },
        { appNo: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    const limitNum = parseInt(limit, 10) || 10;
    const pageNum = parseInt(page, 10) || 1;
    const skipNum = (pageNum - 1) * limitNum;

    // Fetch total count and paginated results in parallel
    const [total, admissions] = await Promise.all([
      Admission.countDocuments(filter),
      Admission.find(filter)
        .sort({ createdAt: -1 })
        .skip(skipNum)
        .limit(limitNum)
        .lean()
    ]);

    res.json({
      admissions,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching admissions', error: error.message });
  }
};

// @desc    Get single admission by ID
// @route   GET /api/admissions/:id
// @access  Private (College Admin)
exports.getAdmissionById = async (req, res) => {
  try {
    const admission = await Admission.findOne({
      _id: req.params.id,
      collegeId: req.college._id
    }).lean();

    if (!admission) {
      return res.status(404).json({ message: 'Admission not found' });
    }

    res.json(admission);
  } catch (error) {
    res.status(500).json({ message: 'Server error fetching admission', error: error.message });
  }
};

// @desc    Create new admission
// @route   POST /api/admissions
// @access  Private (College Admin)
exports.createAdmission = async (req, res) => {
  try {
    const { appNo, name, course, mobile, email, parentName, academicSession, category, admissionType, stage = 'Application', status = 'New', documents, ...otherFields } = req.body;

    // Validation
    if (!appNo) {
      return res.status(400).json({ message: 'Application number is required' });
    }

    // Check if appNo already exists for this college
    const existingAdmission = await Admission.findOne({ appNo, collegeId: req.college._id });
    if (existingAdmission) {
      return res.status(400).json({ message: 'Application number already exists' });
    }

    const defaultDocs = [
      { name: 'Photograph', status: 'Not Uploaded' },
      { name: 'Adhar Front Side', status: 'Not Uploaded' },
      { name: 'Adhar Back Side', status: 'Not Uploaded' },
      { name: '10th Marksheet', status: 'Not Uploaded' },
      { name: 'Transfer Certificate', status: 'Not Uploaded' },
      { name: 'Character Certificate', status: 'Not Uploaded' }
    ];

    let finalDocuments = [...defaultDocs];
    if (documents && Array.isArray(documents) && documents.length > 0) {
      finalDocuments = defaultDocs.map(defDoc => {
        const searchName = defDoc.name === 'Photograph' ? 'Student Photo' : defDoc.name;
        const uploaded = documents.find(d => d.name === searchName);
        if (uploaded) {
          return { name: defDoc.name, url: uploaded.url, status: uploaded.status || 'Pending' };
        }
        return defDoc;
      });

      documents.forEach(doc => {
        const isDefault = defaultDocs.some(d => d.name === doc.name || (d.name === 'Photograph' && doc.name === 'Student Photo'));
        if (!isDefault) {
          finalDocuments.push({ name: doc.name, url: doc.url, status: doc.status || 'Pending' });
        }
      });
    }

    // Create admission
    const admission = new Admission({
      appNo,
      name,
      course,
      mobile,
      email,
      parentName,
      academicSession,
      category,
      admissionType,
      stage,
      status,
      documents: finalDocuments,
      collegeId: req.college._id,
      ...otherFields
    });

    await admission.save();

    res.status(201).json({
      message: 'Admission created successfully',
      admission
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Application number already exists', error: error.message });
    }
    res.status(500).json({ message: 'Server error creating admission', error: error.message });
  }
};

// @desc    Create new public admission (submitted by student)
// @route   POST /api/admissions/public/:collegeId
// @access  Public
exports.createPublicAdmission = async (req, res) => {
  try {
    const { collegeId } = req.params;
    const {
      name,
      course,
      mobile,
      email,
      parentName,
      dob,
      gender,
      currentAddress,
      city,
      state,
      documents,
      appNo: _ignoredAppNo,
      collegeId: _ignoredCollegeId,
      stage: _ignoredStage,
      status: _ignoredStatus,
      registrationStatus: _ignoredRegStatus,
      ...otherFields
    } = req.body;

    if (!collegeId || !mongoose.Types.ObjectId.isValid(collegeId)) {
      return res.status(400).json({ message: 'Valid College ID is required' });
    }

    const college = await College.findById(collegeId).select('isActive collegeName');
    if (!college || college.isActive === false) {
      return res.status(404).json({ message: 'College portal is not active or not found' });
    }

    if (!course || !otherFields.branch || !otherFields.year || !otherFields.session) {
      return res.status(400).json({ message: 'Course, Branch, Year, and Session are strictly required.' });
    }

    // Compute highest existing numeric application suffix for this college & year
    const year = new Date().getFullYear();
    const prefix = `APP/${year}/`;
    const getNextAppNumber = async () => {
      const existingApps = await Admission.find({
        collegeId,
        appNo: new RegExp(`^APP/${year}/\\d+$`)
      }).select('appNo').lean();

      const maxNum = existingApps.reduce((max, doc) => {
        const num = parseInt(String(doc.appNo).slice(prefix.length), 10);
        return !Number.isNaN(num) && num > max ? num : max;
      }, 0);

      return maxNum + 1;
    };

    const defaultDocs = [
      { name: 'Photograph', status: 'Not Uploaded' },
      { name: 'Adhar Front Side', status: 'Not Uploaded' },
      { name: 'Adhar Back Side', status: 'Not Uploaded' },
      { name: '10th Marksheet', status: 'Not Uploaded' },
      { name: 'Transfer Certificate', status: 'Not Uploaded' },
      { name: 'Character Certificate', status: 'Not Uploaded' }
    ];

    let finalDocuments = [...defaultDocs];
    if (documents && Array.isArray(documents) && documents.length > 0) {
      finalDocuments = defaultDocs.map(defDoc => {
        // Handle name mapping if frontend uses 'Student Photo' instead of 'Photograph'
        const searchName = defDoc.name === 'Photograph' ? 'Student Photo' : defDoc.name;
        const uploaded = documents.find(d => d.name === searchName);
        if (uploaded) {
          return { name: defDoc.name, url: uploaded.url, status: uploaded.status || 'Pending' };
        }
        return defDoc;
      });

      // Add any extra documents uploaded that are not in default list
      documents.forEach(doc => {
        const isDefault = defaultDocs.some(d => d.name === doc.name || (d.name === 'Photograph' && doc.name === 'Student Photo'));
        if (!isDefault) {
          finalDocuments.push({ name: doc.name, url: doc.url, status: doc.status || 'Pending' });
        }
      });
    }

    // Save admission with automatic retry if a concurrent submission collides on appNo
    let nextNum = await getNextAppNumber();
    let appNo = '';
    let admission = null;
    const maxAttempts = 10;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      appNo = `${prefix}${String(nextNum).padStart(4, '0')}`;
      admission = new Admission({
        appNo,
        name,
        course,
        mobile,
        email,
        parentName,
        dob,
        gender,
        currentAddress,
        city,
        state,
        stage: 'Application',
        status: 'Pending',
        documents: finalDocuments,
        collegeId,
        academicSession: otherFields.academicSession || otherFields.session || '',
        ...otherFields
      });

      try {
        await admission.save();
        break;
      } catch (saveError) {
        if (saveError.code !== 11000 || attempt === maxAttempts) {
          throw saveError;
        }

        // Self-heal if a legacy global appNo_1 index still exists
        if (String(saveError.message || '').includes('index: appNo_1 ')) {
          await Admission.collection.dropIndex('appNo_1').catch(() => {});
        }

        const latestNext = await getNextAppNumber();
        nextNum = Math.max(nextNum + 1, latestNext);
      }
    }

    // 🔔 REAL-TIME NOTIFICATION SYSTEM (Firebase Push + Socket.IO + DB)
    const notifTitle = '🎓 New Admission Application!';
    const branchInfo = otherFields.branch ? ` (${otherFields.branch})` : '';
    const notifMessage = `${name} has submitted a new admission application for ${course}${branchInfo}. Application No: ${appNo}`;
    const notifLink = '/admissions/applications';

    // 1. Save in LiveNotification DB for in-app bell notification
    try {
      const LiveNotification = require('../models/LiveNotification');
      await LiveNotification.create({
        userId: 'admin',
        role: 'Admin',
        title: notifTitle,
        message: notifMessage,
        type: 'Admission',
        link: notifLink,
        isRead: false,
        collegeId
      });
    } catch (dbErr) {
      console.error('Error saving LiveNotification:', dbErr.message);
    }

    // 2. Real-time Socket.IO alert for open panels (single clean emission)
    try {
      const io = req.app.get('io');
      if (io) {
        const socketPayload = {
          title: notifTitle,
          message: notifMessage,
          appNo,
          name,
          course,
          branch: otherFields.branch || '',
          link: notifLink,
          createdAt: new Date(),
          collegeId
        };
        io.to(`college_${collegeId}`).emit('new_admission_alert', socketPayload);
        io.to(`college_${collegeId}`).emit('admissions_updated', { collegeId });
      }
    } catch (socketErr) {
      console.error('Error emitting Socket.IO alert:', socketErr.message);
    }

    // 3. Firebase Cloud Messaging (FCM) Push (Single clean push via Topic)
    try {
      const { sendTopicPush } = require('../config/firebase');

      await sendTopicPush(`college_${collegeId}_admissions`, {
        title: notifTitle,
        body: notifMessage,
        data: {
          link: notifLink,
          appNo: String(appNo),
          studentName: String(name),
          course: String(course),
          type: 'NEW_ADMISSION',
          collegeId: String(collegeId)
        }
      });
      console.log(`✅ FCM topic push sent for college ${collegeId}`);
    } catch (fcmErr) {
      console.error('FCM topic push error:', fcmErr.message);
    }

    res.status(201).json({
      message: 'Registration details submitted successfully',
      admission,
      appNo
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error submitting registration details', error: error.message });
  }
};

// @desc    Update admission
// @route   PUT /api/admissions/:id
// @access  Private (College Admin)
exports.updateAdmission = async (req, res) => {
  try {
    const { name, course, mobile, email, parentName, academicSession, category, admissionType, stage, status, remarks } = req.body;

    // Find admission and verify it belongs to this college
    let admission = await Admission.findOne({
      _id: req.params.id,
      collegeId: req.college._id
    });

    if (!admission) {
      return res.status(404).json({ message: 'Admission not found' });
    }

    // Update fields
    if (name) admission.name = name;
    if (course) admission.course = course;
    if (mobile) admission.mobile = mobile;
    if (email) admission.email = email;
    if (parentName) admission.parentName = parentName;
    if (academicSession) admission.academicSession = academicSession;
    if (category) admission.category = category;
    if (admissionType) admission.admissionType = admissionType;
    if (stage) admission.stage = stage;
    if (status) admission.status = status;
    if (remarks !== undefined) admission.remarks = remarks;

    await admission.save();

    res.json({
      message: 'Admission updated successfully',
      admission
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error updating admission', error: error.message });
  }
};

// @desc    Update document status
// @route   PUT /api/admissions/:id/documents/:docId
// @access  Private (College Admin)
exports.updateDocumentStatus = async (req, res) => {
  try {
    const { status } = req.body;
    
    const admission = await Admission.findOne({
      _id: req.params.id,
      collegeId: req.college._id
    });

    if (!admission) {
      return res.status(404).json({ message: 'Admission not found' });
    }

    const document = admission.documents.id(req.params.docId);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    document.status = status;
    await admission.save();

    res.json({
      message: 'Document status updated',
      admission
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error updating document status', error: error.message });
  }
};

// @desc    Delete admission
// @route   DELETE /api/admissions/:id
// @access  Private (College Admin)
exports.deleteAdmission = async (req, res) => {
  try {
    const admission = await Admission.findOne({
      _id: req.params.id,
      collegeId: req.college._id
    });

    if (!admission) {
      return res.status(404).json({ message: 'Admission not found' });
    }

    await Admission.deleteOne({ _id: req.params.id });

    res.json({
      message: 'Admission deleted successfully'
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error deleting admission', error: error.message });
  }
};

// @desc    Register student (assign enrollment no, student ID, roll no)
// @route   PUT /api/admissions/:id/register
// @access  Private (College Admin)
exports.registerStudent = async (req, res) => {
  try {
    const { enrollNo, studentId, rollNo, semester, section } = req.body;

    const admission = await Admission.findOne({
      _id: req.params.id,
      collegeId: req.college._id
    });

    if (!admission) {
      return res.status(404).json({ message: 'Admission not found' });
    }

    if (admission.stage === 'Cancelled' || admission.status === 'Rejected') {
      return res.status(400).json({ message: 'Cancelled or rejected applications cannot be registered' });
    }

    // Check if already registered and matching Student still exists
    if (admission.registrationStatus === 'Registered' && admission.studentId) {
      const existingLinkedStudent = await Student.findOne({ studentId: admission.studentId, collegeId: req.college._id });
      if (existingLinkedStudent) {
        return res.status(400).json({ message: 'Student is already registered' });
      }
    }

    // Auto-generate IDs if not provided
    const year = new Date().getFullYear();
    
    // Find highest numerical suffix across both Student and Admission collections for this college
    let maxNum = 0;

    // Check existing Students for this year (scoped to college)
    const existingStudents = await Student.find({
      collegeId: req.college._id,
      studentId: new RegExp(`^STU${year}`)
    }).select('studentId rollNo').lean();

    existingStudents.forEach(s => {
      const match = s.studentId?.match(new RegExp(`^STU${year}(\\d+)`));
      if (match) {
        const val = parseInt(match[1], 10);
        if (!isNaN(val) && val > maxNum) maxNum = val;
      }
      if (s.rollNo) {
        const rVal = parseInt(s.rollNo, 10);
        if (!isNaN(rVal) && rVal > maxNum) maxNum = rVal;
      }
    });

    // Check other Registered Admissions for this college (exclude current doc in case of retry)
    const existingAdmissions = await Admission.find({
      collegeId: req.college._id,
      _id: { $ne: admission._id },
      registrationStatus: 'Registered'
    }).select('studentId rollNo').lean();

    existingAdmissions.forEach(a => {
      const match = a.studentId?.match(new RegExp(`^STU${year}(\\d+)`));
      if (match) {
        const val = parseInt(match[1], 10);
        if (!isNaN(val) && val > maxNum) maxNum = val;
      }
      if (a.rollNo) {
        const rVal = parseInt(a.rollNo, 10);
        if (!isNaN(rVal) && rVal > maxNum) maxNum = rVal;
      }
    });

    const assignNextIds = async (startNum, preferredIds = {}) => {
      let n = startNum;
      let nextStudentId = preferredIds.studentId || `STU${year}${n.toString().padStart(3, '0')}`;
      let nextEnrollNo = preferredIds.enrollNo || `ENR/${year}/${n.toString().padStart(3, '0')}`;
      let nextRollNo = preferredIds.rollNo || n.toString().padStart(3, '0');

      while (
        await Student.findOne({ studentId: nextStudentId, collegeId: req.college._id }) ||
        await Admission.findOne({ studentId: nextStudentId, collegeId: req.college._id, _id: { $ne: admission._id } })
      ) {
        n++;
        nextStudentId = `STU${year}${n.toString().padStart(3, '0')}`;
        nextEnrollNo = `ENR/${year}/${n.toString().padStart(3, '0')}`;
        nextRollNo = n.toString().padStart(3, '0');
      }
      return { n, nextStudentId, nextEnrollNo, nextRollNo };
    };

    let { n: nextNum, nextStudentId: candidateStudentId, nextEnrollNo: candidateEnrollNo, nextRollNo: candidateRollNo } =
      await assignNextIds(maxNum + 1, {
        studentId: studentId || admission.studentId,
        enrollNo: enrollNo || admission.enrollNo,
        rollNo: rollNo || admission.rollNo
      });

    const safeSemester = semester || admission.semester || 'Sem 1';
    const safeSection = section || admission.section || '';
    const safeSlug = (admission.name || 'student').toLowerCase().replace(/[^a-z0-9]/g, '.') || 'student';

    // Ensure Student record is created BEFORE persisting Registered status on Admission
    let studentRecord = await Student.findOne({ studentId: candidateStudentId, collegeId: req.college._id });
    if (!studentRecord) {
      const maxAttempts = 10;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let baseUsername = `${safeSlug}.${nextNum.toString().padStart(3, '0')}`;
        let username = attempt > 1 ? `${baseUsername}.${Math.floor(100 + Math.random() * 900)}` : baseUsername;
        let userCollides = await Student.findOne({ username, collegeId: req.college._id });
        while (userCollides) {
          username = `${baseUsername}.${Math.floor(100 + Math.random() * 900)}`;
          userCollides = await Student.findOne({ username, collegeId: req.college._id });
        }

        try {
          studentRecord = await Student.create({
            studentId: candidateStudentId,
            studentName: admission.name || 'Student',
            email: admission.email || `${safeSlug}@student.edu`,
            phone: admission.mobile || '',
            gender: admission.gender || 'Male',
            dob: admission.dob ? new Date(admission.dob) : new Date(),
            address: admission.currentAddress || 'N/A',
            bloodGroup: admission.bloodGroup || '',
            course: admission.course,
            session: admission.session || admission.academicSession || '',
            branch: admission.branch || admission.course || '',
            year: admission.year || '1st Year',
            semester: safeSemester,
            section: safeSection,
            rollNo: candidateRollNo,
            enrollmentNo: candidateEnrollNo,
            enrollNo: candidateEnrollNo,
            enrollmentDate: new Date(),
            collegeId: admission.collegeId,
            username: username,
            password: `Student@123`,
            // Demographics
            aadhaar: admission.aadhaar || '',
            religion: admission.religion || '',
            nationality: admission.nationality || 'Indian',
            category: admission.category || '',
            admissionType: admission.admissionType || '',
            // Parent Info
            motherName: admission.motherName || '',
            motherMobile: admission.motherMobile || '',
            motherOccupation: admission.motherOccupation || '',
            fatherName: admission.parentName || '',
            fatherMobile: admission.fatherMobile || '',
            fatherOccupation: admission.fatherOccupation || '',
            guardianName: admission.guardianName || '',
            guardianMobile: admission.guardianMobile || '',
            annualIncome: admission.annualIncome || '',
            parentEducation: admission.parentEducation || '',
            // Full Address
            city: admission.city || '',
            district: admission.district || '',
            state: admission.state || '',
            pincode: admission.pincode || '',
            permanentAddress: admission.permanentAddress || '',
            permanentCity: admission.permanentCity || '',
            permanentPincode: admission.permanentPincode || '',
            // Academics
            prevSchool: admission.prevSchool || '',
            board: admission.board || '',
            passingYear: admission.passingYear || '',
            percentage: admission.percentage || '',
            qualification: admission.qualification || '',
            stream: admission.stream || '',
            entranceName: admission.entranceName || '',
            entranceScore: admission.entranceScore || '',
            rank: admission.rank || '',
            gapYear: admission.gapYear || '',
            // Other
            feePlan: admission.feePlan || '',
            transportRequired: admission.transportRequired || 'No',
            hostelRequired: admission.hostelRequired || 'No',
            // Documents
            documents: admission.documents || []
          });
          break;
        } catch (createErr) {
          if (createErr.code !== 11000 || attempt === maxAttempts) {
            throw createErr;
          }
          // Self-heal legacy global indexes on students if encountered on an older environment
          const msg = String(createErr.message || '');
          if (msg.includes('index: studentId_1 ')) {
            await Student.collection.dropIndex('studentId_1').catch(() => {});
          }
          if (msg.includes('index: username_1 ')) {
            await Student.collection.dropIndex('username_1').catch(() => {});
          }
          const nextIds = await assignNextIds(nextNum + 1);
          nextNum = nextIds.n;
          candidateStudentId = nextIds.nextStudentId;
          candidateEnrollNo = nextIds.nextEnrollNo;
          candidateRollNo = nextIds.nextRollNo;
        }
      }
    }

    admission.stage = 'Admitted';
    admission.status = 'Approved';
    admission.enrollNo = candidateEnrollNo;
    admission.studentId = candidateStudentId;
    admission.rollNo = candidateRollNo;
    admission.semester = safeSemester;
    admission.section = safeSection;
    admission.registrationStatus = 'Registered';
    await admission.save();

    // Emit socket update so Approved & Pending views refresh in real time
    try {
      const io = req.app?.get('io');
      if (io) io.to(`college_${req.college._id}`).emit('admissions_updated', { collegeId: req.college._id });
    } catch (_) {}


    res.json({
      message: 'Student registered successfully',
      admission,
      credentials: studentRecord ? {
        username: studentRecord.username,
        password: studentRecord.password,
        studentId: admission.studentId
      } : null
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error registering student', error: error.message });
  }
};

// @desc    Get Admissions Dashboard Stats
// @route   GET /api/admissions/dashboard-stats
// @access  Private (College Admin)
exports.getDashboardStats = async (req, res) => {
  try {
    const collegeId = req.college._id;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Fetch all admission dashboard stats in parallel
    const [
      totalApplications,
      pendingApplications,
      approvedAdmissions,
      rejectedAdmissions,
      docVerPending,
      latestPendingApps,
      feePending,
      admissionsByCourse
    ] = await Promise.all([
      Admission.countDocuments({ collegeId, stage: { $ne: 'Enquiry' } }),
      Admission.countDocuments({ collegeId, status: 'Pending' }),
      Admission.countDocuments({ collegeId, stage: 'Admitted' }),
      Admission.countDocuments({ collegeId, stage: 'Cancelled' }),
      Admission.countDocuments({ collegeId, stage: 'Document Verification' }),
      Admission.find({ collegeId, status: 'Pending' })
        .select('appNo name course mobile status createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      Admission.countDocuments({ collegeId, status: 'In Progress' }),
      Admission.aggregate([
        { $match: { collegeId, stage: 'Admitted' } },
        { $group: { _id: '$course', count: { $sum: 1 } } }
      ])
    ]);

    res.json({
      stats: {
        totalApplications,
        pendingApplications,
        approvedAdmissions,
        rejectedAdmissions,
        docVerPending,
        feePending
      },
      latestPendingApps,
      admissionsByCourse
    });

  } catch (error) {
    res.status(500).json({ message: 'Server error fetching admission dashboard stats', error: error.message });
  }
};

// Short-lived per-college cache for public student onboarding form dropdown options
const publicFormOptionsCache = new Map();
const PUBLIC_FORM_CACHE_TTL_MS = 60 * 1000;

exports.invalidatePublicFormOptionsCache = (collegeId) => {
  if (!collegeId) return;
  publicFormOptionsCache.delete(String(collegeId));
};

// @desc    Get public form options (dynamic data)
// @route   GET /api/admissions/public/:collegeId/form-options
// @access  Public
exports.getPublicFormOptions = async (req, res) => {
  try {
    const { collegeId } = req.params;
    if (!collegeId || !mongoose.Types.ObjectId.isValid(collegeId)) {
      return res.status(400).json({ message: 'Invalid College ID' });
    }

    const cached = publicFormOptionsCache.get(collegeId);
    if (cached && (Date.now() - cached.at) < PUBLIC_FORM_CACHE_TTL_MS) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res.json(cached.payload);
    }

    const Course = require('../models/Course');
    const Department = require('../models/Department');
    const Session = require('../models/Session');
    const [college, branches, departments, dbSessions] = await Promise.all([
      College.findById(collegeId).select('collegeName collegeLogo logo isActive').lean(),
      Course.find({ collegeId, status: 'Active' }).select('name department -_id').lean(),
      Department.find({ collegeId }).select('name -_id').lean(),
      Session.find({ collegeId, status: { $in: ['Active', 'Upcoming'] } }).sort({ name: -1, createdAt: -1 }).select('name -_id').lean()
    ]);
    if (!college || college.isActive === false) {
      return res.status(404).json({ message: 'College not found or inactive' });
    }

    const dynamicSessions = Array.from(new Set(dbSessions.map(s => s.name?.trim()).filter(Boolean)));
    let sessions = dynamicSessions;
    if (sessions.length === 0) {
      const currentYear = new Date().getFullYear();
      sessions = [];
      for (let i = currentYear - 2; i <= currentYear + 2; i++) {
        sessions.push(`${i}-${(i + 1).toString().slice(-2)}`);
      }
    }

    const payload = {
      collegeName: college.collegeName || '',
      collegeLogo: college.collegeLogo || college.logo || '',
      branches: Array.from(new Set(branches.map(b => b.name?.trim()).filter(Boolean))),
      branchCourseMap: branches.map(b => ({ name: b.name?.trim(), course: b.department?.trim() })).filter(b => b.name),
      sessions,
      years: ['1st Year', '2nd Year', '3rd Year', '4th Year'],
      courses: departments.length > 0 
        ? Array.from(new Set(departments.map(d => d.name?.trim()).filter(Boolean)))
        : ['B.Tech', 'M.Tech', 'Diploma', 'BCA', 'MCA', 'BBA', 'MBA', 'B.Sc', 'M.Sc']
    };

    publicFormOptionsCache.set(collegeId, { at: Date.now(), payload });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching form options', error: error.message });
  }
};
