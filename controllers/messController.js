const MealMenu = require('../models/MealMenu');
const MessStudent = require('../models/MessStudent');
const StockInventory = require('../models/StockInventory');
const MessPurchaseRequest = require('../models/MessPurchaseRequest');
const MessDailyConsumption = require('../models/MessDailyConsumption');
const Student = require('../models/Student');
const Complaint = require('../models/Complaint');
const Notice = require('../models/Notice');

// Dashboard Stats
exports.getDashboardStats = async (req, res) => {
  try {
    const collegeId = req.college._id;
    const weekday = new Date().toLocaleDateString('en-US', { weekday: 'long' });

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const [
      activeMembers,
      lowStockItems,
      pendingPurchases,
      exactMenu,
      fallbackMenu,
      recentConsumption,
      recentPurchases
    ] = await Promise.all([
      MessStudent.countDocuments({ collegeId, status: 'Active' }),
      StockInventory.countDocuments({ collegeId, $expr: { $lte: ['$quantity', '$threshold'] } }),
      MessPurchaseRequest.countDocuments({ collegeId, status: 'Pending' }),
      MealMenu.findOne({ collegeId, day: { $regex: `^${weekday}$`, $options: 'i' } }),
      MealMenu.findOne({ collegeId, day: { $regex: weekday, $options: 'i' } }),
      MessDailyConsumption.find({ collegeId, date: { $gte: sevenDaysAgo } }),
      MessPurchaseRequest.find({ collegeId, status: { $in: ['Approved', 'Procured'] } }).sort({ createdAt: -1 }).limit(20)
    ]);

    const todaysMenu = exactMenu || fallbackMenu;

    // Build 7-day Breakfast/Lunch/Dinner served analysis
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const categories = [];
    const breakfastData = [];
    const lunchData = [];
    const dinnerData = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dayKey = d.toISOString().split('T')[0];
      categories.push(dayNames[d.getDay()]);

      const dayLogs = recentConsumption.filter(l => new Date(l.date).toISOString().split('T')[0] === dayKey);
      const maxServed = (meal) => {
        const mealLogs = dayLogs.filter(l => l.mealType === meal);
        return mealLogs.length ? Math.max(...mealLogs.map(m => m.studentsServed || 0)) : 0;
      };
      breakfastData.push(maxServed('Breakfast'));
      lunchData.push(maxServed('Lunch'));
      dinnerData.push(maxServed('Dinner'));
    }

    const totalCostLogs = recentConsumption.reduce((sum, l) => sum + (l.estimatedCost || 0), 0);
    const totalPurchaseCost = recentPurchases.reduce((sum, p) => sum + (p.estimatedCost || 0), 0);
    const estimatedDailyCost = recentConsumption.length > 0
      ? Math.round(totalCostLogs / Math.max(1, new Set(recentConsumption.map(l => new Date(l.date).toDateString())).size))
      : (recentPurchases.length > 0 ? Math.round(totalPurchaseCost / 30) : 0);

    res.json({
      activeMembers,
      lowStockItems,
      pendingPurchases,
      estimatedDailyCost,
      todaysMenu,
      weeklySeries: {
        categories,
        breakfast: breakfastData,
        lunch: lunchData,
        dinner: dinnerData
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// Meal Menu CRUD
exports.getMenu = async (req, res) => {
  try {
    const menu = await MealMenu.find({ collegeId: req.college._id });
    res.json(menu);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.addMenu = async (req, res) => {
  try {
    const menu = new MealMenu({ ...req.body, collegeId: req.college._id });
    await menu.save();
    res.status(201).json(menu);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.updateMenu = async (req, res) => {
  try {
    const menu = await MealMenu.findOneAndUpdate(
      { _id: req.params.id, collegeId: req.college._id },
      req.body,
      { returnDocument: 'after' }
    );
    if (!menu) return res.status(404).json({ message: 'Menu entry not found' });
    res.json(menu);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.deleteMenu = async (req, res) => {
  try {
    await MealMenu.findOneAndDelete({ _id: req.params.id, collegeId: req.college._id });
    res.json({ message: 'Menu deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.publishMenu = async (req, res) => {
  try {
    const collegeId = req.college._id;
    const menus = await MealMenu.find({ collegeId });
    if (menus.length === 0) {
      return res.status(400).json({ message: 'Please configure at least one menu entry before broadcasting.' });
    }

    const summary = menus.map(m => `${m.day}: B(${m.breakfast}) | L(${m.lunch}) | D(${m.dinner})`).join('\n');
    const notice = new Notice({
      title: 'Updated Weekly Mess Meal Menu',
      details: `The hostel/mess meal menu has been updated and published:\n\n${summary}`,
      targetAudience: 'Hostel Residents',
      status: 'Published',
      postedBy: req.employee?.name || 'Mess Manager',
      dateOfPublishing: new Date(),
      collegeId
    });
    await notice.save();

    res.status(200).json({ message: 'Weekly mess menu published & broadcasted to Hostel Residents!', notice });
  } catch (error) {
    res.status(500).json({ message: 'Failed to broadcast mess menu', error: error.message });
  }
};

// Mess Students CRUD
exports.getMembers = async (req, res) => {
  try {
    const members = await MessStudent.find({ collegeId: req.college._id })
      .populate('studentId', 'studentName studentId rollNo course branch email phone')
      .sort({ createdAt: -1 });
    res.json(members);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.addMember = async (req, res) => {
  try {
    const { studentId, plan, preference, startDate, endDate } = req.body;
    const collegeId = req.college._id;
    if (!studentId || !startDate || !endDate) {
      return res.status(400).json({ message: 'Student, start date, and end date are required' });
    }

    const student = await Student.findOne({ _id: studentId, collegeId });
    if (!student) return res.status(404).json({ message: 'Student not found in this college' });

    const existing = await MessStudent.findOne({ studentId, collegeId, status: 'Active' });
    if (existing) {
      return res.status(400).json({ message: 'Student already has an active mess membership' });
    }

    const member = new MessStudent({
      studentId,
      plan: plan || 'Semester Plan',
      preference: preference || 'Veg',
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      status: 'Active',
      collegeId
    });
    await member.save();
    await member.populate('studentId', 'studentName studentId rollNo course branch email phone');
    res.status(201).json(member);
  } catch (error) {
    res.status(500).json({ message: 'Failed to enroll student in mess', error: error.message });
  }
};

exports.toggleMemberStatus = async (req, res) => {
  try {
    const member = await MessStudent.findOne({ _id: req.params.id, collegeId: req.college._id });
    if (!member) return res.status(404).json({ message: 'Member not found' });

    member.status = member.status === 'Active' ? 'Suspended' : 'Active';
    await member.save();
    res.json(member);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// Stock Inventory CRUD
exports.getInventory = async (req, res) => {
  try {
    const inventory = await StockInventory.find({ collegeId: req.college._id }).sort({ item: 1 });
    res.json(inventory);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.addInventoryItem = async (req, res) => {
  try {
    const item = new StockInventory({ ...req.body, collegeId: req.college._id });
    await item.save();
    res.status(201).json(item);
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server Error', error: error.message });
  }
};

exports.updateInventoryItem = async (req, res) => {
  try {
    const item = await StockInventory.findOneAndUpdate(
      { _id: req.params.id, collegeId: req.college._id },
      req.body,
      { returnDocument: 'after', runValidators: true }
    );
    if (!item) return res.status(404).json({ message: 'Item not found' });
    res.json(item);
  } catch (error) {
    res.status(500).json({ message: error.message || 'Server Error', error: error.message });
  }
};

exports.deleteInventoryItem = async (req, res) => {
  try {
    await StockInventory.findOneAndDelete({ _id: req.params.id, collegeId: req.college._id });
    res.json({ message: 'Item deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// Daily Consumption CRUD (with automatic stock deduction when item matches)
exports.getConsumption = async (req, res) => {
  try {
    const logs = await MessDailyConsumption.find({ collegeId: req.college._id }).sort({ date: -1, createdAt: -1 });
    res.json(logs);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching consumption logs', error: error.message });
  }
};

exports.addConsumption = async (req, res) => {
  try {
    const { mealType, meal, item, itemUsed, quantityUsed, qtyUsed, unit, studentsServed, servedCount, wastage, estimatedCost, date, remarks } = req.body;
    const collegeId = req.college._id;

    const itemName = (item || itemUsed || '').trim();
    const qtyNum = Number(quantityUsed ?? qtyUsed ?? 0);
    if (!itemName || qtyNum <= 0) {
      return res.status(400).json({ message: 'Item name and positive quantityUsed are required' });
    }

    const log = new MessDailyConsumption({
      date: date ? new Date(date) : new Date(),
      mealType: mealType || meal || 'Lunch',
      item: itemName,
      quantityUsed: qtyNum,
      unit: unit || 'kg',
      studentsServed: Number(studentsServed ?? servedCount ?? 0),
      wastage: Number(wastage || 0),
      estimatedCost: Number(estimatedCost || 0),
      remarks: remarks || '',
      recordedBy: req.employee?.name || 'Mess Manager',
      collegeId
    });
    await log.save();

    // Deduct from StockInventory if matching item exists
    const stockItem = await StockInventory.findOne({
      collegeId,
      item: { $regex: `^${itemName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' }
    });
    if (stockItem) {
      stockItem.quantity = Math.max(0, Number((stockItem.quantity - qtyNum).toFixed(2)));
      await stockItem.save();
    }

    res.status(201).json(log);
  } catch (error) {
    res.status(500).json({ message: 'Error logging consumption', error: error.message });
  }
};

exports.deleteConsumption = async (req, res) => {
  try {
    const deleted = await MessDailyConsumption.findOneAndDelete({ _id: req.params.id, collegeId: req.college._id });
    if (!deleted) return res.status(404).json({ message: 'Log not found' });
    res.json({ message: 'Consumption log deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting consumption log', error: error.message });
  }
};

// Purchase Requests CRUD
exports.getPurchaseRequests = async (req, res) => {
  try {
    const requests = await MessPurchaseRequest.find({ collegeId: req.college._id }).sort('-createdAt');
    res.json(requests);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.addPurchaseRequest = async (req, res) => {
  try {
    const request = new MessPurchaseRequest({ ...req.body, collegeId: req.college._id });
    await request.save();
    res.status(201).json(request);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

exports.updatePurchaseRequestStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const collegeId = req.college._id;
    const existing = await MessPurchaseRequest.findOne({ _id: req.params.id, collegeId });
    if (!existing) return res.status(404).json({ message: 'Purchase request not found' });

    const prevStatus = existing.status;
    existing.status = status;
    await existing.save();

    // When marked Procured for the first time, restock StockInventory automatically
    if (status === 'Procured' && prevStatus !== 'Procured') {
      const escaped = existing.item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const stockItem = await StockInventory.findOne({ collegeId, item: { $regex: `^${escaped}$`, $options: 'i' } });
      if (stockItem) {
        stockItem.quantity += existing.quantity;
        stockItem.lastRestocked = new Date();
        await stockItem.save();
      } else {
        await StockInventory.create({
          item: existing.item,
          category: 'Others',
          quantity: existing.quantity,
          unit: existing.unit,
          threshold: Math.max(5, Math.round(existing.quantity * 0.2)),
          lastRestocked: new Date(),
          collegeId
        });
      }
    }

    res.json(existing);
  } catch (error) {
    res.status(500).json({ message: 'Server Error', error: error.message });
  }
};

// Mess Analytics Report Endpoint
exports.getMessReports = async (req, res) => {
  try {
    const collegeId = req.college._id;
    const { reportType = 'Daily Meal Attendance', startDate, endDate } = req.query;

    const dateQuery = {};
    if (startDate || endDate) {
      if (startDate) dateQuery.$gte = new Date(new Date(startDate).setHours(0, 0, 0, 0));
      if (endDate) dateQuery.$lte = new Date(new Date(endDate).setHours(23, 59, 59, 999));
    }

    const consumptionFilter = { collegeId };
    const purchaseFilter = { collegeId };
    const complaintFilter = { collegeId, category: 'Food' };
    if (Object.keys(dateQuery).length > 0) {
      consumptionFilter.date = dateQuery;
      purchaseFilter.requestDate = dateQuery;
      complaintFilter.createdAt = dateQuery;
    }

    const [consumptionLogs, stockItems, purchases, foodComplaints, members] = await Promise.all([
      MessDailyConsumption.find(consumptionFilter).sort({ date: -1 }),
      StockInventory.find({ collegeId }).sort({ item: 1 }),
      MessPurchaseRequest.find(purchaseFilter).sort({ requestDate: -1 }),
      Complaint.find(complaintFilter).sort({ createdAt: -1 }),
      MessStudent.find({ collegeId }).populate('studentId', 'studentName studentId rollNo course').sort({ createdAt: -1 })
    ]);

    const totalMealsServed = consumptionLogs.reduce((s, l) => s + (l.studentsServed || 0), 0);
    const totalWastage = Number(consumptionLogs.reduce((s, l) => s + (l.wastage || 0), 0).toFixed(2));
    const activeSubscribers = members.filter(m => m.status === 'Active').length;

    // 6-month wastage trend from consumptionLogs
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const now = new Date();
    const chartCategories = [];
    const chartWastage = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const mIdx = d.getMonth();
      const yr = d.getFullYear();
      chartCategories.push(`${months[mIdx]} ${yr}`);
      const mWaste = consumptionLogs
        .filter(l => {
          const ld = new Date(l.date);
          return ld.getMonth() === mIdx && ld.getFullYear() === yr;
        })
        .reduce((sum, l) => sum + (l.wastage || 0), 0);
      chartWastage.push(Number(mWaste.toFixed(2)));
    }

    let columns = [];
    let rows = [];

    if (reportType === 'Stock Report') {
      columns = ['Item Name', 'Category', 'Quantity', 'Threshold', 'Status', 'Last Restocked'];
      rows = stockItems.map(s => ({
        'Item Name': s.item,
        'Category': s.category,
        'Quantity': `${s.quantity} ${s.unit}`,
        'Threshold': `${s.threshold} ${s.unit}`,
        'Status': s.quantity <= s.threshold ? 'Low Stock' : 'In Stock',
        'Last Restocked': s.lastRestocked ? new Date(s.lastRestocked).toLocaleDateString('en-IN') : '-'
      }));
    } else if (reportType === 'Purchase Report') {
      columns = ['Item', 'Quantity', 'Est. Cost (₹)', 'Vendor', 'Status', 'Date'];
      rows = purchases.map(p => ({
        'Item': p.item,
        'Quantity': `${p.quantity} ${p.unit}`,
        'Est. Cost (₹)': `₹${p.estimatedCost}`,
        'Vendor': p.vendor || '-',
        'Status': p.status,
        'Date': p.requestDate ? new Date(p.requestDate).toLocaleDateString('en-IN') : '-'
      }));
    } else if (reportType === 'Complaint Report') {
      columns = ['Ticket No', 'Submitted By', 'Subject', 'Description', 'Status', 'Date'];
      rows = foodComplaints.map(c => ({
        'Ticket No': c.complaintId,
        'Submitted By': c.submittedBy,
        'Subject': c.subject,
        'Description': c.description,
        'Status': c.status,
        'Date': new Date(c.createdAt).toLocaleDateString('en-IN')
      }));
    } else if (reportType === 'Student Meal Report') {
      columns = ['Student Name', 'Student ID', 'Plan', 'Preference', 'Status', 'Start Date', 'End Date'];
      rows = members.map(m => ({
        'Student Name': m.studentId?.studentName || '-',
        'Student ID': m.studentId?.rollNo || m.studentId?.studentId || '-',
        'Plan': m.plan,
        'Preference': m.preference,
        'Status': m.status,
        'Start Date': new Date(m.startDate).toLocaleDateString('en-IN'),
        'End Date': new Date(m.endDate).toLocaleDateString('en-IN')
      }));
    } else {
      // Daily Meal Attendance / Monthly Mess Consumption / Wastage Report
      columns = ['Date', 'Meal', 'Item Used', 'Quantity Used', 'Students Served', 'Wastage (kg)'];
      rows = consumptionLogs.map(l => ({
        'Date': new Date(l.date).toLocaleDateString('en-IN'),
        'Meal': l.mealType,
        'Item Used': l.item,
        'Quantity Used': `${l.quantityUsed} ${l.unit}`,
        'Students Served': l.studentsServed || 0,
        'Wastage (kg)': l.wastage || 0
      }));
    }

    res.json({
      metrics: {
        totalMealsServed,
        totalWastage,
        activeSubscribers
      },
      chart: {
        categories: chartCategories,
        wastage: chartWastage
      },
      columns,
      rows
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to generate mess report', error: error.message });
  }
};
