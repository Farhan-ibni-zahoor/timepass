/* Farhan's Restaurant — Vercel entry point
 * ------------------------------------------------------------
 * This file exists only so Vercel can run the backend from server/index.js as a
 * serverless function at /api/*. There is nothing to run, nothing to ping and
 * nothing that sleeps: Vercel wakes the function per request and puts it back to
 * rest by itself, so you never pay for idle time and it never needs a keep-alive.
 *
 * All the real logic (menu, orders, OTP, admin) lives in ../server/index.js —
 * the same file you run locally with `node server/index.js`.
 */
'use strict';

const { app, ready } = require('../server/index.js');

module.exports = async (req, res) => {
  /* Wait for the MongoDB connection before touching the store. On a warm
     instance this resolves instantly. */
  try {
    await ready;
  } catch (e) {
    /* Do not block the site if the DB is down — routes fall back to file store. */
    console.error('[api] store init failed:', e.message);
  }
  return app(req, res);
};
