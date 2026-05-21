const notConfiguredError = 'XpresData adapter is not configured in this environment';

const failure = (message = notConfiguredError, extra = {}) => ({
  success: false,
  error: message,
  ...extra,
});

exports.getWalletBalance = async () => failure(notConfiguredError, { balance: 0 });

exports.purchaseDataBundle = async () => failure(notConfiguredError);

exports.fetchOffers = async () => failure(notConfiguredError, { offers: [] });

exports.getOrderStatus = async () => failure(notConfiguredError);

exports.fetchNetworks = async () => failure(notConfiguredError, { networks: [] });

exports.getCallbackUrl = async () => failure(notConfiguredError);

exports.registerCallbackUrl = async () => failure(notConfiguredError);