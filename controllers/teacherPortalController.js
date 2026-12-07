const SubjectAllocation = require('../models/SubjectAllocation');
const Student = require('../models/Student');
const Employee = require('../models/Employee');
const StudentAttendance = require('../models/StudentAttendance');
const Notice = require('../models/Notice');
const LiveNotification = require('../models/LiveNotification');
const StudyMaterial = require('../models/StudyMaterial');
const Assignment = require('../models/Assignment');
const Complaint = require('../models/Complaint');
const Session = require('../models/Session');

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parseCsvValues = (val = '') =>
  String(val || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const isTeacherHod = (teacher) =>
  parseCsvValues(teacher?.designation).some((d) => d.toLowerCase() === 'hod');

// Helper to get teacher ID
const getTeacherId = (req) => {
  return req.teacher ? req.teacher._id : (req.employee ? req.employee._id : (req.userRole === 'college_admin' ? req.college?._id : null));
};

const getYearFromSemester = (sem) => {
  const s = Number(String(sem || '').replace(/[^0-9]/g, ''));
  if (s === 1 || s === 2) return '1st Year';
  if (s === 3 || s === 4) return '2nd Year';
  if (s === 5 || s === 6) return '3rd Year';
  if (s === 7 || s === 8) return '4th Year';
  return '';
};

const buildTeacherClassQuery = (teacherId, teacher, collegeId) => {
  const query = { collegeId, status: 'Active' };
  if (isTeacherHod(teacher) && teacher?.department) {
    const deptRegexes = parseCsvValues(teacher.department).map(
      (d) => new RegExp(`^${escapeRegex(d)}$`, 'i')
    );
    if (deptRegexes.length > 0) {
      query.$or = [
        { teacher: teacherId },
        { department: { $in: deptRegexes } }
      ];
      return query;
    }
  }
  query.teacher = teacherId;
  return query;
};

const buildTeacherNoticeQuery = (teacherId, teacher, collegeId, employee) => {
  if (isTeacherHod(teacher)) {
    return { collegeId, status: 'Published' };
  }
  const deptValues = parseCsvValues(teacher?.department || employee?.department || '');
  const orFilters = [
    { postedById: teacherId },
    { status: 'Published', targetAudience: { $in: ['All Staff', 'All'] } }
  ];
  if (deptValues.length > 0) {
    const deptRegexes = deptValues.map((d) => new RegExp(`^${escapeRegex(d)}$`, 'i'));
    orFilters.push({
      status: 'Published',
      targetAudience: 'Specific Department',
      department: { $in: deptRegexes }
    });
  }
  return { collegeId, status: 'Published', $or: orFilters };
};

const buildStudentFilterForAllocation = (allocation) => {
  if (!allocation?.courseName) return null;
  const semNum = String(allocation.semester ?? '').replace(/[^0-9]/g, '');
  const yearMatch = getYearFromSemester(semNum || allocation.semester);
  const semOrYearClauses = [];

  if (semNum) {
    const semVariants = [
      allocation.semester,
      Number(semNum),
      semNum,
      `Sem ${semNum}`,
      `Semester ${semNum}`
    ].filter((v) => v !== undefined && v !== null && v !== '');
    semOrYearClauses.push({ semester: { $in: semVariants } });
  }
  if (yearMatch) {
    semOrYearClauses.push({ year: yearMatch });
  }

  const andClauses = [
    { branch: new RegExp(`^${escapeRegex(allocation.courseName)}$`, 'i') }
  ];
  if (allocation.department) {
    andClauses.push({
      $or: [
        { course: new RegExp(`^${escapeRegex(allocation.department)}$`, 'i') },
        { course: { $in: [null, ''] } }
      ]
    });
  }
  if (semOrYearClauses.length > 0) {
    andClauses.push({ $or: semOrYearClauses });
  }

  return andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
};

exports.getDashboardStats = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    if (!teacherId) {
      return res.status(401).json({ message: 'Teacher identification failed.' });
    }
    const collegeId = req.college._id;

    const classQuery = buildTeacherClassQuery(teacherId, req.teacher, collegeId);
    const noticeQuery = buildTeacherNoticeQuery(teacherId, req.teacher, collegeId, req.employee);
    const isHOD = isTeacherHod(req.teacher);
    const assignQuery = isHOD ? { collegeId } : { collegeId, teacherId };

    const [classes, noticesCount, assignmentsCount, recentNotices] = await Promise.all([
      SubjectAllocation.find(classQuery).sort({ semester: 1, subjectName: 1 }).lean(),
      Notice.countDocuments(noticeQuery),
      Assignment.countDocuments(assignQuery),
      Notice.find(noticeQuery).sort({ createdAt: -1 }).limit(3).lean()
    ]);

    const orFilters = classes
      .map((c) => buildStudentFilterForAllocation(c))
      .filter(Boolean);
    const totalStudents = orFilters.length > 0
      ? await Student.countDocuments({ collegeId, status: 'Active', $or: orFilters })
      : 0;

    // Upcoming Classes (top 3 allocated classes)
    const upcomingClasses = classes.slice(0, 3);

    res.json({
      classesCount: classes.length,
      studentsCount: totalStudents,
      noticesCount,
      assignmentsCount,
      upcomingClasses,
      recentNotices
    });

  } catch (error) {
    res.status(500).json({ message: 'Error fetching stats', error: error.message });
  }
};

