const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const router = express.Router();
const { loginCollegeAdmin, updateProfile, getMe } = require('../controllers/collegeAdminAuthController');
const { collegeProtect } = require('../middlewares/authMiddleware');

const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/');
  },
  filename: function (req, file, cb) {
    cb(null, `college-logo-${Date.now()}${path.extname(file.originalname)}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'), false);
    }
  }
});

const handleLogoUpload = (req, res, next) => {
  upload.single('collegeLogo')(req, res, (err) => {
    if (err) {
      return res.status(400).json({ message: err.message || 'Invalid logo upload' });
    }
    next();
  });
};

// @route   POST /api/college-admin/login
router.post('/login', loginCollegeAdmin);

// @route   GET /api/college-admin/me
router.get('/me', collegeProtect, getMe);

// @route   PUT /api/college-admin/profile
router.put('/profile', collegeProtect, handleLogoUpload, updateProfile);

module.exports = router;
