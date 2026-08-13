const crypto = require('crypto');

// Constant-time comparison so the secret can't be guessed via timing
function secretsMatch(provided, secret) {
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Owner-only gate for API routes: checks ?bypass= or the x-auth-key header
// against BYPASS_PASSWORD. Fails closed if the env var is unset.
// Returns true if authorized; otherwise sends the 403 and returns false.
function requireOwner(req, res) {
  const provided = req.query.bypass || req.headers['x-auth-key'];
  const secret = process.env.BYPASS_PASSWORD;
  if (!secret || !provided || !secretsMatch(provided, secret)) {
    res.status(403).json({
      error: 'Forbidden',
      message: 'wrong or missing password — only the owner can do this :)'
    });
    return false;
  }
  return true;
}

module.exports = { secretsMatch, requireOwner };
