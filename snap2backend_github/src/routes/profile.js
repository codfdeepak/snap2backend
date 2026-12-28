const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

router.use(authMiddleware);

router.get('/me', (req, res) => {
  return res.json({ user: req.user.toSafeJSON() });
});

router.put('/me', async (req, res) => {
  try {
    const { name, bio, avatarUrl } = req.body;

    if (typeof name === 'string') {
      const trimmed = name.trim();
      if (trimmed.length < 2) {
        return res.status(400).json({ message: 'Name must be at least 2 characters' });
      }
      req.user.name = trimmed;
    }

    if (typeof bio === 'string') {
      req.user.bio = bio.trim().slice(0, 160);
    }

    if (typeof avatarUrl === 'string') {
      req.user.avatarUrl = avatarUrl.trim();
    }

    await req.user.save();
    return res.json({ user: req.user.toSafeJSON() });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update profile', error: err.message });
  }
});

router.put('/settings', async (req, res) => {
  try {
    const { defaultSnapType, notificationsEnabled, readReceipts, darkTheme, hideFromSuggestions } = req.body;

    if (defaultSnapType !== undefined) {
      if (!['short', 'long'].includes(defaultSnapType)) {
        return res.status(400).json({ message: 'defaultSnapType must be short or long' });
      }
      req.user.settings.defaultSnapType = defaultSnapType;
    }

    if (typeof notificationsEnabled === 'boolean') {
      req.user.settings.notificationsEnabled = notificationsEnabled;
    }
    if (typeof readReceipts === 'boolean') {
      req.user.settings.readReceipts = readReceipts;
    }
    if (typeof darkTheme === 'boolean') {
      req.user.settings.darkTheme = darkTheme;
    }
    if (typeof hideFromSuggestions === 'boolean') {
      req.user.settings.hideFromSuggestions = hideFromSuggestions;
    }

    await req.user.save();
    return res.json({ user: req.user.toSafeJSON() });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update settings', error: err.message });
  }
});

router.put('/password', async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');

    if (!currentPassword || newPassword.length < 6) {
      return res.status(400).json({ message: 'Current password and new password (min 6 chars) required' });
    }

    const valid = await bcrypt.compare(currentPassword, req.user.passwordHash);
    if (!valid) {
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    req.user.passwordHash = await bcrypt.hash(newPassword, 10);
    await req.user.save();
    return res.json({ message: 'Password updated successfully' });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to change password', error: err.message });
  }
});

router.get('/users', async (req, res) => {
  try {
    const query = String(req.query.q || '').trim();
    const filter = { _id: { $ne: req.user._id } };

    if (query) {
      const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: regex }, { phoneNumber: regex }];
    }

    const users = await User.find(filter).sort({ name: 1 }).limit(50);
    return res.json({ users: users.map((u) => u.toSafeJSON()) });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to fetch users', error: err.message });
  }
});

module.exports = router;
