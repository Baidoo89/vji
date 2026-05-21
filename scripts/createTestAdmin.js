#!/usr/bin/env node
/*
  createTestAdmin.js
  - If MONGODB_URI is provided in env, uses it to create an admin user
  - Otherwise starts an in-memory MongoDB for demo, creates admin, then launches the server
*/

const path = require('path');
const { spawn } = require('child_process');

async function main() {
  const useProvided = !!process.env.MONGODB_URI;
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@example.com';
  const adminPassword = process.env.ADMIN_PASSWORD || 'Password123!';
  const adminName = process.env.ADMIN_NAME || 'Demo Admin';

  if (!useProvided) {
    console.log('[seed] No MONGODB_URI provided — using in-memory MongoDB for demo.');
  }

  // Lazy require to avoid loading mongoose before we set MONGODB_URI for child server
  const mongoose = require('mongoose');

  let mongod;
  if (!useProvided) {
    try {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      mongod = await MongoMemoryServer.create();
      const uri = mongod.getUri();
      process.env.MONGODB_URI = uri;
      console.log('[seed] In-memory MongoDB running at', uri);
    } catch (err) {
      console.error('[seed] Failed to start in-memory MongoDB. Install mongodb-memory-server or provide MONGODB_URI.');
      console.error(err.message || err);
      process.exit(1);
    }
  }

  const connectDB = async () => {
    try {
      await mongoose.connect(process.env.MONGODB_URI, { autoIndex: true });
      console.log('✓ Connected to MongoDB');
    } catch (err) {
      console.error('✗ MongoDB connection failed:', err.message || err);
      process.exit(1);
    }
  };

  await connectDB();

  // Create admin user if missing
  const User = require('../src/models/User');

  const existing = await User.findOne({ email: adminEmail }).select('+password').lean();
  if (existing) {
    console.log('[seed] Admin user already exists:', adminEmail);
  } else {
    const u = new User({ email: adminEmail, password: adminPassword, name: adminName, role: 'admin' });
    await u.save();
    console.log('[seed] Created admin user:');
    console.log('  email:', adminEmail);
    console.log('  password:', adminPassword);
  }

  // Launch the server (child process) so this script can keep the in-memory Mongo alive
  console.log('[seed] Starting backend server...');

  const serverCwd = path.join(__dirname, '..');
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: serverCwd,
    env: { ...process.env },
    stdio: 'inherit',
  });

  child.on('exit', async (code) => {
    console.log('[seed] Server process exited with code', code);
    if (mongod) {
      await mongod.stop();
      console.log('[seed] In-memory MongoDB stopped');
    }
    process.exit(code);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
