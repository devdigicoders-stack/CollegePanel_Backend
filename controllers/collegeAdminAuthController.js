const College = require('../models/College');
const Employee = require('../models/Employee');
const Student = require('../models/Student');
const Teacher = require('../models/Teacher');
const Department = require('../models/Department');
const Course = require('../models/Course');
const Semester = require('../models/Semester');
const Subject = require('../models/Subject');
const Designation = require('../models/Designation');
const HostelRoom = require('../models/HostelRoom');
const LibraryBook = require('../models/LibraryBook');
const Role = require('../models/Role');
const jwt = require('jsonwebtoken');

/** Serialize non-sensitive college fields for the admin panel profile API. */
const buildSafeCollegeDetails = (college) => {
  if (!college) return null;
  return {
    _id: college._id,
    collegeName: college.collegeName || '',
    collegeCode: college.collegeCode || '',
    collegeType: college.collegeType || '',
    aicteCode: college.aicteCode || '',
    affiliationNumber: college.affiliationNumber || '',
    establishedYear: college.establishedYear || '',
    contactNumber: college.contactNumber || '',
    website: college.website || '',
    officialEmail: college.officialEmail || '',
    collegeLogo: college.collegeLogo || '',
    address: college.address || '',
    city: college.city || '',
    district: college.district || '',
    state: college.state || '',
    pinCode: college.pinCode || '',
    location: college.location || { lat: null, lng: null },
    principalName: college.principalName || '',
    principalEmail: college.principalEmail || '',
    principalQualification: college.principalQualification || '',
    adminName: college.adminName || '',
    adminEmail: college.adminEmail || '',
    adminMobile: college.adminMobile || '',
    username: college.username || '',
    isActive: college.isActive ?? true,
    isPremiumUnlocked: college.isPremiumUnlocked || false,
    unlockedModules: college.unlockedModules || [],
    createdAt: college.createdAt || null,
    updatedAt: college.updatedAt || null
  };
};

/** Fetch live campus counts and academic structures scoped to a college. */
const getCollegeOverviewForProfile = async (collegeId) => {
  const [
    totalStudents,
    totalTeachers,
    totalEmployees,
    totalHostelRooms,
    totalLibraryBooks,
    departments,
    courses,
    semesters,
    subjects,
    designations
  ] = await Promise.all([
    Student.countDocuments({ collegeId }),
    Teacher.countDocuments({ collegeId }),
    Employee.countDocuments({ collegeId }),
    HostelRoom.countDocuments({ collegeId }),
    LibraryBook.countDocuments({ collegeId }),
    Department.find({ collegeId }).select('name totalFaculty masterId').sort({ name: 1 }).lean(),
    Course.find({ collegeId }).select('name code department duration totalSemesters status masterId').sort({ name: 1 }).lean(),
    Semester.find({ collegeId }).select('semesterNumber startDate status masterId').sort({ semesterNumber: 1 }).lean(),
    Subject.find({ collegeId }).select('name code department courseName semester credits status masterId').sort({ semester: 1, name: 1 }).lean(),
    Designation.find({ collegeId }).select('name level status masterId').sort({ level: 1, name: 1 }).lean()
  ]);

  return {
    collegeStats: {
      totalStudents,
      totalTeachers,
      totalEmployees,
      totalHostelRooms,
      totalLibraryBooks,
      totalCourses: departments.length,
      totalBranches: courses.length,
      totalSemesters: semesters.length,
      totalSubjects: subjects.length,
      totalDesignations: designations.length
    },
    collegeAcademics: {
      departments,
      courses,
      semesters,
      subjects,
      designations
    }
  };
};

// Generate JWT containing user ID, role, and collegeId
const generateToken = (id, role, collegeId) => {
  return jwt.sign({ id, role, collegeId }, process.env.JWT_SECRET || 'secret123', {
    expiresIn: '30d',
  });
};

