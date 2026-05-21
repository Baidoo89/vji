const mongoose = require('mongoose');

const skPlugOfferSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    providerBundleId: {
      type: String,
      required: true,
      unique: true,
    },
    providerNetworkCode: {
      type: String,
      required: true,
      index: true,
    },
    network: {
      type: String,
      required: true,
    },
    gbSize: {
      type: Number,
      required: true,
      min: 0,
    },
    label: {
      type: String,
      default: null,
    },
    costPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    sellingPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    agentPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    vendorPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'inactive',
    },
    isActive: {
      type: Boolean,
      default: false,
    },
    inStock: {
      type: Boolean,
      default: true,
    },
    stockOverriddenByAdmin: {
      type: Boolean,
      default: false,
    },
    isEdited: {
      type: Boolean,
      default: false,
    },
    lastSyncedAt: {
      type: Date,
      default: Date.now,
    },
    rawProviderData: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { timestamps: true }
);

skPlugOfferSchema.index({ providerNetworkCode: 1, status: 1 });

module.exports = mongoose.model('SkPlugOffer', skPlugOfferSchema);
