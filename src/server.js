require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const connectDB = require('./config/database');
let startProviderBalanceCheckJob;
let startTopzaOrderStatusSyncJob;
try {
  startProviderBalanceCheckJob = require('./jobs/checkProviderBalance').startProviderBalanceCheckJob;
} catch (err) {
  console.warn('[Server] Optional job `checkProviderBalance` failed to load:', err.message);
}
try {
  startTopzaOrderStatusSyncJob = require('./jobs/syncTopzaOrderStatus').startTopzaOrderStatusSyncJob;
} catch (err) {
  console.warn('[Server] Optional job `syncTopzaOrderStatus` failed to load:', err.message);
}

const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map(o => o.trim())
  : [];

const app = express();
const server = require('http').createServer(app);
const io = require('socket.io')(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST", "PATCH", "DELETE"],
    credentials: true
  }
});

// Expose io globally
global.io = io;

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('join_store', (slug) => {
    socket.join(`store:${slug}`);
    console.log(`Socket ${socket.id} joined store room: ${slug}`);
  });

  // Client subscribes to VTU provider change broadcasts
  socket.on('join_vtu_updates', () => {
    socket.join('vtu_updates');
    console.log(`Socket ${socket.id} subscribed to VTU provider updates`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

connectDB();

if (process.env.BALANCE_CHECK_ENABLED !== 'false' && typeof startProviderBalanceCheckJob === 'function') {
  try {
    startProviderBalanceCheckJob();
  } catch (error) {
    console.error('Failed to initialize provider balance check job:', error.message);
  }
} else if (process.env.BALANCE_CHECK_ENABLED !== 'false') {
  console.warn('[Server] Balance check job is enabled but failed to load; skipping.');
}

if (typeof startTopzaOrderStatusSyncJob === 'function') {
  try {
    startTopzaOrderStatusSyncJob();
  } catch (error) {
    console.error('Failed to initialize Topza status sync job:', error.message);
  }
} else {
  console.warn('[Server] Topza order status sync job failed to load or is unavailable; skipping.');
}

app.use(cors({
  origin: allowedOrigins,
  credentials: true
}));

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'fonts.googleapis.com'],
      fontSrc: ["'self'", 'fonts.gstatic.com', 'data:'],
      connectSrc: ["'self'", 'fonts.gstatic.com', 'fonts.googleapis.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      frameSrc: ["'self'"],
    },
  },
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  if (req.path.endsWith('.jsx') || req.path.endsWith('.js')) {
    res.type('application/javascript');
  }
  next();
});

const tryMount = (mountPath, routePath) => {
  try {
    app.use(mountPath, require(routePath));
  } catch (err) {
    console.warn(`[Server] Skipping route ${mountPath} — failed to load ${routePath}: ${err.message}`);
  }
};

tryMount('/api/auth', './routes/auth');
tryMount('/api/user', './routes/user');
tryMount('/api/wallet', './routes/wallet');
tryMount('/api/purchases', './routes/purchases');
tryMount('/api/dataplans', './routes/dataplans');
tryMount('/api/xpresdata', './routes/xpresdata');
tryMount('/api/public', './routes/public');
tryMount('/api/guest', './routes/guest');
tryMount('/api/store', './routes/store');
tryMount('/api/admin', './routes/admin');
tryMount('/api/upgrade', './routes/upgrade');
tryMount('/api/admin/notifications', './routes/notifications');
tryMount('/api/digimall', './routes/digimall');
tryMount('/api/topza', './routes/topza');
tryMount('/api/skplug', './routes/skplug');
tryMount('/api/checkers', './routes/checkers');

app.get('/health', (req, res) => {
  res.json({ success: true, message: 'Server is running' });
});

const frontendDistPath = path.join(__dirname, '../../frontend/dist');
const frontendIndexPath = path.join(frontendDistPath, 'index.html');
const hasFrontendBuild = fs.existsSync(frontendIndexPath);

if (hasFrontendBuild) {
  app.use(express.static(frontendDistPath));

  app.get(/.*/, (req, res) => {
    res.sendFile(frontendIndexPath);
  });
} else {
  console.log('[Server] Frontend build not found; running API-only mode.');
}

app.use((req, res, next) => {
  if (!req.path.startsWith('/api')) {
    return res.status(404).json({
      success: false,
      message: 'Route not found',
    });
  }
  next();
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'API route not found',
  });
});

app.use((err, req, res, _next) => {
  console.error('Error:', err);
  res.status(500).json({
    success: false,
    message: 'Internal server error'
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`✓ Server running on port ${PORT}`);
});
