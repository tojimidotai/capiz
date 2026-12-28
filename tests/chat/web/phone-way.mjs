// For looking at the page of the phone in a browser on this Mac: does what `tailscale serve` does for a device of the owner. Only for tests/chat/swift/phone.sh serve.
//   node phone-way.mjs <port for the browser> <port of the stand>
// The browser is at localhost, and the page signs with the address that it sees, so here it gets the address of the stand.
import http from 'node:http';

const [here, there] = process.argv.slice(2).map(Number);
const HOST = 'mac.tail0abc.ts.net:8444';
http.createServer((ask, answer) => {
  const headers = { ...ask.headers, host: HOST, 'tailscale-user-login': 'owner@example.com', 'accept-encoding': 'identity' };
  if (headers.origin === `http://localhost:${here}`) headers.origin = `https://${HOST}`;
  delete headers.connection;
  const way = http.request({ host: '127.0.0.1', port: there, method: ask.method, path: ask.url, headers, agent: false }, (got) => {
    if (!ask.url.endsWith('/phone-line.mjs')) { answer.writeHead(got.statusCode, got.headers); got.pipe(answer); return; }
    let text = '';
    got.setEncoding('utf8').on('data', (more) => { text += more; }).on('end', () => {
      text = text.replace('host = location.host', `host = '${HOST}'`);
      answer.writeHead(got.statusCode, { ...got.headers, 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
      answer.end(text);
    });
  });
  way.on('error', () => { if (!answer.headersSent) answer.writeHead(502); answer.end(); });
  answer.on('close', () => way.destroy());
  ask.pipe(way);
}).listen(here, '127.0.0.1', () => console.log(`http://localhost:${here}/`));
