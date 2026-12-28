const express = require('express');
const fs = require('fs');
const mongoose = require('mongoose');
const Message = require('../models/Message');
const User = require('../models/User');
const Friendship = require('../models/Friendship');
const ChatSetting = require('../models/ChatSetting');
const SnapMedia = require('../models/SnapMedia');
const { authMiddleware } = require('../middleware/auth');
const { upload } = require('../middleware/upload');

const router = express.Router();

// Public media endpoint (cached) so Coil, VideoView, <img>, <video> load snaps reliably even after Render restarts
router.get('/media/:mediaId', async (req, res) => {
  try {
    const { mediaId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(mediaId)) {
      return res.status(400).send('Invalid mediaId');
    }
    const media = await SnapMedia.findById(mediaId);
    if (!media) {
      return res.status(404).send('Media not found');
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('Content-Length', media.data.length);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(media.data);
  } catch (err) {
    return res.status(500).send('Failed to load media');
  }
});

router.use(authMiddleware);

function formatMessage(msg) {
  return {
    id: msg._id.toString(),
    senderId: msg.sender.toString(),
    receiverId: msg.receiver.toString(),
    type: msg.type,
    text: msg.text,
    snapType: msg.snapType,
    mediaType: msg.mediaType,
    mediaUrl: msg.mediaUrl,
    durationSeconds: msg.durationSeconds,
    caption: msg.caption,
    viewed: msg.viewed,
    viewedAt: msg.viewedAt,
    retention: msg.retention || '24h',
    expiresAt: msg.expiresAt,
    replyToText: msg.replyToText || '',
    edited: Boolean(msg.edited),
    editedAt: msg.editedAt || null,
    createdAt: msg.createdAt,
  };
}

async function areFriends(userA, userB) {
  const f = await Friendship.findOne({
    status: 'accepted',
    $or: [
      { requester: userA, recipient: userB },
      { requester: userB, recipient: userA },
    ],
  });
  return Boolean(f);
}

async function isBlockedBetween(userA, userB) {
  const [a, b] = await Promise.all([
    User.findById(userA).select('blockedUsers'),
    User.findById(userB).select('blockedUsers'),
  ]);
  const aBlockedB = (a?.blockedUsers || []).some((id) => id.toString() === userB.toString());
  const bBlockedA = (b?.blockedUsers || []).some((id) => id.toString() === userA.toString());
  return aBlockedB || bBlockedA;
}

async function getRetention(userA, userB) {
  const pairKey = ChatSetting.makePairKey(userA, userB);
  const setting = await ChatSetting.findOne({ pairKey });
  return setting ? setting.retention : '24h';
}

function computeExpiresAt(retention) {
  const now = Date.now();
  if (retention === '24h') return new Date(now + 24 * 60 * 60 * 1000);
  if (retention === '1w') return new Date(now + 7 * 24 * 60 * 60 * 1000);
  return null; // after_view
}

async function pruneExpired(myId, peerId) {
  const now = new Date();
  await Message.deleteMany({
    $or: [
      { sender: myId, receiver: peerId },
      { sender: peerId, receiver: myId },
    ],
    $or: [
      { expiresAt: { $ne: null, $lte: now } },
      { retention: 'after_view', viewed: true },
    ],
  });
}

router.get('/conversations', async (req, res) => {
  try {
    const myId = req.user._id;
    const friendships = await Friendship.find({
      status: 'accepted',
      $or: [{ requester: myId }, { recipient: myId }],
    })
      .populate('requester')
      .populate('recipient');

    const peers = friendships
      .map((f) => (f.requester._id.toString() === myId.toString() ? f.recipient : f.requester))
      .filter(Boolean);

    const conversations = await Promise.all(
      peers.map(async (peer) => {
        await pruneExpired(myId, peer._id);
        const lastMessage = await Message.findOne({
          $or: [
            { sender: myId, receiver: peer._id },
            { sender: peer._id, receiver: myId },
          ],
        }).sort({ createdAt: -1 });

        const unviewedSnapCount = await Message.countDocuments({
          sender: peer._id,
          receiver: myId,
          type: 'snap',
          viewed: false,
        });

        const retention = await getRetention(myId, peer._id);
        const onlineUsers = req.app.get('onlineUsers');
        const isOnline = Boolean(onlineUsers && onlineUsers.has(peer._id.toString()));

        return {
          peer: { ...peer.toSafeJSON(), online: isOnline },
          lastMessage: lastMessage ? formatMessage(lastMessage) : null,
          unviewedSnapCount,
          retention,
        };
      })
    );

    conversations.sort((a, b) => {
      const timeA = a.lastMessage ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const timeB = b.lastMessage ? new Date(b.lastMessage.createdAt).getTime() : 0;
      return timeB - timeA;
    });

    return res.json({ conversations });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to load conversations', error: err.message });
  }
});

router.get('/messages/:peerId', async (req, res) => {
  try {
    const { peerId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }

    const myId = req.user._id;
    if (!(await areFriends(myId, peerId))) {
      return res.status(403).json({ message: 'You can only chat with accepted friends' });
    }

    await pruneExpired(myId, peerId);

    const messages = await Message.find({
      $or: [
        { sender: myId, receiver: peerId },
        { sender: peerId, receiver: myId },
      ],
    })
      .sort({ createdAt: 1 })
      .limit(200);

    // Mark incoming unseen text messages as viewed (Seen) & notify sender
    const unseenTextIds = messages
      .filter((m) => m.receiver.toString() === myId.toString() && m.type === 'text' && !m.viewed)
      .map((m) => m._id);

    if (unseenTextIds.length > 0) {
      const now = new Date();
      await Message.updateMany(
        { _id: { $in: unseenTextIds } },
        { $set: { viewed: true, viewedAt: now } }
      );
      const io = req.app.get('io');
      if (io) {
        io.to(peerId).emit('messages_seen', { byUserId: myId.toString(), peerId, viewedAt: now });
      }
    }

    const retention = await getRetention(myId, peerId);
    const onlineUsers = req.app.get('onlineUsers');
    const peerOnline = Boolean(onlineUsers && onlineUsers.has(peerId));
    return res.json({ messages: messages.map(formatMessage), retention, peerOnline });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to fetch messages', error: err.message });
  }
});

router.put('/settings/:peerId', async (req, res) => {
  try {
    const { peerId } = req.params;
    const { retention } = req.body;
    if (!mongoose.Types.ObjectId.isValid(peerId)) {
      return res.status(400).json({ message: 'Invalid peerId' });
    }
    if (!['after_view', '24h', '1w'].includes(retention)) {
      return res.status(400).json({ message: 'retention must be after_view, 24h, or 1w' });
    }
    if (!(await areFriends(req.user._id, peerId))) {
      return res.status(403).json({ message: 'Not friends with this user' });
    }

    const pairKey = ChatSetting.makePairKey(req.user._id, peerId);
    await ChatSetting.findOneAndUpdate(
      { pairKey },
      { pairKey, retention },
      { upsert: true, new: true }
    );

    const io = req.app.get('io');
    if (io) {
      io.to(peerId).emit('chat_retention_updated', { peerId: req.user._id.toString(), retention });
      io.to(req.user._id.toString()).emit('chat_retention_updated', { peerId, retention });
    }

    return res.json({ retention });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update chat settings', error: err.message });
  }
});

router.post('/text', async (req, res) => {
  try {
    const { receiverId, text, replyToText = '' } = req.body;
    if (!mongoose.Types.ObjectId.isValid(receiverId)) {
      return res.status(400).json({ message: 'Invalid receiverId' });
    }
    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return res.status(400).json({ message: 'Message text cannot be empty' });
    }

    if (!(await areFriends(req.user._id, receiverId))) {
      return res.status(403).json({ message: 'Send and accept a friend request before chatting' });
    }
    if (await isBlockedBetween(req.user._id, receiverId)) {
      return res.status(403).json({ message: 'Messaging is blocked between you and this user' });
    }

    const receiver = await User.findById(receiverId);
    if (!receiver) {
      return res.status(404).json({ message: 'Receiver not found' });
    }

    const retention = await getRetention(req.user._id, receiverId);
    const message = await Message.create({
      sender: req.user._id,
      receiver: receiver._id,
      type: 'text',
      text: cleanText,
      retention,
      expiresAt: computeExpiresAt(retention),
      replyToText: String(replyToText || '').trim(),
    });

    const formatted = formatMessage(message);
    const io = req.app.get('io');
    if (io) {
      io.to(receiverId).emit('new_message', formatted);
      io.to(req.user._id.toString()).emit('new_message', formatted);
    }

    return res.status(201).json({ message: formatted });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to send message', error: err.message });
  }
});

