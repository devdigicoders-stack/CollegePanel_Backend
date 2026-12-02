const express = require('express');
const router = express.Router();
const messController = require('../controllers/messController');
const { collegeProtect } = require('../middlewares/authMiddleware');

router.use(collegeProtect);

// Dashboard & Reports
router.get('/dashboard-stats', messController.getDashboardStats);
router.get('/reports', messController.getMessReports);

// Menu
router.get('/menu', messController.getMenu);
router.post('/menu', messController.addMenu);
router.post('/menu/publish', messController.publishMenu);
router.put('/menu/:id', messController.updateMenu);
router.delete('/menu/:id', messController.deleteMenu);

// Students
router.get('/members', messController.getMembers);
router.post('/members', messController.addMember);
router.put('/members/:id/toggle-status', messController.toggleMemberStatus);

// Inventory
router.get('/inventory', messController.getInventory);
router.post('/inventory', messController.addInventoryItem);
router.put('/inventory/:id', messController.updateInventoryItem);
router.delete('/inventory/:id', messController.deleteInventoryItem);

// Daily Consumption
router.get('/consumption', messController.getConsumption);
router.post('/consumption', messController.addConsumption);
router.delete('/consumption/:id', messController.deleteConsumption);

// Purchase Requests
router.get('/purchase-requests', messController.getPurchaseRequests);
router.post('/purchase-requests', messController.addPurchaseRequest);
router.put('/purchase-requests/:id/status', messController.updatePurchaseRequestStatus);

module.exports = router;
