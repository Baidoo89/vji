const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/auth');
const {
  syncDataPlans,
  getDataPlans,
  getDataPlanById,
  getDataPlanStats,
  updateDataPlanPrices,
  clearDataPlanEdits,
  toggleDataPlanStatus,
  deleteDataPlan,
} = require('../controllers/dataPlanController');
const { getWalletSettings } = require('../controllers/digimallController');

router.get('/wallet', getWalletSettings);
router.get('/networks', (req, res) => res.status(200).json({ success: true, networks: [] }));
router.get('/stats', getDataPlanStats);
router.get('/offers', getDataPlans);
router.get('/:id', getDataPlanById);

router.use(protect, adminOnly);

router.post('/sync', syncDataPlans);
router.patch('/:id/prices', updateDataPlanPrices);
router.patch('/:id/toggle-status', toggleDataPlanStatus);
router.patch('/offers/stock', (req, res) => res.status(200).json({ success: true, message: 'No DigiMall stock override in compatibility mode' }));
router.delete('/offers', (req, res) => res.status(200).json({ success: true, message: 'No DigiMall bulk delete in compatibility mode' }));
router.delete('/:id', deleteDataPlan);

module.exports = router;