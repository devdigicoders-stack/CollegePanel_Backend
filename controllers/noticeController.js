const Notice = require('../models/Notice');

const collegeFilter = (req) => ({ collegeId: req.college._id });

exports.getNotices = async (req, res) => {
  try {
    const { page = 1, limit = 10, status, targetAudience, search } = req.query;
    const filter = collegeFilter(req);
    if (status && status !== 'All') filter.status = status;
    if (targetAudience && targetAudience !== 'All Audiences') filter.targetAudience = targetAudience;
    if (search && search !== '') {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { postedBy: { $regex: search, $options: 'i' } },
        { noticeId: { $regex: search, $options: 'i' } },
        { targetAudience: { $regex: search, $options: 'i' } }
      ];
    }
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.max(1, parseInt(limit) || 10);
    const skip = (pageNum - 1) * limitNum;
    const [data, total] = await Promise.all([
      Notice.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .select('-__v')
        .lean(),
      Notice.countDocuments(filter)
    ]);
    res.json({ data, total, page: pageNum, limit: limitNum, pages: Math.max(1, Math.ceil(total / limitNum)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.createNotice = async (req, res) => {
  try {
    const {
      noticeId,
      title,
      targetAudience,
      postedBy,
      postedByRole,
      department,
      targetCourse,
      targetBranch,
      targetSemester,
      dateOfPublishing,
      details,
      status,
      link
    } = req.body;

    const resolvedPostedBy = (postedBy && postedBy.trim()) ||
      (req.employee?.name || req.teacher?.name || req.college?.adminName || req.college?.collegeName || req.superAdmin?.name || 'College Admin');
    
    const resolvedPostedByRole = (postedByRole && postedByRole.trim()) ||
      (req.employee?.role || (req.teacher ? (req.teacher.designation || 'Teacher') : (req.userRole === 'college_admin' ? 'College Admin' : (req.userRole === 'Teacher Role' ? 'Teacher' : (req.userRole || 'College Admin')))));

    const resolvedPostedById = req.employee?._id || req.teacher?._id || req.college?._id || req.superAdmin?._id || null;
    
    const resolvedDateOfPublishing = dateOfPublishing ? new Date(dateOfPublishing) : new Date();

    let finalNoticeId = (noticeId && noticeId.trim()) || `NOT-${Date.now().toString().slice(-6)}`;
    const existing = await Notice.findOne({ noticeId: finalNoticeId, collegeId: req.college._id });
    if (existing) {
      finalNoticeId = `NOT-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
    }
    
    let pdfs = [];
    let images = [];
    if (req.files) {
      if (req.files['pdfs'] && req.files['pdfs'].length > 0) {
        pdfs = req.files['pdfs'].map(file => `/uploads/notices/${file.filename}`);
      }
      if (req.files['images'] && req.files['images'].length > 0) {
        images = req.files['images'].map(file => `/uploads/notices/${file.filename}`);
      }
    }
    
    const resolvedDept = (department || targetBranch || targetCourse || '').trim();
    const payload = {
      noticeId: finalNoticeId,
      title,
      targetAudience: targetAudience || 'All Students',
      postedBy: resolvedPostedBy,
      postedById: resolvedPostedById,
      postedByRole: resolvedPostedByRole,
      department: resolvedDept,
      targetCourse: (targetCourse || '').trim(),
      targetBranch: (targetBranch || '').trim(),
      targetSemester: (targetSemester || '').trim(),
      dateOfPublishing: resolvedDateOfPublishing,
      details,
      link,
      status: status || 'Published',
      pdfs,
      images,
      collegeId: req.college._id
    };
    const notice = await Notice.create(payload);

    // 🔔 REAL-TIME LIVE NOTIFICATION + SOUND + FCM PUSH FOR NOTICE
    if (notice.status === 'Published') {
      try {
        const io = req.app.get('io');
        const connectedUsers = req.app.get('connectedUsers');
        const { notifyAudienceOfNotice } = require('../utils/studentNotificationHelper');
        
        await notifyAudienceOfNotice({
          collegeId: req.college._id,
          title: `📢 Notice: ${title}`,
          message: details ? (details.length > 120 ? `${details.slice(0, 117)}...` : details) : title,
          targetAudience: payload.targetAudience,
          department: payload.department,
          targetCourse: payload.targetCourse,
          targetBranch: payload.targetBranch,
          targetSemester: payload.targetSemester,
          noticeId: notice.noticeId,
          postedBy: resolvedPostedBy,
          postedByRole: resolvedPostedByRole,
          io,
          connectedUsers
        });
      } catch (notifErr) {
        console.error('Error notifying audience of notice:', notifErr.message);
      }
    }

    res.status(201).json(notice);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getNoticeById = async (req, res) => {
  try {
    const notice = await Notice.findOne({ _id: req.params.id, ...collegeFilter(req) }).select('-__v');
    if (!notice) return res.status(404).json({ message: 'Notice not found' });
    res.json(notice);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.updateNotice = async (req, res) => {
  try {
    const existingNotice = await Notice.findOne({ _id: req.params.id, ...collegeFilter(req) });
    if (!existingNotice) return res.status(404).json({ message: 'Notice not found' });

    const wasAlreadyPublished = existingNotice.status === 'Published';
    const payload = { ...req.body };
    if (req.files) {
      if (req.files['pdfs'] && req.files['pdfs'].length > 0) {
        payload.pdfs = [
          ...(existingNotice.pdfs || []),
          ...req.files['pdfs'].map(file => `/uploads/notices/${file.filename}`)
        ];
      }
      if (req.files['images'] && req.files['images'].length > 0) {
        payload.images = [
          ...(existingNotice.images || []),
          ...req.files['images'].map(file => `/uploads/notices/${file.filename}`)
        ];
      }
    }
    
    const notice = await Notice.findOneAndUpdate(
      { _id: req.params.id, ...collegeFilter(req) },
      payload,
      { returnDocument: 'after', runValidators: true }
    ).select('-__v');

    if (notice.status === 'Published' && !wasAlreadyPublished) {
      try {
        const io = req.app.get('io');
        const connectedUsers = req.app.get('connectedUsers');
        const { notifyAudienceOfNotice } = require('../utils/studentNotificationHelper');
        
        await notifyAudienceOfNotice({
          collegeId: req.college._id,
          title: `📢 Notice: ${notice.title}`,
          message: notice.details ? (notice.details.length > 120 ? `${notice.details.slice(0, 117)}...` : notice.details) : notice.title,
          targetAudience: notice.targetAudience,
          department: notice.department,
          targetCourse: notice.targetCourse,
          targetBranch: notice.targetBranch,
          targetSemester: notice.targetSemester,
          noticeId: notice.noticeId,
          postedBy: notice.postedBy,
          postedByRole: notice.postedByRole || 'College Admin',
          io,
          connectedUsers
        });
      } catch (notifErr) {
        console.error('Error notifying audience of updated notice:', notifErr.message);
      }
    }

    res.json({ message: 'Notice updated successfully', notice });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.deleteNotice = async (req, res) => {
  try {
    const notice = await Notice.findOneAndDelete({ _id: req.params.id, ...collegeFilter(req) });
    if (!notice) return res.status(404).json({ message: 'Notice not found' });
    res.json({ message: 'Notice deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getNoticeStats = async (req, res) => {
  try {
    const { targetAudience } = req.query;
    const filter = collegeFilter(req);
    if (targetAudience && targetAudience !== 'All Audiences') filter.targetAudience = targetAudience;

    const [total, published, draft] = await Promise.all([
      Notice.countDocuments(filter),
      Notice.countDocuments({ ...filter, status: 'Published' }),
      Notice.countDocuments({ ...filter, status: 'Draft' })
    ]);

    res.json({
      data: { total, published, draft }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
