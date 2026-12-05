const Teacher = require('../models/Teacher');

const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const buildMultiValueRegex = (val) => new RegExp(`(?:^|,\\s*)${escapeRegex(String(val).trim())}(?:\\s*,|$)`, 'i');

const generateUniqueTeacherUsername = async (name, pendingApplications = []) => {
  const cleanParts = String(name || 'teacher')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const baseUsername = cleanParts.length > 0 ? cleanParts.join('.') : 'teacher';

  const pendingUsernames = new Set(
    pendingApplications
      .filter((a) => a.status === 'Pending' && a.username)
      .map((a) => a.username)
  );

  let candidate = baseUsername;
  let counter = 1;
  while (
    pendingUsernames.has(candidate) ||
    (await Teacher.exists({ username: candidate }))
  ) {
    candidate = `${baseUsername}${counter}`;
    counter += 1;
  }
  return candidate;
};

// Get all teachers
exports.getTeachers = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found in request' });
    }

    const collegeId = req.college._id;
    
    // Filtering, searching, and sorting
    const { page = 1, limit = 10, department, designation, status, search, sortBy = 'createdAt', order = 'desc' } = req.query;

    // Build query filters
    let query = { collegeId };

    if (department && department !== 'All Departments' && department !== '') {
      query.department = buildMultiValueRegex(department);
    }
    if (designation && designation !== 'All Designations' && designation !== '') {
      query.designation = buildMultiValueRegex(designation);
    }
    if (status && status !== 'All Status' && status !== '') {
      query.status = status;
    }

    // Search by name or empId or mobile
    if (search && search !== '') {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { empId: { $regex: search, $options: 'i' } },
        { mobile: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } }
      ];
    }

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Build sort object
    const sortObj = {};
    sortObj[sortBy] = order === 'desc' ? -1 : 1;

    // Fetch data and total count in parallel
    const [teachers, total] = await Promise.all([
      Teacher.find(query)
        .sort(sortObj)
        .skip(skip)
        .limit(parseInt(limit))
        .select('-fcmTokens -__v')
        .lean(),
      Teacher.countDocuments(query)
    ]);

    res.status(200).json({
      message: 'Teachers fetched successfully',
      data: teachers,
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(total / parseInt(limit))
    });
  } catch (error) {
    console.error('Get Teachers Error:', error);
    res.status(500).json({ message: 'Error fetching teachers', error: error.message });
  }
};

// Get single teacher by ID
exports.getTeacherById = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const teacherId = req.params.id;

    const teacher = await Teacher.findOne({ _id: teacherId, collegeId }).select('-__v');

    if (!teacher) {
      return res.status(404).json({ message: 'Teacher not found' });
    }

    res.status(200).json({
      message: 'Teacher fetched successfully',
      data: teacher
    });
  } catch (error) {
    console.error('Get Teacher By ID Error:', error);
    res.status(500).json({ message: 'Error fetching teacher', error: error.message });
  }
};

// Create new teacher
exports.createTeacher = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const { name, email, mobile, department, designation, dateOfBirth, gender, dateOfJoining, qualification, experience, payScale, status } = req.body;

    // Validation
    if (!name || !email || !mobile || !department || !designation) {
      return res.status(400).json({ message: 'Missing required fields' });
    }

    // Check if email already exists for this college
    const normalizedEmail = String(email).trim().toLowerCase();
    const existingTeacher = await Teacher.findOne({ email: normalizedEmail, collegeId });
    if (existingTeacher) {
      return res.status(400).json({ message: 'Email already exists for this college' });
    }

    // Handle profile image upload
    let profileImage = null;
    if (req.file) {
      profileImage = `/uploads/teachers/${req.file.filename}`;
    }

    // Create teacher
    const newTeacher = new Teacher({
      name,
      email: normalizedEmail,
      mobile,
      profileImage,
      department,
      designation,
      dateOfBirth,
      gender,
      dateOfJoining: dateOfJoining || new Date(),
      qualification,
      experience,
      payScale,
      status: status || 'Active',
      collegeId
    });

    await newTeacher.save();

    res.status(201).json({
      message: 'Teacher created successfully',
      data: newTeacher
    });
  } catch (error) {
    console.error('Create Teacher Error:', error);
    res.status(500).json({ message: 'Error creating teacher', error: error.message });
  }
};

