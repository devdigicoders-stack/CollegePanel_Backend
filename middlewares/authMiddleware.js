const jwt = require('jsonwebtoken');
const SuperAdmin = require('../models/SuperAdmin');
const College = require('../models/College');
const Employee = require('../models/Employee');
const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const Admission = require('../models/Admission');

const COLLEGE_SAFE_SELECT = '-password -rawPassword -teacherApplications -upgradeRequests -fcmTokens';

const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      token = req.headers.authorization.split(' ')[1];

      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret123');

      const superAdmin = await SuperAdmin.findById(decoded.id).select('-password').lean();
      if (superAdmin) {
        req.superAdmin = superAdmin;
        return next();
      }
      return res.status(401).json({ message: 'Not authorized as superadmin' });
    } catch (error) {
      console.error(error);
      return res.status(401).json({ message: 'Not authorized, token failed' });
    }
  }

  return res.status(401).json({ message: 'Not authorized, no token' });
};

const attachApplicantContext = (req, applicant, college) => {
  req.college = college;
  req.student = {
    _id: applicant._id,
    studentName: applicant.name,
    email: applicant.email,
    mobile: applicant.mobile,
    appNo: applicant.appNo,
    username: applicant.appNo,
    documents: applicant.documents || [],
    branch: applicant.branch,
    course: applicant.course,
    semester: applicant.semester,
    section: applicant.section,
    year: applicant.year,
    collegeId: applicant.collegeId,
    isApplicant: true
  };
  req.userRole = 'Student';
};

const collegeProtect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith('Bearer')
  ) {
    try {
      token = req.headers.authorization.split(' ')[1];

      const decoded = jwt.verify(token, process.env.JWT_SECRET || 'secret123');
      if (!decoded || !decoded.id) {
        return res.status(401).json({ message: 'Invalid token structure' });
      }

      const { id, role, collegeId } = decoded;
      const collegePromise = collegeId
        ? College.findById(collegeId).select(COLLEGE_SAFE_SELECT).lean()
        : Promise.resolve(null);

      // Fast path: route directly to the single user collection hinted by JWT role
      if (role === 'college_admin') {
        const college = await College.findById(id).select(COLLEGE_SAFE_SELECT).lean();
        if (college) {
          req.college = college;
          req.userRole = 'college_admin';
          return next();
        }
      } else if (role === 'Super Admin') {
        const superAdmin = await SuperAdmin.findById(id).select('-password').lean();
        if (superAdmin) {
          req.superAdmin = superAdmin;
          req.userRole = 'Super Admin';
          return next();
        }
      } else if (role === 'Teacher Role' || role === 'Teacher') {
        const [teacher, prefetchedCollege] = await Promise.all([
          Teacher.findById(id).select('-password -fcmTokens').lean(),
          collegePromise
        ]);
        if (teacher) {
          const college = prefetchedCollege || await College.findById(teacher.collegeId).select(COLLEGE_SAFE_SELECT).lean();
          if (college) {
            req.college = college;
            req.teacher = teacher;
            req.userRole = 'Teacher Role';
            return next();
          }
        }
      } else if (role === 'Student') {
        const [student, applicant, prefetchedCollege] = await Promise.all([
          Student.findById(id).select('-password -fcmTokens').lean(),
          Admission.findById(id).select('name email mobile appNo documents branch course semester section year collegeId').lean(),
          collegePromise
        ]);
        if (student) {
          const college = prefetchedCollege || await College.findById(student.collegeId).select(COLLEGE_SAFE_SELECT).lean();
          if (college) {
            req.college = college;
            req.student = student;
            req.userRole = 'Student';
            return next();
          }
        }
        if (applicant) {
          const college = prefetchedCollege || await College.findById(applicant.collegeId).select(COLLEGE_SAFE_SELECT).lean();
          if (college) {
            attachApplicantContext(req, applicant, college);
            return next();
          }
        }
      } else if (role) {
        // Custom staff/employee roles (e.g. Librarian, Hostel Warden, Accountant, etc.)
        const [employee, prefetchedCollege] = await Promise.all([
          Employee.findById(id).select('-password -fcmTokens').lean(),
          collegePromise
        ]);
        if (employee) {
          const college = prefetchedCollege || await College.findById(employee.collegeId).select(COLLEGE_SAFE_SELECT).lean();
          if (college) {
            req.college = college;
            req.employee = employee;
            req.userRole = employee.role;
            return next();
          }
        }
      }

      // Fallback for legacy tokens without role claim: parallel lookup instead of 6 sequential awaits
      const [superAdmin, directCollege, employee, teacher, student, applicant] = await Promise.all([
        SuperAdmin.findById(id).select('-password').lean(),
        College.findById(id).select(COLLEGE_SAFE_SELECT).lean(),
        Employee.findById(id).select('-password -fcmTokens').lean(),
        Teacher.findById(id).select('-password -fcmTokens').lean(),
        Student.findById(id).select('-password -fcmTokens').lean(),
        Admission.findById(id).select('name email mobile appNo documents branch course semester section year collegeId').lean()
      ]);

      if (superAdmin) {
        req.superAdmin = superAdmin;
        req.userRole = 'Super Admin';
        return next();
      }
      if (directCollege) {
        req.college = directCollege;
        req.userRole = 'college_admin';
        return next();
      }
      if (employee) {
        const college = await College.findById(employee.collegeId).select(COLLEGE_SAFE_SELECT).lean();
        if (college) {
          req.college = college;
          req.employee = employee;
          req.userRole = employee.role;
          return next();
        }
      }
      if (teacher) {
        const college = await College.findById(teacher.collegeId).select(COLLEGE_SAFE_SELECT).lean();
        if (college) {
          req.college = college;
          req.teacher = teacher;
          req.userRole = 'Teacher Role';
          return next();
        }
      }
      if (student) {
        const college = await College.findById(student.collegeId).select(COLLEGE_SAFE_SELECT).lean();
        if (college) {
          req.college = college;
          req.student = student;
          req.userRole = 'Student';
          return next();
        }
      }
      if (applicant) {
        const college = await College.findById(applicant.collegeId).select(COLLEGE_SAFE_SELECT).lean();
        if (college) {
          attachApplicantContext(req, applicant, college);
          return next();
        }
      }

      return res.status(401).json({ message: 'User or College context not found' });
    } catch (error) {
      console.error('Auth Error:', error);
      return res.status(401).json({ message: 'Not authorized, token failed', error: error.message });
    }
  }

  return res.status(401).json({ message: 'Not authorized, no token' });
};

module.exports = { protect, collegeProtect };