router.post('/snap', upload.single('media'), async (req, res) => {
  try {
    const { receiverId, snapType = 'short', caption = '', replyToText = '' } = req.body;

    if (!mongoose.Types.ObjectId.isValid(receiverId)) {
      return res.status(400).json({ message: 'Invalid receiverId' });
    }
    if (!['short', 'long'].includes(snapType)) {
      return res.status(400).json({ message: 'snapType must be short or long' });
    }
    if (!req.file) {
      return res.status(400).json({ message: 'Snap media file is required' });
    }
    if (!(await areFriends(req.user._id, receiverId))) {
      return res.status(403).json({ message: 'Send and accept a friend request before sending snaps' });
    }
    if (await isBlockedBetween(req.user._id, receiverId)) {
      return res.status(403).json({ message: 'Messaging is blocked between you and this user' });
    }

    const receiver = await User.findById(receiverId);
    if (!receiver) {
      return res.status(404).json({ message: 'Receiver not found' });
    }

    const isVideo = req.file.mimetype.startsWith('video/');
    const mediaType = isVideo ? 'video' : 'image';

    const requestedDuration = Number(req.body.durationSeconds);
    let durationSeconds;
    if (snapType === 'short') {
      durationSeconds = Number.isFinite(requestedDuration) && requestedDuration > 0
        ? Math.min(requestedDuration, 10)
        : 5;
    } else {
      durationSeconds = Number.isFinite(requestedDuration) && requestedDuration > 0
        ? Math.min(requestedDuration, 120)
        : 30;
    }

    const retention = await getRetention(req.user._id, receiverId);
    let mediaUrl = `/uploads/${req.file.filename}`;

    // Persist snaps <= 12 MB in MongoDB so Render restarts never wipe them
    if (req.file.size <= 12 * 1024 * 1024) {
      const fileBuffer = fs.readFileSync(req.file.path);
      const savedMedia = await SnapMedia.create({
        data: fileBuffer,
        mimeType: req.file.mimetype || (isVideo ? 'video/mp4' : 'image/jpeg'),
      });
      mediaUrl = `/api/chat/media/${savedMedia._id.toString()}`;
      fs.unlink(req.file.path, () => {});
    }

    const message = await Message.create({
      sender: req.user._id,
      receiver: receiver._id,
      type: 'snap',
      snapType,
      mediaType,
      mediaUrl,
      durationSeconds,
      caption: String(caption || '').trim(),
      viewed: false,
      retention,
      expiresAt: computeExpiresAt(retention),
      replyToText: String(replyToText || '').trim(),
    });

    const formatted = formatMessage(message);
    const io = req.app.get('io');
    if (io) {
      io.to(receiverId).emit('new_message', formatted);
      io.to(req.user._id.toString()).emit('new_message', formatted);
    }

    return res.status(201).json({ message: formatted });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to send snap', error: err.message });
  }
});

