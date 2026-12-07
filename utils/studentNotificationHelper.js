const Student = require('../models/Student');
const Admission = require('../models/Admission');
const Teacher = require('../models/Teacher');
const Employee = require('../models/Employee');
const LiveNotification = require('../models/LiveNotification');
const { sendMulticastPush, sendTopicPush } = require('../config/firebase');

/**
 * Notify enrolled students about a new assignment or study material
 * Works identically whether created by Teacher or Admin!
 * Sends:
 *  1. Database LiveNotification record for student bell history & unread badge
 *  2. Real-time Socket.IO event with audio chime trigger
 *  3. Firebase Cloud Messaging (FCM) Push (Multicast & Topic) for closed/background screens
 */
const notifyStudentsOfClass = async ({
  collegeId,
  courseName,
  department,
  course,
  branch,
  semester,
  section,
  title,
  message,
  type = 'Assignment',
  link = '/student/assignments',
  extraData = {},
  io,
  connectedUsers
}) => {
  try {
    const targetBranch = (courseName || branch || '').trim();
    const targetDept = (department || course || '').trim();

    // Branch / Course matching: check both branch and course fields
    const branchOr = [];
    if (targetBranch) {
      branchOr.push({ branch: new RegExp(`^${targetBranch}$`, 'i') });
      branchOr.push({ course: new RegExp(`^${targetBranch}$`, 'i') });
      branchOr.push({ branch: new RegExp(targetBranch, 'i') });
    }
    if (targetDept && targetDept.toLowerCase() !== targetBranch.toLowerCase()) {
      branchOr.push({ branch: new RegExp(`^${targetDept}$`, 'i') });
      branchOr.push({ course: new RegExp(`^${targetDept}$`, 'i') });
    }

    const studentQuery = { collegeId, status: 'Active' };
    const admissionQuery = { collegeId, status: { $in: ['Approved', 'Confirmed', 'Admitted', 'Active'] } };

    if (branchOr.length > 0) {
      studentQuery.$or = branchOr;
      admissionQuery.$or = branchOr;
    }

    // Semester and year matching (if semester is specified and not 'All')
    const hasSemesterFilter = semester && semester !== 'All' && semester !== 'All Semesters';
    if (hasSemesterFilter) {
      const semNum = parseInt(String(semester).replace(/[^0-9]/g, ''), 10) || 1;
      const yearMap = { 
        1: ['1st', '1st Year'], 
        2: ['1st', '1st Year'], 
        3: ['2nd', '2nd Year'], 
        4: ['2nd', '2nd Year'], 
        5: ['3rd', '3rd Year'], 
        6: ['3rd', '3rd Year'], 
        7: ['4th', '4th Year'], 
        8: ['4th', '4th Year'] 
      };
      const yearList = yearMap[semNum] || ['1st', '1st Year'];

      const semConditions = [
        { semester: new RegExp(`(^|\\b)Sem(ester)?\\s*0*${semNum}(\\b|$)`, 'i') },
        { semester: semNum },
        { semester: String(semNum) },
        { semester: `${semNum}st` },
        { semester: `${semNum}nd` },
        { semester: `${semNum}rd` },
        { semester: `${semNum}th` },
        { year: { $in: yearList } }
      ];

      studentQuery.$and = [{ $or: semConditions }];
      admissionQuery.$and = [{ $or: semConditions }];
    }

    if (section && section !== 'All' && section !== 'General') {
      const sectionCondition = {
        $or: [
          { section: new RegExp(`^${section.trim()}$`, 'i') },
          { section: { $exists: false } },
          { section: '' },
          { section: null }
        ]
      };
      if (!studentQuery.$and) studentQuery.$and = [];
      studentQuery.$and.push(sectionCondition);

      if (!admissionQuery.$and) admissionQuery.$and = [];
      admissionQuery.$and.push(sectionCondition);
    }

    // Query both Student and Admission collections to ensure enrolled applicants get notified too
    const [students, admissions] = await Promise.all([
      Student.find(studentQuery).select('_id studentName fcmTokens branch course semester section email phone').lean(),
      Admission.find(admissionQuery).select('_id name fcmTokens branch course semester section email phone').lean()
    ]);

    // Consolidate target recipients (by unique id and deduplicate by token)
    const allRecipients = [];
    const seenIds = new Set();
    const allTokens = [];

    (students || []).forEach(s => {
      const idStr = s._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        allRecipients.push({ id: idStr, name: s.studentName });
      }
      if (Array.isArray(s.fcmTokens)) {
        s.fcmTokens.forEach(t => { if (t && !allTokens.includes(t)) allTokens.push(t); });
      }
    });

    (admissions || []).forEach(a => {
      const idStr = a._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        allRecipients.push({ id: idStr, name: a.name });
      }
      if (Array.isArray(a.fcmTokens)) {
        a.fcmTokens.forEach(t => { if (t && !allTokens.includes(t)) allTokens.push(t); });
      }
    });

    if (allRecipients.length === 0) {
      console.log(`ℹ️ No students matched for notification: ${targetBranch} Sem ${semester}`);
      return { count: 0 };
    }

    console.log(`📢 Sending notifications to ${allRecipients.length} matching students for ${type}: "${title}"`);

    // 1. Insert In-App Live Notifications into Database for Bell Menu & Badge
    const notificationsToInsert = allRecipients.map(r => ({
      userId: r.id,
      role: 'Student',
      title,
      message,
      type,
      link,
      isRead: false,
      collegeId
    }));

    await LiveNotification.insertMany(notificationsToInsert);

    // 2. Emit Real-time Socket.IO Events for Open Panels
    if (io) {
      const socketPayload = {
        title,
        message,
        type,
        link,
        collegeId: collegeId.toString(),
        createdAt: new Date(),
        ...extraData
      };

      allRecipients.forEach(r => {
        io.to(`user_${r.id}`).emit('new_student_notification', {
          ...socketPayload,
          studentId: r.id
        });
        io.to(`student_${r.id}`).emit('new_student_notification', {
          ...socketPayload,
          studentId: r.id
        });
        io.to(`user_${r.id}`).emit('new_notification', {
          ...socketPayload,
          studentId: r.id
        });

        if (connectedUsers) {
          const socketId = connectedUsers.get(r.id);
          if (socketId) {
            io.to(socketId).emit('new_student_notification', {
              ...socketPayload,
              studentId: r.id
            });
            io.to(socketId).emit('new_notification', {
              ...socketPayload,
              studentId: r.id
            });
          }
        }
      });

      // Dual-channel targeted broadcast to college room: guarantees real-time reception even if unicast room was delayed
      io.to(`college_${collegeId}`).emit('new_student_notification_broadcast', {
        ...socketPayload,
        recipientIds: allRecipients.map(r => r.id.toString())
      });

      // Broadcast update event so counters & badges update immediately
      io.to(`college_${collegeId}`).emit('student_content_updated', {
        type,
        collegeId: collegeId.toString()
      });
      if (type === 'Assignment') {
        io.to(`college_${collegeId}`).emit('assignments_updated', { collegeId: collegeId.toString() });
      } else if (type === 'StudyMaterial') {
        io.to(`college_${collegeId}`).emit('materials_updated', { collegeId: collegeId.toString() });
      }
    }

    // 3. Send Push Notification via Firebase Cloud Messaging (FCM)
    try {
      const pushPayload = {
        title,
        body: message,
        data: {
          link,
          type,
          collegeId: collegeId.toString(),
          ...Object.fromEntries(Object.entries(extraData).map(([k, v]) => [k, String(v)]))
        }
      };

      if (allTokens.length > 0) {
        console.log(`📱 Sending FCM multicast push to ${allTokens.length} student devices...`);
        await sendMulticastPush(allTokens, pushPayload);
      }

      if (targetBranch) {
        const cleanBranch = targetBranch.toLowerCase().replace(/[^a-z0-9]/g, '_');
        await sendTopicPush(`college_${collegeId}_branch_${cleanBranch}`, pushPayload).catch(() => {});
      } else {
        await sendTopicPush(`college_${collegeId}_students`, pushPayload).catch(() => {});
      }
    } catch (fcmErr) {
      console.warn('⚠️ FCM student push error:', fcmErr.message);
    }

    return { count: allRecipients.length };
  } catch (err) {
    console.error('❌ Error in notifyStudentsOfClass:', err);
    return { error: err.message };
  }
};

