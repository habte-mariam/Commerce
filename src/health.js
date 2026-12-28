'use strict';

const http = require('http');

/** Render web services must listen on $PORT, even when the bot itself uses polling. */
function startHealthServer(port) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });
  server.on('error', (error) => console.error('Health server error:', error.message));
  server.listen(port, '0.0.0.0', () => console.log(`Health check listening on port ${port}`));
  return server;
}

module.exports = { startHealthServer };
