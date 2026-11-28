'use strict';
// Vercel serverless entry: handles every /api/* request.
const { handle } = require('../lib/app');
module.exports = (req, res) => handle(req, res);
