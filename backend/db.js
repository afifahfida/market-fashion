require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');

module.exports = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  connectionLimit: Number(process.env.DB_POOL),
  dateStrings: true,
  // MySQL 8 (caching_sha2_password): aman diaktifkan karena server ada di laptop sendiri
  allowPublicKeyRetrieval: ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST),
});
