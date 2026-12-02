const express = require('express');
const router = express.Router();
const {
  getTeachers,
  getTeacherById,
  createTeacher,
  updateTeacher,
  deleteTeacher,
  getDepartments,
  getDesignations,
  getHods,
  getTeachersForDropdown,
  getPublicTeacherFormOptions,
  createPublicTeacherApplication,
  getTeacherApplications,
  approveTeacherApplication,
  rejectTeacherApplication
} = require('../controllers/teacherController');
const { collegeProtect } = require('../middlewares/authMiddleware');
const upload = require('../middlewares/uploadMiddleware');

const handlePhotoUpload = (req, res, next) => {
  upload.single('profileImage')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message || 'Invalid profile image upload' });
    }
    next();
  });
};

// Public teacher onboarding routes (no auth required)
router.get('/public/:collegeId/form-options', getPublicTeacherFormOptions);
router.post('/public/:collegeId', handlePhotoUpload, createPublicTeacherApplication);

// Apply college protection middleware to all protected routes
router.use(collegeProtect);

// Teacher onboarding approval routes
router.get('/applications', getTeacherApplications);
router.put('/applications/:id/approve', approveTeacherApplication);
router.put('/applications/:id/reject', rejectTeacherApplication);

// Get all routes
router.get('/hods', getHods);
router.get('/list/all', getTeachersForDropdown);
router.get('/departments', getDepartments);
router.get('/designations', getDesignations);
router.get('/', getTeachers);
router.get('/:id', getTeacherById);

// Create route with image upload
router.post('/', upload.single('profileImage'), createTeacher);

// Update route with image upload
router.put('/:id', upload.single('profileImage'), updateTeacher);

// Delete route
router.delete('/:id', deleteTeacher);

module.exports = router;