exports.getMyClasses = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    if (!teacherId) {
      return res.status(401).json({ message: 'Teacher identification failed.' });
    }

    const query = buildTeacherClassQuery(teacherId, req.teacher, req.college._id);
    const classes = await SubjectAllocation.find(query).sort({ semester: 1, subjectName: 1 }).lean();

    res.json(classes);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching teacher classes', error: error.message });
  }
};

// Get students for a specific class
exports.getClassStudents = async (req, res) => {
  try {
    const classId = req.params.classId;
    const allocation = await SubjectAllocation.findOne({ _id: classId, collegeId: req.college._id }).lean();
    
    if (!allocation) {
      return res.status(404).json({ message: 'Class not found' });
    }

    const studentFilter = buildStudentFilterForAllocation(allocation);
    const query = {
      collegeId: req.college._id,
      status: 'Active',
      ...(studentFilter || { branch: new RegExp(escapeRegex(allocation.courseName || ''), 'i') })
    };

    const students = await Student.find(query).select('-password -fcmTokens').sort({ studentName: 1 }).lean();

    res.json(students);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching students', error: error.message });
  }
};

// Get attendance for a class on a specific date
exports.getClassAttendance = async (req, res) => {
  try {
    const { classId } = req.params;
    const { date } = req.query; // Format: YYYY-MM-DD
    
    if (!date) {
      return res.status(400).json({ message: 'Date is required' });
    }

    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);

    const attendance = await StudentAttendance.findOne({
      classId,
      collegeId: req.college._id,
      date: { $gte: startOfDay, $lte: endOfDay }
    }).populate('records.studentId', 'studentName studentId rollNo');

    res.json(attendance || { records: [] });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching attendance', error: error.message });
  }
};

// Get attendance history for a class
exports.getClassAttendanceHistory = async (req, res) => {
  try {
    const { classId } = req.params;

    const attendances = await StudentAttendance.find({
      classId,
      collegeId: req.college._id
    }).populate('records.studentId', 'studentName studentId rollNo').sort({ date: -1 });

    const history = attendances.map(att => {
      const total = att.records.length;
      const present = att.records.filter(r => r.status === 'Present').length;
      const absent = att.records.filter(r => r.status === 'Absent').length;
      const late = att.records.filter(r => r.status === 'Late').length;
      return {
        _id: att._id,
        date: att.date,
        total,
        present,
        absent,
        late,
        records: att.records
      };
    });

    res.json(history);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching attendance history', error: error.message });
  }
};

// Get single student attendance history for a class
exports.getSingleStudentAttendanceHistory = async (req, res) => {
  try {
    const { classId, studentId } = req.params;

    const attendances = await StudentAttendance.find({
      classId,
      collegeId: req.college._id,
      'records.studentId': studentId
    }).sort({ date: -1 });

    const history = attendances.map(att => {
      const record = att.records.find(r => r.studentId.toString() === studentId.toString());
      return {
        date: att.date,
        status: record ? record.status : 'Absent'
      };
    });

    res.json(history);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching student history', error: error.message });
  }
};

