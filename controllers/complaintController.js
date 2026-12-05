const Complaint = require('../models/Complaint');
const {
  escapeRegex,
  isTeacherHod,
  resolveTargetDepartment,
  resolveAcademicDeptTerms,
  buildHodStudentComplaintQuery,
  buildEmployeeComplaintScope,
  enrichComplaintStudentMeta,
  notifyComplaintStakeholders,
  notifyComplaintUpdate
} = require('../utils/complaintRoutingHelper');

const buildScopedComplaintFilter = async (req) => {
  const collegeId = req.college._id;
  const baseFilter = { collegeId };

  // College Admin / Super Admin gets full college visibility
  if (req.userRole === 'college_admin' || req.userRole === 'Super Admin') {
    return { baseFilter, scopedDepartment: null };
  }

  // If Teacher / HOD accesses /api/complaints directly
  if (req.teacher) {
    if (isTeacherHod(req.teacher)) {
      const hodQuery = await buildHodStudentComplaintQuery(collegeId, req.teacher);
      return {
        baseFilter: hodQuery,
        scopedDepartment: req.teacher.department || 'HOD Department'
      };
    }
    return {
      baseFilter: { collegeId, submittedById: req.teacher._id },
      scopedDepartment: req.teacher.department || 'My Complaints'
    };
  }

  // If Department Employee accesses /api/complaints (e.g., Librarian, Hostel Warden, Mess Manager, IT, Maintenance)
  if (req.employee) {
    const scope = await buildEmployeeComplaintScope(collegeId, req.employee);
    if (scope.scoped && scope.filter) {
      return {
        baseFilter: { collegeId, ...scope.filter },
        scopedDepartment: req.employee.department || req.employee.role
      };
    }
  }

  return { baseFilter, scopedDepartment: null };
};

const applyDepartmentFilter = async (collegeId, andClauses, department) => {
  if (!department || department === 'All') return;
  const cleanDept = String(department).trim();
  const expanded = await resolveAcademicDeptTerms(collegeId, [cleanDept], null);
  const terms = Array.from(new Set([cleanDept, ...expanded]));
  const termRegexes = terms.map((t) => new RegExp(`^${escapeRegex(t)}$`, 'i'));
  andClauses.push({
    $or: [
      { department: { $in: termRegexes } },
      { targetDepartment: { $in: termRegexes } },
      { course: { $in: termRegexes } },
      { branch: { $in: termRegexes } },
      { category: { $in: termRegexes } }
    ]
  });
};

