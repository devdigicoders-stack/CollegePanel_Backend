const mongoose = require('mongoose');

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/dct_clg_crm', {
      maxPoolSize: 20,
      minPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000
    });
    console.log(`MongoDB Connected: ${conn.connection.host}`);

    // Drop legacy global single-field unique indexes on multi-tenant collections
    // in parallel so startup stays fast and uniqueness remains scoped per collegeId.
    try {
      const legacyIndexesByCollection = {
        admissions: ['appNo_1'],
        students: ['studentId_1', 'username_1'],
        employees: ['empId_1', 'username_1'],
        teachers: ['empId_1', 'username_1'],
        librarytransactions: ['transactionId_1'],
        librarylostdamageds: ['caseNo_1'],
        librarybooks: ['accessionNo_1'],
        complaints: ['complaintId_1'],
        notifications: ['notificationId_1']
      };

      const existingCols = new Set(
        (await conn.connection.db.listCollections().toArray()).map((c) => c.name)
      );

      await Promise.all(
        Object.entries(legacyIndexesByCollection)
          .filter(([colName]) => existingCols.has(colName))
          .map(async ([colName, legacyNames]) => {
            const col = conn.connection.db.collection(colName);
            const indexes = await col.indexes();
            const toDrop = legacyNames.filter((name) => indexes.some((idx) => idx.name === name));
            await Promise.all(
              toDrop.map((name) => col.dropIndex(name).catch(() => {}))
            );
          })
      );

      // Ensure sparse/partial per-college username index exists on students
      const Student = require('../models/Student');
      await Student.createIndexes();
    } catch (indexErr) {
      console.warn('Index cleanup skipped:', indexErr.message);
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