// Comprehensive multi-filter attendance performance report for Teacher Portal
exports.getAttendanceReport = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    if (!teacherId) {
      return res.status(401).json({ message: 'Teacher identification failed.' });
    }
    const collegeId = req.college._id;

    const {
      department,
      branch,
      year,
      semester,
      subject,
      session,
      startDate,
      endDate,
      search
    } = req.query;

    const classQuery = buildTeacherClassQuery(teacherId, req.teacher, collegeId);
    const allClasses = await SubjectAllocation.find(classQuery)
      .sort({ department: 1, courseName: 1, semester: 1, subjectName: 1 })
      .lean();

    const [collegeDbSessions, studentSessions] = await Promise.all([
      Session.distinct('name', { collegeId }),
      Student.distinct('session', { collegeId })
    ]);

    const cleanUnique = (arr) =>
      Array.from(new Set(arr.map((v) => (v !== undefined && v !== null ? String(v).trim() : '')).filter(Boolean)));

    const filterOptions = {
      departments: cleanUnique(allClasses.map((c) => c.department)).sort(),
      branches: cleanUnique(allClasses.map((c) => c.courseName)).sort(),
      years: cleanUnique([
        ...allClasses.map((c) => getYearFromSemester(c.semester)),
        '1st Year',
        '2nd Year',
        '3rd Year',
        '4th Year'
      ]).sort(),
      semesters: Array.from(
        new Set(allClasses.map((c) => Number(String(c.semester || '').replace(/[^0-9]/g, ''))).filter((n) => !Number.isNaN(n) && n > 0))
      ).sort((a, b) => a - b),
      subjects: Array.from(
        new Map(
          allClasses
            .filter((c) => c.subjectName)
            .map((c) => [
              `${c.subjectName}__${c.subjectCode || ''}`,
              {
                name: c.subjectName,
                code: c.subjectCode || '',
                department: c.department || '',
                courseName: c.courseName || '',
                semester: c.semester
              }
            ])
        ).values()
      ).sort((a, b) => a.name.localeCompare(b.name)),
      sessions: cleanUnique([...collegeDbSessions, ...studentSessions]).sort()
    };

    // Narrow accessible classes by department, branch, year, semester, subject
    const semFilterNum = semester && semester !== 'All Semesters'
      ? Number(String(semester).replace(/[^0-9]/g, ''))
      : null;

    const filteredClasses = allClasses.filter((cls) => {
      if (department && department !== 'All Departments' && department !== '') {
        if (String(cls.department || '').trim().toLowerCase() !== String(department).trim().toLowerCase()) {
          return false;
        }
      }
      if (branch && branch !== 'All Branches' && branch !== '') {
        if (String(cls.courseName || '').trim().toLowerCase() !== String(branch).trim().toLowerCase()) {
          return false;
        }
      }
      if (semFilterNum !== null && !Number.isNaN(semFilterNum) && semFilterNum > 0) {
        if (Number(cls.semester) !== semFilterNum) {
          return false;
        }
      }
      if (subject && subject !== 'All Subjects' && subject !== '') {
        const matchById = String(cls._id) === String(subject) || String(cls.subject) === String(subject);
        const matchByName = String(cls.subjectName || '').trim().toLowerCase() === String(subject).trim().toLowerCase();
        if (!matchById && !matchByName) {
          return false;
        }
      }
      return true;
    });

    const filteredClassIds = filteredClasses.map((c) => c._id);
    const classById = new Map(filteredClasses.map((c) => [String(c._id), c]));

    // Build student query from matching classes + explicit student-level filters
    const studentOrFilters = filteredClasses
      .map((c) => buildStudentFilterForAllocation(c))
      .filter(Boolean);

    let students = [];
    if (studentOrFilters.length > 0) {
      const studentQuery = {
        collegeId,
        status: 'Active',
        $or: studentOrFilters
      };
      const extraAnd = [];
      if (department && department !== 'All Departments' && department !== '') {
        extraAnd.push({ course: new RegExp(`^${escapeRegex(department)}$`, 'i') });
      }
      if (branch && branch !== 'All Branches' && branch !== '') {
        extraAnd.push({ branch: new RegExp(`^${escapeRegex(branch)}$`, 'i') });
      }
      if (year && year !== 'All Years' && year !== '') {
        extraAnd.push({ year });
      }
      if (semFilterNum !== null && !Number.isNaN(semFilterNum) && semFilterNum > 0) {
        extraAnd.push({
          semester: { $in: [semFilterNum, String(semFilterNum), `Sem ${semFilterNum}`, `Semester ${semFilterNum}`] }
        });
      }
      if (session && session !== 'All Sessions' && session !== '') {
        extraAnd.push({ session: String(session).trim() });
      }
      if (search && search.trim() !== '') {
        const rx = new RegExp(escapeRegex(search.trim()), 'i');
        extraAnd.push({
          $or: [
            { studentName: rx },
            { studentId: rx },
            { rollNo: rx },
            { email: rx },
            { phone: rx }
          ]
        });
      }
      if (extraAnd.length > 0) {
        studentQuery.$and = extraAnd;
      }

      students = await Student.find(studentQuery)
        .select('studentId rollNo studentName course branch year semester session email phone status')
        .sort({ studentName: 1 })
        .lean();
    }

    // Fetch attendance documents for filtered classes + optional date range
    const attQuery = {
      collegeId,
      classId: { $in: filteredClassIds }
    };
    if (startDate || endDate) {
      attQuery.date = {};
      if (startDate) {
        const s = new Date(startDate);
        s.setHours(0, 0, 0, 0);
        attQuery.date.$gte = s;
      }
      if (endDate) {
        const e = new Date(endDate);
        e.setHours(23, 59, 59, 999);
        attQuery.date.$lte = e;
      }
    }

    const attendanceDocs = filteredClassIds.length > 0
      ? await StudentAttendance.find(attQuery)
          .populate('records.studentId', 'studentName studentId rollNo course branch year semester session')
          .sort({ date: -1 })
          .lean()
      : [];

    // Aggregate per-student stats (overall + per-subject) and build date-wise lecture logs
    const studentPerfMap = new Map();
    for (const s of students) {
      studentPerfMap.set(String(s._id), {
        _id: s._id,
        studentId: s.studentId || '',
        rollNo: s.rollNo || '',
        studentName: s.studentName || 'Unknown',
        course: s.course || '',
        branch: s.branch || '',
        year: s.year || '',
        semester: s.semester || '',
        session: s.session || '',
        email: s.email || '',
        phone: s.phone || '',
        present: 0,
        absent: 0,
        late: 0,
        total: 0,
        percentage: 0,
        lastMarkedDate: null,
        subjectMap: new Map(),
        dateLogs: []
      });
    }

    const sessionLogs = [];

    for (const doc of attendanceDocs) {
      const cls = classById.get(String(doc.classId));
      const allRecs = Array.isArray(doc.records) ? doc.records : [];
      // If student-level filters (session/year/search) are active, keep sessionLogs consistent or filter records when needed
      let present = 0;
      let absent = 0;
      let late = 0;

      for (const rec of allRecs) {
        if (rec.status === 'Present') present += 1;
        else if (rec.status === 'Absent') absent += 1;
        else if (rec.status === 'Late') late += 1;

        const sid = rec.studentId?._id ? String(rec.studentId._id) : String(rec.studentId || '');
        const entry = studentPerfMap.get(sid);
        if (!entry) continue;

        entry.total += 1;
        if (rec.status === 'Present') entry.present += 1;
        else if (rec.status === 'Absent') entry.absent += 1;
        else if (rec.status === 'Late') entry.late += 1;

        if (!entry.lastMarkedDate || new Date(doc.date) > new Date(entry.lastMarkedDate)) {
          entry.lastMarkedDate = doc.date;
        }

        const subKey = cls ? String(cls._id) : String(doc.classId);
        if (!entry.subjectMap.has(subKey)) {
          entry.subjectMap.set(subKey, {
            classId: subKey,
            subjectName: cls?.subjectName || 'Subject',
            subjectCode: cls?.subjectCode || '',
            department: cls?.department || '',
            courseName: cls?.courseName || '',
            semester: cls?.semester || '',
            present: 0,
            absent: 0,
            late: 0,
            total: 0,
            percentage: 0
          });
        }
        const subStats = entry.subjectMap.get(subKey);
        subStats.total += 1;
        if (rec.status === 'Present') subStats.present += 1;
        else if (rec.status === 'Absent') subStats.absent += 1;
        else if (rec.status === 'Late') subStats.late += 1;

        entry.dateLogs.push({
          date: doc.date,
          classId: subKey,
          subjectName: cls?.subjectName || 'Subject',
          subjectCode: cls?.subjectCode || '',
          semester: cls?.semester || '',
          status: rec.status,
          remarks: rec.remarks || ''
        });
      }

      sessionLogs.push({
        _id: doc._id,
        classId: doc.classId,
        date: doc.date,
        subjectName: cls?.subjectName || 'Subject',
        subjectCode: cls?.subjectCode || '',
        department: cls?.department || '',
        courseName: cls?.courseName || '',
        semester: cls?.semester || '',
        total: allRecs.length,
        present,
        absent,
        late,
        records: allRecs
      });
    }

    let totalMarkedEntries = 0;
    let totalAttendedEntries = 0;
    let above75Count = 0;
    let below75Count = 0;
    let noDataCount = 0;

    const studentPerformance = Array.from(studentPerfMap.values()).map((st) => {
      const attended = st.present + st.late;
      const percentage = st.total > 0 ? Math.round((attended / st.total) * 100) : 0;

      totalMarkedEntries += st.total;
      totalAttendedEntries += attended;
      if (st.total === 0) noDataCount += 1;
      else if (percentage >= 75) above75Count += 1;
      else below75Count += 1;

      const subjectBreakdown = Array.from(st.subjectMap.values())
        .map((sub) => ({
          ...sub,
          percentage: sub.total > 0 ? Math.round(((sub.present + sub.late) / sub.total) * 100) : 0
        }))
        .sort((a, b) => a.subjectName.localeCompare(b.subjectName));

      return {
        _id: st._id,
        studentId: st.studentId,
        rollNo: st.rollNo,
        studentName: st.studentName,
        course: st.course,
        branch: st.branch,
        year: st.year,
        semester: st.semester,
        session: st.session,
        email: st.email,
        phone: st.phone,
        present: st.present,
        absent: st.absent,
        late: st.late,
        total: st.total,
        percentage,
        lastMarkedDate: st.lastMarkedDate,
        subjectBreakdown,
        dateLogs: st.dateLogs
      };
    });

    const summary = {
      totalStudents: studentPerformance.length,
      totalSessionsConducted: sessionLogs.length,
      averageAttendance: totalMarkedEntries > 0 ? Math.round((totalAttendedEntries / totalMarkedEntries) * 100) : 0,
      above75Count,
      below75Count,
      noDataCount
    };

    res.json({
      filterOptions,
      summary,
      studentPerformance,
      sessionLogs
    });
  } catch (error) {
    console.error('Attendance report error:', error);
    res.status(500).json({ message: 'Error generating attendance report', error: error.message });
  }
};

