const Course = require('../models/Course');
const Department = require('../models/Department');
const Semester = require('../models/Semester');
const Subject = require('../models/Subject');
const Designation = require('../models/Designation');
const Session = require('../models/Session');

// Helper function to fetch master academics (collegeId is null or missing)
const getMasterQuery = () => ({
  $or: [
    { collegeId: { $exists: false } },
    { collegeId: null }
  ]
});

const sanitizePayload = (body) => {
  const payload = { ...body };
  delete payload._id;
  delete payload.__v;
  delete payload.createdAt;
  delete payload.updatedAt;
  delete payload.collegeId;
  delete payload.masterId;
  if (payload.startDate === '') delete payload.startDate;
  if (payload.endDate === '') delete payload.endDate;
  return payload;
};

const formatErrorMessage = (error, fallback) => {
  if (error?.code === 11000 || (error?.message && error.message.includes('E11000'))) {
    return `${fallback}: Duplicate entry already exists.`;
  }
  return error?.message || fallback;
};

// ================= COURSES (BRANCHES) =================
exports.getCourses = async (req, res) => {
  try {
    const courses = await Course.find(getMasterQuery()).sort({ createdAt: -1 }).lean();
    res.status(200).json(courses);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master courses', error: error.message });
  }
};

exports.createCourse = async (req, res) => {
  try {
    const course = new Course(sanitizePayload(req.body));
    await course.save();
    res.status(201).json(course);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master branch'), error: error.message });
  }
};

exports.updateCourse = async (req, res) => {
  try {
    const course = await Course.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      sanitizePayload(req.body),
      { new: true, runValidators: true }
    );
    if (!course) return res.status(404).json({ message: 'Master branch not found' });
    res.status(200).json(course);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master branch'), error: error.message });
  }
};

exports.deleteCourse = async (req, res) => {
  try {
    const course = await Course.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!course) return res.status(404).json({ message: 'Master branch not found' });
    res.status(200).json({ message: 'Master branch deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master branch', error: error.message });
  }
};

// ================= DEPARTMENTS (COURSES) =================
exports.getDepartments = async (req, res) => {
  try {
    const departments = await Department.find(getMasterQuery()).sort({ createdAt: -1 }).lean();
    res.status(200).json(departments);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master departments', error: error.message });
  }
};

exports.createDepartment = async (req, res) => {
  try {
    const department = new Department(sanitizePayload(req.body));
    await department.save();
    res.status(201).json(department);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master course'), error: error.message });
  }
};

exports.updateDepartment = async (req, res) => {
  try {
    const department = await Department.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      sanitizePayload(req.body),
      { new: true, runValidators: true }
    );
    if (!department) return res.status(404).json({ message: 'Master course not found' });
    res.status(200).json(department);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master course'), error: error.message });
  }
};

exports.deleteDepartment = async (req, res) => {
  try {
    const department = await Department.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!department) return res.status(404).json({ message: 'Master course not found' });
    res.status(200).json({ message: 'Master course deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master course', error: error.message });
  }
};

// ================= SEMESTERS =================
exports.getSemesters = async (req, res) => {
  try {
    const semesters = await Semester.find(getMasterQuery()).sort({ semesterNumber: 1 }).lean();
    res.status(200).json(semesters);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master semesters', error: error.message });
  }
};

exports.createSemester = async (req, res) => {
  try {
    const payload = sanitizePayload(req.body);
    const existing = await Semester.findOne({
      semesterNumber: Number(payload.semesterNumber),
      ...getMasterQuery()
    });
    if (existing) {
      return res.status(400).json({ message: `Semester ${payload.semesterNumber} already exists in Master Data.` });
    }
    const semester = new Semester(payload);
    await semester.save();
    res.status(201).json(semester);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master semester'), error: error.message });
  }
};

exports.updateSemester = async (req, res) => {
  try {
    const payload = sanitizePayload(req.body);
    if (payload.semesterNumber !== undefined) {
      const duplicate = await Semester.findOne({
        _id: { $ne: req.params.id },
        semesterNumber: Number(payload.semesterNumber),
        ...getMasterQuery()
      });
      if (duplicate) {
        return res.status(400).json({ message: `Semester ${payload.semesterNumber} already exists in Master Data.` });
      }
    }
    const semester = await Semester.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      payload,
      { new: true, runValidators: true }
    );
    if (!semester) return res.status(404).json({ message: 'Master semester not found' });
    res.status(200).json(semester);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master semester'), error: error.message });
  }
};

exports.deleteSemester = async (req, res) => {
  try {
    const semester = await Semester.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!semester) return res.status(404).json({ message: 'Master semester not found' });
    res.status(200).json({ message: 'Master semester deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master semester', error: error.message });
  }
};

