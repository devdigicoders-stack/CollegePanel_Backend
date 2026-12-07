const Enquiry = require('../models/Enquiry');
const { sendEnquiryEmails } = require('../utils/mailer');

const escapeRegex = (val = '') => String(val).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @desc    Submit a new Live Demo request from the website
// @route   POST /api/demo-requests
// @access  Public
exports.createDemoRequest = async (req, res) => {
  try {
    const {
      fullName,
      email,
      phone,
      collegeName,
      city,
      institutionType,
      preferredDate,
      message
    } = req.body;

    if (!fullName?.trim() || !phone?.trim() || !collegeName?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide your name, mobile number, and college name.'
      });
    }

    const existingCount = await Enquiry.countDocuments({ requestType: 'Demo Request' });
    let seq = existingCount + 1;
    let demoNo = `DEMO-${String(seq).padStart(3, '0')}`;
    while (await Enquiry.exists({ enquiryNo: demoNo })) {
      seq += 1;
      demoNo = `DEMO-${String(seq).padStart(3, '0')}`;
    }

    const demoRequest = await Enquiry.create({
      enquiryNo: demoNo,
      fullName: fullName.trim(),
      email: (email || '').trim().toLowerCase(),
      phone: phone.trim(),
      collegeName: collegeName.trim(),
      city: (city || '').trim(),
      institutionType: (institutionType || 'College / Institute').trim(),
      preferredDate: (preferredDate || '').trim(),
      message: (message || '').trim(),
      requestType: 'Demo Request',
      status: 'New',
      isWebsiteLead: true
    });

    // Real-time Socket.io notification to SuperAdmin panel
    const io = req.app.get('io');
    if (io) {
      io.emit('new_demo_request', demoRequest);
      io.emit('superadmin_notification', {
        id: demoRequest._id,
        type: 'demo_request',
        title: 'New Live Demo Request! 🎯',
        message: `${demoRequest.fullName} from ${demoRequest.collegeName} requested a live demo.`,
        data: demoRequest,
        createdAt: new Date()
      });
    }

    // Best-effort email alert (non-blocking)
    sendEnquiryEmails(demoRequest).catch((mailErr) => {
      console.warn('Demo request email alert skipped:', mailErr?.message || mailErr);
    });

    res.status(201).json({
      success: true,
      message: 'Your live demo request has been submitted! Our team will contact you shortly.',
      data: demoRequest
    });
  } catch (error) {
    console.error('Error creating demo request:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to submit demo request. Please try again.',
      error: error.message
    });
  }
};

// @desc    Get all Live Demo requests for SuperAdmin
// @route   GET /api/demo-requests
// @access  Private / SuperAdmin
exports.getAllDemoRequests = async (req, res) => {
  try {
    const { status, search, limit = 50, page = 1 } = req.query;
    const query = { requestType: 'Demo Request' };

    if (status && status !== 'All') {
      query.status = status;
    }

    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), 'i');
      query.$or = [
        { fullName: rx },
        { email: rx },
        { phone: rx },
        { collegeName: rx },
        { city: rx },
        { enquiryNo: rx }
      ];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.max(1, Number(limit) || 50);

    const [data, total] = await Promise.all([
      Enquiry.find(query)
        .sort({ createdAt: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum)
        .lean(),
      Enquiry.countDocuments(query)
    ]);

    res.json({
      success: true,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
      data
    });
  } catch (error) {
    console.error('Error fetching demo requests:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch demo requests.',
      error: error.message
    });
  }
};

// @desc    Get Live Demo request counts & stats
// @route   GET /api/demo-requests/stats
// @access  Private / SuperAdmin
exports.getDemoRequestStats = async (req, res) => {
  try {
    const baseFilter = { requestType: 'Demo Request' };

    const [total, newCount, contacted, inProgress, converted, closed] = await Promise.all([
      Enquiry.countDocuments(baseFilter),
      Enquiry.countDocuments({ ...baseFilter, status: 'New' }),
      Enquiry.countDocuments({ ...baseFilter, status: 'Contacted' }),
      Enquiry.countDocuments({ ...baseFilter, status: 'In Progress' }),
      Enquiry.countDocuments({ ...baseFilter, status: 'Converted' }),
      Enquiry.countDocuments({ ...baseFilter, status: 'Closed' })
    ]);

    res.json({
      success: true,
      stats: {
        total,
        new: newCount,
        contacted,
        inProgress,
        converted,
        closed
      }
    });
  } catch (error) {
    console.error('Error fetching demo request stats:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch demo request stats.',
      error: error.message
    });
  }
};

// @desc    Update demo request status / schedule / notes
// @route   PATCH /api/demo-requests/:id/status
// @access  Private / SuperAdmin
exports.updateDemoRequestStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes, preferredDate } = req.body;

    const demoRequest = await Enquiry.findOne({ _id: id, requestType: 'Demo Request' });
    if (!demoRequest) {
      return res.status(404).json({
        success: false,
        message: 'Demo request not found.'
      });
    }

    if (status) demoRequest.status = status;
    if (notes !== undefined) demoRequest.notes = notes;
    if (preferredDate !== undefined) demoRequest.preferredDate = preferredDate;
    demoRequest.actionTakenBy = req.superAdmin?.name || 'Super Admin';

    await demoRequest.save();

    res.json({
      success: true,
      message: 'Demo request updated successfully.',
      data: demoRequest
    });
  } catch (error) {
    console.error('Error updating demo request:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update demo request.',
      error: error.message
    });
  }
};

// @desc    Delete a demo request
// @route   DELETE /api/demo-requests/:id
// @access  Private / SuperAdmin
exports.deleteDemoRequest = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await Enquiry.findOneAndDelete({ _id: id, requestType: 'Demo Request' });

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Demo request not found.'
      });
    }

    res.json({
      success: true,
      message: 'Demo request deleted successfully.'
    });
  } catch (error) {
    console.error('Error deleting demo request:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete demo request.',
      error: error.message
    });
  }
};