// Save or update attendance for a class on a specific date
exports.saveClassAttendance = async (req, res) => {
  try {
    const { classId } = req.params;
    const { date, records } = req.body;
    const teacherId = getTeacherId(req);

    if (!date || !records || !Array.isArray(records)) {
      return res.status(400).json({ message: 'Invalid data format' });
    }

    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);

    let attendance = await StudentAttendance.findOne({
      classId,
      collegeId: req.college._id,
      date: { $gte: startOfDay, $lte: endOfDay }
    });

    if (attendance) {
      // Merge records so existing QR scans / prior entries for omitted students aren't wiped
      const mergedMap = new Map();
      (attendance.records || []).forEach(r => {
        if (r.studentId) {
          mergedMap.set(r.studentId.toString(), {
            studentId: r.studentId,
            status: r.status,
            remarks: r.remarks || ''
          });
        }
      });
      records.forEach(r => {
        if (r.studentId) {
          const prev = mergedMap.get(r.studentId.toString());
          mergedMap.set(r.studentId.toString(), {
            studentId: r.studentId,
            status: r.status,
            remarks: r.remarks || prev?.remarks || ''
          });
        }
      });
      attendance.records = Array.from(mergedMap.values());
      attendance.teacherId = teacherId;
      await attendance.save();
    } else {
      // Create new record
      attendance = new StudentAttendance({
        classId,
        teacherId,
        date: startOfDay,
        records,
        collegeId: req.college._id
      });
      await attendance.save();
    }

    res.json({ message: 'Attendance saved successfully', data: attendance });
  } catch (error) {
    res.status(500).json({ message: 'Error saving attendance', error: error.message });
  }
};

