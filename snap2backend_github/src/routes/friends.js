const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

router.use(authMiddleware);

router.get('/overview', async (req, res) => {
  try {
    const myId = req.user._id;
    const query = String(req.query.q || '').trim();

    const friendships = await Friendship.find({
      $or: [{ requester: myId }, { recipient: myId }],
    })
      .populate('requester')
      .populate('recipient');

    const friends = [];
    const incomingRequests = [];
    const outgoingRequests = [];
    const relationByUserId = new Map();

    for (const f of friendships) {
      const isRequester = f.requester._id.toString() === myId.toString();
      const other = isRequester ? f.recipient : f.requester;
      if (!other) continue;
      const otherId = other._id.toString();

      if (f.status === 'accepted') {
        relationByUserId.set(otherId, 'friend');
        friends.push(other.toSafeJSON());
      } else if (f.status === 'pending') {
        if (isRequester) {
          relationByUserId.set(otherId, 'outgoing');
          outgoingRequests.push({ requestId: f._id.toString(), user: other.toSafeJSON() });
        } else {
          relationByUserId.set(otherId, 'incoming');
          incomingRequests.push({ requestId: f._id.toString(), user: other.toSafeJSON() });
        }
      }
    }

    const myBlockedSet = new Set((req.user.blockedUsers || []).map((id) => id.toString()));
    const userFilter = { _id: { $ne: myId }, isBlocked: { $ne: true } };
    if (query) {
      const regex = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      userFilter.$or = [{ name: regex }, { phoneNumber: regex }];
    } else {
      userFilter['settings.hideFromSuggestions'] = { $ne: true };
    }

    const allUsers = await User.find(userFilter).sort({ name: 1 }).limit(100);
    const suggestions = allUsers
      .filter((u) => {
        const uid = u._id.toString();
        const theyBlockedMe = (u.blockedUsers || []).some((id) => id.toString() === myId.toString());
        return !myBlockedSet.has(uid) && !theyBlockedMe;
      })
      .map((u) => {
        const safe = u.toSafeJSON();
        const relation = relationByUserId.get(safe.id) || 'none';
        return { user: safe, relation };
      })
      .filter((item) => (query ? true : item.relation !== 'friend'));

    const blockedUsersDocs = myBlockedSet.size > 0
      ? await User.find({ _id: { $in: Array.from(myBlockedSet) } }).sort({ name: 1 })
      : [];

    return res.json({
      friends,
      incomingRequests,
      outgoingRequests,
      suggestions,
      blockedUsers: blockedUsersDocs.map((u) => u.toSafeJSON()),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load friends', error: err.message });
  }
});

router.post('/request', async (req, res) => {
  try {
    const { userId } = req.body;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (userId === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot send request to yourself' });
    }

    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ message: 'User not found' });
    }

    const existing = await Friendship.findOne({
      $or: [
        { requester: req.user._id, recipient: target._id },
        { requester: target._id, recipient: req.user._id },
      ],
    });

    if (existing) {
      if (existing.status === 'accepted') {
        return res.json({ status: 'accepted', message: 'Already friends' });
      }
      if (existing.status === 'pending') {
        // If target already sent us a request, accept it automatically
        if (existing.requester.toString() === target._id.toString()) {
          existing.status = 'accepted';
          await existing.save();
          emitFriendsUpdate(req, target._id.toString());
          return res.json({ status: 'accepted', message: 'Friend request accepted' });
        }
        return res.json({ status: 'pending', message: 'Friend request already sent' });
      }
      // Previously rejected -> allow re-request
      existing.requester = req.user._id;
      existing.recipient = target._id;
      existing.status = 'pending';
      await existing.save();
      emitFriendsUpdate(req, target._id.toString());
      return res.status(201).json({ status: 'pending', message: 'Friend request sent' });
    }

    await Friendship.create({
      requester: req.user._id,
      recipient: target._id,
      status: 'pending',
    });

    emitFriendsUpdate(req, target._id.toString());
    return res.status(201).json({ status: 'pending', message: 'Friend request sent' });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to send request', error: err.message });
  }
});

router.post('/respond', async (req, res) => {
  try {
    const { requestId, action } = req.body;
    if (!mongoose.Types.ObjectId.isValid(requestId)) {
      return res.status(400).json({ message: 'Invalid requestId' });
    }
    if (!['accept', 'reject'].includes(action)) {
      return res.status(400).json({ message: 'Action must be accept or reject' });
    }

    const friendship = await Friendship.findById(requestId);
    if (!friendship) {
      return res.status(404).json({ message: 'Friend request not found' });
    }
    if (friendship.recipient.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to respond to this request' });
    }

    friendship.status = action === 'accept' ? 'accepted' : 'rejected';
    await friendship.save();

    emitFriendsUpdate(req, friendship.requester.toString());
    return res.json({
      status: friendship.status,
      message: action === 'accept' ? 'Friend request accepted' : 'Friend request rejected',
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to respond to request', error: err.message });
  }
});

router.post('/block', async (req, res) => {
  try {
    const { userId, block = true } = req.body;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (userId === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot block yourself' });
    }

    const target = await User.findById(userId);
    if (!target) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (block) {
      await User.updateOne({ _id: req.user._id }, { $addToSet: { blockedUsers: target._id } });
    } else {
      await User.updateOne({ _id: req.user._id }, { $pull: { blockedUsers: target._id } });
    }

    const updatedMe = await User.findById(req.user._id);
    emitFriendsUpdate(req, target._id.toString());
    return res.json({
      user: updatedMe.toSafeJSON(),
      message: block ? `${target.name} blocked` : `${target.name} unblocked`,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update block status', error: err.message });
  }
});

function emitFriendsUpdate(req, peerId) {
  const io = req.app.get('io');
  if (io) {
    io.to(peerId).emit('friends_updated', {});
    io.to(req.user._id.toString()).emit('friends_updated', {});
  }
}

module.exports = router;
