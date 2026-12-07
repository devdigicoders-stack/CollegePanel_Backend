require('dotenv').config();
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const path = require('path');
const connectDB = require('./config/db');

const app = express();

// Enable gzip/deflate compression for all API responses and static assets
app.use(compression({ threshold: 512 }));

// Connect to Database
connectDB();

// Middleware
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:3000',
  'https://college-panel-admin.vercel.app',
  'https://college-panel-super-admin.vercel.app',
  'https://admin.digicampuspro.com',
  'https://superadmin.digicampuspro.com',
  'https://digicampuspro.com',
  'https://www.digicampuspro.com',
  'http://digicampuspro.com',
  'http://www.digicampuspro.com',
  'https://collegeerp.thedigicoders.com'
];

const isAllowedOrigin = (origin) => {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/$/, '');
  if (allowedOrigins.includes(cleanOrigin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleanOrigin)) return true;
  if (/^https?:\/\/([a-z0-9-]+\.)*digicampuspro\.com$/i.test(cleanOrigin)) return true;
  if (/^https?:\/\/([a-z0-9-]+\.)*thedigicoders\.com$/i.test(cleanOrigin)) return true;
  return false;
};

app.use(cors({
  origin: function (origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files (like profile images) with browser caching
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  maxAge: '7d',
  etag: true
}));

// Routes
const indexRoutes = require('./routes/index');
const superAdminRoutes = require('./routes/superAdminRoutes');
const superAdminAcademicsRoutes = require('./routes/superAdminAcademicsRoutes');
const collegeRoutes = require('./routes/collegeRoutes');
const reportRoutes = require('./routes/reportRoutes');
const collegeAdminAuthRoutes = require('./routes/collegeAdminAuthRoutes');
const studentRoutes = require('./routes/studentRoutes');
const admissionRoutes = require('./routes/admissionRoutes');
const academicsRoutes = require('./routes/academicsRoutes');
const teacherRoutes = require('./routes/teacherRoutes');
const teacherPortalRoutes = require('./routes/teacherPortalRoutes');
const designationRoutes = require('./routes/designationRoutes');
const roleRoutes = require('./routes/roleRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const libraryRoutes = require('./routes/libraryRoutes');
const hostelRoutes = require('./routes/hostelRoutes');
const securityRoutes = require('./routes/securityRoutes');
const studentPortalRoutes = require('./routes/studentPortalRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const assignmentRoutes = require('./routes/assignmentRoutes');
const noticeRoutes = require('./routes/noticeRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const complaintRoutes = require('./routes/complaintRoutes');
const placementRoutes = require('./routes/placementRoutes');
const messRoutes = require('./routes/messRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const studyMaterialRoutes = require('./routes/studyMaterialRoutes');
const upgradeRequestRoutes = require('./routes/upgradeRequestRoutes');
const enquiryRoutes = require('./routes/enquiryRoutes');
const demoRequestRoutes = require('./routes/demoRequestRoutes');

app.use('/api', indexRoutes);
app.use('/api/enquiries', enquiryRoutes);
app.use('/api/demo-requests', demoRequestRoutes);
app.use('/api/upgrade-requests', upgradeRequestRoutes);
app.use('/api/superadmin', superAdminRoutes);
app.use('/api/superadmin/academics', superAdminAcademicsRoutes);
app.use('/api/colleges', collegeRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/college-admin', collegeAdminAuthRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/admissions', admissionRoutes);
app.use('/api/academics', academicsRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/teacher-portal', teacherPortalRoutes);
app.use('/api/designations', designationRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/report', reportRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/mess', messRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/student-portal', studentPortalRoutes);
app.use('/api/dashboard', dashboardRoutes);

app.use('/api/employees', employeeRoutes);
app.use('/api/hostel', hostelRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/notices', noticeRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/placement', placementRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/study-materials', studyMaterialRoutes);

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  if (err.name === 'MulterError') {
    const maxSizeMB = req.uploadMaxSizeMB || 10;
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? `Uploaded file is too large. Maximum allowed size is ${maxSizeMB}MB.`
      : err.message;
    return res.status(400).json({ message, error: err.message });
  }
  res.status(500).json({ message: 'Internal Server Error', error: err.message });
});

const PORT = process.env.PORT || 5000;

const http = require('http');
const { Server } = require('socket.io');

const server = http.createServer(app);

// Setup Socket.io
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) callback(null, true);
      else callback(new Error('Not allowed by CORS'));
    },
    methods: ['GET', 'POST'],
    credentials: true
  }
});

// Store connected users: userId -> socketId, plus O(1) reverse map socketId -> userId
const connectedUsers = new Map();
const socketToUser = new Map();

io.on('connection', (socket) => {
  socket.on('register', (userId) => {
    if (userId) {
      const uIdStr = String(userId);
      connectedUsers.set(uIdStr, socket.id);
      socketToUser.set(socket.id, uIdStr);
      socket.join(`user_${uIdStr}`);
      socket.join(`student_${uIdStr}`);
    }
  });

  socket.on('join_college', (collegeId) => {
    if (collegeId) {
      socket.join(`college_${collegeId}`);
    }
  });

  socket.on('disconnect', () => {
    const userId = socketToUser.get(socket.id);
    if (userId) {
      socketToUser.delete(socket.id);
      if (connectedUsers.get(userId) === socket.id) {
        connectedUsers.delete(userId);
      }
    }
  });
});

// Make io accessible to routes via req.app.get('io')
app.set('io', io);
// Make connectedUsers accessible via req.app.get('connectedUsers')
app.set('connectedUsers', connectedUsers);

server.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