// ================= SUBJECTS =================
exports.getSubjects = async (req, res) => {
  try {
    const subjects = await Subject.find(getMasterQuery()).sort({ createdAt: -1 }).lean();
    res.status(200).json(subjects);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master subjects', error: error.message });
  }
};

exports.createSubject = async (req, res) => {
  try {
    const subject = new Subject(sanitizePayload(req.body));
    await subject.save();
    res.status(201).json(subject);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master subject'), error: error.message });
  }
};

exports.updateSubject = async (req, res) => {
  try {
    const subject = await Subject.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      sanitizePayload(req.body),
      { new: true, runValidators: true }
    );
    if (!subject) return res.status(404).json({ message: 'Master subject not found' });
    res.status(200).json(subject);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master subject'), error: error.message });
  }
};

exports.deleteSubject = async (req, res) => {
  try {
    const subject = await Subject.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!subject) return res.status(404).json({ message: 'Master subject not found' });
    res.status(200).json({ message: 'Master subject deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master subject', error: error.message });
  }
};

// ================= DESIGNATIONS =================
exports.getDesignations = async (req, res) => {
  try {
    const designations = await Designation.find(getMasterQuery()).sort({ createdAt: -1 }).lean();
    res.status(200).json(designations);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master designations', error: error.message });
  }
};

exports.createDesignation = async (req, res) => {
  try {
    const designation = new Designation(sanitizePayload(req.body));
    await designation.save();
    res.status(201).json(designation);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master designation'), error: error.message });
  }
};

exports.updateDesignation = async (req, res) => {
  try {
    const designation = await Designation.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      sanitizePayload(req.body),
      { new: true, runValidators: true }
    );
    if (!designation) return res.status(404).json({ message: 'Master designation not found' });
    res.status(200).json(designation);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master designation'), error: error.message });
  }
};

exports.deleteDesignation = async (req, res) => {
  try {
    const designation = await Designation.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!designation) return res.status(404).json({ message: 'Master designation not found' });
    res.status(200).json({ message: 'Master designation deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master designation', error: error.message });
  }
};

// ================= SESSIONS =================
exports.getSessions = async (req, res) => {
  try {
    const sessions = await Session.find(getMasterQuery()).sort({ name: -1, createdAt: -1 }).lean();
    res.status(200).json(sessions);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching master sessions', error: error.message });
  }
};

exports.createSession = async (req, res) => {
  try {
    const payload = sanitizePayload(req.body);
    if (!payload.name || !String(payload.name).trim()) {
      return res.status(400).json({ message: 'Session name is required' });
    }
    payload.name = String(payload.name).trim();
    const existing = await Session.findOne({
      name: payload.name,
      ...getMasterQuery()
    });
    if (existing) {
      return res.status(400).json({ message: `Session "${payload.name}" already exists in Master Data.` });
    }
    const session = new Session(payload);
    await session.save();
    res.status(201).json(session);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error creating master session'), error: error.message });
  }
};

exports.updateSession = async (req, res) => {
  try {
    const payload = sanitizePayload(req.body);
    if (payload.name !== undefined) {
      payload.name = String(payload.name).trim();
      if (!payload.name) {
        return res.status(400).json({ message: 'Session name cannot be empty' });
      }
      const duplicate = await Session.findOne({
        _id: { $ne: req.params.id },
        name: payload.name,
        ...getMasterQuery()
      });
      if (duplicate) {
        return res.status(400).json({ message: `Session "${payload.name}" already exists in Master Data.` });
      }
    }
    const updateDoc = { $set: payload };
    if (req.body.startDate === '' || req.body.endDate === '') {
      updateDoc.$unset = {};
      if (req.body.startDate === '') updateDoc.$unset.startDate = 1;
      if (req.body.endDate === '') updateDoc.$unset.endDate = 1;
    }
    const session = await Session.findOneAndUpdate(
      { _id: req.params.id, ...getMasterQuery() },
      updateDoc,
      { new: true, runValidators: true }
    );
    if (!session) return res.status(404).json({ message: 'Master session not found' });
    res.status(200).json(session);
  } catch (error) {
    res.status(400).json({ message: formatErrorMessage(error, 'Error updating master session'), error: error.message });
  }
};

exports.deleteSession = async (req, res) => {
  try {
    const session = await Session.findOneAndDelete({ _id: req.params.id, ...getMasterQuery() });
    if (!session) return res.status(404).json({ message: 'Master session not found' });
    res.status(200).json({ message: 'Master session deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting master session', error: error.message });
  }
};
