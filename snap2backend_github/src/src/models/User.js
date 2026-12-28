const mongoose = require('mongoose');

const settingsSchema = new mongoose.Schema(
  {
    defaultSnapType: {
      type: String,
      enum: ['short', 'long'],
      default: 'short',
    },
    notificationsEnabled: {
      type: Boolean,
      default: true,
    },
    readReceipts: {
      type: Boolean,
      default: true,
    },
    darkTheme: {
      type: Boolean,
      default: true,
    },
    hideFromSuggestions: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    phoneNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user',
    },
    isBlocked: {
      type: Boolean,
      default: false,
    },
    blockedUsers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
      },
    ],
    bio: {
      type: String,
      default: 'Hey there! I am using Snap2.',
      maxlength: 160,
    },
    avatarUrl: {
      type: String,
      default: '',
    },
    lastSeen: {
      type: Date,
      default: Date.now,
    },
    settings: {
      type: settingsSchema,
      default: () => ({}),
    },
  },
  { timestamps: true, collection: 'snap2_users' }
);

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    phoneNumber: this.phoneNumber,
    name: this.name,
    role: this.role || 'user',
    isBlocked: Boolean(this.isBlocked),
    blockedUserIds: (this.blockedUsers || []).map((id) => id.toString()),
    bio: this.bio,
    avatarUrl: this.avatarUrl,
    lastSeen: this.lastSeen,
    settings: this.settings,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model('User', userSchema);
