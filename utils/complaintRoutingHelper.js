const Teacher = require('../models/Teacher');
const Employee = require('../models/Employee');
const Student = require('../models/Student');
const Course = require('../models/Course');
const SubjectAllocation = require('../models/SubjectAllocation');
const LiveNotification = require('../models/LiveNotification');

const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parseCsvValues = (val = '') =>
  String(val || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const isTeacherHod = (teacher) =>
  parseCsvValues(teacher?.designation).some((d) => d.toLowerCase() === 'hod');

const CATEGORY_TO_DEPT = {
  Hostel: 'Hostel',
  Food: 'Mess',
  Library: 'Library',
  IT: 'IT',
  Maintenance: 'Maintenance',
  Transport: 'Transport',
  Academics: 'Academics',
  Other: 'General'
};

const SERVICE_DEPT_TO_CATEGORY = {
  hostel: ['Hostel'],
  warden: ['Hostel'],
  mess: ['Food'],
  food: ['Food'],
  canteen: ['Food'],
  kitchen: ['Food'],
  library: ['Library'],
  librarian: ['Library'],
  it: ['IT'],
  maintenance: ['Maintenance'],
  infrastructure: ['Maintenance'],
  transport: ['Transport'],
  academics: ['Academics'],
  academic: ['Academics']
};

const UNSCOPED_ROLE_KEYWORDS = ['admin', 'principal', 'director', 'super admin', 'college_admin'];
const UNSCOPED_DEPT_KEYWORDS = ['all', 'administration', 'management', 'admin', 'office', 'general'];

/**
 * Determine the target department label for a newly filed complaint.
 */
const resolveTargetDepartment = (category, customDepartment = '', student = null) => {
  const cleanCustom = String(customDepartment || '').trim();
  if (cleanCustom && cleanCustom.toLowerCase() !== 'auto') {
    return cleanCustom;
  }
  if (category === 'Academics') {
    return student?.course || student?.branch || 'Academics';
  }
  return CATEGORY_TO_DEPT[category] || category || 'General';
};

/**
 * Expand comma-separated academic department/course tokens (e.g. "Diploma, B-Tech")
 * to also include child branch names (e.g. "CSE") and parent courses from DB.
 */
const resolveAcademicDeptTerms = async (collegeId, rawTerms = [], teacherId = null) => {
  const termSet = new Set();
  for (const t of rawTerms) {
    if (t && String(t).trim()) termSet.add(String(t).trim());
  }

  if (termSet.size === 0 && !teacherId) return [];

  const termRegexes = Array.from(termSet).map((t) => new RegExp(`^${escapeRegex(t)}$`, 'i'));

  const [matchingCourses, matchingAllocations] = await Promise.all([
    termRegexes.length > 0
      ? Course.find({
          collegeId,
          $or: [{ name: { $in: termRegexes } }, { department: { $in: termRegexes } }]
        })
          .select('name department')
          .lean()
      : Promise.resolve([]),
    SubjectAllocation.find({
      collegeId,
      ...(teacherId && termRegexes.length > 0
        ? { $or: [{ teacher: teacherId }, { department: { $in: termRegexes } }, { courseName: { $in: termRegexes } }] }
        : teacherId
        ? { teacher: teacherId }
        : { $or: [{ department: { $in: termRegexes } }, { courseName: { $in: termRegexes } }] })
    })
      .select('courseName department')
      .lean()
  ]);

  for (const c of matchingCourses) {
    if (c.name) termSet.add(c.name.trim());
    if (c.department) termSet.add(c.department.trim());
  }
  for (const a of matchingAllocations) {
    if (a.courseName) termSet.add(a.courseName.trim());
    if (a.department) termSet.add(a.department.trim());
  }

  return Array.from(termSet);
};

/**
 * Build Mongo query matching student complaints belonging to an HOD's managed departments/courses/branches.
 */
const buildHodStudentComplaintQuery = async (collegeId, teacher) => {
  const rawDepts = parseCsvValues(teacher?.department);
  const terms = await resolveAcademicDeptTerms(collegeId, rawDepts, teacher?._id);

  if (terms.length === 0) {
    return { _id: null };
  }

  const termRegexes = terms.map((t) => new RegExp(`^${escapeRegex(t)}$`, 'i'));

  // Include student IDs belonging to these courses/branches so legacy complaints without stored course/branch also match
  const matchingStudents = await Student.find({
    collegeId,
    $or: [{ course: { $in: termRegexes } }, { branch: { $in: termRegexes } }]
  })
    .select('_id')
    .lean();

  const studentIds = matchingStudents.map((s) => s._id);

  const orClauses = [
    { department: { $in: termRegexes } },
    { targetDepartment: { $in: termRegexes } },
    { course: { $in: termRegexes } },
    { branch: { $in: termRegexes } }
  ];

  if (studentIds.length > 0) {
    orClauses.push({ submittedById: { $in: studentIds } });
  }

  return {
    collegeId,
    submittedByRole: { $ne: 'Teacher' },
    $or: orClauses
  };
};

/**
 * Build a Complaint scope filter for a logged-in Employee based on their role and department.
 * Returns { scoped: false, filter: null } for College Admin / general administration roles.
 */
const buildEmployeeComplaintScope = async (collegeId, employee) => {
  if (!employee) return { scoped: false, filter: null };

  const roleLower = String(employee.role || '').trim().toLowerCase();
  const deptTokens = parseCsvValues(employee.department);

  if (UNSCOPED_ROLE_KEYWORDS.some((kw) => roleLower.includes(kw))) {
    return { scoped: false, filter: null };
  }

  if (
    deptTokens.length === 0 ||
    deptTokens.some((d) => UNSCOPED_DEPT_KEYWORDS.includes(d.toLowerCase()))
  ) {
    // Check if role itself indicates a specific service department (e.g. Librarian, Hostel Warden, Mess Manager)
    const roleCategories = new Set();
    for (const [kw, cats] of Object.entries(SERVICE_DEPT_TO_CATEGORY)) {
      if (roleLower.includes(kw)) {
        cats.forEach((c) => roleCategories.add(c));
      }
    }
    if (roleCategories.size === 0) {
      return { scoped: false, filter: null };
    }
    return {
      scoped: true,
      filter: { category: { $in: Array.from(roleCategories) } }
    };
  }

  const categorySet = new Set();
  const academicTokens = [];

  for (const token of [...deptTokens, roleLower]) {
    const clean = String(token || '').trim().toLowerCase();
    for (const [kw, cats] of Object.entries(SERVICE_DEPT_TO_CATEGORY)) {
      if (clean === kw || clean.includes(kw)) {
        cats.forEach((c) => categorySet.add(c));
      }
    }
  }

  for (const d of deptTokens) {
    if (!SERVICE_DEPT_TO_CATEGORY[d.toLowerCase()]) {
      academicTokens.push(d);
    }
  }

  const resolvedTerms =
    academicTokens.length > 0
      ? await resolveAcademicDeptTerms(collegeId, academicTokens, null)
      : [];

  const allDeptRegexes = Array.from(new Set([...deptTokens, ...resolvedTerms])).map(
    (t) => new RegExp(`^${escapeRegex(t)}$`, 'i')
  );

  const scopeOr = [];
  if (categorySet.size > 0) {
    scopeOr.push({ category: { $in: Array.from(categorySet) } });
  }
  if (allDeptRegexes.length > 0) {
    scopeOr.push({ department: { $in: allDeptRegexes } });
    scopeOr.push({ targetDepartment: { $in: allDeptRegexes } });
    scopeOr.push({ course: { $in: allDeptRegexes } });
    scopeOr.push({ branch: { $in: allDeptRegexes } });

    const studentIds = await Student.find({
      collegeId,
      $or: [{ course: { $in: allDeptRegexes } }, { branch: { $in: allDeptRegexes } }]
    }).distinct('_id');
    if (studentIds.length > 0) {
      scopeOr.push({ submittedById: { $in: studentIds } });
    }
  }

  if (scopeOr.length === 0) {
    return { scoped: false, filter: null };
  }

  return {
    scoped: true,
    filter: { $or: scopeOr }
  };
};

/**
 * Fill student academic metadata on legacy complaints that did not store course/branch/department.
 */
const enrichComplaintStudentMeta = async (complaints = []) => {
  if (!Array.isArray(complaints) || complaints.length === 0) return complaints;

  const missingStudentIds = [];
  for (const c of complaints) {
    if (c.submittedById && (!c.course || !c.branch)) {
      missingStudentIds.push(c.submittedById);
    }
  }

  if (missingStudentIds.length === 0) return complaints;

  const students = await Student.find({ _id: { $in: missingStudentIds } })
    .select('studentId rollNo course branch year semester')
    .lean();
  const studentMap = new Map(students.map((s) => [String(s._id), s]));

  return complaints.map((c) => {
    const obj = typeof c.toObject === 'function' ? c.toObject() : { ...c };
    const st = obj.submittedById ? studentMap.get(String(obj.submittedById)) : null;
    if (st) {
      obj.course = obj.course || st.course || '';
      obj.branch = obj.branch || st.branch || '';
      obj.year = obj.year || st.year || '';
      obj.semester = obj.semester || st.semester || '';
      obj.studentCode = obj.studentCode || st.studentId || st.rollNo || '';
      if (!obj.department) {
        obj.department = obj.category === 'Academics' ? (st.course || st.branch || 'Academics') : resolveTargetDepartment(obj.category, '', st);
      }
      if (!obj.targetDepartment) {
        obj.targetDepartment = resolveTargetDepartment(obj.category, obj.department, st);
      }
    }
    return obj;
  });
};

/**
 * Send live notifications to College Admin, related HODs, and related Department Employees.
 */
const notifyComplaintStakeholders = async ({ req, complaint, student = null }) => {
  try {
    const collegeId = req.college._id;
    const io = req.app?.get('io');
    const deptLabel = complaint.targetDepartment || complaint.department || complaint.category;
    const studentMeta = [complaint.course, complaint.branch].filter(Boolean).join(' • ');
    const title = `New ${complaint.category} Complaint (${complaint.complaintId})`;
    const body = `${complaint.submittedBy}${studentMeta ? ` (${studentMeta})` : ''}: ${String(complaint.subject || complaint.description || '').slice(0, 80)}`;

    const adminLink =
      complaint.category === 'Food'
        ? '/mess/complaints'
        : complaint.category === 'Hostel'
        ? '/hostel-warden/complaints'
        : complaint.category === 'Library'
        ? '/library/complaints'
        : '/complaints';

    const notifDocs = [
      {
        userId: collegeId,
        title,
        message: body,
        type: 'complaint',
        link: adminLink,
        collegeId
      }
    ];
    const socketTargets = new Set([`college_${collegeId}`]);

    // 1. Find related HODs (Teachers with designation containing HOD)
    const deptMatchTokens = Array.from(
      new Set([
        complaint.course,
        complaint.branch,
        complaint.department,
        complaint.targetDepartment,
        student?.course,
        student?.branch
      ].filter(Boolean))
    );
    const expandedTerms = await resolveAcademicDeptTerms(collegeId, deptMatchTokens, null);
    const termSetLower = new Set(expandedTerms.map((t) => t.toLowerCase()));

    const allHods = await Teacher.find({
      collegeId,
      status: { $ne: 'Inactive' },
      designation: { $regex: /hod/i }
    })
      .select('_id department designation')
      .lean();

    for (const hod of allHods) {
      const hodDepts = parseCsvValues(hod.department);
      const matches =
        hodDepts.length === 0 ||
        hodDepts.some((d) => termSetLower.has(d.toLowerCase()));
      if (matches) {
        notifDocs.push({
          userId: hod._id,
          title: `Student Complaint [${deptLabel}] (${complaint.complaintId})`,
          message: body,
          type: 'complaint',
          link: '/teacher-portal/complaints?tab=student-complaints',
          collegeId
        });
        socketTargets.add(`user_${hod._id}`);
      }
    }

    // 2. Find related Department Employees (Warden, Mess Manager, Librarian, IT, Maintenance, Transport, etc.)
    const employees = await Employee.find({
      collegeId,
      status: 'Active'
    })
      .select('_id role department')
      .lean();

    const catLower = String(complaint.category || '').toLowerCase();
    const targetLower = String(complaint.targetDepartment || '').toLowerCase();

    for (const emp of employees) {
      const empRoleLower = String(emp.role || '').toLowerCase();
      const empDepts = parseCsvValues(emp.department).map((d) => d.toLowerCase());
      const matchesService = Object.entries(SERVICE_DEPT_TO_CATEGORY).some(([kw, cats]) => {
        const matchesKw = empRoleLower.includes(kw) || empDepts.some((d) => d.includes(kw));
        return matchesKw && cats.some((c) => c.toLowerCase() === catLower);
      });
      const matchesDeptToken = empDepts.some(
        (d) => termSetLower.has(d) || d === targetLower || d === catLower
      );

      if (matchesService || matchesDeptToken) {
        const empLink = empRoleLower.includes('warden')
          ? '/hostel-warden/complaints'
          : empRoleLower.includes('mess')
          ? '/mess/complaints'
          : empRoleLower.includes('librarian')
          ? '/library/complaints'
          : '/complaints';
        notifDocs.push({
          userId: emp._id,
          title,
          message: body,
          type: 'complaint',
          link: empLink,
          collegeId
        });
        socketTargets.add(`user_${emp._id}`);
      }
    }

    const created = await LiveNotification.insertMany(notifDocs);
    if (io) {
      for (const notif of created) {
        const uid = String(notif.userId);
        if (uid === String(collegeId)) {
          io.to(`college_${collegeId}`).emit('live_notification', notif);
        } else {
          io.to(`user_${uid}`).emit('live_notification', notif);
        }
      }
    }
  } catch (err) {
    console.warn('Could not notify complaint stakeholders:', err.message);
  }
};

/**
 * Notify student and college admin when a complaint is updated/replied to.
 */
const notifyComplaintUpdate = async ({ req, complaint, actorName = '', actorRole = '' }) => {
  try {
    const collegeId = req.college._id;
    const io = req.app?.get('io');
    const actorLabel = actorRole ? `${actorName || actorRole} (${actorRole})` : actorName || 'Administration';
    const message = complaint.adminReply
      ? `${actorLabel} updated to ${complaint.status}: ${complaint.adminReply}`
      : `Your ${complaint.category} complaint status is now ${complaint.status} (updated by ${actorLabel}).`;

    const docs = [];
    if (complaint.submittedById) {
      docs.push({
        userId: complaint.submittedById,
        title: `Complaint ${complaint.complaintId} ${complaint.status}`,
        message,
        type: 'complaint',
        link: complaint.submittedByRole === 'Teacher' ? '/teacher-portal/complaints' : '/student/complaints',
        collegeId
      });
    }

    // If updated by HOD/Staff rather than college_admin directly, also notify college admin dashboard
    if (req.userRole !== 'college_admin') {
      docs.push({
        userId: collegeId,
        title: `Complaint ${complaint.complaintId} marked ${complaint.status}`,
        message: `${actorLabel} updated ${complaint.category} ticket (${complaint.submittedBy}).`,
        type: 'complaint',
        link: '/complaints',
        collegeId
      });
    }

    if (docs.length > 0) {
      const created = await LiveNotification.insertMany(docs);
      if (io) {
        for (const notif of created) {
          const uid = String(notif.userId);
          if (uid === String(collegeId)) {
            io.to(`college_${collegeId}`).emit('live_notification', notif);
          } else {
            io.to(`student_${uid}`).to(`user_${uid}`).emit('live_notification', notif);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Could not notify complaint update:', err.message);
  }
};

module.exports = {
  escapeRegex,
  parseCsvValues,
  isTeacherHod,
  CATEGORY_TO_DEPT,
  resolveTargetDepartment,
  resolveAcademicDeptTerms,
  buildHodStudentComplaintQuery,
  buildEmployeeComplaintScope,
  enrichComplaintStudentMeta,
  notifyComplaintStakeholders,
  notifyComplaintUpdate
};
