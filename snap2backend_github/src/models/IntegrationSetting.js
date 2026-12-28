const mongoose = require('mongoose');

const integrationSettingSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true,
    },
    notificationsEnabled: {
      type: Boolean,
      default: true,
    },
    fcmProjectId: {
      type: String,
      default: '',
      trim: true,
    },
    fcmServerKey: {
      type: String,
      default: '',
      trim: true,
    },
    vapidPublicKey: {
      type: String,
      default: '',
      trim: true,
    },
    vapidPrivateKey: {
      type: String,
      default: '',
      trim: true,
    },
  },
  { timestamps: true, collection: 'snap2_integrations' }
);

module.exports = mongoose.model('IntegrationSetting', integrationSettingSchema);
