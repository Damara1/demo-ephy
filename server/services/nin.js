/**
 * NIN (National Identification Number) validation service.
 *
 * If a real provider is configured via environment variables, the NIN is
 * verified against that API. Otherwise the service falls back to an offline
 * validator that checks the NIN format only (useful for local development and
 * CI where no external provider / secret is available).
 *
 * To enable real verification, set:
 *   NIN_API_URL   e.g. https://api.provider.com/v1/nin/verify
 *   NIN_API_KEY   the provider API key/token
 *   NIN_API_FIELD (optional) request JSON field name for the NIN (default: "nin")
 */

const NIN_REGEX = /^\d{11}$/;

function isValidFormat(nin) {
  return typeof nin === 'string' && NIN_REGEX.test(nin.trim());
}

async function verifyWithProvider(nin, applicant) {
  const url = process.env.NIN_API_URL;
  const key = process.env.NIN_API_KEY;
  const field = process.env.NIN_API_FIELD || 'nin';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'x-api-key': key,
      },
      body: JSON.stringify({ [field]: nin, ...applicant }),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        verified: false,
        provider: 'api',
        error: data.message || data.error || `NIN provider returned ${res.status}`,
      };
    }

    // Providers differ; treat an explicit truthy verification flag as success,
    // otherwise assume a 2xx with data means the NIN exists.
    const verified =
      data.verified ?? data.valid ?? data.status === 'success' ?? true;

    return { ok: true, verified: !!verified, provider: 'api', data };
  } catch (err) {
    return {
      ok: false,
      verified: false,
      provider: 'api',
      error: `Could not reach NIN provider: ${err.message}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Verify a NIN.
 * @returns {Promise<{ok:boolean, verified:boolean, provider:string, error?:string, data?:object}>}
 */
async function verifyNin(nin, applicant = {}) {
  const clean = String(nin || '').trim();
  if (!isValidFormat(clean)) {
    return {
      ok: false,
      verified: false,
      provider: 'format',
      error: 'NIN must be exactly 11 digits',
    };
  }

  if (process.env.NIN_API_URL && process.env.NIN_API_KEY) {
    return verifyWithProvider(clean, applicant);
  }

  // Offline fallback: format is valid but no external verification performed.
  return {
    ok: true,
    verified: false,
    provider: 'offline',
    data: { nin: clean, note: 'Format validated offline; no NIN provider configured.' },
  };
}

module.exports = { verifyNin, isValidFormat };
