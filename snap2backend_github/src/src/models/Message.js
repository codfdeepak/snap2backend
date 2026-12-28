const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ['text', 'snap'],
      required: true,
    },
    text: {
      type: String,
      default: '',
      trim: true,
    },
    snapType: {
      type: String,
      enum: ['short', 'long', null],
      default: null,
    },
    mediaType: {
      type: String,
      enum: ['image', 'video', null],
      default: null,
    },
    mediaUrl: {
      type: String,
      default: '',
    },
    durationSeconds: {
      type: Number,
      default: 0,
    },
    caption: {
      type: String,
      default: '',
      trim: true,
    },
    viewed: {
      type: Boolean,
      default: false,
    },
    viewedAt: {
      type: Date,
      default: null,
    },
    retention: {
      type: String,
      enum: ['after_view', '24h', '1w'],
      default: '24h',
    },
    expiresAt: {
      type: Date,
      default: null,
      index: true,
    },
    replyToText: {
      type: String,
      default: '',
    },
    edited: {
      type: Boolean,
      default: false,
    },
    editedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, collection: 'snap2_messages' }
);

messageSchema.index({ sender: 1, receiver: 1, createdAt: -1 });

module.exports = mongoose.model('Message', messageSchema);
