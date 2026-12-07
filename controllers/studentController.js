const Student = require('../models/Student');

const collegeFilter = (req) => ({ collegeId: req.college._id });
const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

exports.getStudents = async (req, res) => {
  try {
    const { page = 1, limit = 10, branch, year, session, course, status, search, sortBy = 'createdAt', order = 'desc' } = req.query;

    let query = collegeFilter(req);

    if (branch && branch !== 'All Branches' && branch !== 'All Departments' && branch !== '') {
      query.branch = branch;
    }
    if (year && year !== 'All Years' && year !== '') {
      query.year = year;
    }
    if (session && session !== 'All Sessions' && session !== '') {
      query.session = session;
    }
    if (course && course !== 'All Courses' && course !== '') {
      query.course = course;
    }
    if (status && status !== 'All Status' && status !== '') {
      query.status = status;
    }

    if (search && search !== '') {
      const safeSearch = escapeRegex(search);
      query.$or = [
        { studentName: { $regex: safeSearch, $options: 'i' } },
        { studentId: { $regex: safeSearch, $options: 'i' } },
        { email: { $regex: safeSearch, $options: 'i' } },
        { phone: { $regex: safeSearch, $options: 'i' } },
        { branch: { $regex: safeSearch, $options: 'i' } }
      ];
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const sortObj = {};
    sortObj[sortBy] = order === 'desc' ? -1 : 1;

    const [students, total] = await Promise.all([
      Student.find(query)
        .sort(sortObj)
        .skip(skip)
        .limit(parseInt(limit))
        .select('-fcmTokens -__v')
        .lean(),
      Student.countDocuments(query)
    ]);

    res.json({
      message: 'Students fetched successfully',
      data: students,
      total,
      page: parseInt(page),
      limit: parseInt(limit),
      pages: Math.ceil(total / parseInt(limit))
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching students', error: error.message });
  }
};

exports.getStudentById = async (req, res) => {
  try {
    const student = await Student.findOne({ _id: req.params.id, ...collegeFilter(req) }).select('-fcmTokens -__v').lean();
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }
    res.json(student);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching student', error: error.message });
  }
};

exports.updateStudent = async (req, res) => {
  try {
    const { studentName, studentId, email, phone, gender, dob, address, branch, year, session, course, enrollmentDate, status } = req.body;

    const existing = await Student.findOne({ _id: req.params.id, ...collegeFilter(req) }).lean();
    if (!existing) {
      return res.status(404).json({ message: 'Student not found' });
    }

    const student = await Student.findOneAndUpdate(
      { _id: req.params.id, ...collegeFilter(req) },
      { studentName, studentId, email, phone, gender, dob, address, branch, year, session, course, enrollmentDate, status },
      { returnDocument: 'after', runValidators: true }
    ).select('-__v');

    // Keep any linked Approved Admission record in sync so Approved Students & Students list never diverge
    try {
      const Admission = require('../models/Admission');
      const idOrFilters = [{ studentId: existing.studentId }];
      if (existing.enrollmentNo || existing.enrollNo) {
        idOrFilters.push({ enrollNo: existing.enrollmentNo || existing.enrollNo });
      }
      await Admission.updateMany(
        { collegeId: req.college._id, $or: idOrFilters },
        {
          $set: {
            ...(studentName !== undefined ? { name: studentName } : {}),
            ...(studentId !== undefined ? { studentId } : {}),
            ...(phone !== undefined ? { mobile: phone } : {}),
            ...(email !== undefined ? { email } : {}),
            ...(branch !== undefined ? { branch } : {}),
            ...(year !== undefined ? { year } : {}),
            ...(session !== undefined ? { session, academicSession: session } : {}),
            ...(course !== undefined ? { course } : {})
          }
        }
      );
    } catch (syncErr) {
      console.warn('Could not sync Admission on student update:', syncErr.message);
    }

    res.json({ message: 'Student updated successfully', student });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Student ID or username already exists for this college' });
    }
    res.status(500).json({ message: 'Error updating student', error: error.message });
  }
};

exports.deleteStudent = async (req, res) => {
  try {
    const student = await Student.findOneAndDelete({ _id: req.params.id, ...collegeFilter(req) });
    if (!student) {
      return res.status(404).json({ message: 'Student not found' });
    }

    // Remove linked approved admission record so /admissions/approved and /students counts stay 1:1
    try {
      const Admission = require('../models/Admission');
      const matchClauses = [];
      if (student.studentId) matchClauses.push({ studentId: student.studentId });
      if (student.enrollmentNo || student.enrollNo) {
        matchClauses.push({ enrollNo: student.enrollmentNo || student.enrollNo });
      }
      if (matchClauses.length > 0) {
        await Admission.deleteMany({ collegeId: req.college._id, $or: matchClauses });
      }
    } catch (syncErr) {
      console.warn('Could not sync Admission on student delete:', syncErr.message);
    }

    res.json({ message: 'Student deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting student', error: error.message });
  }
};

exports.getStudentFilters = async (req, res) => {
  try {
    const match = collegeFilter(req);
    const Admission = require('../models/Admission');
    const Department = require('../models/Department');
    const Course = require('../models/Course');
    const Session = require('../models/Session');

    const [branchesS, yearsS, sessionsS, coursesS, branchesA, yearsA, sessionsA, coursesA, masterDepts, masterBranches, masterSessions, activeMasterSessions] = await Promise.all([
      Student.distinct('branch', match),
      Student.distinct('year', match),
      Student.distinct('session', match),
      Student.distinct('course', match),
      Admission.distinct('branch', match),
      Admission.distinct('year', match),
      Admission.distinct('session', match),
      Admission.distinct('course', match),
      Department.distinct('name', match),
      Course.find({ ...match, status: 'Active' }).distinct('name'),
      Session.distinct('name', match),
      Session.find({ ...match, status: { $in: ['Active', 'Upcoming'] } }).distinct('name')
    ]);
    
    const allBranches = [...new Set([...branchesS, ...branchesA, ...masterBranches].map(b => b && typeof b === 'string' ? b.trim() : b).filter(Boolean))];
    const allYears = [...new Set([...yearsS, ...yearsA].map(y => y && typeof y === 'string' ? y.trim() : y).filter(Boolean))];
    const dbAndRecordSessions = [...new Set([...masterSessions, ...sessionsS, ...sessionsA].map(s => s && typeof s === 'string' ? s.trim() : s).filter(Boolean))];
    const activeSessionsRaw = [...new Set(activeMasterSessions.map(s => s && typeof s === 'string' ? s.trim() : s).filter(Boolean))];
    const allCourses = [...new Set([...coursesS, ...coursesA, ...masterDepts].map(c => c && typeof c === 'string' ? c.trim() : c).filter(Boolean))];
    
    let fallbackSessions = [];
    if (dbAndRecordSessions.length === 0 || (masterSessions.length === 0 && activeSessionsRaw.length === 0)) {
      const currentYear = new Date().getFullYear();
      for (let i = currentYear - 2; i <= currentYear + 2; i++) {
        fallbackSessions.push(`${i}-${(i + 1).toString().slice(-2)}`);
      }
    }

    // Filter out empty strings/nulls and sort
    const cleanAndSort = (arr) => arr.filter(Boolean).sort();
    
    const allSessions = dbAndRecordSessions.length > 0 ? dbAndRecordSessions : fallbackSessions;
    const activeSessions = masterSessions.length > 0
      ? activeSessionsRaw
      : (dbAndRecordSessions.length > 0 ? dbAndRecordSessions : fallbackSessions);
    
    res.json({
      branches: cleanAndSort(allBranches),
      years: cleanAndSort(allYears),
      sessions: cleanAndSort(allSessions),
      activeSessions: cleanAndSort(activeSessions),
      courses: cleanAndSort(allCourses)
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching filters', error: error.message });
  }
};

exports.addStudent = async (req, res) => {
  try {
    const {
      studentName, studentId: inputStudentId, email, phone, gender, dob,
      address, branch, year, session, course, enrollmentDate, status
    } = req.body;

    if (!studentName) return res.status(400).json({ message: 'Student name is required' });
    if (!course) return res.status(400).json({ message: 'Course is required' });

    // Auto-generate studentId if not provided
    const yr = new Date().getFullYear().toString().slice(-2);
    const count = await Student.countDocuments({ collegeId: req.college._id });
    let studentId = inputStudentId || `STU${yr}${String(count + 1).padStart(4, '0')}`;

    // Avoid duplicate studentId within college
    const existsById = await Student.findOne({ studentId, collegeId: req.college._id });
    if (existsById) {
      if (inputStudentId) {
        return res.status(400).json({ message: 'Student ID already exists for this college' });
      }
      studentId = `STU${yr}${String(count + 1).padStart(4, '0')}${Math.floor(Math.random() * 90 + 10)}`;
    }

    // Auto-generate portal credentials (collision-free)
    const namePart = studentName.toLowerCase().replace(/[^a-z0-9]/g, '.').replace(/^\.+|\.+$/g, '') || 'student';
    const ts = Date.now().toString().slice(-4);
    let username = `${namePart}.${ts}`;
    while (await Student.findOne({ username })) {
      username = `${namePart}.${Math.floor(1000 + Math.random() * 9000)}`;
    }
    const password = `Student@${ts}`;

    const student = await Student.create({
      studentName,
      studentId,
      email: email || `${namePart}@student.edu`,
      phone: phone || '',
      gender: gender || 'Male',
      dob,
      address,
      branch,
      year,
      session,
      course,
      enrollmentDate: enrollmentDate || new Date(),
      status: status || 'Active',
      username,
      password,
      collegeId: req.college._id
    });

    res.status(201).json({
      message: 'Student added successfully',
      data: student,
      credentials: { username, password, studentId }
    });
  } catch (error) {
    res.status(500).json({ message: 'Server error creating student', error: error.message });
  }
};
