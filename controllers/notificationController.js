const Notification = require('../models/Notification');

const collegeFilter = (req) => ({ collegeId: req.college._id });

exports.getNotifications = async (req, res) => {
  try {
    const { page = 1, limit = 10, status, type, audience, search } = req.query;
    const filter = collegeFilter(req);
    if (status && status !== 'All') filter.status = status;
    if (type && type !== 'All Types') filter.type = type;
    if (audience && audience !== 'All Audiences') filter.audience = audience;
    if (search && search !== '') {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { publishedBy: { $regex: search, $options: 'i' } },
        { notificationId: { $regex: search, $options: 'i' } },
        { audience: { $regex: search, $options: 'i' } }
      ];
    }
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const [data, total] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .select('-__v')
        .lean(),
      Notification.countDocuments(filter)
    ]);
    res.json({ data, total, page: parseInt(page), limit: parseInt(limit), pages: Math.ceil(total / parseInt(limit)) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.createNotification = async (req, res) => {
  try {
    const {
      notificationId,
      title,
      message,
      audience,
      targetAudience,
      type,
      publishedBy,
      dateOfPublishing,
      status,
      targetCourse,
      targetBranch,
      targetSemester,
      targetDepartment,
      department,
      link
    } = req.body;

    if (!title || !String(title).trim()) {
      return res.status(400).json({ message: 'Notification title is required' });
    }

    let finalNotificationId = (notificationId && String(notificationId).trim()) || `NOTIF-${Date.now().toString().slice(-6)}`;
    const existing = await Notification.findOne({ notificationId: finalNotificationId, collegeId: req.college._id });
    if (existing) {
      if (notificationId) {
        return res.status(400).json({ message: 'Notification ID already exists' });
      }
      finalNotificationId = `NOTIF-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
    }

    const resolvedPublishedBy =
      (publishedBy && String(publishedBy).trim()) ||
      req.employee?.name ||
      req.teacher?.name ||
      req.college?.adminName ||
      req.college?.collegeName ||
      'College Admin';

    const resolvedAudience = audience || targetAudience || 'All';
    const resolvedDept = targetDepartment || department || '';
    const finalStatus = status || 'Published';

    const payload = {
      notificationId: finalNotificationId,
      title: String(title).trim(),
      message: message ? String(message).trim() : String(title).trim(),
      audience: resolvedAudience,
      type: type || 'Announcement',
      publishedBy: resolvedPublishedBy,
      publishedById: req.employee?._id || req.teacher?._id || req.college?._id || null,
      dateOfPublishing: dateOfPublishing ? new Date(dateOfPublishing) : new Date(),
      status: finalStatus,
      targetCourse: targetCourse || '',
      targetBranch: targetBranch || '',
      targetSemester: targetSemester || '',
      targetDepartment: resolvedDept,
      link: link || '',
      collegeId: req.college._id
    };

    const notification = await Notification.create(payload);

    let delivery = null;
    if (finalStatus === 'Published') {
      const { notifyAudienceOfNotice } = require('../utils/studentNotificationHelper');
      delivery = await notifyAudienceOfNotice({
        collegeId: req.college._id,
        title: payload.type === 'Urgent Alert' ? `🚨 Urgent: ${payload.title}` : `🔔 ${payload.title}`,
        message: payload.message,
        targetAudience: resolvedAudience,
        department: resolvedDept,
        targetCourse: payload.targetCourse,
        targetBranch: payload.targetBranch,
        targetSemester: payload.targetSemester,
        noticeId: payload.notificationId,
        notifType: payload.type,
        link: payload.link,
        postedBy: resolvedPublishedBy,
        postedByRole: req.employee?.role || (req.teacher ? 'Teacher' : (req.userRole || 'College Admin')),
        includeAdminAlert: false,
        io: req.app.get('io'),
        connectedUsers: req.app.get('connectedUsers')
      });

      if (delivery && !delivery.error) {
        notification.recipientCount = delivery.count || 0;
        notification.pushSentCount = delivery.pushSentCount || 0;
        await notification.save();
      }
    }

    res.status(201).json({ ...notification.toObject(), delivery });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.sendTargetedNotification = async (req, res) => {
  req.body = { ...req.body, status: req.body?.status || 'Published' };
  return exports.createNotification(req, res);
};

exports.previewTargetCount = async (req, res) => {
  try {
    const {
      targetAudience,
      audience,
      targetCourse,
      targetBranch,
      targetSemester,
      semester,
      targetDepartment,
      department
    } = req.body || {};

    const { resolveTargetedRecipients } = require('../utils/studentNotificationHelper');
    const resolved = await resolveTargetedRecipients({
      collegeId: req.college._id,
      targetAudience: targetAudience || audience || 'All',
      department: targetDepartment || department || '',
      targetCourse: targetCourse || '',
      targetBranch: targetBranch || '',
      targetSemester: targetSemester || semester || '',
      postedByRole: 'College Admin',
      includeAdminAlert: false
    });

    res.json({
      studentCount: resolved.studentCount,
      staffCount: resolved.staffCount,
      totalRecipients: resolved.targetRecipients.length,
      deviceTokensCount: resolved.allTokens.length
    });
  } catch (error) {
    res.status(500).json({ message: 'Failed to preview target count', error: error.message });
  }
};

exports.getNotificationById = async (req, res) => {
  try {
    const notification = await Notification.findOne({ _id: req.params.id, ...collegeFilter(req) }).select('-__v');
    if (!notification) return res.status(404).json({ message: 'Notification not found' });
    res.json(notification);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.updateNotification = async (req, res) => {
  try {
    const existing = await Notification.findOne({ _id: req.params.id, ...collegeFilter(req) });
    if (!existing) return res.status(404).json({ message: 'Notification not found' });

    const wasAlreadyPublished = existing.status === 'Published';
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, ...collegeFilter(req) },
      req.body,
      { returnDocument: 'after', runValidators: true }
    ).select('-__v');

    if (notification.status === 'Published' && (!wasAlreadyPublished || req.body?.resend === true)) {
      try {
        const { notifyAudienceOfNotice } = require('../utils/studentNotificationHelper');
        const delivery = await notifyAudienceOfNotice({
          collegeId: req.college._id,
          title: notification.type === 'Urgent Alert' ? `🚨 Urgent: ${notification.title}` : `🔔 ${notification.title}`,
          message: notification.message || notification.title,
          targetAudience: notification.audience || 'All',
          department: notification.targetDepartment || '',
          targetCourse: notification.targetCourse || '',
          targetBranch: notification.targetBranch || '',
          targetSemester: notification.targetSemester || '',
          noticeId: notification.notificationId,
          notifType: notification.type || 'Announcement',
          link: notification.link || '',
          postedBy: notification.publishedBy || 'College Admin',
          postedByRole: req.userRole || 'College Admin',
          includeAdminAlert: false,
          io: req.app.get('io'),
          connectedUsers: req.app.get('connectedUsers')
        });
        if (delivery && !delivery.error) {
          notification.recipientCount = delivery.count || 0;
          notification.pushSentCount = delivery.pushSentCount || 0;
          await notification.save();
        }
      } catch (notifErr) {
        console.error('Error notifying audience on notification update:', notifErr.message);
      }
    }

    res.json({ message: 'Notification updated successfully', notification });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.deleteNotification = async (req, res) => {
  try {
    const notification = await Notification.findOneAndDelete({ _id: req.params.id, ...collegeFilter(req) });
    if (!notification) return res.status(404).json({ message: 'Notification not found' });
    res.json({ message: 'Notification deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getNotificationStats = async (req, res) => {
  try {
    const { type } = req.query;
    const filter = collegeFilter(req);
    if (type && type !== 'All Types') filter.type = type;

    const [total, published, draft] = await Promise.all([
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...filter, status: 'Published' }),
      Notification.countDocuments({ ...filter, status: 'Draft' })
    ]);

    res.json({
      data: { total, published, draft }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// @desc    Register FCM Device Token for Web Push Notifications
// @route   POST /api/notifications/fcm-token
// @access  Private (collegeProtect)
exports.registerFCMToken = async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!token) {
      return res.status(400).json({ message: 'FCM Token is required' });
    }

    const College = require('../models/College');
    const Employee = require('../models/Employee');
    const Student = require('../models/Student');
    const Admission = require('../models/Admission');
    const Teacher = require('../models/Teacher');
    const { subscribeToTopic } = require('../config/firebase');

    const collegeId = req.college?._id;
    const cleanTopicSeg = (val) => String(val || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '_');

    if (req.college && (req.userRole === 'college_admin' || (!req.employee && !req.teacher && !req.student))) {
      await College.findByIdAndUpdate(collegeId, {
        $addToSet: { fcmTokens: token }
      });
    }
    
    if (req.employee) {
      await Employee.findByIdAndUpdate(req.employee._id, {
        $addToSet: { fcmTokens: token }
      });
    }

    if (req.teacher) {
      await Teacher.findByIdAndUpdate(req.teacher._id, {
        $addToSet: { fcmTokens: token }
      });
    }

    if (req.student) {
      await Student.findByIdAndUpdate(req.student._id, {
        $addToSet: { fcmTokens: token }
      });
      if (req.student.isApplicant) {
        await Admission.findByIdAndUpdate(req.student._id, {
          $addToSet: { fcmTokens: token }
        });
      }
    }

    // Automatically subscribe this device token to relevant topics (including course/branch/semester/dept)
    if (collegeId) {
      try {
        const topicJobs = [subscribeToTopic(token, `college_${collegeId}`)];

        if (req.student) {
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_students`));
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_student_${req.student._id}`));
          if (req.student.course) {
            topicJobs.push(subscribeToTopic(token, `college_${collegeId}_course_${cleanTopicSeg(req.student.course)}`));
          }
          if (req.student.branch) {
            topicJobs.push(subscribeToTopic(token, `college_${collegeId}_branch_${cleanTopicSeg(req.student.branch)}`));
          }
          if (req.student.semester) {
            const semNum = parseInt(String(req.student.semester).replace(/[^0-9]/g, ''), 10);
            if (semNum) topicJobs.push(subscribeToTopic(token, `college_${collegeId}_sem_${semNum}`));
          }
        } else if (req.teacher) {
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_teachers`));
          if (req.teacher.department) {
            String(req.teacher.department).split(',').map(d => cleanTopicSeg(d)).filter(Boolean).forEach(deptSeg => {
              topicJobs.push(subscribeToTopic(token, `college_${collegeId}_dept_${deptSeg}`));
            });
          }
        } else if (req.employee) {
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_staff`));
          if (req.employee.department) {
            String(req.employee.department).split(',').map(d => cleanTopicSeg(d)).filter(Boolean).forEach(deptSeg => {
              topicJobs.push(subscribeToTopic(token, `college_${collegeId}_dept_${deptSeg}`));
            });
          }
        } else {
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_admissions`));
          topicJobs.push(subscribeToTopic(token, `college_${collegeId}_staff`));
        }

        await Promise.allSettled(topicJobs);
      } catch (topicErr) {
        console.warn('⚠️ Could not subscribe token to topic:', topicErr.message);
      }
    }

    res.status(200).json({ success: true, message: 'FCM Token registered and subscribed successfully' });
  } catch (error) {
    console.error('Error registering FCM token:', error);
    res.status(500).json({ message: 'Error registering FCM token', error: error.message });
  }
};

