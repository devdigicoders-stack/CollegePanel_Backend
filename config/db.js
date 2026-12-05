const mongoose = require('mongoose');

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/dct_clg_crm', {
      // Options are no longer needed in mongoose 6+ but good practice if using older versions
    });
    console.log(`MongoDB Connected: ${conn.connection.host}`);

    // Drop legacy global unique index on admissions.appNo if present so uniqueness stays scoped per collegeId
    try {
      const admissionsCollection = conn.connection.db.collection('admissions');
      const indexes = await admissionsCollection.indexes();
      if (indexes.some((idx) => idx.name === 'appNo_1')) {
        await admissionsCollection.dropIndex('appNo_1');
        console.log('Dropped legacy global index admissions.appNo_1');
      }
    } catch (indexErr) {
      console.warn('Admissions index check skipped:', indexErr.message);
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