// Get notices targeted to this class & staff notices
exports.getClassNotices = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    const deptValues = parseCsvValues(req.teacher?.department || req.employee?.department || '');
    let query = { collegeId: req.college._id };
    if (!isTeacherHod(req.teacher)) {
      const orFilters = [
        { postedById: teacherId },
        { status: 'Published', targetAudience: { $in: ['All Staff', 'All'] } }
      ];
      if (deptValues.length > 0) {
        const deptRegexes = deptValues.map((d) => new RegExp(`^${escapeRegex(d)}$`, 'i'));
        orFilters.push({
          status: 'Published',
          targetAudience: 'Specific Department',
          department: { $in: deptRegexes }
        });
      }
      query.$or = orFilters;
    }
    const notices = await Notice.find(query).sort({ createdAt: -1 });

    res.json(notices);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching notices', error: error.message });
  }
};

// Create notice for this class
exports.createClassNotice = async (req, res) => {
  try {
    const {
      title,
      details,
      targetAudience,
      department,
      targetCourse,
      targetBranch,
      targetSemester,
      link,
      dateOfPublishing
    } = req.body;
    const allocation = req.params.classId ? await SubjectAllocation.findById(req.params.classId) : null;
    const resolvedTargetAudience = targetAudience || 'Specific Course';
    const isThisClassTarget = ['Specific Course', 'Specific Class', 'Specific Branch', 'Specific Semester', 'Targeted Students'].includes(resolvedTargetAudience);
    const resolvedCourse = (targetCourse !== undefined ? targetCourse : (isThisClassTarget ? (allocation?.department || '') : '')).trim();
    const resolvedBranch = (targetBranch !== undefined ? targetBranch : (isThisClassTarget ? (allocation?.courseName || '') : '')).trim();
    const resolvedSemester = (targetSemester !== undefined ? targetSemester : (isThisClassTarget ? (allocation?.semester || '') : '')).trim();
    const resolvedDepartment = (department || resolvedBranch || resolvedCourse || req.teacher?.department || '').trim();
    
    let pdfs = [];
    let images = [];
    if (req.files) {
      if (req.files['pdfs'] && req.files['pdfs'].length > 0) {
        pdfs = req.files['pdfs'].map(file => `/uploads/notices/${file.filename}`);
      }
      if (req.files['images'] && req.files['images'].length > 0) {
        images = req.files['images'].map(file => `/uploads/notices/${file.filename}`);
      }
    }

    const newNotice = new Notice({
      noticeId: 'NOT' + Date.now(),
      title,
      details,
      targetAudience: resolvedTargetAudience,
      department: resolvedDepartment,
      targetCourse: resolvedCourse,
      targetBranch: resolvedBranch,
      targetSemester: resolvedSemester,
      link,
      pdfs,
      images,
      postedBy: req.teacher ? req.teacher.name : (req.employee ? req.employee.name : 'Teacher'),
      postedById: getTeacherId(req),
      postedByRole: 'Teacher',
      dateOfPublishing: dateOfPublishing ? new Date(dateOfPublishing) : new Date(),
      status: 'Published',
      collegeId: req.college._id
    });
    await newNotice.save();

    // 🔔 REAL-TIME LIVE NOTIFICATION + SOUND + FCM PUSH FOR TEACHER CLASS NOTICE
    try {
      const io = req.app.get('io');
      const connectedUsers = req.app.get('connectedUsers');
      const { notifyAudienceOfNotice } = require('../utils/studentNotificationHelper');
      const teacherName = newNotice.postedBy || 'Teacher';

      await notifyAudienceOfNotice({
        collegeId: req.college._id,
        title: `📢 Notice: ${title}`,
        message: details ? (details.length > 120 ? `${details.slice(0, 117)}...` : details) : title,
        targetAudience: newNotice.targetAudience,
        department: resolvedDepartment,
        courseName: resolvedBranch || allocation?.courseName,
        targetCourse: resolvedCourse,
        targetBranch: resolvedBranch,
        targetSemester: resolvedSemester,
        semester: resolvedSemester,
        noticeId: newNotice.noticeId,
        postedBy: teacherName,
        postedByRole: 'Teacher',
        io,
        connectedUsers
      });
    } catch (notifErr) {
      console.error('Error notifying audience of teacher class notice:', notifErr.message);
    }

    res.status(201).json({ message: 'Notice published', data: newNotice });
  } catch (error) {
    res.status(500).json({ message: 'Error publishing notice', error: error.message });
  }
};

exports.deleteClassNotice = async (req, res) => {
  try {
    const { noticeId } = req.params;
    const teacherId = getTeacherId(req);
    const deleteFilter = { _id: noticeId, collegeId: req.college._id };
    if (!isTeacherHod(req.teacher) && req.userRole !== 'college_admin') {
      deleteFilter.postedById = teacherId;
    }
    const notice = await Notice.findOneAndDelete(deleteFilter);
    if (!notice) {
      return res.status(404).json({ message: 'Notice not found or not authorized to delete' });
    }
    res.json({ message: 'Notice deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting notice', error: error.message });
  }
};

// Get study materials for class
exports.getClassStudyMaterials = async (req, res) => {
  try {
    const { classId } = req.params;
    const allocation = await SubjectAllocation.findById(classId);
    
    if (!allocation) return res.status(404).json({ message: 'Class not found' });

    let query = {
      $or: [
        { course: allocation.courseName },
        { branch: allocation.courseName }
      ],
      subject: allocation.subjectName,
      collegeId: req.college._id
    };
    if (!isTeacherHod(req.teacher)) {
      query.uploadedBy = getTeacherId(req);
    }
    const materials = await StudyMaterial.find(query).populate('uploadedBy', 'name').sort({ createdAt: -1 });

    res.json(materials);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching materials', error: error.message });
  }
};