// @desc    Get live in-app notifications for Admin / Staff
// @route   GET /api/notifications/live
// @access  Private (collegeProtect)
exports.getLiveNotifications = async (req, res) => {
  try {
    const LiveNotification = require('../models/LiveNotification');
    const collegeId = req.college?._id;

    let query = { collegeId };
    if (req.userRole === 'college_admin' || req.userRole === 'Principal') {
      query.$or = [
        { userId: 'admin' },
        { role: 'Admin' },
        { role: 'college_admin' },
        { userId: collegeId?.toString() }
      ];
    } else if (req.employee) {
      query.$or = [
        { userId: req.employee._id.toString() },
        { role: req.employee.role }
      ];
    } else if (req.teacher) {
      query.$or = [
        { userId: req.teacher._id.toString() },
        { role: 'Teacher' }
      ];
    } else if (req.student) {
      query.userId = req.student._id.toString();
    } else {
      query.$or = [
        { userId: 'admin' },
        { role: 'Admin' },
        { role: 'college_admin' },
        { userId: collegeId?.toString() }
      ];
    }

    const notifications = await LiveNotification.find(query)
      .sort({ createdAt: -1 })
      .limit(30);

    res.status(200).json(notifications);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching live notifications', error: error.message });
  }
};

// @desc    Mark live notifications as read
// @route   PUT /api/notifications/live/mark-read
// @access  Private (collegeProtect)
exports.markLiveNotificationsRead = async (req, res) => {
  try {
    const LiveNotification = require('../models/LiveNotification');
    const collegeId = req.college?._id;
    const { id } = req.body || {};

    if (id) {
      await LiveNotification.updateOne({ _id: id, collegeId }, { $set: { isRead: true } });
      return res.status(200).json({ message: 'Notification marked as read' });
    }

    let query = { collegeId, isRead: false };
    if (req.userRole === 'college_admin' || req.userRole === 'Principal') {
      query.$or = [
        { userId: 'admin' },
        { role: 'Admin' },
        { role: 'college_admin' },
        { userId: collegeId?.toString() }
      ];
    } else if (req.employee) {
      query.$or = [
        { userId: req.employee._id.toString() },
        { role: req.employee.role }
      ];
    } else if (req.teacher) {
      query.userId = req.teacher._id.toString();
    } else if (req.student) {
      query.userId = req.student._id.toString();
    } else {
      query.$or = [
        { userId: 'admin' },
        { role: 'Admin' },
        { role: 'college_admin' },
        { userId: collegeId?.toString() }
      ];
    }

    await LiveNotification.updateMany(query, { $set: { isRead: true } });
    res.status(200).json({ message: 'Notifications marked as read' });
  } catch (error) {
    res.status(500).json({ message: 'Error marking notifications read', error: error.message });
  }
};