const escapeRegex = (val) => String(val || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const cleanTargetValue = (val) => {
  const str = String(val || '').trim();
  if (!str || /^all(\s|$)/i.test(str) || str === 'N/A' || str === '--') return '';
  return str;
};

const buildSemesterMatch = (semesterVal) => {
  const cleanSem = cleanTargetValue(semesterVal);
  if (!cleanSem) return null;

  const semNum = parseInt(cleanSem.replace(/[^0-9]/g, ''), 10);
  if (!semNum || Number.isNaN(semNum)) {
    return { semester: new RegExp(`^${escapeRegex(cleanSem)}$`, 'i') };
  }

  const semRegex = new RegExp(
    `^(?:sem(?:ester)?[\\s\\-_.]*)?0?${semNum}(?:st|nd|rd|th)?(?:[\\s\\-_.]*sem(?:ester)?)?$`,
    'i'
  );
  const yearMap = {
    1: '1st Year', 2: '1st Year',
    3: '2nd Year', 4: '2nd Year',
    5: '3rd Year', 6: '3rd Year',
    7: '4th Year', 8: '4th Year'
  };
  const expectedYear = yearMap[semNum];

  if (expectedYear) {
    return {
      $or: [
        { semester: semRegex },
        {
          $and: [
            { $or: [{ semester: { $exists: false } }, { semester: '' }, { semester: null }] },
            { year: new RegExp(`^${escapeRegex(expectedYear)}$`, 'i') }
          ]
        }
      ]
    };
  }

  return { semester: semRegex };
};

/**
 * Resolve exact target recipients (Students, Approved Admissions, Teachers, Employees)
 * and their deduplicated FCM device tokens using flexible Course / Branch / Semester / Department / Role filters.
 */
const resolveTargetedRecipients = async ({
  collegeId,
  targetAudience = 'All Students',
  department = '',
  courseName = '',
  targetCourse = '',
  targetBranch = '',
  targetSemester = '',
  semester = '',
  postedByRole = '',
  includeAdminAlert = true
}) => {
  const audience = (targetAudience || 'All Students').trim();
  const cVal = cleanTargetValue(targetCourse);
  const bVal = cleanTargetValue(targetBranch);
  const sVal = cleanTargetValue(targetSemester || semester);
  const dVal = cleanTargetValue(department);
  const cnVal = cleanTargetValue(courseName);

  const isEveryone = audience === 'All' || audience === 'Everyone';
  const hasGranularFilter = Boolean(cVal || bVal || sVal || cnVal);

  const isStudentsTargeted =
    isEveryone ||
    audience === 'All Students' ||
    audience.toLowerCase().includes('student') ||
    ['Specific Course', 'Specific Class', 'Specific Branch', 'Specific Semester', 'Targeted Students', 'Specific Department', 'Hostel Residents', 'All Parents'].includes(audience) ||
    hasGranularFilter;

  const isStaffTargeted =
    isEveryone ||
    audience === 'All Staff' ||
    audience.toLowerCase().includes('staff') ||
    audience === 'Specific Department';

  const targetRecipients = [];
  const seenIds = new Set();
  const tokenSet = new Set();
  let studentCount = 0;
  let staffCount = 0;

  // 1. Fetch target students if applicable
  if (isStudentsTargeted) {
    const studentQuery = { collegeId, status: 'Active' };
    const admissionQuery = { collegeId, status: { $in: ['Approved', 'Confirmed', 'Admitted', 'Active'] } };
    const studentAnd = [];
    const admissionAnd = [];

    if (audience === 'Hostel Residents') {
      const HostelAllocation = require('../models/HostelAllocation');
      const activeAllocations = await HostelAllocation.find({ collegeId, status: 'Active' }).select('studentId').lean();
      const residentIds = activeAllocations.map(a => a.studentId).filter(Boolean);
      studentQuery._id = { $in: residentIds };
      admissionQuery._id = { $in: [] };
    }

    const applyFilters =
      audience === 'Targeted Students' ||
      audience === 'Specific Course' ||
      audience === 'Specific Class' ||
      audience === 'Specific Branch' ||
      audience === 'Specific Semester' ||
      audience === 'Specific Department' ||
      audience === 'All Students' ||
      audience === 'All' ||
      audience === 'Hostel Residents';

    if (applyFilters) {
      if (cVal) {
        const courseCond = {
          $or: [
            { course: new RegExp(`^${escapeRegex(cVal)}$`, 'i') },
            { department: new RegExp(`^${escapeRegex(cVal)}$`, 'i') }
          ]
        };
        studentAnd.push(courseCond);
        admissionAnd.push(courseCond);
      }

      if (bVal) {
        const branchCond = {
          $or: [
            { branch: new RegExp(`^${escapeRegex(bVal)}$`, 'i') },
            { department: new RegExp(`^${escapeRegex(bVal)}$`, 'i') }
          ]
        };
        studentAnd.push(branchCond);
        admissionAnd.push(branchCond);
      }

      // Legacy / teacher allocation fallback when explicit targetCourse/targetBranch weren't provided
      if (!cVal && !bVal) {
        if (cnVal && dVal) {
          if (cnVal.toLowerCase() === dVal.toLowerCase()) {
            const sameCond = {
              $or: [
                { branch: new RegExp(`^${escapeRegex(cnVal)}$`, 'i') },
                { course: new RegExp(`^${escapeRegex(cnVal)}$`, 'i') },
                { department: new RegExp(`^${escapeRegex(cnVal)}$`, 'i') }
              ]
            };
            studentAnd.push(sameCond);
            admissionAnd.push(sameCond);
          } else {
            const deptCond = {
              $or: [
                { course: new RegExp(`^${escapeRegex(dVal)}$`, 'i') },
                { branch: new RegExp(`^${escapeRegex(dVal)}$`, 'i') },
                { department: new RegExp(`^${escapeRegex(dVal)}$`, 'i') }
              ]
            };
            const branchCond = {
              $or: [
                { branch: new RegExp(`^${escapeRegex(cnVal)}$`, 'i') },
                { course: new RegExp(`^${escapeRegex(cnVal)}$`, 'i') }
              ]
            };
            studentAnd.push(deptCond, branchCond);
            admissionAnd.push(deptCond, branchCond);
          }
        } else if (cnVal || dVal) {
          const legacyTerm = cnVal || dVal;
          const legacyCond = {
            $or: [
              { branch: new RegExp(`^${escapeRegex(legacyTerm)}$`, 'i') },
              { course: new RegExp(`^${escapeRegex(legacyTerm)}$`, 'i') },
              { department: new RegExp(`^${escapeRegex(legacyTerm)}$`, 'i') }
            ]
          };
          studentAnd.push(legacyCond);
          admissionAnd.push(legacyCond);
        }
      }

      if (sVal) {
        const semCond = buildSemesterMatch(sVal);
        if (semCond) {
          studentAnd.push(semCond);
          admissionAnd.push(semCond);
        }
      }
    }

    if (studentAnd.length > 0) studentQuery.$and = studentAnd;
    if (admissionAnd.length > 0) admissionQuery.$and = admissionAnd;

    const [students, admissions] = await Promise.all([
      Student.find(studentQuery).select('_id studentId studentName course branch semester fcmTokens').lean(),
      Admission.find(admissionQuery).select('_id studentId name course branch semester fcmTokens').lean()
    ]);

    const enrolledStudentCodes = new Set(
      (students || []).map(s => (s.studentId || '').trim()).filter(Boolean)
    );

    (students || []).forEach(s => {
      const idStr = s._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        studentCount += 1;
        targetRecipients.push({ id: idStr, role: 'Student', link: '/student/notices' });
      }
      if (Array.isArray(s.fcmTokens)) {
        s.fcmTokens.forEach(t => { if (t && typeof t === 'string' && t.trim()) tokenSet.add(t.trim()); });
      }
    });

    (admissions || []).forEach(a => {
      if (Array.isArray(a.fcmTokens)) {
        a.fcmTokens.forEach(t => { if (t && typeof t === 'string' && t.trim()) tokenSet.add(t.trim()); });
      }
      const linkedCode = (a.studentId || '').trim();
      if (linkedCode && enrolledStudentCodes.has(linkedCode)) {
        return; // Already represented by an active Student record
      }
      const idStr = a._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        studentCount += 1;
        targetRecipients.push({ id: idStr, role: 'Student', link: '/student/notices' });
      }
    });
  }

  // 2. Fetch target teachers / staff if applicable
  if (isStaffTargeted) {
    const staffQuery = { collegeId };
    const filterDept = dVal || bVal || cVal;
    if (filterDept && audience === 'Specific Department') {
      staffQuery.department = new RegExp(escapeRegex(filterDept), 'i');
    }

    const [teachers, employees] = await Promise.all([
      Teacher.find(staffQuery).select('_id name fcmTokens').lean(),
      Employee.find(staffQuery).select('_id name role fcmTokens').lean()
    ]);

    (teachers || []).forEach(t => {
      const idStr = t._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        staffCount += 1;
        targetRecipients.push({ id: idStr, role: 'Teacher', link: '/teacher-portal/notices' });
      }
      if (Array.isArray(t.fcmTokens)) {
        t.fcmTokens.forEach(tok => { if (tok && typeof tok === 'string' && tok.trim()) tokenSet.add(tok.trim()); });
      }
    });

    (employees || []).forEach(e => {
      const idStr = e._id.toString();
      if (!seenIds.has(idStr)) {
        seenIds.add(idStr);
        staffCount += 1;
        const roleLower = (e.role || '').toLowerCase();
        const empLink = roleLower.includes('warden') ? '/hostel-warden/notices' : '/notice';
        targetRecipients.push({ id: idStr, role: e.role || 'Employee', link: empLink });
      }
      if (Array.isArray(e.fcmTokens)) {
        e.fcmTokens.forEach(tok => { if (tok && typeof tok === 'string' && tok.trim()) tokenSet.add(tok.trim()); });
      }
    });
  }

  // 3. If posted by Teacher, Warden, or Staff, ensure College Admin also gets alerted
  const pRole = (postedByRole || '').toLowerCase();
  const isAdminPoster = pRole === 'college admin' || pRole === 'college_admin' || pRole === 'admin' || pRole === 'principal';
  if (includeAdminAlert && !isAdminPoster) {
    if (!seenIds.has('admin')) {
      seenIds.add('admin');
      targetRecipients.push({ id: 'admin', role: 'college_admin', link: '/notice' });
    }
  }

  return {
    audience,
    isStudentsTargeted,
    isStaffTargeted,
    targetRecipients,
    allTokens: Array.from(tokenSet),
    studentCount,
    staffCount
  };
};

