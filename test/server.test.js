const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const {
  start,
  shutdown,
  databaseErrorMessage
} = require('../tools/server');

let server, base, siteDir;

async function stopServer(s, counter) {
  const stopped = once(s, 'close');
  shutdown(s, 'SIGTERM', counter);
  await stopped;
}

before(async () => {
  siteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));

  fs.writeFileSync(
    path.join(siteDir, 'hello.html'),
    '<h1>Hello</h1>'
  );

  fs.writeFileSync(
    path.join(siteDir, 'package.json'),
    '{}'
  );

  server = start({
    port: 0,
    siteDir,
    appEnv: 'test'
  });

  await once(server, 'listening');

  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  if (server && server.listening) {
    await stopServer(server);
  }

  if (siteDir) {
    fs.rmSync(siteDir, {
      recursive: true,
      force: true
    });
  }
});

test('/health reports ok and the environment', async () => {
  const res = await fetch(`${base}/health`);

  assert.strictEqual(res.status, 200);

  const body = await res.json();

  assert.strictEqual(body.status, 'ok');
  assert.strictEqual(body.env, 'test');
});

test('a built page is served as HTML', async () => {
  const res = await fetch(`${base}/hello.html`);

  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /<h1>Hello<\/h1>/);
});

test('the home page links to every page', async () => {
  const res = await fetch(`${base}/`);
  const html = await res.text();

  assert.match(html, /<a href="\/hello.html">/);
  assert.doesNotMatch(html, /package\.json/);
});

test('a missing page is a 404', async () => {
  const res = await fetch(`${base}/nope.html`);

  assert.strictEqual(res.status, 404);
});

test('only .html files are served', async () => {
  const res = await fetch(`${base}/package.json`);

  assert.strictEqual(res.status, 404);
});

test('/visits without a database is a 503', async () => {
  const res = await fetch(`${base}/visits`);

  assert.strictEqual(res.status, 503);

  assert.deepStrictEqual(await res.json(), {
    error: 'no database configured'
  });
});

async function visitsWithCounter(t, counter) {
  const s = start({
    port: 0,
    siteDir,
    appEnv: 'test'
  }, counter);

  t.after(() => stopServer(s));

  await once(s, 'listening');

  return fetch(`http://localhost:${s.address().port}/visits`);
}

test('/visits returns the count from the counter', async (t) => {
  const res = await visitsWithCounter(t, {
    hit: async () => 5
  });

  assert.strictEqual(res.status, 200);

  assert.deepStrictEqual(await res.json(), {
    visits: 5,
    served_by: os.hostname()
  });
});

test('a database error is a 500, not a crash', async (t) => {
  const res = await visitsWithCounter(t, {
    hit: async () => {
      throw new Error('gone');
    }
  });

  assert.strictEqual(res.status, 500);

  assert.deepStrictEqual(await res.json(), {
    error: 'database unavailable'
  });
});

test('shutdown closes the database counter exactly once', async () => {
  let calls = 0;

  const counter = {
    end: () => {
      calls += 1;
    }
  };

  const s = start({
    port: 0,
    siteDir,
    appEnv: 'test'
  }, counter);

  await once(s, 'listening');

  await stopServer(s, counter);

  assert.strictEqual(calls, 1);
  assert.strictEqual(s.listening, false);
});

test('a single database error preserves its message', () => {
  const err = new Error('connection refused');

  assert.strictEqual(
    databaseErrorMessage(err),
    'connection refused'
  );
});

test('multiple database errors are reported in order', () => {
  const err = {
    errors: [
      new Error('IPv6 refused'),
      new Error('IPv4 refused')
    ]
  };

  assert.strictEqual(
    databaseErrorMessage(err),
    'IPv6 refused, IPv4 refused'
  );
});
