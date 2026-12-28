const mongoose = require('mongoose');

const chatSettingSchema = new mongoose.Schema(
  {
    pairKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    retention: {
      type: String,
      enum: ['after_view', '24h', '1w'],
      default: '24h',
    },
  },
  { timestamps: true, collection: 'snap2_chat_settings' }
);

chatSettingSchema.statics.makePairKey = function makePairKey(idA, idB) {
  return [idA.toString(), idB.toString()].sort().join('_');
};

module.exports = mongoose.model('ChatSetting', chatSettingSchema);
