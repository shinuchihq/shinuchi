// The example's server again, for WebKit: `node over-http.mjs <port> <the example's port>`. Safari's
// engine follows `upgrade-insecure-requests` on 127.0.0.1 too, where the tests have no https, so the
// pages come without it. Every other rule of their policy stays.
import { Buffer } from 'node:buffer';
import { createServer, request } from 'node:http';

const [port, from] = process.argv.slice(2).map(Number);
const without = (text) => text.replace(/upgrade-insecure-requests;?/g, '');

createServer((asked, answer) => {
  const headers = { ...asked.headers, 'accept-encoding': 'identity' };
  const { method, url: path } = asked;
  const onward = request({ host: '127.0.0.1', port: from, method, path, headers }, (got) => {
    const sent = { ...got.headers };
    if (sent['content-security-policy'] !== undefined)
      sent['content-security-policy'] = without(String(sent['content-security-policy']));
    if (!(sent['content-type'] ?? '').includes('text/html')) {
      answer.writeHead(got.statusCode, sent);
      got.pipe(answer);
      return;
    }
    const parts = [];
    got.on('data', (part) => parts.push(part));
    got.on('end', () => {
      delete sent['content-length'];
      delete sent['transfer-encoding'];
      answer.writeHead(got.statusCode, sent);
      answer.end(without(Buffer.concat(parts).toString('utf8')));
    });
  });
  // The example isn't up yet, or went away.
  onward.on('error', () => (answer.headersSent ? answer.destroy() : answer.writeHead(502).end()));
  asked.pipe(onward);
}).listen(port, '127.0.0.1');