router.post('/snap/:messageId/view', async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid messageId' });
    }

    const message = await Message.findById(messageId);
    if (!message || message.type !== 'snap') {
      return res.status(404).json({ message: 'Snap not found' });
    }

    const myId = req.user._id.toString();
    if (message.receiver.toString() !== myId && message.sender.toString() !== myId) {
      return res.status(403).json({ message: 'Not authorized to view this snap' });
    }

    if (message.receiver.toString() === myId && !message.viewed) {
      message.viewed = true;
      message.viewedAt = new Date();
      await message.save();

      const io = req.app.get('io');
      if (io) {
        io.to(message.sender.toString()).emit('snap_viewed', {
          messageId: message._id.toString(),
          viewedAt: message.viewedAt,
        });
      }
    }

    return res.json({ message: formatMessage(message) });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to mark snap viewed', error: err.message });
  }
});

router.put('/message/:messageId', async (req, res) => {
  try {
    const { messageId } = req.params;
    const cleanText = String(req.body.text || '').trim();
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid messageId' });
    }
    if (!cleanText) {
      return res.status(400).json({ message: 'Message text cannot be empty' });
    }

    const message = await Message.findById(messageId);
    if (!message || message.type !== 'text') {
      return res.status(404).json({ message: 'Text message not found' });
    }
    if (message.sender.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'You can only edit your own messages' });
    }

    message.text = cleanText;
    message.edited = true;
    message.editedAt = new Date();
    await message.save();

    const formatted = formatMessage(message);
    const io = req.app.get('io');
    if (io) {
      io.to(message.sender.toString()).emit('message_edited', formatted);
      io.to(message.receiver.toString()).emit('message_edited', formatted);
    }

    return res.json({ message: formatted });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to edit message', error: err.message });
  }
});

router.delete('/message/:messageId', async (req, res) => {
  try {
    const { messageId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
      return res.status(400).json({ message: 'Invalid messageId' });
    }

    const message = await Message.findById(messageId);
    if (!message) {
      return res.status(404).json({ message: 'Message not found' });
    }

    if (message.sender.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'You can only delete your own messages or snaps' });
    }

    const senderId = message.sender.toString();
    const receiverId = message.receiver.toString();
    await Message.deleteOne({ _id: message._id });

    const io = req.app.get('io');
    if (io) {
      io.to(senderId).emit('message_deleted', { messageId });
      io.to(receiverId).emit('message_deleted', { messageId });
    }

    return res.json({ messageId, message: 'Deleted' });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to delete message', error: err.message });
  }
});

module.exports = router;