// @desc    Auth admin/employee/student & get token
// @route   POST /api/college-admin/login
// @access  Public
exports.loginCollegeAdmin = async (req, res) => {
  try {
    const { username, password } = req.body;

    const loginKey = String(username || '').trim();
    const loginKeyLower = loginKey.toLowerCase();

    // 1. Try to login as College Admin
    const collegeCandidates = await College.find({
      $or: [{ username: loginKey }, { adminEmail: loginKey }, { adminEmail: loginKeyLower }]
    });

    for (const college of collegeCandidates) {
      if (college.isActive && (await college.matchPassword(password))) {
        return res.json({
          _id: college._id,
          name: college.adminName,
          collegeName: college.collegeName,
          collegeLogo: college.collegeLogo || '',
          adminEmail: college.adminEmail,
          username: college.username,
          role: 'college_admin',
          collegeId: college._id,
          department: 'Administration',
          isPremiumUnlocked: college.isPremiumUnlocked || false,
          unlockedModules: college.unlockedModules || [],
          token: generateToken(college._id, 'college_admin', college._id),
        });
      }
    }

    // 2. Try to login as Employee (Principal, Warden, HOD, Teacher, Accountant, etc.)
    const employeeCandidates = await Employee.find({
      $or: [{ username: loginKey }, { email: loginKey }, { email: loginKeyLower }]
    });

    for (const employee of employeeCandidates) {
      if (employee.status === 'Active' && employee.password === password) {
        const collegeDetail = await College.findById(employee.collegeId);
        if (collegeDetail && collegeDetail.isActive === false) continue;

        // Fetch role permissions (with Hostel Warden <-> Hostel fallback)
        const Role = require('../models/Role');
        let permissions = [];
        if (employee.role) {
          const candidateNames = [employee.role];
          if (employee.role.toLowerCase() === 'hostel warden') candidateNames.push('Hostel');
          else if (employee.role.toLowerCase() === 'hostel') candidateNames.push('Hostel Warden');
          const roleDoc = await Role.findOne({ name: { $in: candidateNames }, collegeId: employee.collegeId });
          if (roleDoc && roleDoc.permissions) {
            permissions = roleDoc.permissions;
          }
        }

        return res.json({
          _id: employee._id,
          name: employee.name,
          collegeName: collegeDetail ? collegeDetail.collegeName : 'DigiCampusPro',
          collegeLogo: collegeDetail ? (collegeDetail.collegeLogo || '') : '',
          profilePhoto: employee.profilePhoto || '',
          email: employee.email,
          username: employee.username,
          role: employee.role, // e.g. 'Principal', 'Hostel Warden', etc.
          department: employee.department,
          collegeId: employee.collegeId,
          permissions: permissions, // Attach permissions
          isPremiumUnlocked: collegeDetail ? (collegeDetail.isPremiumUnlocked || false) : false,
          unlockedModules: collegeDetail ? (collegeDetail.unlockedModules || []) : [],
          token: generateToken(employee._id, employee.role, employee.collegeId),
        });
      }
    }

    // 3. Try to login as Teacher
    const Teacher = require('../models/Teacher');
    const teacherCandidates = await Teacher.find({
      $or: [{ username: loginKey }, { email: loginKey }, { email: loginKeyLower }]
    });

    for (const teacher of teacherCandidates) {
      if (teacher.status === 'Active' && teacher.password === password) {
        const collegeDetail = await College.findById(teacher.collegeId);
        if (collegeDetail && collegeDetail.isActive === false) continue;

        // Fetch role permissions for Teacher
        const Role = require('../models/Role');
        let permissions = [];
        const roleDoc = await Role.findOne({ name: { $in: ['Teacher', 'Teacher Role'] }, collegeId: teacher.collegeId });
        if (roleDoc && roleDoc.permissions) {
          permissions = roleDoc.permissions;
        }

        return res.json({
          _id: teacher._id,
          name: teacher.name,
          collegeName: collegeDetail ? collegeDetail.collegeName : 'DigiCampusPro',
          collegeLogo: collegeDetail ? (collegeDetail.collegeLogo || '') : '',
          profilePhoto: teacher.profileImage || '',
          email: teacher.email,
          username: teacher.username,
          role: 'Teacher',
          designation: teacher.designation,
          department: teacher.department,
          collegeId: teacher.collegeId,
          permissions: permissions,
          isPremiumUnlocked: collegeDetail ? (collegeDetail.isPremiumUnlocked || false) : false,
          unlockedModules: collegeDetail ? (collegeDetail.unlockedModules || []) : [],
          token: generateToken(teacher._id, 'Teacher', teacher.collegeId),
        });
      }
    }

    // 4. Try to login as Student
    const studentCandidates = await Student.find({
      $or: [{ username: loginKey }, { email: loginKey }, { email: loginKeyLower }, { studentId: loginKey }]
    });

    for (const student of studentCandidates) {
      if (student.status === 'Active' && student.password === password) {
        const collegeDetail = await College.findById(student.collegeId);
        if (collegeDetail && collegeDetail.isActive === false) continue;
        const photoDoc = student.documents?.find(d => d.name === 'Photograph' || d.name === 'Student Photo')?.url || '';
        return res.json({
          _id: student._id,
          name: student.studentName,
          collegeName: collegeDetail ? collegeDetail.collegeName : 'DigiCampusPro',
          collegeLogo: collegeDetail ? (collegeDetail.collegeLogo || '') : '',
          profilePhoto: student.profilePhoto || student.studentPhoto || photoDoc || '',
          email: student.email,
          username: student.username,
          role: 'Student',
          department: student.branch,
          collegeId: student.collegeId,
          isPremiumUnlocked: collegeDetail ? (collegeDetail.isPremiumUnlocked || false) : false,
          unlockedModules: collegeDetail ? (collegeDetail.unlockedModules || []) : [],
          token: generateToken(student._id, 'Student', student.collegeId),
        });
      }
    }

    // 5. Try to login as Applicant (Public Admission)
    const Admission = require('../models/Admission');
    const applicant = await Admission.findOne({ appNo: loginKey });
    if (applicant) {
      // For applicant, password is DOB in YYYY-MM-DD format
      const dobStr = applicant.dob ? new Date(applicant.dob).toISOString().split('T')[0] : null;
      if (password === dobStr || password === applicant.mobile) { // Support mobile as fallback if needed
        
        if (applicant.status === 'Rejected') {
          return res.status(403).json({ message: 'Your application has been rejected. Please contact the administration.' });
        }
        
        if (applicant.status !== 'Approved') {
          return res.status(403).json({ message: 'Your application is currently pending. You can login only after it is approved by the admin.' });
        }

        // FIX: If applicant is already registered as a student, log them in as a full Student (and block if inactive)!
        if (applicant.studentId) {
          const registeredStudent = await Student.findOne({ studentId: applicant.studentId, collegeId: applicant.collegeId });
          if (registeredStudent) {
            if (registeredStudent.status !== 'Active') {
              return res.status(403).json({ message: 'Your student account is currently inactive. Please contact the administration.' });
            }
            const collegeDetail = await College.findById(registeredStudent.collegeId);
            const photoDoc = registeredStudent.documents?.find(d => d.name === 'Photograph' || d.name === 'Student Photo')?.url || '';
            return res.json({
              _id: registeredStudent._id,
              name: registeredStudent.studentName,
              collegeName: collegeDetail ? collegeDetail.collegeName : 'DigiCampusPro',
              collegeLogo: collegeDetail ? (collegeDetail.collegeLogo || '') : '',
              profilePhoto: registeredStudent.profilePhoto || registeredStudent.studentPhoto || photoDoc || '',
              email: registeredStudent.email,
              username: registeredStudent.username || registeredStudent.studentId,
              role: 'Student',
              department: registeredStudent.branch,
              collegeId: registeredStudent.collegeId,
              isPremiumUnlocked: collegeDetail ? (collegeDetail.isPremiumUnlocked || false) : false,
              unlockedModules: collegeDetail ? (collegeDetail.unlockedModules || []) : [],
              token: generateToken(registeredStudent._id, 'Student', registeredStudent.collegeId),
            });
          }
        }

        const collegeDetail = await College.findById(applicant.collegeId);
        const appPhoto = applicant.documents?.find(d => d.name === 'Photograph' || d.name === 'Student Photo')?.url || '';
        return res.json({
          _id: applicant._id,
          name: applicant.name,
          collegeName: collegeDetail ? collegeDetail.collegeName : 'DigiCampusPro',
          collegeLogo: collegeDetail ? (collegeDetail.collegeLogo || '') : '',
          profilePhoto: appPhoto || '',
          email: applicant.email,
          username: applicant.appNo,
          role: 'Student', // Pretend to be a student for the portal
          department: applicant.branch,
          collegeId: applicant.collegeId,
          isPremiumUnlocked: collegeDetail ? (collegeDetail.isPremiumUnlocked || false) : false,
          unlockedModules: collegeDetail ? (collegeDetail.unlockedModules || []) : [],
          token: generateToken(applicant._id, 'Student', applicant.collegeId),
        });
      }
    }

    // If none matches
    res.status(401).json({ message: 'Invalid username or password' });
  } catch (error) {
    res.status(500).json({ message: 'Server error', error: error.message });
  }
};