exports.getComplaints = async (req, res) => {
  try {
    const { page = 1, limit = 10, status, category, priority, department, search } = req.query;
    const { baseFilter, scopedDepartment } = await buildScopedComplaintFilter(req);

    const filter = { ...baseFilter };
    const andClauses = [];
    if (baseFilter.$or) {
      andClauses.push({ $or: baseFilter.$or });
      delete filter.$or;
    }

    if (status && status !== 'All') filter.status = status;
    if (category && category !== 'All') filter.category = category;
    if (priority && priority !== 'All') filter.priority = priority;

    await applyDepartmentFilter(req.college._id, andClauses, department);

    if (search && search !== '') {
      const sRx = new RegExp(escapeRegex(search.trim()), 'i');
      andClauses.push({
        $or: [
          { subject: sRx },
          { submittedBy: sRx },
          { studentCode: sRx },
          { complaintId: sRx },
          { description: sRx },
          { department: sRx },
          { targetDepartment: sRx },
          { course: sRx },
          { branch: sRx }
        ]
      });
    }

    if (andClauses.length > 0) {
      filter.$and = andClauses;
    }

    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);
    const [rawData, total] = await Promise.all([
      Complaint.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit, 10))
        .select('-__v')
        .lean(),
      Complaint.countDocuments(filter)
    ]);

    const data = await enrichComplaintStudentMeta(rawData);

    res.json({
      data,
      total,
      page: parseInt(page, 10),
      limit: parseInt(limit, 10),
      pages: Math.ceil(total / parseInt(limit, 10)) || 1,
      scopedDepartment
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.createComplaint = async (req, res) => {
  try {
    const { complaintId, subject, category, submittedBy, submittedById, description, priority, department, targetDepartment } = req.body;
    const finalComplaintId = (complaintId && complaintId.trim()) || `CMP-${Date.now()}`;
    const existing = await Complaint.findOne({ complaintId: finalComplaintId, collegeId: req.college._id });
    if (existing) {
      return res.status(400).json({ message: 'Complaint ID already exists' });
    }
    const finalCategory = category || 'Other';
    const resolvedTarget = resolveTargetDepartment(finalCategory, targetDepartment || department, null);

    const payload = {
      complaintId: finalComplaintId,
      subject: subject || `${finalCategory} Issue`,
      category: finalCategory,
      submittedBy: submittedBy || req.employee?.name || req.teacher?.name || req.college?.adminName || 'Staff',
      submittedById: submittedById || req.employee?._id || req.teacher?._id,
      submittedByRole: req.employee ? (req.employee.role || 'Employee') : (req.teacher ? 'Teacher' : 'Admin'),
      department: department || resolvedTarget,
      targetDepartment: resolvedTarget,
      description,
      priority: priority || 'Medium',
      status: 'Pending',
      collegeId: req.college._id
    };
    const complaint = await Complaint.create(payload);
    await notifyComplaintStakeholders({ req, complaint, student: null });
    res.status(201).json(complaint);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getComplaintById = async (req, res) => {
  try {
    const { baseFilter } = await buildScopedComplaintFilter(req);
    const raw = await Complaint.findOne({ _id: req.params.id, ...baseFilter }).select('-__v').lean();
    if (!raw) return res.status(404).json({ message: 'Complaint not found' });
    const [complaint] = await enrichComplaintStudentMeta([raw]);
    res.json(complaint);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.updateComplaint = async (req, res) => {
  try {
    const { baseFilter } = await buildScopedComplaintFilter(req);
    const allowedUpdates = {};
    for (const key of ['status', 'adminReply', 'priority', 'category', 'subject', 'description', 'department', 'targetDepartment']) {
      if (req.body[key] !== undefined) allowedUpdates[key] = req.body[key];
    }

    const actorName = req.employee?.name || req.teacher?.name || req.college?.adminName || 'College Admin';
    const actorRole = req.employee?.role || (req.teacher ? (isTeacherHod(req.teacher) ? 'HOD' : 'Teacher') : 'Admin');
    allowedUpdates.updatedByName = actorName;
    allowedUpdates.updatedByRole = actorRole;

    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, ...baseFilter },
      allowedUpdates,
      { new: true, runValidators: true }
    ).select('-__v').lean();
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });

    if (allowedUpdates.status || allowedUpdates.adminReply) {
      await notifyComplaintUpdate({ req, complaint, actorName, actorRole });
    }

    const [enriched] = await enrichComplaintStudentMeta([complaint]);
    res.json({ message: 'Complaint updated successfully', complaint: enriched });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.deleteComplaint = async (req, res) => {
  try {
    const { baseFilter } = await buildScopedComplaintFilter(req);
    const complaint = await Complaint.findOneAndDelete({ _id: req.params.id, ...baseFilter });
    if (!complaint) return res.status(404).json({ message: 'Complaint not found' });
    res.json({ message: 'Complaint deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getComplaintStats = async (req, res) => {
  try {
    const { baseFilter } = await buildScopedComplaintFilter(req);
    const filter = { ...baseFilter };
    const andClauses = [];
    if (baseFilter.$or) {
      andClauses.push({ $or: baseFilter.$or });
      delete filter.$or;
    }

    const { category, department } = req.query;
    if (category && category !== 'All') {
      filter.category = category;
    }
    await applyDepartmentFilter(req.college._id, andClauses, department);
    if (andClauses.length > 0) {
      filter.$and = andClauses;
    }

    const [total, pending, inProgress, resolved, rejected] = await Promise.all([
      Complaint.countDocuments(filter),
      Complaint.countDocuments({ ...filter, status: 'Pending' }),
      Complaint.countDocuments({ ...filter, status: 'In Progress' }),
      Complaint.countDocuments({ ...filter, status: 'Resolved' }),
      Complaint.countDocuments({ ...filter, status: 'Rejected' })
    ]);
    res.json({ data: { total, pending, inProgress, resolved, rejected } });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
