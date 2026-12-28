const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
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

module.exports = router;
