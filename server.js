const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const BASE_PORT = 3456;
const MAX_PORT_ATTEMPTS = 10;
const PROXY_HOST = '127.0.0.1';
const PROXY_PORT = 7897;
const SILICONFLOW_KEY = 'sk-zgfkfcrkpfsqiqxlawlsnpcgdilhkshgmuvctqatyzogvqiz';

// Direct HTTPS request (no proxy, for China-accessible APIs)
function directRequest(hostname, reqPath, method, headers, bodyStr) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// Promise-based HTTPS-over-proxy: returns the full response body as a Buffer
function proxyRequest(hostname, reqPath, method, headers, bodyStr) {
  return new Promise((resolve, reject) => {
    const connectReq = http.request({
      host: PROXY_HOST, port: PROXY_PORT,
      method: 'CONNECT',
      path: `${hostname}:443`
    });
    connectReq.on('connect', (_, socket) => {
      const req = https.request({
        hostname, path: reqPath, method, headers,
        socket, agent: false
      }, (proxyRes) => {
        const chunks = [];
        proxyRes.on('data', c => chunks.push(c));
        proxyRes.on('end', () => {
          resolve({ statusCode: proxyRes.statusCode, headers: proxyRes.headers, body: Buffer.concat(chunks) });
        });
      });
      req.on('error', reject);
      if (bodyStr) req.write(bodyStr);
      req.end();
    });
    connectReq.on('error', reject);
    connectReq.end();
  });
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
    return;
  }

  if (req.url.startsWith('/sounds/')) {
    const filePath = path.join(__dirname, req.url);
    if (!path.resolve(filePath).startsWith(path.resolve(path.join(__dirname, 'sounds')))) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(filePath).toLowerCase();
      const mime = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    return;
  }

  if (req.url === '/api/tts' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const { apiKey, groupId, ...params } = JSON.parse(body);
        const postData = JSON.stringify(params);
        const result = await proxyRequest(
          'api.minimax.io',
          '/v1/t2a_v2',
          'POST',
          { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) },
          postData
        );
        res.writeHead(result.statusCode, { 'Content-Type': result.headers['content-type'] || 'application/json' });
        res.end(result.body);
      } catch (e) {
        res.writeHead(502);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (req.url === '/api/chat' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const { messages } = JSON.parse(body);
        const postData = JSON.stringify({
          model: 'claude-sonnet-4-5-20250514',
          max_tokens: 300,
          system: [{ type: 'text', text: 'You are a cheerful, friendly snowman. You love winter, snow, and chatting with people. Keep responses short and fun (1-3 sentences). You speak both English and Chinese naturally.' }],
          messages
        });
        const result = await proxyRequest(
          'yunyi.rdzhvip.com',
          '/claude/v1/messages',
          'POST',
          { 'x-api-key': 'DKQZJ3N4-4APT-FV4V-0HCV-FMJPNGP2K6Z7', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) },
          postData
        );
        res.writeHead(result.statusCode, { 'Content-Type': 'application/json' });
        res.end(result.body);
      } catch (e) {
        res.writeHead(502);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  if (req.url === '/api/vision' && req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const { image, model, prompt } = JSON.parse(body);
        const defaultPrompt = 'What food or fruit is the person holding in their hand? Reply with ONLY the food name and one emoji. If no food is visible, reply exactly: none';
        const postData = JSON.stringify({
          model: model || 'Qwen/Qwen3-VL-8B-Instruct',
          max_tokens: 50,
          messages: [{
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: image } },
              { type: 'text', text: prompt || defaultPrompt }
            ]
          }]
        });
        const result = await directRequest(
          'api.siliconflow.cn',
          '/v1/chat/completions',
          'POST',
          { 'Authorization': `Bearer ${SILICONFLOW_KEY}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(postData) },
          postData
        );
        res.writeHead(result.statusCode, { 'Content-Type': 'application/json' });
        res.end(result.body);
      } catch (e) {
        res.writeHead(502);
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

function tryListen(server, port, attempts) {
  server.listen(port, () => {
    console.log(`Snowman server running at http://localhost:${port}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempts > 0) {
      console.log(`Port ${port} in use, trying ${port + 1}...`);
      server.removeAllListeners('error');
      tryListen(server, port + 1, attempts - 1);
    } else {
      console.error(`Failed to start server: ${err.message}`);
      process.exit(1);
    }
  });
}

tryListen(server, BASE_PORT, MAX_PORT_ATTEMPTS);
