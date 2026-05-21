const crypto = require('crypto');
const Order = require('../models/Order');
const SkPlugOffer = require('../models/SkPlugOffer');
const SkPlugWebhookLog = require('../models/SkPlugWebhookLog');
const SystemSettings = require('../models/SystemSettings');
const skplugApi = require('../utils/skplugApi');
const { hasAnyConfiguredPrice, toPriceNumber } = require('../utils/planPricing');
const { processRefund } = require('../utils/refund');
const { createNotification } = require('./notificationController');

const toSafeString = (value) => String(value || '').trim();

const normalizeNetworkCode = (value = '') => {
  const normalized = String(value || '').trim().toUpperCase();
  if (!normalized) return 'Unknown';
  if (normalized.startsWith('AT_')) return 'AirtelTigo';
  if (normalized.includes('AIRTEL')) return 'AirtelTigo';
  if (normalized.includes('TELECEL')) return 'Telecel';
  if (normalized.includes('MTN')) return 'MTN';
  return normalized;
};

const normalizeDisplayNetwork = (providerNetworkCode = '') => {
  const code = String(providerNetworkCode || '').trim().toUpperCase();
  if (code === 'AT_EXPIRY') return 'AirtelTigo (Expiry)';
  if (code === 'AT_NOEXPIRY') return 'AirtelTigo (No Expiry)';
  return normalizeNetworkCode(code);
};

const mapStatusToOrderStatus = (status = '') => {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'delivered' || normalized === 'completed' || normalized === 'success') return 'completed';
  if (normalized === 'failed' || normalized === 'error' || normalized === 'rejected') return 'failed';
  if (normalized === 'processing' || normalized === 'pending') return normalized;
  return 'pending';
};

const mapProviderStatus = (status = '') => {
  const normalized = String(status || '').trim().toLowerCase();
  if (normalized === 'delivered' || normalized === 'completed' || normalized === 'success') return 'Delivered';
  if (normalized === 'failed' || normalized === 'error' || normalized === 'rejected') return 'Failed';
  if (normalized === 'processing') return 'Processing';
  return 'Pending';
};

const getRawBodyFromRequest = (req) => {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  return Buffer.from(JSON.stringify(req.body || {}), 'utf8');
};

const verifyWebhookSignature = (parsedBody, incomingSignature, secret) => {
  if (!incomingSignature || !secret) return false;

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(parsedBody))
    .digest('hex');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expectedSignature, 'hex'),
      Buffer.from(String(incomingSignature).trim().toLowerCase(), 'hex')
    );
  } catch {
    return false;
  }
};

const createWebhookLog = async ({ req, payload, signatureValid, handled, reason, matchedOrder, orderStatusBefore, orderStatusAfter }) => {
  try {
    const data = payload?.data || payload || {};
    let rawBodySnippet = '';
    try {
      rawBodySnippet = getRawBodyFromRequest(req).toString('utf8').slice(0, 2000);
    } catch {
      rawBodySnippet = '';
    }

    await SkPlugWebhookLog.create({
      event: toSafeString(payload?.event || data?.event),
      signatureValid: !!signatureValid,
      handled: !!handled,
      reason: toSafeString(reason),
      providerStatus: toSafeString(data.status),
      matchedOrderId: matchedOrder?._id || null,
      matchedOrderNumber: toSafeString(matchedOrder?.orderNumber),
      orderStatusBefore: toSafeString(orderStatusBefore),
      orderStatusAfter: toSafeString(orderStatusAfter),
      requestMeta: {
        userAgent: toSafeString(req.headers['user-agent']),
        signature: toSafeString(req.headers['x-skplug-signature']),
        contentType: toSafeString(req.headers['content-type']),
      },
      identifiers: {
        orderId: toSafeString(data.order_id || data.orderId || data.id),
        orderNumber: toSafeString(data.order_number || data.orderNumber),
        reference: toSafeString(data.reference),
      },
      payload: payload || null,
      rawBodySnippet,
      receivedAt: new Date(),
    });
  } catch (error) {
    console.error('[SKPlug Webhook] Failed to persist webhook log:', error.message);
  }
};