// Update teacher
exports.updateTeacher = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const teacherId = req.params.id;
    const { name, email, mobile, department, designation, dateOfBirth, gender, dateOfJoining, qualification, experience, payScale, status } = req.body;

    // Check if teacher exists
    const teacher = await Teacher.findOne({ _id: teacherId, collegeId });
    if (!teacher) {
      return res.status(404).json({ message: 'Teacher not found' });
    }

    // Check if email is being changed and if it already exists
    const normalizedEmail = email ? String(email).trim().toLowerCase() : null;
    if (normalizedEmail && normalizedEmail !== String(teacher.email || '').toLowerCase()) {
      const existingTeacher = await Teacher.findOne({ email: normalizedEmail, collegeId, _id: { $ne: teacherId } });
      if (existingTeacher) {
        return res.status(400).json({ message: 'Email already exists for this college' });
      }
    }

    // Handle profile image upload or explicit removal
    if (req.file) {
      // Delete old image if exists
      if (teacher.profileImage) {
        const fs = require('fs');
        const path = require('path');
        const oldImagePath = path.join(__dirname, '..', teacher.profileImage);
        if (fs.existsSync(oldImagePath)) {
          fs.unlinkSync(oldImagePath);
        }
      }
      teacher.profileImage = `/uploads/teachers/${req.file.filename}`;
    } else if (req.body.removeProfileImage === 'true' || req.body.profileImage === '') {
      if (teacher.profileImage) {
        const fs = require('fs');
        const path = require('path');
        const oldImagePath = path.join(__dirname, '..', teacher.profileImage);
        if (fs.existsSync(oldImagePath)) {
          fs.unlinkSync(oldImagePath);
        }
      }
      teacher.profileImage = null;
    }

    // Update fields
    if (name) teacher.name = name;
    if (normalizedEmail) teacher.email = normalizedEmail;
    if (mobile) teacher.mobile = mobile;
    if (department) teacher.department = department;
    if (designation) teacher.designation = designation;
    if (dateOfBirth) teacher.dateOfBirth = dateOfBirth;
    if (gender) teacher.gender = gender;
    if (dateOfJoining) teacher.dateOfJoining = dateOfJoining;
    if (qualification) teacher.qualification = qualification;
    if (experience) teacher.experience = experience;
    if (payScale) teacher.payScale = payScale;
    if (status) teacher.status = status;

    await teacher.save();

    res.status(200).json({
      message: 'Teacher updated successfully',
      data: teacher
    });
  } catch (error) {
    console.error('Update Teacher Error:', error);
    res.status(500).json({ message: 'Error updating teacher', error: error.message });
  }
};

// Delete teacher
exports.deleteTeacher = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const teacherId = req.params.id;

    const teacher = await Teacher.findOneAndDelete({ _id: teacherId, collegeId });

    if (!teacher) {
      return res.status(404).json({ message: 'Teacher not found' });
    }

    res.status(200).json({
      message: 'Teacher deleted successfully',
      data: teacher
    });
  } catch (error) {
    console.error('Delete Teacher Error:', error);
    res.status(500).json({ message: 'Error deleting teacher', error: error.message });
  }
};

// Get unique departments for filter
exports.getDepartments = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const departments = await Teacher.distinct('department', { collegeId });
    
    res.status(200).json({
      message: 'Departments fetched successfully',
      data: departments || []
    });
  } catch (error) {
    console.error('Get Departments Error:', error);
    res.status(500).json({ message: 'Error fetching departments', error: error.message });
  }
};

// Get unique designations for filter
exports.getDesignations = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const designations = await Teacher.distinct('designation', { collegeId });
    
    res.status(200).json({
      message: 'Designations fetched successfully',
      data: designations || []
    });
  } catch (error) {
    console.error('Get Designations Error:', error);
    res.status(500).json({ message: 'Error fetching designations', error: error.message });
  }
};

