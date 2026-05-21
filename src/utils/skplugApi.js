const axios = require('axios');

const SKPLUG_BASE_URL = (process.env.SKPLUG_BASE_URL || 'https://skdataplug.com/api/v1/').replace(/\/?$/, '/');
const SKPLUG_API_TOKEN = process.env.SKPLUG_API_TOKEN;

const skPlugClient = axios.create({
  baseURL: SKPLUG_BASE_URL,
  timeout: 30000,
});

skPlugClient.interceptors.request.use((config) => {
  config.headers['Content-Type'] = 'application/json';
  config.headers.Accept = 'application/json';

  if (SKPLUG_API_TOKEN) {
    config.headers.Authorization = `Bearer ${SKPLUG_API_TOKEN}`;
  }

  return config;
});

const retryRequest = async (requestFn, retries = 3, delay = 1000) => {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      return await requestFn();
    } catch (error) {
      const isLastAttempt = attempt === retries - 1;
      const isRetryable =
        error.code === 'ECONNABORTED' ||
        error.code === 'ETIMEDOUT' ||
        (error.response && error.response.status >= 500);

      if (isLastAttempt || !isRetryable) {
        throw error;
      }

      const waitTime = delay * Math.pow(2, attempt);
      console.log(`[SKPlug API] Retrying request (attempt ${attempt + 2}/${retries}) after ${waitTime}ms...`);
      await new Promise((resolve) => globalThis.setTimeout(resolve, waitTime));
    }
  }
};

const normalizeBundlesResponse = (body) => {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.results)) return body.results;
  if (Array.isArray(body?.bundles)) return body.bundles;
  if (Array.isArray(body?.offers)) return body.offers;
  return [];
};

const normalizeOrdersResponse = (body) => {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.results)) return body.results;
  if (Array.isArray(body?.orders)) return body.orders;
  return [];
};

const normalizeStatusResponse = (body) => {
  if (!body) return null;
  if (body.data && typeof body.data === 'object') return body.data;
  return body;
};

exports.getWalletBalance = async () => ({
  success: true,
  balance: 0,
  isPlaceholder: true,
  note: 'SKPlug does not expose a wallet balance endpoint in the provided documentation',
});

exports.fetchBundles = async () => {
  try {
    const response = await retryRequest(() => skPlugClient.get('/bundles/'), 3, 1000);
    return {
      success: true,
      bundles: normalizeBundlesResponse(response.data),
      raw: response.data || null,
    };
  } catch (error) {
    return {
      success: false,
      bundles: [],
      error: error.response?.data?.message || error.response?.data?.error || error.message,
    };
  }
};

exports.placeOrder = async ({ recipient, network, gbSize }) => {
  try {
    const response = await retryRequest(
      () => skPlugClient.post('/order/', { recipient, network, gb_size: String(gbSize) }),
      3,
      1000
    );

    const body = response.data || {};
    const data = body.data || body;

    return {
      success: true,
      data: {
        orderId: data.order_id || data.orderId || data.id || body.order_id || null,
        status: data.status || body.status || 'pending',
        message: body.message || data.message || 'Order placed successfully',
        raw: body,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: error.response?.data?.error || error.response?.data?.message || error.message,
      statusCode: error.response?.status,
      providerError: error.response?.data || null,
    };
  }
};

exports.getOrderStatus = async (orderId) => {
  try {
    const response = await retryRequest(() => skPlugClient.get(`/status/${encodeURIComponent(orderId)}/`), 3, 1000);
    return {
      success: true,
      order: normalizeStatusResponse(response.data),
      raw: response.data || null,
    };
  } catch (error) {
    return {
      success: false,
      error: error.response?.data?.error || error.response?.data?.message || error.message,
      statusCode: error.response?.status,
    };
  }
};

exports.listOrders = async ({ page = 1, pageSize = 50 } = {}) => {
  try {
    const response = await retryRequest(() => skPlugClient.get('/orders/', { params: { page, page_size: pageSize } }), 3, 1000);
    const body = response.data || {};
    return {
      success: true,
      orders: normalizeOrdersResponse(body),
      pagination: {
        count: body.count ?? null,
        page: body.page ?? page,
        pageSize: body.page_size ?? body.pageSize ?? pageSize,
      },
      raw: body,
    };
  } catch (error) {
    return {
      success: false,
      orders: [],
      error: error.response?.data?.error || error.response?.data?.message || error.message,
    };
  }
};

exports.getCallbackUrl = async () => {
  try {
    const response = await retryRequest(() => skPlugClient.get('/callback/'), 3, 1000);
    return {
      success: true,
      callbackUrl: response.data?.callback_url ?? null,
      message: response.data?.message ?? null,
      raw: response.data || null,
    };
  } catch (error) {
    return {
      success: false,
      error: error.response?.data?.error || error.response?.data?.message || error.message,
    };
  }
};

exports.registerCallbackUrl = async (callbackUrl) => {
  if (!callbackUrl) {
    return { success: false, error: 'callbackUrl is required' };
  }

  try {
    const response = await retryRequest(
      () => skPlugClient.post('/callback/', { callback_url: callbackUrl }),
      3,
      1000
    );

    return {
      success: true,
      callbackUrl: response.data?.callback_url ?? callbackUrl,
      message: response.data?.message ?? 'Callback URL registered successfully',
      note: response.data?.note ?? null,
      raw: response.data || null,
    };
  } catch (error) {
    return {
      success: false,
      error: error.response?.data?.error || error.response?.data?.message || error.message,
      statusCode: error.response?.status,
    };
  }
};
