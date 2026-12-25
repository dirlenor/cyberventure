// Two-task limit, timeline steps and the "due soon" alert, against a throwaway copy of the server. Run: node tools/check-tasks.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'cyber-'));
cpSync(path.join(import.meta.dirname, '../server/server.mjs'), path.join(dir, 'server.mjs')); // its data lands next to it
const PORT = 8799, base = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, [path.join(dir, 'server.mjs'), '--local-test'], { env: { ...process.env, PORT }, stdio: 'inherit' });
const wait = ms => new Promise(r => setTimeout(r, ms));
try {
  for (let i = 0; i < 50 && !(await fetch(base + '/config').catch(() => null)); i++) await wait(100);
  const player = async (role, char) => {
    const id = role + Date.now() + 'abcdefgh', seen = [];
    const events = await fetch(`${base}/events?id=${id}&testPlayer=${role}`);
    (async () => { let buf = ''; for await (const chunk of events.body.pipeThrough(new TextDecoderStream())) {
      buf += chunk; const parts = buf.split('\n\n'); buf = parts.pop();
      for (const p of parts) if (p.startsWith('data: ')) seen.push(JSON.parse(p.slice(6)));
    } })().catch(() => {});
    const send = async (type, data) => (await fetch(`${base}/send?id=${id}&testPlayer=${role}`, { method: 'POST', body: JSON.stringify({ type, ...data }) })).status;
    await wait(200); assert.equal(await send('join', { char }), 204);
    return { send, seen };
  };
  const lead = await player('lead', 'lead'), member = await player('member', 'designer'), mate = await player('member2', 'bear');
  const people = (await (await fetch(`${base}/team?testPlayer=lead`)).json()).people;
  const [first, second] = people.filter(p => !p.lead).map(p => p.email), now = Date.now(), H = 36e5;
  const task = (n, more = {}) => ({ taskId: String(n).repeat(32), title: 'งาน ' + n, brief: '', assignees: [first], startAt: now, dueAt: now + H, ...more });

  assert.equal(await lead.send('assignTask', task(1, { steps: [{ text: 'นอกเวลา', at: now + 2 * H }] })), 400);
  const one = task(1, { steps: [{ text: 'ข', at: now + H / 2 }, { text: 'ก', at: now + H / 4 }] });
  assert.equal(await lead.send('assignTask', one), 204);
  assert.equal(await lead.send('assignTask', one), 204, 'a repeat of the same request is harmless');
  assert.equal(await lead.send('assignTask', task(2, { startAt: now - H, dueAt: now + 60000 })), 204); // nearly due
  assert.equal(await lead.send('assignTask', task(3)), 409, 'third open task is refused');

  assert.equal(await member.send('stepTask', { taskId: one.taskId, step: 0, done: true }), 409, 'not started yet');
  assert.equal(await member.send('startTask', { taskId: one.taskId }), 204);
  assert.equal(await member.send('stepTask', { taskId: one.taskId, step: 0, done: true }), 204);
  assert.equal(await lead.send('stepTask', { taskId: one.taskId, step: 1, done: true }), 403);
  await wait(100);
  const steps = lead.seen.filter(m => m.type === 'tasks').at(-1).tasks.find(t => t.id === one.taskId).steps;
  assert.deepEqual(steps.map(s => [s.text, !!s.doneAt]), [['ก', true], ['ข', false]]);

  assert.equal(await member.send('finishTask', { taskId: one.taskId }), 204);
  assert.equal(await lead.send('assignTask', task(3)), 204, 'handing one in frees a place');
  await wait(11000);
  assert.deepEqual(lead.seen.filter(m => m.type === 'dueSoon').map(m => m.id), [task(2).taskId], 'one alert, for the task that is nearly due');
  assert.equal(member.seen.filter(m => m.type === 'dueSoon').length, 0);

  const pair = task(4, { assignees: [first, second], steps: [{ text: 'ค', at: now + H / 2 }] });
  assert.equal(await lead.send('assignTask', pair), 409, 'one of the two is full');
  assert.equal(await member.send('startTask', { taskId: task(3).taskId }), 204);
  assert.equal(await member.send('finishTask', { taskId: task(3).taskId }), 204);
  assert.equal(await lead.send('assignTask', task(5, { assignees: [first, first] })), 400);
  assert.equal(await lead.send('assignTask', pair), 204);
  assert.equal(await mate.send('startTask', { taskId: pair.taskId }), 204);
  assert.equal(await member.send('stepTask', { taskId: pair.taskId, step: 0, done: true }), 204, 'either of them can tick');
  assert.equal(await mate.send('startTask', { taskId: task(2).taskId }), 403, 'not on that task');
  await wait(100);
  assert.deepEqual(lead.seen.filter(m => m.type === 'doing').slice(-2).map(m => m.titles), [[pair.title], [pair.title]], 'both show what they are working on');
  assert.equal(await mate.send('finishTask', { taskId: pair.taskId }), 204);
  await wait(100);
  const seen = mate.seen.filter(m => m.type === 'tasks').at(-1).tasks;
  assert.deepEqual(seen.map(t => t.id), [pair.taskId], 'sees only their own tasks');
  assert.deepEqual(seen[0].people.map(p => p.char), ['designer', 'bear']);
  assert.ok(!JSON.stringify(seen).includes('@'), 'no emails for members');
  assert.equal(member.seen.filter(m => m.type === 'mateDone').length, 1);
  assert.equal(mate.seen.filter(m => m.type === 'mateDone').length, 0);
  assert.deepEqual(lead.seen.filter(m => m.type === 'doing').at(-1).titles, [], 'cleared once handed in');

  assert.equal(await lead.send('reviewTask', { taskId: pair.taskId, ok: false }), 204);
  assert.equal(await member.send('finishTask', { taskId: pair.taskId }), 204);
  assert.equal(await lead.send('reviewTask', { taskId: pair.taskId, ok: true }), 204);
  assert.equal(await lead.send('reviewTask', { taskId: pair.taskId, ok: false }), 409, 'a passed task stays passed');
  await wait(100);
  const log = lead.seen.filter(m => m.type === 'tasks').at(-1).tasks.find(t => t.id === pair.taskId).subs;
  assert.deepEqual(log.map(x => [x.by, x.ok, x.reviewedAt >= x.at]), [['สมาชิกทดสอบ 2', false, true], ['สมาชิกทดสอบ', true, true]], 'every round is on record');

  // the pile: post without people, give out by dropping on a member, take back, delete
  const newest = async (who, id) => { await wait(100); return who.seen.filter(m => m.type === 'tasks').at(-1).tasks.find(t => t.id === id); };
  const idea = task(6, { assignees: [], startAt: null, dueAt: null, steps: [{ text: 'ง' }, { text: 'จ' }] }), id = idea.taskId;
  assert.equal(await lead.send('assignTask', { ...idea, assignees: [second] }), 400, 'a person needs a deadline');
  assert.equal(await lead.send('assignTask', idea), 204);
  assert.equal(await newest(mate, id), undefined, 'members do not see the pile');
  assert.equal(await lead.send('assignTask', { ...idea, title: 'แก้ชื่อ' }), 204, 'can be edited in the pile');
  assert.equal(await member.send('givePerson', { taskId: id, email: first, dueAt: now + H }), 403);
  assert.equal(await lead.send('givePerson', { taskId: id, email: second }), 400, 'no deadline yet');
  assert.equal(await lead.send('givePerson', { taskId: id, email: second, dueAt: Date.now() + H }), 204);
  const given = await newest(mate, id);
  assert.equal(given.title, 'แก้ชื่อ');
  assert.ok(given.startAt < given.steps[0].at && given.steps[0].at < given.steps[1].at && given.steps[1].at < given.dueAt, 'steps get their times');
  assert.equal(await lead.send('dropTask', { taskId: id }), 409, 'only from the pile');
  assert.equal(await lead.send('takeBack', { taskId: id }), 204);
  assert.equal(await newest(mate, id), undefined, 'gone from their screen');
  assert.equal(await lead.send('givePerson', { taskId: id, email: second }), 204, 'keeps its deadline');
  assert.equal(await mate.send('startTask', { taskId: id }), 204);
  assert.equal(await lead.send('takeBack', { taskId: id }), 409, 'already started');
  assert.equal(await lead.send('givePerson', { taskId: id, email: first }), 204, 'a second person can join');
  assert.equal((await newest(member, id)).people.length, 2);
  assert.equal(await lead.send('assignTask', task(7, { assignees: [first] })), 409, 'full');
  assert.equal(await lead.send('assignTask', task(7, { assignees: [] })), 204);
  assert.equal(await lead.send('givePerson', { taskId: task(7).taskId, email: first }), 409, 'full');
  assert.equal(await lead.send('dropTask', { taskId: task(7).taskId }), 204);
  assert.equal(await newest(lead, task(7).taskId), undefined);

  // the lead's own tasks: apart from the team's
  const boss = people.find(p => p.lead).email, mine = n => task(n, { assignees: [boss], steps: [{ text: 'ฉ', at: now + H / 2 }] });
  assert.equal(await lead.send('assignTask', task('a', { assignees: [boss, first] })), 400, 'never shared with a member');
  for (const n of ['a', 'b', 'c']) assert.equal(await lead.send('assignTask', mine(n)), 204, 'no two-task limit');
  assert.equal(await lead.send('assignTask', mine('a')), 204, 'a repeat is harmless');
  assert.equal((await newest(lead, mine('a').taskId)).own, true);
  assert.equal(await lead.send('givePerson', { taskId: mine('a').taskId, email: second }), 409);
  assert.equal(await member.send('startTask', { taskId: mine('a').taskId }), 403);
  const alerts = lead.seen.filter(m => m.type === 'taskDone').length;
  assert.equal(await lead.send('startTask', { taskId: mine('a').taskId }), 204);
  assert.equal(await lead.send('stepTask', { taskId: mine('a').taskId, step: 0, done: true }), 204);
  assert.equal(await lead.send('finishTask', { taskId: mine('a').taskId }), 204);
  assert.ok((await newest(lead, mine('a').taskId)).approvedAt, 'done without a review');
  assert.equal(lead.seen.filter(m => m.type === 'taskDone').length, alerts);
  assert.equal(await member.send('dropTask', { taskId: mine('b').taskId }), 403);
  assert.equal(await lead.send('dropTask', { taskId: mine('b').taskId }), 204);
  assert.equal(await newest(lead, mine('b').taskId), undefined);
  assert.ok(![member, mate].some(p => p.seen.some(m => m.type === 'tasks' && m.tasks.some(t => t.own))), 'members never get them');

  // the monthly evaluation: the lead's alone
  const ev = { month: '2026-12', who: first, level: 3, good: 'ดี', next: '' };
  assert.equal(await lead.send('evaluate', ev), 204);
  assert.equal(await lead.send('evaluate', { ...ev, who: 'team' }), 204);
  for (const bad of [{ month: '2026-13' }, { level: 5 }, { who: boss }, { who: '__proto__' }, { good: 'x'.repeat(2001) }]) assert.equal(await lead.send('evaluate', { ...ev, ...bad }), 400);
  assert.equal(await member.send('evaluate', ev), 403);
  assert.equal((await fetch(`${base}/evals?testPlayer=member`)).status, 403);
  assert.deepEqual(Object.keys((await (await fetch(`${base}/evals?testPlayer=lead`)).json())['2026-12']), [first, 'team']);

  assert.equal(await member.send('mic', { state: 2 }), 204);
  assert.equal(await member.send('mic', { state: 9 }), 400);
  await wait(100);
  assert.deepEqual(mate.seen.filter(m => m.type === 'mic').map(m => m.state), [2], 'others see who is talking');
  assert.equal(member.seen.filter(m => m.type === 'mic').length, 0);

  // private letters: only the two of them, whoever asks
  const letters = who => who.seen.filter(m => m.type === 'mail');
  assert.equal(await member.send('sendMail', { to: second, text: ' ติดปัญหาอยู่ ' }), 204, 'a member cannot pick another recipient');
  assert.equal(await lead.send('sendMail', { to: first, text: 'เล่ามาเลย' }), 204);
  assert.equal(await lead.send('sendMail', { to: 'nobody@example.test', text: 'x' }), 400);
  assert.equal(await lead.send('sendMail', { to: '__proto__', text: 'x' }), 400);
  assert.equal(await member.send('sendMail', { text: '  ' }), 400);
  assert.equal(await member.send('sendMail', { text: 'ก'.repeat(1001) }), 400);
  assert.equal(await member.send('readMail', {}), 204);
  assert.equal(await mate.send('readMail', { to: first }), 400, 'not their thread');
  await wait(100);
  assert.equal(letters(mate).length, 0, 'nobody else hears of it');
  assert.deepEqual(letters(member).map(m => m.fresh), [false, true, false]);
  assert.deepEqual(letters(lead).map(m => m.fresh), [true, false, false]);
  const thread = letters(lead).at(-1).thread;
  assert.equal(thread.with, first);
  assert.deepEqual(thread.msgs.map(m => [m.text, m.mine]), [['ติดปัญหาอยู่', false], ['เล่ามาเลย', true]]);
  assert.ok(thread.theirs >= thread.msgs[1].at, 'the lead sees it was read');
  assert.ok(!JSON.stringify(letters(member)).includes('@'), 'no emails for members');

  // the page: a function nobody calls means a feature was cut off by accident (it happened to screen sharing)
  const page = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
  const orphans = [...page.matchAll(/^(?:async )?function (\w+)/gm)].map(m => m[1]).filter(f => page.match(new RegExp(`\\b${f}\\b`, 'g')).length < 2);
  assert.deepEqual(orphans, []);

  // meetings: who was asked, who came and for how long; the lead's eyes only
  const meetings = async role => (await fetch(`${base}/meetings?testPlayer=${role}`)).json();
  const invite = topic => lead.send('schedule', { topic, when: Date.now() + H, attendees: ['designer', 'bear'] });
  assert.equal(await invite('ยกเลิก'), 204);
  assert.equal(await invite('วางแผน'), 204);
  assert.equal(await invite('วางแผน'), 204, 'moved, not cancelled');
  assert.equal(await lead.send('schedule', { topic: 'วางแผน', when: Date.now() - 1, attendees: ['designer', 'bear'] }), 204);
  await member.send('move', { x: 34 * 32, y: 7 * 32, dir: 'down', moving: false });
  await mate.send('move', { x: 5 * 32, y: 7 * 32, dir: 'down', moving: false });
  await wait(2200);
  assert.ok(!JSON.stringify(member.seen.filter(m => m.type === 'meeting')).includes('@'), 'no emails for members');
  assert.equal(await lead.send('end', {}), 204);
  const [held, cancelled, ...older] = await meetings('lead');
  assert.equal(older.length, 0);
  assert.deepEqual([held.topic, cancelled.topic, cancelled.cancelled], ['วางแผน', 'ยกเลิก', true]);
  assert.deepEqual(held.invited.map(p => p.char).sort(), ['bear', 'designer', 'lead']);
  assert.deepEqual(held.present.map(p => p.email), [first]);
  assert.ok(held.present[0].ms > 900 && held.present[0].ms < 3000);
  assert.deepEqual((await meetings('member')).map(m => Object.keys(m).join()), ['id,topic,when,ended,notes']);
  console.log('Task limit, shared tasks, steps and due-soon alert OK');
} finally { srv.kill(); rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