const resolveWebhookUrl = (req, explicitCallbackUrl = '') => {
  const explicit = String(explicitCallbackUrl || '').trim();
  if (explicit) return explicit;

  const configured = String(process.env.SITE_URL || process.env.FRONTEND_URL || '').trim().replace(/\/$/, '');
  if (configured) {
    return `${configured}/api/skplug/webhook`;
  }

  const origin = String(req.headers.origin || '').trim().replace(/\/$/, '');
  if (origin) {
    return `${origin}/api/skplug/webhook`;
  }

  return '';
};

const buildOfferName = (bundle = {}) => {
  const label = String(bundle.label || '').trim();
  if (label) return label;
  return `${normalizeDisplayNetwork(bundle.network)} ${bundle.gbSize}GB`;
};

const buildBundleQuery = (network, status) => {
  const query = {};
  if (network && network !== 'all') {
    const networkRegex = new RegExp(String(network).trim(), 'i');
    query.$or = [
      { network: networkRegex },
      { providerNetworkCode: networkRegex },
      { name: networkRegex },
    ];
  }
  if (status && status !== 'all') {
    query.status = status;
  }
  return query;
};

exports.handleWebhook = async (req, res) => {
  const secret = process.env.SKPLUG_WEBHOOK_SECRET;
  const signature = req.headers['x-skplug-signature'];

  try {
    const settings = await SystemSettings.getSettings();
    const statusUpdateMethod = settings?.orderSettings?.statusUpdateMethod || 'cron';

    if (statusUpdateMethod !== 'webhook') {
      await createWebhookLog({
        req,
        payload: req.body || null,
        signatureValid: false,
        handled: false,
        reason: 'webhook_disabled_status_mode_cron',
      });
      return res.status(200).json({ received: true, ignored: true, reason: 'webhook_disabled_status_mode_cron' });
    }

    const payload = req.body;
    if (!secret) {
      await createWebhookLog({ req, payload, signatureValid: false, handled: false, reason: 'missing_secret' });
      return res.status(200).json({ received: true, ignored: true, reason: 'missing_secret' });
    }

    const signatureValid = verifyWebhookSignature(payload, signature, secret);
    if (!signatureValid) {
      await createWebhookLog({ req, payload, signatureValid: false, handled: false, reason: 'invalid_signature' });
      return res.status(200).json({ received: true, ignored: true, reason: 'invalid_signature' });
    }

    const data = payload?.data || payload || {};
    const providerOrderId = String(data.order_id || data.orderId || data.id || '').trim();
    const providerStatus = String(data.status || '').trim();

    if (!providerOrderId) {
      await createWebhookLog({ req, payload, signatureValid: true, handled: false, reason: 'missing_order_id' });
      return res.status(200).json({ received: true, ignored: true, reason: 'missing_order_id' });
    }

    const order = await Order.findOne({
      provider: 'skplug',
      $or: [
        { externalOrderId: providerOrderId },
        { externalOrderNumber: providerOrderId },
        { orderNumber: providerOrderId },
      ],
    });

    if (!order) {
      await createWebhookLog({ req, payload, signatureValid: true, handled: false, reason: 'order_not_found' });
      return res.status(200).json({ received: true, ignored: true, reason: 'order_not_found' });
    }

    const orderStatusBefore = order.status;
    const mappedOrderStatus = mapStatusToOrderStatus(providerStatus);

    order.providerStatus = mapProviderStatus(providerStatus);
    order.providerMessage = data.message || data.note || order.providerMessage || null;

    if (mappedOrderStatus === 'failed' && order.paymentStatus === 'completed' && !order.isRefunded) {
      order.status = 'failed';
      await order.save();

      const refundResult = await processRefund(order, providerStatus || 'Delivery failed');
      if (refundResult.success) {
        await createNotification({
          type: 'refund',
          title: 'Order Failed - Refunded',
          message: `Your order ${order.orderNumber} failed and the payment has been refunded to your wallet.`,
          description: `The delivery for ${order.phoneNumber} (${order.dataAmount}) failed. The refund was processed automatically.`,
          severity: 'warning',
          data: {
            userId: order.userId.toString(),
            amount: order.amount + (order.transactionCharge || 0),
            orderId: order._id.toString(),
          },
          actionUrl: `/orders/${order._id}`,
        });
      }

      await createWebhookLog({
        req,
        payload,
        signatureValid: true,
        handled: true,
        reason: 'updated_failed',
        matchedOrder: order,
        orderStatusBefore,
        orderStatusAfter: order.status,
      });

      return res.status(200).json({
        received: true,
        success: true,
        data: { orderId: order._id, orderNumber: order.orderNumber, status: order.status, providerStatus: order.providerStatus },
      });
    }

    if (mappedOrderStatus === 'completed' || mappedOrderStatus === 'processing') {
      order.status = mappedOrderStatus;
      if (mappedOrderStatus === 'completed') {
        order.completedAt = new Date();
        order.completedBy = 'system';
      }
      await order.save();
    } else {
      await order.save();
    }

    await createWebhookLog({
      req,
      payload,
      signatureValid: true,
      handled: true,
      reason: 'updated',
      matchedOrder: order,
      orderStatusBefore,
      orderStatusAfter: order.status,
    });

    return res.status(200).json({
      received: true,
      success: true,
      data: {
        orderId: order._id,
        orderNumber: order.orderNumber,
        status: order.status,
        providerStatus: order.providerStatus,
      },
    });
  } catch (error) {
    console.error('[SKPlug Webhook] Error handling webhook:', error);
    await createWebhookLog({ req, payload: null, signatureValid: false, handled: false, reason: 'handler_error' });
    return res.status(200).json({ received: true, ignored: true, reason: 'handler_error' });
  }
};

