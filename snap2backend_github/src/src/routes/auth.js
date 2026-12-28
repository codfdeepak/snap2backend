const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '').trim();
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

router.post('/signup', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const name = String(req.body.name || '').trim();
    const password = String(req.body.password || '');

    if (!/^\d{10}$/.test(phoneNumber)) {
      return res.status(400).json({ message: 'Mobile number must be exactly 10 digits' });
    }
    if (!name || name.length < 2) {
      return res.status(400).json({ message: 'Name must be at least 2 characters' });
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const existing = await User.findOne({ phoneNumber });
    if (existing) {
      return res.status(409).json({ message: 'Mobile number is already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await User.create({
      phoneNumber,
      name,
      passwordHash,
      role: 'user',
    });

    const token = jwt.sign({ userId: user._id.toString() }, JWT_SECRET, { expiresIn: '30d' });
    return res.status(201).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Signup failed', error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const phoneNumber = normalizePhone(req.body.phoneNumber);
    const password = String(req.body.password || '');

    if (!/^\d{10}$/.test(phoneNumber)) {
      return res.status(400).json({ message: 'Mobile number must be exactly 10 digits' });
    }
    if (!password) {
      return res.status(400).json({ message: 'Password is required' });
    }

    const user = await User.findOne({ phoneNumber });
    if (!user) {
      return res.status(401).json({ message: 'No account found with this 10-digit mobile number' });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      return res.status(401).json({ message: 'Incorrect password' });
    }
    if (user.isBlocked) {
      return res.status(403).json({ message: 'Your account has been blocked by admin' });
    }

    const token = jwt.sign({ userId: user._id.toString() }, JWT_SECRET, { expiresIn: '30d' });
    return res.json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Login failed', error: err.message });
  }
});

module.exports = router;
