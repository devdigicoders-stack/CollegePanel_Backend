const Assignment = require('../models/Assignment');
const AssignmentSubmission = require('../models/AssignmentSubmission');
const Employee = require('../models/Employee');
const Teacher = require('../models/Teacher');
const Student = require('../models/Student');
const Admission = require('../models/Admission');

const collegeFilter = (req) => ({ collegeId: req.college._id });
const escapeRegex = (str = '') => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

exports.getAssignments = async (req, res) => {
  try {
    const { page = 1, limit = 10, status, department, branch, subject, search } = req.query;
    const filter = collegeFilter(req);
    if (status && status !== 'All') filter.status = status;
    
    const branchFilter = (branch && branch !== 'All Branches') ? branch : (department && department !== 'All Departments' ? department : null);
    if (branchFilter) {
      const safeBranch = escapeRegex(branchFilter);
      filter.$or = [
        { course: new RegExp(safeBranch, 'i') },
        { branch: new RegExp(safeBranch, 'i') },
        { department: new RegExp(safeBranch, 'i') }
      ];
    }
    if (subject && subject !== 'All Subjects') filter.subject = subject;
    if (search && search !== '') {
      const safeSearch = escapeRegex(search);
      const searchConditions = [
        { title: { $regex: safeSearch, $options: 'i' } },
        { subject: { $regex: safeSearch, $options: 'i' } },
        { assignmentId: { $regex: safeSearch, $options: 'i' } },
        { teacherName: { $regex: safeSearch, $options: 'i' } },
        { course: { $regex: safeSearch, $options: 'i' } },
        { branch: { $regex: safeSearch, $options: 'i' } }
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchConditions }];
        delete filter.$or;
      } else {
        filter.$or = searchConditions;
      }
    }
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [data, total] = await Promise.all([
      Assignment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select('-__v')
        .lean(),
      Assignment.countDocuments(filter)
    ]);
    res.json({ data, total, page: parseInt(page), limit: parseInt(limit), pages: Math.ceil(total / parseInt(limit)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.createAssignment = async (req, res) => {
  try {
    let { assignmentId, title, description, course, branch, department, subject, semester, section, assignedDate, dueDate, totalMarks, teacherId, teacherName, fileUrl, fileName } = req.body;
    
    // Auto-generate assignmentId if not supplied
    if (!assignmentId || assignmentId.trim() === '') {
      assignmentId = `ASN-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
    }
    
    // Check if duplicate for this college
    const existing = await Assignment.findOne({ assignmentId, collegeId: req.college._id });
    if (existing) {
      assignmentId = `ASN-${new Date().getFullYear()}-${Date.now().toString().slice(-6)}`;
    }

    const branchVal = branch || course || department || '';
    const safeBranch = escapeRegex(branchVal);
    const studentQuery = {
      collegeId: req.college._id,
      status: 'Active',
      $or: [
        { course: new RegExp(safeBranch, 'i') },
        { branch: new RegExp(safeBranch, 'i') }
      ]
    };
    if (semester) {
      const semNum = String(semester).replace(/[^0-9]/g, '');
      if (semNum) {
        studentQuery.$and = [{
          $or: [
            { semester: { $regex: new RegExp(`^(Sem\\s*|Semester\\s*)?${semNum}$`, 'i') } },
            { semester: { $exists: false } },
            { semester: '' }
          ]
        }];
      }
    }
    if (section && section !== 'All' && section !== 'All Sections') {
      studentQuery.$and = studentQuery.$and || [];
      studentQuery.$and.push({
        $or: [
          { section: { $regex: new RegExp(`^${escapeRegex(section)}$`, 'i') } },
          { section: { $exists: false } },
          { section: '' }
        ]
      });
    }
    const totalStudents = await Student.countDocuments(studentQuery);

    const payload = {
      assignmentId,
      title,
      description,
      course: branchVal,
      branch: branchVal,
      department: branchVal,
      subject,
      semester: semester || 'Sem 1',
      section: section || 'A',
      fileUrl: fileUrl || '',
      fileName: fileName || '',
      assignedDate: assignedDate || new Date(),
      dueDate,
      totalMarks: Number(totalMarks) || 25,
      teacherId: teacherId || null,
      teacherName: teacherName || (req.teacher ? req.teacher.name : (req.employee ? req.employee.name : (req.college?.adminName || 'Admin'))),
      status: 'Pending',
      totalStudents,
      submittedCount: 0,
      collegeId: req.college._id
    };
    const assignment = await Assignment.create(payload);

    // 🔔 REAL-TIME LIVE NOTIFICATION + SOUND + FCM PUSH
    try {
      const io = req.app.get('io');
      const connectedUsers = req.app.get('connectedUsers');
      const { notifyStudentsOfClass } = require('../utils/studentNotificationHelper');
      const Subject = require('../models/Subject');
      const subjectDoc = await Subject.findOne({ name: subject, collegeId: req.college._id });
      const targetDept = subjectDoc?.department || department || branchVal;
      const targetSemester = semester || subjectDoc?.semester || 'Sem 1';
      const targetSection = (section && section !== 'All' && section !== 'All Sections') ? section : '';
      const formattedDueDate = dueDate ? new Date(dueDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'Soon';

      await notifyStudentsOfClass({
        collegeId: req.college._id,
        courseName: branchVal,
        department: targetDept,
        semester: targetSemester,
        section: targetSection,
        title: `📝 New Assignment: ${subject || title}`,
        message: `${payload.teacherName} assigned: "${title}". Due date: ${formattedDueDate}.`,
        type: 'Assignment',
        link: '/student/assignments',
        extraData: {
          assignmentId: assignment.assignmentId,
          subject: subject || '',
          teacherName: payload.teacherName,
          dueDate: formattedDueDate
        },
        io,
        connectedUsers
      });
    } catch (notifErr) {
      console.error('Error notifying students of assignment:', notifErr.message);
    }

    res.status(201).json(assignment);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getAssignmentById = async (req, res) => {
  try {
    const assignment = await Assignment.findOne({ _id: req.params.id, ...collegeFilter(req) }).select('-__v');
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' });
    res.json(assignment);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.updateAssignment = async (req, res) => {
  try {
    const updateData = { ...req.body };
    const branchVal = updateData.branch || updateData.course || updateData.department;
    if (branchVal) {
      updateData.branch = branchVal;
      updateData.course = branchVal;
      updateData.department = branchVal;
    }

    const assignment = await Assignment.findOneAndUpdate(
      { _id: req.params.id, ...collegeFilter(req) },
      updateData,
      { returnDocument: 'after', runValidators: true }
    ).select('-__v');
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' });
    res.json({ message: 'Assignment updated successfully', assignment });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.deleteAssignment = async (req, res) => {
  try {
    const assignment = await Assignment.findOneAndDelete({ _id: req.params.id, ...collegeFilter(req) });
    if (!assignment) return res.status(404).json({ message: 'Assignment not found' });
    await AssignmentSubmission.deleteMany({ assignmentId: req.params.id });
    res.json({ message: 'Assignment and submissions deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getAssignmentSubmissions = async (req, res) => {
  try {
    const { assignmentId } = req.params;
    const { page = 1, limit = 100, status, search } = req.query;
    const filter = { assignmentId, ...collegeFilter(req) };
    if (status && status !== 'All') filter.status = status;

    let submissions = await AssignmentSubmission.find(filter)
      .sort({ submissionDate: -1 })
      .lean();
      
    // Batch-fetch Student and Admission records in 2 queries instead of N+1
    const studentIds = Array.from(new Set(submissions.map(s => s.studentId).filter(Boolean).map(String)));
    if (studentIds.length > 0) {
      const students = await Student.find({ _id: { $in: studentIds } }, 'studentName studentId email').lean();
      const studentMap = new Map(students.map(s => [String(s._id), s]));
      const missingIds = studentIds.filter(id => !studentMap.has(id));
      const applicants = missingIds.length > 0
        ? await Admission.find({ _id: { $in: missingIds } }, 'name appNo email').lean()
        : [];
      const applicantMap = new Map(applicants.map(a => [String(a._id), {
        _id: a._id,
        studentName: a.name,
        studentId: a.appNo,
        email: a.email
      }]));

      for (const sub of submissions) {
        if (sub.studentId) {
          const idStr = String(sub.studentId);
          sub.studentId = studentMap.get(idStr) || applicantMap.get(idStr) || null;
        }
      }
    }
      
    // Handle search filter before pagination
    let filteredSubmissions = submissions;
    if (search && search !== '') {
      const searchLower = search.toLowerCase();
      filteredSubmissions = submissions.filter(sub => 
        sub.studentId?.studentName?.toLowerCase().includes(searchLower) ||
        sub.studentId?.studentId?.toLowerCase().includes(searchLower)
      );
    }

    const total = filteredSubmissions.length;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.max(1, parseInt(limit) || 100);
    const skip = (pageNum - 1) * limitNum;
    const paginated = filteredSubmissions.slice(skip, skip + limitNum);

    res.json({ data: paginated, total, page: pageNum, limit: limitNum, pages: Math.max(1, Math.ceil(total / limitNum)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.updateSubmission = async (req, res) => {
  try {
    const submission = await AssignmentSubmission.findOneAndUpdate(
      { _id: req.params.id, ...collegeFilter(req) },
      req.body,
      { returnDocument: 'after' }
    ).select('-__v');
    if (!submission) return res.status(404).json({ message: 'Submission not found' });

    if (submission.assignmentId && req.body.status === 'Graded') {
      const pendingSub = await AssignmentSubmission.countDocuments({
        assignmentId: submission.assignmentId,
        status: { $ne: 'Graded' }
      });
      if (pendingSub === 0) {
        await Assignment.findOneAndUpdate(
          { _id: submission.assignmentId, collegeId: req.college._id },
          { status: 'Graded' }
        );
      }
    }

    res.json({ message: 'Submission updated successfully', submission });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getAssignmentStats = async (req, res) => {
  try {
    const { department, branch, subject } = req.query;
    const filter = collegeFilter(req);
    const branchFilter = (branch && branch !== 'All Branches') ? branch : (department && department !== 'All Departments' ? department : null);
    if (branchFilter) {
      const safeBranch = escapeRegex(branchFilter);
      filter.$or = [
        { course: new RegExp(safeBranch, 'i') },
        { branch: new RegExp(safeBranch, 'i') },
        { department: new RegExp(safeBranch, 'i') }
      ];
    }
    if (subject && subject !== 'All Subjects') filter.subject = subject;

    const [total, pending, submitted, graded, overdue, byCourse] = await Promise.all([
      Assignment.countDocuments(filter),
      Assignment.countDocuments({ ...filter, status: 'Pending' }),
      Assignment.countDocuments({ ...filter, status: 'Submitted' }),
      Assignment.countDocuments({ ...filter, status: 'Graded' }),
      Assignment.countDocuments({ ...filter, status: 'Overdue' }),
      Assignment.aggregate([
        { $match: filter },
        { $group: { _id: '$course', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ])
    ]);

    res.json({
      data: { total, pending, submitted, graded, overdue, byCourse }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getTeachers = async (req, res) => {
  try {
    const teachers = await Teacher.find({ collegeId: req.college._id })
      .select('name empId department designation')
      .sort({ name: 1 })
      .lean();
    res.json(teachers);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
