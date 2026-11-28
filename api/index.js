'use strict';
// Vercel serverless entry. vercel.json rewrites /api/<path> to /api?__p=<path>, so one function serves every API route.
const { handle } = require('../lib/app');
module.exports = (req, res) => handle(req, res);