/**
 * Notify students, teachers, and staff about a College Notice / Announcement / Notification
 * Works identically for Admin Notifications, Admin Notices, and Teacher Class Notices!
 */
const notifyAudienceOfNotice = async ({
  collegeId,
  title,
  message,
  targetAudience = 'All Students',
  department = '',
  courseName = '',
  targetCourse = '',
  targetBranch = '',
  targetSemester = '',
  semester = '',
  noticeId = '',
  notifType = 'Notice',
  link = '',
  postedBy = 'College Admin',
  postedByRole = '',
  includeAdminAlert = true,
  io,
  connectedUsers
}) => {
  try {
    const resolved = await resolveTargetedRecipients({
      collegeId,
      targetAudience,
      department,
      courseName,
      targetCourse,
      targetBranch,
      targetSemester,
      semester,
      postedByRole,
      includeAdminAlert
    });

    const { audience, isStudentsTargeted, isStaffTargeted, targetRecipients, allTokens, studentCount, staffCount } = resolved;

    console.log(
      `📢 Notifying ${targetRecipients.length} recipients (${studentCount} students, ${staffCount} staff, ${allTokens.length} FCM devices) for "${title}" (Audience: ${audience})`
    );

    // 1. Save In-App Live Notifications in Database
    if (targetRecipients.length > 0) {
      const notifsToInsert = targetRecipients.map(r => ({
        userId: r.id,
        role: r.role,
        title,
        message,
        type: notifType || 'Notice',
        link: link || r.link,
        isRead: false,
        collegeId
      }));
      await LiveNotification.insertMany(notifsToInsert);
    }

    // 2. Real-time Socket.IO emission
    if (io) {
      const socketPayload = {
        title,
        message,
        type: notifType || 'Notice',
        link: link || '/student/notices',
        noticeId,
        postedBy,
        collegeId: collegeId.toString(),
        createdAt: new Date()
      };

      targetRecipients.forEach(r => {
        const finalLink = link || r.link;
        io.to(`user_${r.id}`).emit('new_student_notification', {
          ...socketPayload,
          link: finalLink,
          recipientId: r.id
        });
        io.to(`student_${r.id}`).emit('new_student_notification', {
          ...socketPayload,
          link: finalLink,
          recipientId: r.id
        });
        io.to(`user_${r.id}`).emit('new_notification', {
          ...socketPayload,
          link: finalLink,
          recipientId: r.id
        });

        if (connectedUsers) {
          const socketId = connectedUsers.get(r.id);
          if (socketId) {
            io.to(socketId).emit('new_student_notification', {
              ...socketPayload,
              link: finalLink,
              recipientId: r.id
            });
            io.to(socketId).emit('new_notification', {
              ...socketPayload,
              link: finalLink,
              recipientId: r.id
            });
          }
        }
      });

      // Dual-channel broadcast with recipient IDs
      io.to(`college_${collegeId}`).emit('new_student_notification_broadcast', {
        ...socketPayload,
        recipientIds: targetRecipients.map(r => r.id.toString())
      });

      // Global refresh events across the college
      io.to(`college_${collegeId}`).emit('notices_updated', { collegeId: collegeId.toString(), noticeId });
      io.to(`college_${collegeId}`).emit('student_content_updated', {
        type: notifType || 'Notice',
        collegeId: collegeId.toString(),
        noticeId
      });
      io.to(`college_${collegeId}`).emit('live-notification', socketPayload);
    }

    // 3. Firebase Cloud Messaging Push (multicast primary; topic fallback if no direct tokens on broad broadcast)
    let pushSentCount = 0;
    let pushFailureCount = 0;
    try {
      const pushTag = String(noticeId || `clg_notif_${Date.now()}`);
      const pushPayload = {
        title,
        body: message || title,
        tag: pushTag,
        data: {
          link: link || '/student/notices',
          type: notifType || 'Notice',
          noticeId: String(noticeId || ''),
          collegeId: collegeId.toString(),
          tag: pushTag
        }
      };

      if (allTokens.length > 0) {
        console.log(`📱 Sending FCM multicast push to ${allTokens.length} devices...`);
        const pushRes = await sendMulticastPush(allTokens, pushPayload);
        pushSentCount = pushRes?.successCount || 0;
        pushFailureCount = pushRes?.failureCount || 0;
      } else if (!cleanTargetValue(targetCourse) && !cleanTargetValue(targetBranch) && !cleanTargetValue(targetSemester || semester)) {
        // Fallback topic push only when no direct device tokens were found for broad targeting
        if (isStudentsTargeted && audience !== 'Hostel Residents') {
          if (audience === 'Specific Department' || audience === 'Specific Course') {
            const cleanTarget = cleanTargetValue(courseName || department).toLowerCase().replace(/[^a-z0-9]/g, '_');
            if (cleanTarget) {
              await sendTopicPush(`college_${collegeId}_branch_${cleanTarget}`, pushPayload).catch(() => {});
            }
          } else {
            await sendTopicPush(`college_${collegeId}_students`, pushPayload).catch(() => {});
          }
        }
        if (isStaffTargeted && audience !== 'Specific Department') {
          await sendTopicPush(`college_${collegeId}_teachers`, pushPayload).catch(() => {});
        }
      }
    } catch (fcmErr) {
      console.warn('⚠️ FCM notice push error:', fcmErr.message);
    }

    return {
      count: targetRecipients.length,
      studentCount,
      staffCount,
      tokenCount: allTokens.length,
      pushSentCount,
      pushFailureCount
    };
  } catch (err) {
    console.error('❌ Error in notifyAudienceOfNotice:', err);
    return { error: err.message };
  }
};

module.exports = {
  notifyStudentsOfClass,
  notifyAudienceOfNotice,
  resolveTargetedRecipients,
  buildSemesterMatch
};
