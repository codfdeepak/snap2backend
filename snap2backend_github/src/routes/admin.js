const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const Message = require('../models/Message');
const IntegrationSetting = require('../models/IntegrationSetting');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

router.use(authMiddleware);

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  return next();
}

router.use(requireAdmin);

router.get('/users', async (_req, res) => {
  try {
    const users = await User.find({}).sort({ createdAt: -1 });
    const safeUsers = users.map((u) => u.toSafeJSON());
    const adminCount = safeUsers.filter((u) => u.role === 'admin').length;
    const userCount = safeUsers.length - adminCount;

    return res.json({
      totalUsers: safeUsers.length,
      adminCount,
      userCount,
      users: safeUsers,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load users', error: err.message });
  }
});

router.put('/users/:userId/password', async (req, res) => {
  try {
    const { userId } = req.params;
    const newPassword = String(req.body.newPassword || '');

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters' });
    }

    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ message: 'User not found' });
    }

    target.passwordHash = await bcrypt.hash(newPassword, 10);
    await target.save();

    return res.json({
      message: `Password reset for ${target.name} (${target.phoneNumber})`,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to reset password', error: err.message });
  }
});

router.put('/users/:userId/block', async (req, res) => {
  try {
    const { userId } = req.params;
    const blocked = Boolean(req.body.blocked);

    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (userId === req.user._id.toString()) {
      return res.status(400).json({ message: 'You cannot block your own admin account' });
    }

    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ message: 'User not found' });
    }

    target.isBlocked = blocked;
    await target.save();

    return res.json({
      user: target.toSafeJSON(),
      message: `${target.name} ${blocked ? 'blocked' : 'unblocked'}`,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update block status', error: err.message });
  }
});

router.delete('/users/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (userId === req.user._id.toString()) {
      return res.status(400).json({ message: 'You cannot delete your own admin account' });
    }

    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ message: 'User not found' });
    }

    await Promise.all([
      Friendship.deleteMany({ $or: [{ requester: target._id }, { recipient: target._id }] }),
      Message.deleteMany({ $or: [{ sender: target._id }, { receiver: target._id }] }),
      User.deleteOne({ _id: target._id }),
    ]);

    return res.json({ userId, message: `${target.name} deleted` });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to delete user', error: err.message });
  }
});

router.get('/integrations', async (_req, res) => {
  try {
    let cfg = await IntegrationSetting.findOne({ key: 'default' });
    if (!cfg) {
      cfg = await IntegrationSetting.create({ key: 'default' });
    }
    return res.json({
      integrations: {
        notificationsEnabled: cfg.notificationsEnabled,
        fcmProjectId: cfg.fcmProjectId,
        fcmServerKey: cfg.fcmServerKey,
        vapidPublicKey: cfg.vapidPublicKey,
        vapidPrivateKey: cfg.vapidPrivateKey,
      },
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load integrations', error: err.message });
  }
});

router.put('/integrations', async (req, res) => {
  try {
    const {
      notificationsEnabled,
      fcmProjectId,
      fcmServerKey,
      vapidPublicKey,
      vapidPrivateKey,
    } = req.body;

    const update = {};
    if (typeof notificationsEnabled === 'boolean') update.notificationsEnabled = notificationsEnabled;
    if (typeof fcmProjectId === 'string') update.fcmProjectId = fcmProjectId.trim();
    if (typeof fcmServerKey === 'string') update.fcmServerKey = fcmServerKey.trim();
    if (typeof vapidPublicKey === 'string') update.vapidPublicKey = vapidPublicKey.trim();
    if (typeof vapidPrivateKey === 'string') update.vapidPrivateKey = vapidPrivateKey.trim();

    const cfg = await IntegrationSetting.findOneAndUpdate(
      { key: 'default' },
      { $set: update, $setOnInsert: { key: 'default' } },
      { upsert: true, new: true }
    );

    return res.json({
      message: 'Notification integrations saved',
      integrations: {
        notificationsEnabled: cfg.notificationsEnabled,
        fcmProjectId: cfg.fcmProjectId,
        fcmServerKey: cfg.fcmServerKey,
        vapidPublicKey: cfg.vapidPublicKey,
        vapidPrivateKey: cfg.vapidPrivateKey,
      },
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to save integrations', error: err.message });
  }
});

module.exports = router;
