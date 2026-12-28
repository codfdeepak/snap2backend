const mongoose = require('mongoose');

const snapMediaSchema = new mongoose.Schema(
  {
    data: {
      type: Buffer,
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
  },
  { timestamps: true, collection: 'snap2_media' }
);

module.exports = mongoose.model('SnapMedia', snapMediaSchema);
