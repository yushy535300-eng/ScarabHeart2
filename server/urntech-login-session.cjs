'use strict';

const URNTECH_SESSION_URL = 'https://api.urntech.org/v1/login/session';

async function exchangeUrntechLoginSession(playerId, { fetchSession = fetch } = {}) {
  if (
    (typeof playerId !== 'string' && !Number.isSafeInteger(playerId)) ||
    !String(playerId).trim()
  ) {
    throw Object.assign(new Error('缺少會員編號'), { code: 'PLAYER_REQUIRED' });
  }

  const key = process.env.URNTECH_LOGIN_KEY?.trim();
  if (!key) {
    throw Object.assign(new Error('TZ 串接尚未設定'), { code: 'URNTECH_NOT_CONFIGURED' });
  }

  try {
    const response = await fetchSession(URNTECH_SESSION_URL, {
      method: 'POST',
      headers: {
        apikey: key,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ player: String(playerId).trim() }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
      throw new Error('Provider rejected the request');
    }
    const payload = await response.json();
    if (
      payload?.ok !== true ||
      typeof payload.session !== 'string' ||
      !payload.session.trim()
    ) {
      throw new Error('Provider returned an invalid response');
    }

    return { session: payload.session };
  } catch {
    // Keep upstream payloads out of browser responses and application logs.
    throw Object.assign(new Error('暫時無法向平台取得登入通行證'), {
      code: 'URNTECH_EXCHANGE_FAILED'
    });
  }
}

module.exports = { exchangeUrntechLoginSession };
