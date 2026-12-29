'use strict';

const http = require('http');

/** Render web services must listen on $PORT, even when the bot itself uses polling. */
function startHealthServer(port, getApi = () => null) {
  const server = http.createServer((req, res) => {
    const api = getApi();
    if (req.url.startsWith('/api/')) {
      if (api) return api(req, res);
      res.writeHead(503);
      return res.end();
    }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  server.on('error', (error) => console.error('Health server error:', error.message));
  server.listen(port, '0.0.0.0', () => console.log(`Health check listening on port ${port}`));
  return server;
}

module.exports = { startHealthServer };