// Upload study material
exports.uploadStudyMaterial = async (req, res) => {
  try {
    const { classId } = req.params;
    const { title, type, fileUrl, size } = req.body;

    if (!title || !String(title).trim() || !fileUrl || !String(fileUrl).trim()) {
      return res.status(400).json({ message: 'Title and file or URL link are required' });
    }
    
    const allocation = await SubjectAllocation.findById(classId);
    if (!allocation) return res.status(404).json({ message: 'Class not found' });

    const teacherName = allocation.teacherName || (req.teacher ? req.teacher.name : 'Faculty');
    const newMaterial = new StudyMaterial({
      title: String(title).trim(),
      type: type || 'PDF',
      fileUrl: String(fileUrl).trim(),
      size: size || 'Unknown',
      course: allocation.courseName,
      branch: allocation.department || allocation.courseName,
      subject: allocation.subjectName,
      uploadedBy: getTeacherId(req),
      uploadedByName: teacherName,
      collegeId: req.college._id
    });

    await newMaterial.save();

    // 🔔 REAL-TIME LIVE NOTIFICATION + SOUND + FCM PUSH
    try {
      const io = req.app.get('io');
      const connectedUsers = req.app.get('connectedUsers');
      const { notifyStudentsOfClass } = require('../utils/studentNotificationHelper');

      await notifyStudentsOfClass({
        collegeId: req.college._id,
        courseName: allocation.courseName,
        department: allocation.department,
        semester: allocation.semester,
        title: `📚 New Study Material: ${allocation.subjectName}`,
        message: `${teacherName} uploaded new study notes: "${title}" (${type || 'Document'}).`,
        type: 'StudyMaterial',
        link: '/student/materials',
        extraData: {
          materialId: newMaterial._id.toString(),
          subject: allocation.subjectName,
          teacherName
        },
        io,
        connectedUsers
      });
    } catch (notifErr) {
      console.error('Error notifying students of study material:', notifErr.message);
    }

    res.status(201).json({ message: 'Material uploaded successfully', data: newMaterial });
  } catch (error) {
    res.status(500).json({ message: 'Error uploading material', error: error.message });
  }
};

// Delete study material
exports.deleteStudyMaterial = async (req, res) => {
  try {
    const { materialId } = req.params;
    const query = { _id: materialId, collegeId: req.college._id };
    if (!isTeacherHod(req.teacher)) {
      query.uploadedBy = getTeacherId(req);
    }
    const deleted = await StudyMaterial.findOneAndDelete(query);
    if (!deleted) {
      return res.status(404).json({ message: 'Study material not found or unauthorized' });
    }
    res.status(200).json({ message: 'Study material deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting study material', error: error.message });
  }
};

// Get Assignments
exports.getClassAssignments = async (req, res) => {
  try {
    const { classId } = req.params;
    const allocation = await SubjectAllocation.findById(classId);
    
    if (!allocation) return res.status(404).json({ message: 'Class not found' });

    const semNum = String(allocation.semester || '').replace(/[^0-9]/g, '');
    const semValues = semNum
      ? [allocation.semester, Number(semNum), String(semNum), `Sem ${semNum}`, `Semester ${semNum}`]
      : [allocation.semester];

    let query = {
      course: allocation.courseName,
      subject: allocation.subjectName,
      semester: { $in: semValues },
      collegeId: req.college._id
    };
    if (!isTeacherHod(req.teacher)) {
      query.teacherId = getTeacherId(req);
    }
    const assignments = await Assignment.find(query).sort({ createdAt: -1 });

    res.json(assignments);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching assignments', error: error.message });
  }
};

const {
  buildHodStudentComplaintQuery,
  enrichComplaintStudentMeta,
  notifyComplaintStakeholders,
  notifyComplaintUpdate
} = require('../utils/complaintRoutingHelper');

exports.getMyComplaints = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    const complaints = await Complaint.find({ 
      submittedById: teacherId, 
      collegeId: req.college._id 
    }).sort({ createdAt: -1 }).lean();
    res.json(complaints);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching complaints', error: error.message });
  }
};