exports.getWebhookLogs = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const skip = (page - 1) * limit;
    const { handled, signatureValid, event, reason } = req.query;

    const filter = {};
    if (handled === 'true' || handled === 'false') filter.handled = handled === 'true';
    if (signatureValid === 'true' || signatureValid === 'false') filter.signatureValid = signatureValid === 'true';
    if (event) filter.event = String(event).trim();
    if (reason) filter.reason = String(reason).trim();

    const [logs, total] = await Promise.all([
      SkPlugWebhookLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('matchedOrderId', 'orderNumber status phoneNumber providerStatus createdAt'),
      SkPlugWebhookLog.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      logs,
      pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) },
      secretConfigured: Boolean(process.env.SKPLUG_WEBHOOK_SECRET),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || 'Failed to fetch webhook logs' });
  }
};

exports.clearWebhookLogs = async (_req, res) => {
  try {
    const result = await SkPlugWebhookLog.deleteMany({});
    return res.status(200).json({ success: true, message: 'Webhook logs cleared successfully', deletedCount: result.deletedCount || 0 });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message || 'Failed to clear webhook logs' });
  }
};

exports.syncBundles = async (_req, res) => {
  try {
    const bundlesResult = await skplugApi.fetchBundles();

    if (!bundlesResult.success || !Array.isArray(bundlesResult.bundles)) {
      return res.status(400).json({ success: false, message: bundlesResult.error || 'No bundles returned from SKPlug.' });
    }

    let synced = 0;
    let updated = 0;
    const syncTime = new Date();

    for (const bundle of bundlesResult.bundles) {
      const providerBundleId = String(bundle.id || bundle.bundle_id || bundle.bundleId || '').trim();
      if (!providerBundleId) continue;

      const providerNetworkCode = String(bundle.network || bundle.network_code || bundle.code || '').trim().toUpperCase();
      const gbSize = Number(bundle.gb_size || bundle.gbSize || bundle.size || 0) || 0;
      const displayNetwork = normalizeDisplayNetwork(providerNetworkCode);
      const name = buildOfferName({ ...bundle, gbSize, network: providerNetworkCode });
      const costPrice = Number(bundle.costPrice || bundle.cost_price || 0) || 0;
      const existing = await SkPlugOffer.findOne({ providerBundleId });

      if (existing) {
        existing.name = name;
        existing.label = String(bundle.label || existing.label || '').trim() || null;
        existing.providerNetworkCode = providerNetworkCode;
        existing.network = displayNetwork;
        existing.gbSize = gbSize;
        existing.lastSyncedAt = syncTime;
        existing.rawProviderData = bundle;
        if (!existing.isEdited && costPrice > 0) {
          existing.costPrice = costPrice;
        }
        if (!hasAnyConfiguredPrice(existing)) {
          existing.status = 'inactive';
          existing.isActive = false;
        }
        await existing.save();
        updated += 1;
      } else {
        const hasConfiguredPrice = hasAnyConfiguredPrice({ sellingPrice: 0, agentPrice: 0, vendorPrice: 0 });

        await SkPlugOffer.create({
          name,
          providerBundleId,
          providerNetworkCode,
          network: displayNetwork,
          gbSize,
          label: String(bundle.label || '').trim() || null,
          costPrice,
          sellingPrice: 0,
          agentPrice: 0,
          vendorPrice: 0,
          status: hasConfiguredPrice ? 'active' : 'inactive',
          isActive: hasConfiguredPrice,
          inStock: true,
          lastSyncedAt: syncTime,
          rawProviderData: bundle,
        });
        synced += 1;
      }
    }

    return res.status(200).json({
      success: true,
      message: 'SKPlug bundles synced successfully',
      stats: { synced, updated, total: synced + updated },
    });
  } catch (error) {
    console.error('[skplugController.syncBundles]', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getOffers = async (req, res) => {
  try {
    const { network, status, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page, 10) - 1) * parseInt(limit, 10);

    const query = buildBundleQuery(network, status);
    const total = await SkPlugOffer.countDocuments(query);
    const offers = await SkPlugOffer.find(query)
      .sort({ network: 1, gbSize: 1 })
      .limit(parseInt(limit, 10))
      .skip(skip);

    return res.status(200).json({
      success: true,
      plans: offers,
      pagination: {
        total,
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        pages: Math.ceil(total / parseInt(limit, 10)),
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getStats = async (req, res) => {
  try {
    const { network } = req.query;
    const query = buildBundleQuery(network, null);

    const [totalPlans, activePlans, outOfStockPlans] = await Promise.all([
      SkPlugOffer.countDocuments(query),
      SkPlugOffer.countDocuments({ ...query, status: 'active', inStock: true }),
      SkPlugOffer.countDocuments({ ...query, inStock: false }),
    ]);

    const allOffers = await SkPlugOffer.find(query);
    let totalMargin = 0;
    allOffers.forEach((offer) => {
      const margin = offer.costPrice > 0 ? ((offer.sellingPrice - offer.costPrice) / offer.costPrice) * 100 : 0;
      totalMargin += margin;
    });

    return res.status(200).json({
      success: true,
      stats: {
        totalPlans,
        activePlans,
        outOfStockPlans,
        avgMargin: allOffers.length > 0 ? (totalMargin / allOffers.length).toFixed(2) : '0.00',
      },
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getNetworks = async (_req, res) => {
  try {
    const rows = await SkPlugOffer.aggregate([
      { $group: { _id: '$providerNetworkCode', name: { $first: '$network' } } },
      { $sort: { _id: 1 } },
    ]);

    return res.json({
      success: true,
      networks: rows.map((row) => ({
        networkId: row._id,
        code: row._id,
        name: row.name,
      })),
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.updatePrices = async (req, res) => {
  try {
    const { costPrice, sellingPrice, agentPrice, vendorPrice } = req.body;
    const offer = await SkPlugOffer.findById(req.params.id);
    if (!offer) return res.status(404).json({ success: false, message: 'Offer not found' });

    if (costPrice !== undefined) offer.costPrice = toPriceNumber(costPrice);
    if (sellingPrice !== undefined) offer.sellingPrice = toPriceNumber(sellingPrice);
    if (agentPrice !== undefined) offer.agentPrice = toPriceNumber(agentPrice);
    if (vendorPrice !== undefined) offer.vendorPrice = toPriceNumber(vendorPrice);

    if (!hasAnyConfiguredPrice(offer)) {
      offer.status = 'inactive';
      offer.isActive = false;
    }

    offer.isEdited = true;
    await offer.save();

    return res.status(200).json({ success: true, message: 'Prices updated successfully', plan: offer });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.toggleStatus = async (req, res) => {
  try {
    const offer = await SkPlugOffer.findById(req.params.id);
    if (!offer) return res.status(404).json({ success: false, message: 'Offer not found' });

    offer.status = offer.status === 'active' ? 'inactive' : 'active';
    offer.isActive = offer.status === 'active';
    await offer.save();

    return res.status(200).json({ success: true, message: 'Status updated successfully', plan: offer });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateStock = async (req, res) => {
  try {
    const { ids = [], inStock, resetOverride = false } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, message: 'ids must be a non-empty array' });
    }

    const update = { inStock: !!inStock };
    if (resetOverride) {
      update.stockOverriddenByAdmin = false;
    } else {
      update.stockOverriddenByAdmin = true;
    }

    await SkPlugOffer.updateMany({ _id: { $in: ids } }, update);

    return res.status(200).json({ success: true, message: 'Stock updated successfully' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.bulkDelete = async (req, res) => {
  try {
    const { ids = [] } = req.body || {};
    if (!Array.isArray(ids)) {
      return res.status(400).json({ success: false, message: 'ids must be an array' });
    }

    const result = ids.length > 0 ? await SkPlugOffer.deleteMany({ _id: { $in: ids } }) : await SkPlugOffer.deleteMany({});
    return res.status(200).json({ success: true, message: 'Offers deleted successfully', deleted: result.deletedCount || 0 });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteOffer = async (req, res) => {
  try {
    const deleted = await SkPlugOffer.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ success: false, message: 'Offer not found' });
    return res.status(200).json({ success: true, message: 'Offer deleted successfully' });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getCallbackSettings = async (req, res) => {
  try {
    const result = await skplugApi.getCallbackUrl();
    return res.status(result.success ? 200 : 400).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

exports.getWalletSettings = async (_req, res) => {
  try {
    const [balanceResult, callbackResult] = await Promise.all([
      skplugApi.getWalletBalance(),
      skplugApi.getCallbackUrl(),
    ]);

    return res.status(200).json({
      success: true,
      data: {
        lastSync: new Date(),
        balance: balanceResult.success ? balanceResult.balance : 0,
        isPlaceholder: balanceResult.isPlaceholder || false,
        syncStatus: balanceResult.success ? 'Success' : 'Error',
        error: balanceResult.success ? null : balanceResult.error,
        callbackUrl: callbackResult.success ? callbackResult.callbackUrl : null,
      },
    });
  } catch (error) {
    console.error('[SKPlug Wallet Settings] error:', error);
    return res.status(200).json({
      success: true,
      data: {
        lastSync: new Date(),
        balance: 0,
        syncStatus: 'Error',
        error: error.message,
      },
    });
  }
};

exports.getWalletTransactions = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.limit || req.query.pageSize || 50)));
    const result = await skplugApi.listOrders({ page, pageSize });

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.error || 'Failed to fetch SKPlug transactions',
        transactions: [],
      });
    }

    return res.status(200).json({
      success: true,
      transactions: result.orders || [],
      pagination: result.pagination || null,
      fetchedAt: new Date(),
    });
  } catch (error) {
    console.error('[SKPlug Wallet Transactions] error:', error);
    return res.status(200).json({
      success: true,
      transactions: [],
      pagination: { count: 0, page: 1, pageSize: 50 },
      message: error.message,
    });
  }
};

exports.registerCallbackUrl = async (req, res) => {
  try {
    const callbackUrl = resolveWebhookUrl(req, req.body?.callback_url || req.body?.callbackUrl || '');
    if (!callbackUrl) {
      return res.status(400).json({ success: false, message: 'callback_url is required' });
    }

    const result = await skplugApi.registerCallbackUrl(callbackUrl);
    return res.status(result.success ? 200 : 400).json(result);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};
