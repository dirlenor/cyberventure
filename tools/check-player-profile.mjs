// Run with node --test tools/check-player-profile.mjs. All accounts and files are temporary.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('character and display name survive a new Google session', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cyber-profile-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const email = 'member@example.test';
  const provider = http.createServer((req, res) => res.end(JSON.stringify({
    email, email_confirmed_at: '2026-01-01', app_metadata: { providers: ['google'] },
    user_metadata: { full_name: 'Google Name' },
  })));
  await once(provider.listen(0, '127.0.0.1'), 'listening');
  t.after(() => provider.close());
  await writeFile(path.join(dir, 'supabase.json'), JSON.stringify({
    url: `http://127.0.0.1:${provider.address().port}`, key: 'test',
  }));
  await writeFile(path.join(dir, 'users.json'), JSON.stringify({ [email]: { status: 'approved' } }));
  await copyFile(new URL('../server/server.mjs', import.meta.url), path.join(dir, 'server.mjs'));
  const socket = http.createServer();
  await once(socket.listen(0, '127.0.0.1'), 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: dir, env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
  });
  t.after(() => server.kill());
  await once(server.stdout, 'data');
  const base = `http://127.0.0.1:${port}`;
  let cookie;
  async function login() {
    const r = await fetch(base + '/login', { method: 'POST', body: JSON.stringify({ access_token: 'fixture' }) });
    assert.equal(r.status, 200);
    cookie = r.headers.get('set-cookie').split(';')[0];
    return r.json();
  }
  const stream = new AbortController();
  t.after(() => stream.abort());
  const connect = id => fetch(base + '/events?id=' + id, { headers: { cookie }, signal: stream.signal });
  const send = (id, msg) => fetch(base + '/send?id=' + id, {
    method: 'POST', headers: { cookie }, body: JSON.stringify(msg),
  });
  assert.equal((await login()).char, undefined);
  assert.equal((await connect('first')).status, 200);
  assert.equal((await send('first', { type: 'join', char: 'designer' })).status, 204);
  assert.equal((await send('first', { type: 'rename', name: ' ' })).status, 400);
  assert.equal((await send('first', { type: 'rename', name: ' นักออกแบบ ' })).status, 204);
  const me = await (await fetch(base + '/me', { headers: { cookie } })).json();
  assert.equal(me.name, 'นักออกแบบ');
  const returning = await login();
  assert.equal(returning.name, me.name);
  assert.equal(returning.char, 'designer');
  assert.equal((await connect('second')).status, 200);
  assert.equal((await send('second', { type: 'join', char: 'bear' })).status, 409);
  assert.equal((await send('second', { type: 'join', char: 'designer' })).status, 204);
});
