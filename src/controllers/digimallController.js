const getWalletSettings = async (req, res) => {
  res.status(200).json({
    success: false,
    message: 'DigiMall adapter is not configured in this environment',
    data: null,
  });
};

module.exports = {
  getWalletSettings,
};