// Get HODs (Teachers with designation = "HOD")
exports.getHods = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const { department, search, page, limit } = req.query;

    const query = {
      collegeId,
      designation: buildMultiValueRegex('HOD')
    };

    if (department && department !== 'All Departments' && department.trim() !== '') {
      query.department = new RegExp(department.trim(), 'i');
    }

    if (search && search.trim() !== '') {
      const s = search.trim();
      query.$or = [
        { name: { $regex: s, $options: 'i' } },
        { email: { $regex: s, $options: 'i' } },
        { mobile: { $regex: s, $options: 'i' } },
        { department: { $regex: s, $options: 'i' } }
      ];
    }

    let findQuery = Teacher.find(query)
      .select('name email mobile department designation dateOfJoining status profileImage')
      .sort({ createdAt: -1 })
      .lean();

    if (page && limit) {
      const p = parseInt(page, 10) || 1;
      const l = parseInt(limit, 10) || 10;
      findQuery = findQuery.skip((p - 1) * l).limit(l);
    }

    const [total, hods] = await Promise.all([
      Teacher.countDocuments(query),
      findQuery
    ]);

    res.status(200).json({
      message: 'HODs fetched successfully',
      data: hods,
      total,
      pages: limit ? Math.ceil(total / (parseInt(limit, 10) || 10)) : 1
    });
  } catch (error) {
    console.error('Get HODs Error:', error);
    res.status(500).json({ 
      message: 'Error fetching HODs', 
      error: error.message 
    });
  }
};

// Get all teachers list for dropdown (id and name only)
exports.getTeachersForDropdown = async (req, res) => {
  try {
    if (!req.college || !req.college._id) {
      return res.status(401).json({ message: 'College information not found' });
    }

    const collegeId = req.college._id;
    const teachers = await Teacher.find({ 
      collegeId, 
      status: 'Active' 
    }).select('name department designation').sort({ name: 1 }).lean();
    
    res.status(200).json({
      message: 'Teachers list fetched successfully',
      data: teachers
    });
  } catch (error) {
    console.error('Get Teachers List Error:', error);
    res.status(500).json({ message: 'Error fetching teachers list', error: error.message });
  }
};

// Short-lived per-college cache for public teacher form dropdown options
const teacherFormOptionsCache = new Map();
const TEACHER_FORM_CACHE_TTL_MS = 60 * 1000;

// @desc    Get dynamic dropdown options for the public teacher registration form
// @route   GET /api/teachers/public/:collegeId/form-options
// @access  Public
exports.getPublicTeacherFormOptions = async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const College = require('../models/College');
    const Department = require('../models/Department');
    const Designation = require('../models/Designation');

    const { collegeId } = req.params;
    if (!collegeId || !mongoose.Types.ObjectId.isValid(collegeId)) {
      return res.status(400).json({ message: 'Invalid college ID' });
    }

    const cached = teacherFormOptionsCache.get(collegeId);
    if (cached && (Date.now() - cached.at) < TEACHER_FORM_CACHE_TTL_MS) {
      res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      return res.json(cached.payload);
    }

    const [college, departments, designations] = await Promise.all([
      College.findById(collegeId).select('collegeName collegeLogo isActive').lean(),
      Department.find({ collegeId }).select('name -_id').sort({ name: 1 }).lean(),
      Designation.find({ collegeId, status: 'Active' }).select('name -_id').sort({ level: 1, name: 1 }).lean()
    ]);

    if (!college || !college.isActive) {
      return res.status(404).json({ message: 'College not found or inactive' });
    }

    const deptNames = Array.from(new Set(departments.map((d) => d.name?.trim()).filter(Boolean)));
    const desigNames = Array.from(new Set(designations.map((d) => d.name?.trim()).filter(Boolean)));

    const payload = {
      collegeName: college.collegeName || '',
      collegeLogo: college.collegeLogo || '',
      departments: deptNames,
      designations: desigNames
    };

    teacherFormOptionsCache.set(collegeId, { at: Date.now(), payload });
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(payload);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching teacher form options', error: error.message });
  }
};

