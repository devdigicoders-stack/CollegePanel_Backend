const { initializeApp, cert, getApps, getApp } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');
const path = require('path');
const fs = require('fs');

let firebaseApp = null;
let messaging = null;

try {
  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
    ? path.resolve(__dirname, '..', process.env.FIREBASE_SERVICE_ACCOUNT_PATH)
    : path.resolve(__dirname, 'firebase-service-account.json');

  if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));

    if (getApps().length === 0) {
      firebaseApp = initializeApp({
        credential: cert(serviceAccount),
        projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount.project_id
      });
      console.log('✅ Firebase Admin SDK initialized successfully for project:', serviceAccount.project_id);
    } else {
      firebaseApp = getApp();
    }
    messaging = getMessaging(firebaseApp);
  } else {
    console.warn('⚠️ Firebase service account file not found at:', serviceAccountPath);
  }
} catch (error) {
  console.error('❌ Error initializing Firebase Admin SDK:', error.message);
}

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token'
]);

const buildStringData = (data = {}) =>
  Object.fromEntries(
    Object.entries(data || {})
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => [k, String(v)])
  );

const buildWebPushConfig = ({ title, body, imageUrl, data = {} }) => ({
  headers: {
    Urgency: 'high',
    TTL: '86400'
  },
  notification: {
    title: String(title || 'DigiCampusPro Notification'),
    body: String(body || ''),
    icon: '/DigiCampus%20Logo.png',
    badge: '/DigiCampus%20Logo.png',
    ...(imageUrl ? { image: String(imageUrl) } : {}),
    tag: String(data?.tag || data?.noticeId || data?.notificationId || data?.assignmentId || data?.materialId || 'digicampus-alert'),
    renotify: true
  },
  fcmOptions: {
    link: String(data?.link || '/')
  }
});

/**
 * Send notification to a single device token
 * @param {string} token - FCM Device registration token
 * @param {Object} payload - { title, body, imageUrl, data }
 */
const sendPushToDevice = async (token, { title, body, imageUrl, data = {} }) => {
  if (!messaging) {
    throw new Error('Firebase Messaging is not initialized');
  }
  const stringData = buildStringData({ ...data, title, body });
  const message = {
    token,
    notification: {
      title: String(title || 'DigiCampusPro Notification'),
      body: String(body || ''),
      ...(imageUrl ? { imageUrl: String(imageUrl) } : {})
    },
    data: stringData,
    webpush: buildWebPushConfig({ title, body, imageUrl, data: stringData })
  };
  return await messaging.send(message);
};

/**
 * Remove dead/unregistered FCM tokens from all user collections
 * @param {string[]} invalidTokens
 */
const pruneInvalidFcmTokens = async (invalidTokens = []) => {
  if (!Array.isArray(invalidTokens) || invalidTokens.length === 0) return;
  try {
    const College = require('../models/College');
    const Student = require('../models/Student');
    const Teacher = require('../models/Teacher');
    const Employee = require('../models/Employee');
    const Admission = require('../models/Admission');
    const pullUpdate = { $pull: { fcmTokens: { $in: invalidTokens } } };
    await Promise.all([
      College.updateMany({ fcmTokens: { $in: invalidTokens } }, pullUpdate),
      Student.updateMany({ fcmTokens: { $in: invalidTokens } }, pullUpdate),
      Teacher.updateMany({ fcmTokens: { $in: invalidTokens } }, pullUpdate),
      Employee.updateMany({ fcmTokens: { $in: invalidTokens } }, pullUpdate),
      Admission.updateMany({ fcmTokens: { $in: invalidTokens } }, pullUpdate)
    ]);
  } catch (err) {
    console.warn('Could not prune invalid FCM tokens:', err.message);
  }
};

/**
 * Send notification to multiple device tokens (automatically chunks >500 and prunes invalid tokens)
 * @param {string[]} tokens - Array of FCM registration tokens
 * @param {Object} payload - { title, body, imageUrl, data }
 */
const sendMulticastPush = async (tokens, { title, body, imageUrl, data = {} }) => {
  if (!messaging) {
    throw new Error('Firebase Messaging is not initialized');
  }
  const uniqueTokens = Array.from(new Set((tokens || []).filter(Boolean)));
  if (uniqueTokens.length === 0) {
    return { successCount: 0, failureCount: 0, invalidTokens: [] };
  }

  const stringData = buildStringData({ ...data, title, body });
  const webpush = buildWebPushConfig({ title, body, imageUrl, data: stringData });

  let totalSuccess = 0;
  let totalFailure = 0;
  const invalidTokens = [];

  for (let i = 0; i < uniqueTokens.length; i += 500) {
    const chunk = uniqueTokens.slice(i, i + 500);
    const res = await messaging.sendEachForMulticast({
      tokens: chunk,
      notification: {
        title: String(title || 'DigiCampusPro Notification'),
        body: String(body || ''),
        ...(imageUrl ? { imageUrl: String(imageUrl) } : {})
      },
      data: stringData,
      webpush
    });
    totalSuccess += res.successCount || 0;
    totalFailure += res.failureCount || 0;
    if (Array.isArray(res.responses)) {
      res.responses.forEach((resp, idx) => {
        if (!resp.success && INVALID_TOKEN_CODES.has(resp.error?.code)) {
          invalidTokens.push(chunk[idx]);
        }
      });
    }
  }

  if (invalidTokens.length > 0) {
    pruneInvalidFcmTokens(invalidTokens).catch(() => {});
  }

  return { successCount: totalSuccess, failureCount: totalFailure, invalidTokens };
};

/**
 * Send notification to a topic (e.g. 'all-students', 'teachers', 'college-123')
 * @param {string} topic - Topic name
 * @param {Object} payload - { title, body, imageUrl, data }
 */
const sendTopicPush = async (topic, { title, body, imageUrl, data = {} }) => {
  if (!messaging) {
    throw new Error('Firebase Messaging is not initialized');
  }
  const stringData = buildStringData({ ...data, title, body });
  const message = {
    topic,
    notification: {
      title: String(title || 'DigiCampusPro Notification'),
      body: String(body || ''),
      ...(imageUrl ? { imageUrl: String(imageUrl) } : {})
    },
    data: stringData,
    webpush: buildWebPushConfig({ title, body, imageUrl, data: stringData })
  };
  return await messaging.send(message);
};

/**
 * Subscribe a token or array of tokens to a topic
 * @param {string|string[]} tokens - Registration token(s)
 * @param {string} topic - Topic name
 */
const subscribeToTopic = async (tokens, topic) => {
  if (!messaging) {
    throw new Error('Firebase Messaging is not initialized');
  }
  const tokenList = Array.isArray(tokens) ? tokens : [tokens];
  return await messaging.subscribeToTopic(tokenList, topic);
};

/**
 * Unsubscribe a token or array of tokens from a topic
 * @param {string|string[]} tokens - Registration token(s)
 * @param {string} topic - Topic name
 */
const unsubscribeFromTopic = async (tokens, topic) => {
  if (!messaging) {
    throw new Error('Firebase Messaging is not initialized');
  }
  const tokenList = Array.isArray(tokens) ? tokens : [tokens];
  return await messaging.unsubscribeFromTopic(tokenList, topic);
};

module.exports = {
  firebaseApp,
  messaging,
  sendPushToDevice,
  sendMulticastPush,
  sendTopicPush,
  subscribeToTopic,
  unsubscribeFromTopic
};