// @desc    Update admin/employee profile (Password, Personal Info & College Details)
// @route   PUT /api/college-admin/profile
// @access  Private (collegeProtect)
exports.updateProfile = async (req, res) => {
  try {
    const {
      name,
      email,
      mobile,
      currentPassword,
      newPassword,
      collegeName,
      collegeCode,
      collegeType,
      aicteCode,
      affiliationNumber,
      establishedYear,
      contactNumber,
      website,
      officialEmail,
      address,
      city,
      district,
      state,
      pinCode,
      principalName,
      principalEmail,
      principalQualification,
      lat,
      lng
    } = req.body || {};
    
    // 1. Check if it's an employee
    if (req.employee) {
      const empDoc = await Employee.findById(req.employee._id);
      if (!empDoc) {
        return res.status(404).json({ message: 'Employee account not found' });
      }
      if (name) empDoc.name = name;
      if (email) empDoc.email = email.trim().toLowerCase();
      if (mobile !== undefined) empDoc.mobile = mobile;
      if (req.file) {
        empDoc.profilePhoto = `/uploads/${req.file.filename}`;
      }
      
      if (currentPassword && newPassword) {
        if (empDoc.password !== currentPassword) {
          return res.status(400).json({ message: 'Incorrect current password' });
        }
        empDoc.password = newPassword;
      }
      
      await empDoc.save();
      return res.json({
        message: 'Profile updated successfully',
        user: {
          name: empDoc.name,
          email: empDoc.email,
          mobile: empDoc.mobile || '',
          profilePhoto: empDoc.profilePhoto || ''
        }
      });
    }

    // 2. Check if it's a teacher
    if (req.teacher) {
      const teacherDoc = await Teacher.findById(req.teacher._id);
      if (!teacherDoc) {
        return res.status(404).json({ message: 'Teacher account not found' });
      }
      if (name) teacherDoc.name = name;
      if (email) teacherDoc.email = email.trim().toLowerCase();
      if (mobile !== undefined) teacherDoc.mobile = mobile;
      if (req.file) {
        teacherDoc.profileImage = `/uploads/${req.file.filename}`;
      }

      if (currentPassword && newPassword) {
        if (teacherDoc.password !== currentPassword) {
          return res.status(400).json({ message: 'Incorrect current password' });
        }
        teacherDoc.password = newPassword;
      }

      await teacherDoc.save();
      return res.json({
        message: 'Profile updated successfully',
        user: {
          name: teacherDoc.name,
          email: teacherDoc.email,
          mobile: teacherDoc.mobile || '',
          profilePhoto: teacherDoc.profileImage || ''
        }
      });
    }
    
    // 3. Check if it's the direct college admin
    if (req.college && req.userRole === 'college_admin') {
      const collegeDoc = await College.findById(req.college._id);
      if (!collegeDoc) {
        return res.status(404).json({ message: 'College account not found' });
      }

      if (collegeCode && collegeCode.trim() !== '' && collegeCode.trim() !== collegeDoc.collegeCode) {
        const codeExists = await College.findOne({ collegeCode: collegeCode.trim(), _id: { $ne: collegeDoc._id } }).select('_id').lean();
        if (codeExists) {
          return res.status(400).json({ message: 'College code already exists' });
        }
        collegeDoc.collegeCode = collegeCode.trim();
      }

      if (email && email.trim() !== '' && email.trim() !== collegeDoc.adminEmail) {
        const emailExists = await College.findOne({ adminEmail: email.trim(), _id: { $ne: collegeDoc._id } }).select('_id').lean();
        if (emailExists) {
          return res.status(400).json({ message: 'Admin email already in use' });
        }
        collegeDoc.adminEmail = email.trim();
      }

      if (name && name.trim() !== '') collegeDoc.adminName = name.trim();
      if (mobile !== undefined) collegeDoc.adminMobile = mobile;

      if (collegeName && collegeName.trim() !== '') collegeDoc.collegeName = collegeName.trim();
      if (collegeType && ['Government', 'Private', 'Aided', 'PPP'].includes(collegeType)) {
        collegeDoc.collegeType = collegeType;
      }
      if (aicteCode !== undefined) collegeDoc.aicteCode = aicteCode;
      if (affiliationNumber !== undefined) collegeDoc.affiliationNumber = affiliationNumber;
      if (establishedYear !== undefined) collegeDoc.establishedYear = establishedYear;
      if (contactNumber !== undefined) collegeDoc.contactNumber = contactNumber;
      if (website !== undefined) collegeDoc.website = website;
      if (officialEmail !== undefined) collegeDoc.officialEmail = officialEmail;
      if (address !== undefined) collegeDoc.address = address;
      if (city !== undefined) collegeDoc.city = city;
      if (district !== undefined) collegeDoc.district = district;
      if (state !== undefined) collegeDoc.state = state;
      if (pinCode !== undefined) collegeDoc.pinCode = pinCode;
      if (principalName !== undefined) collegeDoc.principalName = principalName;
      if (principalEmail !== undefined) collegeDoc.principalEmail = principalEmail;
      if (principalQualification !== undefined) collegeDoc.principalQualification = principalQualification;

      if (lat !== undefined || lng !== undefined) {
        const parsedLat = lat === '' || lat === null ? null : Number(lat);
        const parsedLng = lng === '' || lng === null ? null : Number(lng);
        collegeDoc.location = {
          lat: parsedLat !== null && !Number.isNaN(parsedLat) ? parsedLat : null,
          lng: parsedLng !== null && !Number.isNaN(parsedLng) ? parsedLng : null
        };
      }

      if (req.file) {
        collegeDoc.collegeLogo = `/uploads/${req.file.filename}`;
      }
      
      if (currentPassword && newPassword) {
        if (!(await collegeDoc.matchPassword(currentPassword))) {
          return res.status(400).json({ message: 'Incorrect current password' });
        }
        collegeDoc.password = newPassword;
        collegeDoc.rawPassword = newPassword;
      }
      
      await collegeDoc.save();
      return res.json({
        message: 'Profile updated successfully',
        user: {
          name: collegeDoc.adminName,
          email: collegeDoc.adminEmail,
          mobile: collegeDoc.adminMobile || '',
          collegeName: collegeDoc.collegeName
        },
        collegeDetails: buildSafeCollegeDetails(collegeDoc)
      });
    }

    return res.status(400).json({ message: 'Invalid user context' });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(400).json({ message: 'Duplicate value for a unique field (code/email)' });
    }
    res.status(500).json({ message: 'Error updating profile', error: error.message });
  }
};