// @desc    Submit a public teacher onboarding application (requires admin approval)
// @route   POST /api/teachers/public/:collegeId
// @access  Public
exports.createPublicTeacherApplication = async (req, res) => {
  try {
    const mongoose = require('mongoose');
    const College = require('../models/College');
    const Designation = require('../models/Designation');

    const { collegeId } = req.params;
    if (!collegeId || !mongoose.Types.ObjectId.isValid(collegeId)) {
      return res.status(400).json({ message: 'Invalid college ID' });
    }

    const college = await College.findById(collegeId);
    if (!college || !college.isActive) {
      return res.status(404).json({ message: 'College not found or inactive' });
    }

    const {
      name,
      email,
      mobile,
      department,
      designation,
      dateOfBirth,
      gender,
      qualification,
      experience,
      address
    } = req.body || {};

    const hasDesignations = (await Designation.countDocuments({ collegeId, status: 'Active' })) > 0;

    if (!name || !email || !mobile || !department || !dateOfBirth || !gender || (hasDesignations && !designation)) {
      return res.status(400).json({ message: 'All required fields must be provided' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existingApps = college.teacherApplications || [];

    const [existingTeacher, existingPendingApp] = await Promise.all([
      Teacher.findOne({ email: normalizedEmail, collegeId }),
      Promise.resolve(existingApps.find((a) => a.email === normalizedEmail && a.status === 'Pending'))
    ]);

    if (existingTeacher) {
      return res.status(400).json({ message: 'A teacher with this email is already registered in this college.' });
    }
    if (existingPendingApp) {
      return res.status(400).json({ message: `An application (${existingPendingApp.appNo}) with this email is already pending approval.` });
    }

    const year = new Date().getFullYear();
    const prefix = `TCH/${year}/`;
    const maxNum = existingApps.reduce((max, a) => {
      if (a.appNo && a.appNo.startsWith(prefix)) {
        const parsed = parseInt(a.appNo.slice(prefix.length), 10);
        if (!Number.isNaN(parsed) && parsed > max) return parsed;
      }
      return max;
    }, 0);
    const appNo = `${prefix}${String(maxNum + 1).padStart(4, '0')}`;

    const profileImage = req.file ? `/uploads/teachers/${req.file.filename}` : null;
    const generatedUsername = await generateUniqueTeacherUsername(name, existingApps);
    const defaultPassword = 'Teacher@123';

    if (!Array.isArray(college.teacherApplications)) {
      college.teacherApplications = [];
    }

    college.teacherApplications.push({
      appNo,
      name: String(name).trim(),
      email: normalizedEmail,
      mobile: String(mobile).trim(),
      profileImage,
      dateOfBirth,
      gender,
      department: String(department).trim(),
      designation: designation ? String(designation).trim() : '',
      qualification: qualification ? String(qualification).trim() : '',
      experience: experience ? String(experience).trim() : '',
      address: address ? String(address).trim() : '',
      username: generatedUsername,
      defaultPassword,
      status: 'Pending'
    });

    await college.save();
    const application = college.teacherApplications[college.teacherApplications.length - 1];

    // Notify admin in real-time (DB + Socket.IO)
    const notifTitle = '👨‍🏫 New Teacher Registration!';
    const desigText = application.designation ? `${application.designation} ` : '';
    const notifMessage = `${application.name} applied for ${desigText}(${application.department}). Ref: ${appNo}`;
    const notifLink = '/teachers?tab=requests';

    try {
      const LiveNotification = require('../models/LiveNotification');
      await LiveNotification.create({
        userId: 'admin',
        role: 'Admin',
        title: notifTitle,
        message: notifMessage,
        type: 'Teacher',
        link: notifLink,
        isRead: false,
        collegeId
      });
    } catch (dbErr) {
      console.error('Error saving LiveNotification:', dbErr.message);
    }

    try {
      const io = req.app.get('io');
      if (io) {
        const payload = {
          title: notifTitle,
          message: notifMessage,
          type: 'Teacher',
          appNo,
          name: application.name,
          department: application.department,
          designation: application.designation,
          link: notifLink,
          createdAt: new Date(),
          collegeId
        };
        io.to(`college_${collegeId}`).emit('live-notification', payload);
        io.to(`college_${collegeId}`).emit('teachers_updated', payload);
      }
    } catch (ioErr) {
      console.error('Error emitting socket notification:', ioErr.message);
    }

    res.status(201).json({
      message: 'Teacher application submitted successfully! Pending admin verification.',
      appNo,
      credentials: {
        username: application.username,
        email: application.email,
        password: application.defaultPassword || 'Teacher@123'
      },
      data: application
    });
  } catch (error) {
    console.error('Create Public Teacher Application Error:', error);
    res.status(500).json({ message: 'Error submitting application', error: error.message });
  }
};

// @desc    Get all public teacher onboarding applications for admin verification
// @route   GET /api/teachers/applications
// @access  Private (collegeProtect)
exports.getTeacherApplications = async (req, res) => {
  try {
    const College = require('../models/College');
    const college = await College.findById(req.college._id).select('teacherApplications').lean();
    const allApps = [...(college?.teacherApplications || [])].sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );

    const { status = 'Pending', search = '' } = req.query;

    let filtered = allApps;
    if (status && status !== 'All') {
      filtered = filtered.filter((a) => a.status === status);
    }
    if (search && search.trim() !== '') {
      const s = search.trim().toLowerCase();
      filtered = filtered.filter(
        (a) =>
          (a.name || '').toLowerCase().includes(s) ||
          (a.email || '').toLowerCase().includes(s) ||
          (a.mobile || '').toLowerCase().includes(s) ||
          (a.appNo || '').toLowerCase().includes(s) ||
          (a.department || '').toLowerCase().includes(s)
      );
    }

    const stats = {
      pending: allApps.filter((a) => a.status === 'Pending').length,
      approved: allApps.filter((a) => a.status === 'Approved').length,
      rejected: allApps.filter((a) => a.status === 'Rejected').length,
      total: allApps.length
    };

    res.status(200).json({ data: filtered, stats });
  } catch (error) {
    console.error('Get Teacher Applications Error:', error);
    res.status(500).json({ message: 'Error fetching teacher applications', error: error.message });
  }
};

// @desc    Approve a teacher application and create official Teacher account
// @route   PUT /api/teachers/applications/:id/approve
// @access  Private (collegeProtect)
exports.approveTeacherApplication = async (req, res) => {
  try {
    const College = require('../models/College');
    const collegeId = req.college._id;
    const college = await College.findById(collegeId);
    const application = college?.teacherApplications?.id(req.params.id);

    if (!application) {
      return res.status(404).json({ message: 'Teacher application not found' });
    }
    if (application.status === 'Approved') {
      return res.status(400).json({ message: 'Application is already approved' });
    }

    const existingTeacher = await Teacher.findOne({ email: application.email, collegeId });
    if (existingTeacher) {
      return res.status(400).json({ message: 'A teacher with this email already exists in the directory.' });
    }

    const { department, designation, payScale, dateOfJoining, status, remarks } = req.body || {};
    const finalDepartment = department || application.department;
    const finalDesignation = designation || application.designation || 'Faculty';
    const preferredUsername =
      application.username && !(await Teacher.exists({ username: application.username }))
        ? application.username
        : await generateUniqueTeacherUsername(application.name, []);
    const assignedPassword = application.defaultPassword || 'Teacher@123';

    const newTeacher = new Teacher({
      name: application.name,
      email: application.email,
      mobile: application.mobile,
      profileImage: application.profileImage || null,
      dateOfBirth: application.dateOfBirth,
      gender: application.gender,
      department: finalDepartment,
      designation: finalDesignation,
      qualification: application.qualification || '',
      experience: application.experience || '',
      payScale: payScale || '',
      dateOfJoining: dateOfJoining || new Date(),
      status: status || 'Active',
      username: preferredUsername,
      password: assignedPassword,
      collegeId
    });

    await newTeacher.save();

    application.status = 'Approved';
    application.teacherId = newTeacher._id;
    application.empId = newTeacher.empId;
    application.username = newTeacher.username;
    application.defaultPassword = newTeacher.password || assignedPassword;
    application.remarks = remarks || '';
    application.reviewedAt = new Date();
    application.department = finalDepartment;
    application.designation = finalDesignation;
    await college.save();

    res.status(200).json({
      message: 'Teacher approved and added to directory successfully!',
      teacher: newTeacher,
      application
    });
  } catch (error) {
    console.error('Approve Teacher Application Error:', error);
    res.status(500).json({ message: 'Error approving teacher application', error: error.message });
  }
};

// @desc    Reject a teacher onboarding application
// @route   PUT /api/teachers/applications/:id/reject
// @access  Private (collegeProtect)
exports.rejectTeacherApplication = async (req, res) => {
  try {
    const College = require('../models/College');
    const college = await College.findById(req.college._id);
    const application = college?.teacherApplications?.id(req.params.id);

    if (!application) {
      return res.status(404).json({ message: 'Teacher application not found' });
    }
    if (application.status === 'Approved') {
      return res.status(400).json({ message: 'Approved application cannot be rejected' });
    }

    application.status = 'Rejected';
    application.remarks = req.body?.remarks || 'Rejected by administration';
    application.reviewedAt = new Date();
    await college.save();

    res.status(200).json({
      message: 'Teacher application rejected',
      application
    });
  } catch (error) {
    console.error('Reject Teacher Application Error:', error);
    res.status(500).json({ message: 'Error rejecting teacher application', error: error.message });
  }
};
