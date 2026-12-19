'use strict';

/**
 * Consolidated premium-scenarios function (Vercel Hobby function limit).
 * Public URLs are preserved by rewrites in vercel.json:
 *   GET  /api/premium/scenarios          -> ?op=list
 *   POST /api/premium/scenarios/generate -> ?op=generate
 *   GET  /api/premium/scenarios/:slug    -> ?op=slug&slug=:slug
 * Handler logic lives in api/_lib/handlers/ (underscore dirs are not
 * deployed as separate Vercel functions).
 */

const list = require('../_lib/handlers/scenariosList');
const generate = require('../_lib/handlers/scenariosGenerate');
const slug = require('../_lib/handlers/scenariosSlug');

function route(req) {
  const query = (req && req.query) || {};
  const op = typeof query.op === 'string' ? query.op : '';
  if (op === 'list' || op === 'generate' || op === 'slug') return op;
  if (query.slug) return 'slug';
  const pathname = String((req && req.url) || '').split('?')[0];
  if (pathname.endsWith('/generate')) return 'generate';
  const match = pathname.match(/\/api\/premium\/scenarios\/([^/]+)\/?$/);
  if (match) {
    req.query = Object.assign({}, query, { slug: decodeURIComponent(match[1]) });
    return 'slug';
  }
  return 'list';
}

async function handler(req, res) {
  const op = route(req);
  if (op === 'generate') return generate(req, res);
  if (op === 'slug') return slug(req, res);
  return list(req, res);
}

handler._route = route;
module.exports = handler;