// @desc    Get current user profile & permissions
// @route   GET /api/college-admin/me
// @access  Private (collegeProtect)
exports.getMe = async (req, res) => {
  try {
    let userDetail = {};
    let permissions = [];
    const collegeName = req.college ? req.college.collegeName : 'DigiCampusPro';

    if (req.college && req.userRole === 'college_admin') {
      userDetail = {
        _id: req.college._id,
        name: req.college.adminName,
        email: req.college.adminEmail,
        mobile: req.college.adminMobile || '',
        username: req.college.username,
        role: 'college_admin',
        department: 'Administration',
        joinedAt: req.college.createdAt || null,
        collegeName
      };
    } else if (req.employee) {
      userDetail = {
        _id: req.employee._id,
        name: req.employee.name,
        email: req.employee.email,
        mobile: req.employee.mobile || '',
        empId: req.employee.empId || '',
        profilePhoto: req.employee.profilePhoto || '',
        gender: req.employee.gender || '',
        address: req.employee.address || '',
        dateOfJoining: req.employee.dateOfJoining || null,
        username: req.employee.username,
        role: req.employee.role,
        department: req.employee.department,
        collegeName
      };
      if (req.employee.role) {
        const candidateNames = [req.employee.role];
        if (req.employee.role.toLowerCase() === 'hostel warden') candidateNames.push('Hostel');
        else if (req.employee.role.toLowerCase() === 'hostel') candidateNames.push('Hostel Warden');
        const roleDoc = await Role.findOne({ name: { $in: candidateNames }, collegeId: req.employee.collegeId }).select('permissions').lean();
        if (roleDoc && roleDoc.permissions) {
          permissions = roleDoc.permissions;
        }
      }
    } else if (req.teacher) {
      userDetail = {
        _id: req.teacher._id,
        name: req.teacher.name,
        email: req.teacher.email,
        mobile: req.teacher.mobile || '',
        empId: req.teacher.empId || '',
        profilePhoto: req.teacher.profileImage || '',
        designation: req.teacher.designation,
        qualification: req.teacher.qualification || '',
        experience: req.teacher.experience || '',
        dateOfJoining: req.teacher.dateOfJoining || null,
        username: req.teacher.username,
        role: 'Teacher Role',
        department: req.teacher.department,
        collegeName
      };
      const roleDoc = await Role.findOne({ name: { $in: ['Teacher Role', 'Teacher'] }, collegeId: req.teacher.collegeId }).select('permissions').lean();
      if (roleDoc && roleDoc.permissions) {
        permissions = roleDoc.permissions;
      }
    } else if (req.student) {
      const photoDoc = req.student.documents?.find(d => d.name === 'Photograph' || d.name === 'Student Photo')?.url || '';
      userDetail = {
        _id: req.student._id,
        name: req.student.studentName || req.student.name,
        email: req.student.email,
        mobile: req.student.mobile || req.student.phone || '',
        studentId: req.student.studentId || req.student.appNo || '',
        profilePhoto: req.student.profilePhoto || req.student.studentPhoto || photoDoc || '',
        username: req.student.username || req.student.appNo || '',
        role: 'Student',
        department: req.student.branch,
        collegeName
      };
    }

    const isLite = req.query.lite === '1' || req.query.lite === 'true';
    const collegeDetails = buildSafeCollegeDetails(req.college);
    const overview = req.college && !isLite
      ? await getCollegeOverviewForProfile(req.college._id)
      : { collegeStats: null, collegeAcademics: null };

    res.status(200).json({
      ...userDetail,
      collegeLogo: req.college ? (req.college.collegeLogo || '') : '',
      permissions,
      isPremiumUnlocked: req.college ? (req.college.isPremiumUnlocked || false) : false,
      unlockedModules: req.college ? (req.college.unlockedModules || []) : [],
      collegeDetails,
      collegeStats: overview.collegeStats,
      collegeAcademics: overview.collegeAcademics
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching profile info', error: error.message });
  }
};