// Get Student Complaints for HOD's managed department(s) / courses / branches
exports.getDepartmentComplaints = async (req, res) => {
  try {
    const isHod = isTeacherHod(req.teacher);
    const managedDepartments = parseCsvValues(req.teacher?.department);

    if (!isHod) {
      return res.json({
        isHod: false,
        managedDepartments: [],
        stats: { total: 0, pending: 0, inProgress: 0, resolved: 0, rejected: 0 },
        complaints: []
      });
    }

    const baseQuery = await buildHodStudentComplaintQuery(req.college._id, req.teacher);
    const { status, category, priority, search, department } = req.query;

    const filterQuery = { ...baseQuery };
    const andExtra = [];

    if (status && status !== 'All') filterQuery.status = status;
    if (category && category !== 'All') filterQuery.category = category;
    if (priority && priority !== 'All') filterQuery.priority = priority;
    if (department && department !== 'All') {
      const deptRx = new RegExp(`^${escapeRegex(department.trim())}$`, 'i');
      andExtra.push({
        $or: [
          { department: deptRx },
          { targetDepartment: deptRx },
          { course: deptRx },
          { branch: deptRx }
        ]
      });
    }
    if (search && search.trim()) {
      const sRx = new RegExp(escapeRegex(search.trim()), 'i');
      andExtra.push({
        $or: [
          { complaintId: sRx },
          { subject: sRx },
          { submittedBy: sRx },
          { studentCode: sRx },
          { description: sRx },
          { department: sRx },
          { targetDepartment: sRx },
          { course: sRx },
          { branch: sRx }
        ]
      });
    }
    if (andExtra.length > 0) {
      filterQuery.$and = andExtra;
    }

    const [rawComplaints, total, pending, inProgress, resolved, rejected] = await Promise.all([
      Complaint.find(filterQuery).sort({ createdAt: -1 }).lean(),
      Complaint.countDocuments(baseQuery),
      Complaint.countDocuments({ ...baseQuery, status: 'Pending' }),
      Complaint.countDocuments({ ...baseQuery, status: 'In Progress' }),
      Complaint.countDocuments({ ...baseQuery, status: 'Resolved' }),
      Complaint.countDocuments({ ...baseQuery, status: 'Rejected' })
    ]);

    const complaints = await enrichComplaintStudentMeta(rawComplaints);

    res.json({
      isHod: true,
      managedDepartments,
      stats: { total, pending, inProgress, resolved, rejected },
      complaints
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching department student complaints', error: error.message });
  }
};

// Update Student Complaint by related HOD
exports.updateDepartmentComplaint = async (req, res) => {
  try {
    if (!isTeacherHod(req.teacher)) {
      return res.status(403).json({ message: 'Only HOD can update department student complaints.' });
    }

    const baseQuery = await buildHodStudentComplaintQuery(req.college._id, req.teacher);
    const existing = await Complaint.findOne({ _id: req.params.id, ...baseQuery });
    if (!existing) {
      return res.status(404).json({ message: 'Complaint not found in your department.' });
    }

    const updates = {};
    if (req.body.status && ['Pending', 'In Progress', 'Resolved', 'Rejected'].includes(req.body.status)) {
      updates.status = req.body.status;
    }
    if (req.body.adminReply !== undefined) {
      updates.adminReply = String(req.body.adminReply || '').trim();
    }
    if (req.body.priority && ['Low', 'Medium', 'High', 'Urgent'].includes(req.body.priority)) {
      updates.priority = req.body.priority;
    }
    updates.updatedByName = req.teacher?.name || 'HOD';
    updates.updatedByRole = 'HOD';

    const updated = await Complaint.findByIdAndUpdate(
      existing._id,
      { $set: updates },
      { new: true, runValidators: true }
    ).lean();

    await notifyComplaintUpdate({
      req,
      complaint: updated,
      actorName: req.teacher?.name || 'HOD',
      actorRole: 'HOD'
    });

    res.json({ message: 'Complaint updated successfully', complaint: updated });
  } catch (error) {
    res.status(500).json({ message: 'Error updating complaint', error: error.message });
  }
};

// Get assignment submissions
exports.getAssignmentSubmissions = async (req, res) => {
  try {
    const { assignmentId } = req.params;
    const AssignmentSubmission = require('../models/AssignmentSubmission');
    const submissions = await AssignmentSubmission.find({ assignmentId, collegeId: req.college._id }).populate('studentId', 'studentName studentId rollNo email');
    res.json(submissions);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching submissions', error: error.message });
  }
};

// Grade assignment submission
exports.gradeSubmission = async (req, res) => {
  try {
    const { submissionId } = req.params;
    const { grade, remarks } = req.body;
    const AssignmentSubmission = require('../models/AssignmentSubmission');
    
    const submission = await AssignmentSubmission.findOneAndUpdate(
      { _id: submissionId, collegeId: req.college._id },
      { grade, remarks, status: 'Graded' },
      { new: true }
    ).populate('assignmentId');

    if (!submission) return res.status(404).json({ message: 'Submission not found' });

    const LiveNotification = require('../models/LiveNotification');
    const notification = new LiveNotification({
      userId: submission.studentId.toString(),
      role: 'Student',
      title: 'Assignment Graded',
      message: `Your submission for '${submission.assignmentId.title}' has been graded.`,
      type: 'Assignment',
      collegeId: req.college._id
    });
    await notification.save();

    const io = req.app.get('io');
    const connectedUsers = req.app.get('connectedUsers');
    if (io && connectedUsers) {
      const socketId = connectedUsers.get(submission.studentId.toString());
      if (socketId) {
        io.to(socketId).emit('new_notification', notification);
      }
    }

    res.json({ message: 'Submission graded successfully', submission });
  } catch (error) {
    res.status(500).json({ message: 'Error grading submission', error: error.message });
  }
};

exports.submitComplaint = async (req, res) => {
  try {
    const { subject, category, description, priority } = req.body;
    const teacherId = getTeacherId(req);
    const teacherDept = req.teacher?.department || req.employee?.department || category || 'General';
    
    const newComplaint = new Complaint({
      complaintId: 'CMP' + Date.now(),
      subject,
      category,
      description,
      priority: priority || 'Medium',
      status: 'Pending',
      submittedBy: req.teacher ? req.teacher.name : (req.employee ? req.employee.name : 'Teacher'),
      submittedById: teacherId,
      submittedByRole: 'Teacher',
      department: teacherDept,
      targetDepartment: category || teacherDept,
      collegeId: req.college._id
    });
    
    await newComplaint.save();
    await notifyComplaintStakeholders({ req, complaint: newComplaint, student: null });
    res.status(201).json({ message: 'Complaint submitted successfully', data: newComplaint });
  } catch (error) {
    res.status(500).json({ message: 'Error submitting complaint', error: error.message });
  }
};

// Create Assignment
exports.createAssignment = async (req, res) => {
  try {
    const { classId } = req.params;
    const { title, description, dueDate, totalMarks, fileUrl, fileName } = req.body;

    const allocation = await SubjectAllocation.findById(classId);
    if (!allocation) return res.status(404).json({ message: 'Class not found' });

    const semNum = String(allocation.semester || '').replace(/[^0-9]/g, '');
    const normalizedSemester = semNum ? `Sem ${semNum}` : (allocation.semester || 'Sem 1');
    const yearMatch = getYearFromSemester(semNum || allocation.semester);
    const totalStudentsQuery = {
      collegeId: req.college._id,
      status: 'Active',
      $or: [
        { branch: new RegExp(escapeRegex(allocation.courseName || ''), 'i') },
        { course: new RegExp(escapeRegex(allocation.courseName || ''), 'i') }
      ]
    };
    if (yearMatch) {
      totalStudentsQuery.$and = [{
        $or: [
          { semester: { $in: [allocation.semester, semNum, `Sem ${semNum}`, `Semester ${semNum}`] } },
          { year: yearMatch }
        ]
      }];
    }
    const totalStudents = await Student.countDocuments(totalStudentsQuery);

    const newAssignment = new Assignment({
      assignmentId: 'ASN' + Date.now(),
      title,
      description,
      course: allocation.courseName,
      branch: allocation.courseName,
      department: allocation.department,
      subject: allocation.subjectName,
      semester: normalizedSemester,
      section: allocation.section || 'All',
      fileUrl: fileUrl || '',
      fileName: fileName || '',
      assignedDate: new Date(),
      dueDate,
      totalMarks,
      totalStudents,
      teacherId: getTeacherId(req),
      teacherName: allocation.teacherName,
      collegeId: req.college._id
    });

    await newAssignment.save();

    // 🔔 REAL-TIME LIVE NOTIFICATION + SOUND + FCM PUSH
    try {
      const io = req.app.get('io');
      const connectedUsers = req.app.get('connectedUsers');
      const { notifyStudentsOfClass } = require('../utils/studentNotificationHelper');
      const teacherName = allocation.teacherName || (req.teacher ? req.teacher.name : 'Faculty');
      const formattedDueDate = dueDate ? new Date(dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'Soon';

      await notifyStudentsOfClass({
        collegeId: req.college._id,
        courseName: allocation.courseName,
        department: allocation.department,
        semester: allocation.semester,
        section: (allocation.section && allocation.section !== 'All' && allocation.section !== 'All Sections') ? allocation.section : '',
        title: `📝 New Assignment: ${allocation.subjectName}`,
        message: `${teacherName} assigned: "${title}". Due date: ${formattedDueDate}.`,
        type: 'Assignment',
        link: '/student/assignments',
        extraData: {
          assignmentId: newAssignment.assignmentId,
          subject: allocation.subjectName,
          teacherName,
          dueDate: formattedDueDate
        },
        io,
        connectedUsers
      });
    } catch (notifErr) {
      console.error('Error notifying students of assignment:', notifErr.message);
    }

    res.status(201).json({ message: 'Assignment created successfully', data: newAssignment });
  } catch (error) {
    res.status(500).json({ message: 'Error creating assignment', error: error.message });
  }
};

exports.getLiveNotifications = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    const notifications = await LiveNotification.find({ 
      userId: teacherId, 
      collegeId: req.college._id 
    }).sort({ createdAt: -1 }).limit(50);
    res.json(notifications);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching notifications', error: error.message });
  }
};

exports.markNotificationsRead = async (req, res) => {
  try {
    const teacherId = getTeacherId(req);
    const { id } = req.body || {};
    if (id) {
      await LiveNotification.updateOne(
        { _id: id, collegeId: req.college._id },
        { $set: { isRead: true } }
      );
    } else {
      await LiveNotification.updateMany(
        { userId: teacherId, collegeId: req.college._id, isRead: false },
        { $set: { isRead: true } }
      );
    }
    res.json({ message: 'Notifications marked as read' });
  } catch (error) {
    res.status(500).json({ message: 'Error updating notifications', error: error.message });
  }
};

exports.updateGeoFence = async (req, res) => {
  try {
    const { classId } = req.params;
    const { isEnabled, lat, lng, radius } = req.body;
    
    const allocation = await SubjectAllocation.findOne({ _id: classId, collegeId: req.college._id });
    if (!allocation) {
      return res.status(404).json({ message: 'Class not found' });
    }

    // Update geo-fence settings
    allocation.geoFence = {
      isEnabled: isEnabled || false,
      lat: lat || allocation.geoFence?.lat,
      lng: lng || allocation.geoFence?.lng,
      radius: radius || allocation.geoFence?.radius || 50
    };

    await allocation.save();
    res.json({ message: 'Geo-fence settings updated successfully', data: allocation.geoFence });
  } catch (error) {
    res.status(500).json({ message: 'Error updating geo-fence settings', error: error.message });
  }
};
