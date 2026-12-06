// Vercel serverless entry: the compiled Express app (dist/) handles every /api/* request.
// scripts/vercel-build.sh compiles dist/ before Vercel bundles this function.
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const { createApp } = require('../dist/app');

module.exports = createApp();
