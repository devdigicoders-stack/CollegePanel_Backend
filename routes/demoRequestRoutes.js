const express = require('express');
const router = express.Router();
const {
  createDemoRequest,
  getAllDemoRequests,
  getDemoRequestStats,
  updateDemoRequestStatus,
  deleteDemoRequest
} = require('../controllers/demoRequestController');
const { protect } = require('../middlewares/authMiddleware');

// Public website submission route
router.post('/', createDemoRequest);

// Protected SuperAdmin routes
router.get('/', protect, getAllDemoRequests);
router.get('/stats', protect, getDemoRequestStats);
router.patch('/:id/status', protect, updateDemoRequestStatus);
router.delete('/:id', protect, deleteDemoRequest);

module.exports = router;
