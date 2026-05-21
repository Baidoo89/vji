const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/auth');
const {
  handleWebhook,
  getWebhookLogs,
  clearWebhookLogs,
  syncBundles,
  getOffers,
  getStats,
  getNetworks,
  updatePrices,
  toggleStatus,
  updateStock,
  bulkDelete,
  deleteOffer,
  getCallbackSettings,
  registerCallbackUrl,
} = require('../controllers/skplugController');

router.post('/webhook', handleWebhook);

router.use(protect, adminOnly);

router.get('/webhook/logs', getWebhookLogs);
router.delete('/webhook/logs', clearWebhookLogs);
router.get('/callback', getCallbackSettings);
router.post('/callback', registerCallbackUrl);
router.post('/sync', syncBundles);
router.get('/offers', getOffers);
router.get('/stats', getStats);
router.get('/networks', getNetworks);
router.patch('/offers/stock', updateStock);
router.patch('/:id/prices', updatePrices);
router.patch('/:id/toggle-status', toggleStatus);
router.delete('/offers', bulkDelete);
router.delete('/:id', deleteOffer);

module.exports = router;