// @desc    Send test push notification to current caller's devices (or college topic fallback)
// @route   POST /api/notifications/test-push
// @access  Private (collegeProtect)
exports.testPushNotification = async (req, res) => {
  try {
    const { sendMulticastPush, sendTopicPush } = require('../config/firebase');
    const College = require('../models/College');
    const Employee = require('../models/Employee');
    const Student = require('../models/Student');
    const Teacher = require('../models/Teacher');
    const collegeId = req.college?._id;

    const tokenSet = new Set();
    if (typeof req.body?.token === 'string' && req.body.token.trim()) {
      tokenSet.add(req.body.token.trim());
    }

    if (req.student) {
      const sDoc = await Student.findById(req.student._id).select('fcmTokens').lean();
      (sDoc?.fcmTokens || []).forEach(t => t && tokenSet.add(t));
    } else if (req.teacher) {
      const tDoc = await Teacher.findById(req.teacher._id).select('fcmTokens').lean();
      (tDoc?.fcmTokens || []).forEach(t => t && tokenSet.add(t));
    } else if (req.employee) {
      const eDoc = await Employee.findById(req.employee._id).select('fcmTokens').lean();
      (eDoc?.fcmTokens || []).forEach(t => t && tokenSet.add(t));
    } else if (req.college) {
      const cDoc = await College.findById(req.college._id).select('fcmTokens').lean();
      (cDoc?.fcmTokens || []).forEach(t => t && tokenSet.add(t));
    }

    const targetTokens = Array.from(tokenSet);
    const link = req.student ? '/student/notices' : (req.teacher ? '/teacher-portal/notices' : '/notifications');
    const pushPayload = {
      title: '🔔 Test Notification from College ERP',
      body: 'FCM Web Push is active and works even when this tab is closed!',
      tag: `test_push_${Date.now()}`,
      data: {
        link,
        type: 'TEST',
        collegeId: String(collegeId || '')
      }
    };

    let result;
    if (targetTokens.length > 0) {
      result = await sendMulticastPush(targetTokens, pushPayload);
    } else {
      result = await sendTopicPush(`college_${collegeId}`, pushPayload);
    }

    res.status(200).json({
      success: true,
      message: targetTokens.length > 0
        ? `Test push dispatched to ${targetTokens.length} registered device(s)`
        : 'Test push sent to college broadcast topic',
      targetTokensCount: targetTokens.length,
      result
    });
  } catch (error) {
    res.status(500).json({ message: 'Error sending test push', error: error.message });
  }
};

