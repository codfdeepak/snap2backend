const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const http = require('http');
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const authRoutes = require('./routes/auth');
const profileRoutes = require('./routes/profile');
const chatRoutes = require('./routes/chat');
const friendsRoutes = require('./routes/friends');
const adminRoutes = require('./routes/admin');
const User = require('./models/User');
const Message = require('./models/Message');
const { uploadsDir } = require('./middleware/upload');
const { JWT_SECRET } = require('./middleware/auth');

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/snap2';

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST', 'PUT'],
  },
});

const onlineUsers = new Map(); // userId -> Set<socketId>
app.set('io', io);
app.set('onlineUsers', onlineUsers);

app.use(cors());
app.use(express.json());
app.use('/uploads', express.static(uploadsDir));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'snap2-backend' });
});

app.use('/api/auth', authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/friends', friendsRoutes);
app.use('/api/admin', adminRoutes);

app.use((err, _req, res, _next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ message: 'File is too large (max 200 MB)' });
  }
  if (err) {
    return res.status(400).json({ message: err.message || 'Request error' });
  }
  return res.status(500).json({ message: 'Server error' });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token || socket.handshake.query?.token;
  if (!token) {
    return next(new Error('Unauthorized'));
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    socket.userId = payload.userId;
    return next();
  } catch (_err) {
    return next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  const uid = socket.userId;
  if (!uid) return;
  socket.join(uid);

  if (!onlineUsers.has(uid)) {
    onlineUsers.set(uid, new Set());
  }
  onlineUsers.get(uid).add(socket.id);
  io.emit('user_status', { userId: uid, online: true, lastSeen: new Date() });

  socket.on('typing', ({ to, isTyping }) => {
    if (to) {
      io.to(to).emit('peer_typing', { from: uid, isTyping: Boolean(isTyping) });
    }
  });

  socket.on('mark_seen', async ({ peerId }) => {
    if (!peerId) return;
    try {
      const now = new Date();
      const res = await Message.updateMany(
        { sender: peerId, receiver: uid, type: 'text', viewed: false },
        { $set: { viewed: true, viewedAt: now } }
      );
      if (res.modifiedCount > 0) {
        io.to(peerId).emit('messages_seen', { byUserId: uid, peerId, viewedAt: now });
      }
    } catch (_) {}
  });

  socket.on('disconnect', async () => {
    const set = onlineUsers.get(uid);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) {
        onlineUsers.delete(uid);
        const now = new Date();
        await User.updateOne({ _id: uid }, { $set: { lastSeen: now } }).catch(() => {});
        io.emit('user_status', { userId: uid, online: false, lastSeen: now });
      }
    }
  });
});

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Snap2 backend listening on http://0.0.0.0:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start Snap2 backend:', err);
    process.exit(1);
  }
}

start();
