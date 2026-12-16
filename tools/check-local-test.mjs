// Start node server/server.mjs --local-test first, then run node tools/check-local-test.mjs.
import assert from 'node:assert/strict';

const base = `http://127.0.0.1:${process.env.PORT || 8771}`;
const get = path => fetch(new URL(path, base));
assert.equal((await (await get('/config')).json()).localTest, true);
assert.equal((await get('/me')).status, 401);
for (const [role, lead] of [['lead', true], ['member', false]]) {
  const account = await (await get(`/me?testPlayer=${role}`)).json();
  assert.equal(account.lead, lead);
  assert.equal(account.status, 'approved');
  assert.equal((await get(`/team?testPlayer=${role}`)).status, lead ? 200 : 403);
}
console.log('Local test accounts and team permissions OK');
