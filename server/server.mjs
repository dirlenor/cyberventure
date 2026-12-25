// Realtime world server: sign-in, the site, positions, meetings and voice signalling.
//
// usage:
//   node server/server.mjs                         start (then open http://localhost:8770)
//   node server/server.mjs --local-test            isolated test team on http://127.0.0.1:8771/app/
//   node server/server.mjs adduser EMAIL [--lead]  let this Google account in (--lead: the one team lead)
//   node server/server.mjs deluser EMAIL           remove them (signs them out everywhere)
//
// Anyone can sign in with Google: a new account becomes a request the lead approves or rejects
// in the game's team panel, up to the member limit the lead sets there.
//
// Sign-in is "Sign in with Google" through Supabase Auth. server/supabase.json holds the
// project URL and publishable key (both public, they also go to the browser):
//   { "url": "https://xxxx.supabase.co", "key": "sb_publishable_..." }
//
// ponytail: zero dependencies. Server-Sent Events push to clients, plain POSTs come back.
// Fine for one team; move to WebSockets (or Colyseus) if rooms ever hold dozens of people.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const localTest = process.argv[2] === '--local-test';
if (localTest && process.env.NODE_ENV === 'production') throw new Error('Local test mode requires a development environment');
const PORT = +process.env.PORT || (localTest ? 8771 : 8770);
const ROOT = path.resolve(import.meta.dirname, '..');
const dataDir = localTest ? path.join(import.meta.dirname, '.local-test') : import.meta.dirname;
if (localTest) fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const here = f => path.join(dataDir, f);
const MEETING_FILE = here('meeting.json'), USERS_FILE = here('users.json'), SECRET_FILE = here('secret.key'), SETTINGS_FILE = here('settings.json');
const MAX_PENDING = 20; // open requests at once, so strangers can't flood the lead's list
const SUPABASE = !localTest && fs.existsSync(here('supabase.json')) ? JSON.parse(fs.readFileSync(here('supabase.json'))) : null;
const testUsers = { lead: 'lead@example.test', member: 'member@example.test', member2: 'member2@example.test' };
const CHARS = ['lead', 'designer', 'fashion', 'bear'];
const PUBLIC = ['/app/', '/assets/']; // only these folders are served
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.css': 'text/css', '.json': 'application/json' };

// ---------- accounts ----------
// users.json, by Google email: { "a@b.com": { lead: true, name, status } }
// status: missing or "approved" = in the team, "pending" = asked to join, "rejected" = turned down
const users = () => fs.existsSync(USERS_FILE) ? JSON.parse(fs.readFileSync(USERS_FILE)) : {};
const saveUsers = u => fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2), { mode: 0o600 });
if (localTest) {
  // Restore removed test accounts on restart so team management can be tested again.
  saveUsers({
    [testUsers.lead]: { name: 'หัวหน้าทดสอบ', lead: true, status: 'approved' },
    [testUsers.member]: { name: 'สมาชิกทดสอบ', lead: false, status: 'approved' },
    [testUsers.member2]: { name: 'สมาชิกทดสอบ 2', lead: false, status: 'approved' },
    ...users(),
  });
}
const statusOf = u => u.status || 'approved';
const count = (u, st) => Object.values(u).filter(x => statusOf(x) === st).length;
const settings = () => ({ maxMembers: 4, ...(fs.existsSync(SETTINGS_FILE) ? JSON.parse(fs.readFileSync(SETTINGS_FILE)) : {}) });
const sameHex = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const [cmd, cmdArg, cmdFlag] = process.argv.slice(2);
if (cmd === 'adduser' || cmd === 'deluser') {
  const email = (cmdArg || '').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error('ใส่อีเมล Google ของคนนั้น เช่น name@gmail.com'); process.exit(1); }
  const u = users();
  if (cmd === 'deluser') { delete u[email]; saveUsers(u); console.log(`ลบ ${email} แล้ว`); process.exit(0); }
  if (cmdFlag === '--lead' && Object.entries(u).some(([e, x]) => x.lead && e !== email)) {
    console.error('มีหัวหน้าทีมอยู่แล้ว (มีได้คนเดียว) ลบคนเดิมก่อนถ้าจะเปลี่ยน'); process.exit(1);
  }
  u[email] = { ...u[email], lead: cmdFlag === '--lead', status: 'approved' };
  saveUsers(u);
  console.log(`เพิ่ม ${email}${u[email].lead ? ' (หัวหน้าทีม)' : ''} แล้ว`);
  process.exit(0);
}

// sign-in token in a cookie: name + expiry, signed with a secret kept next to this file
const SECRET = fs.existsSync(SECRET_FILE) ? fs.readFileSync(SECRET_FILE, 'utf8') : (() => {
  const s = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 }); return s;
})();
const sign = s => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
const DAYS = 30;
function makeToken(email, name) {
  const body = Buffer.from(JSON.stringify({ email, name, exp: Date.now() + DAYS * 864e5 })).toString('base64url');
  return `${body}.${sign(body)}`;
}
function userFrom(req, url) {
  if (localTest) {
    const role = url.searchParams.get('testPlayer');
    if (!Object.hasOwn(testUsers, role)) return null;
    const email = testUsers[role], u = users()[email];
    return u ? { ...u, email, name: u.displayName || u.name } : null;
  }
  const m = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const [body, mac = ''] = m[1].split('.');
  if (!sameHex(mac, sign(body))) return null;
  const { email, name, exp } = JSON.parse(Buffer.from(body, 'base64url'));
  const u = users()[email]; // someone removed from the team stops working right away
  return u && exp > Date.now() ? { email, name: u.displayName || u.name || name, lead: !!u.lead, status: statusOf(u), char: u.char } : null;
}
// Secure when it came in over HTTPS (Caddy on the VPS says so in x-forwarded-proto)
const cookie = (req, v, age) => `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;

// Google sign-in: the browser hands us its Supabase access token; we ask Supabase who it belongs to
// (the docs' recommended check, works with every key type), then use our own cookie from there on
async function login({ access_token }) {
  if (!SUPABASE) return { status: 503, error: 'ยังไม่ได้ตั้งค่า Supabase (server/supabase.json)' };
  if (typeof access_token !== 'string') return { status: 400 };
  const r = await fetch(`${SUPABASE.url}/auth/v1/user`, { headers: { apikey: SUPABASE.key, authorization: `Bearer ${access_token}` } });
  if (!r.ok) return { status: 401, error: 'ยืนยันตัวตนกับ Google ไม่สำเร็จ ลองใหม่อีกครั้ง' };
  const g = await r.json(), email = (g.email || '').toLowerCase();
  // only a verified Google identity counts, not an email/password sign-up using someone's address
  if (!g.email_confirmed_at || !g.app_metadata?.providers?.includes('google')) return { status: 401, error: 'ต้องเข้าด้วยบัญชี Google' };
  const name = String(g.user_metadata?.full_name || g.user_metadata?.name || email.split('@')[0]).slice(0, 40); // display only
  const all = users(), u = all[email];
  if (u?.status === 'rejected') return { status: 403, error: 'หัวหน้าทีมยังไม่อนุมัติบัญชีนี้' };
  if (!u) { // first visit: becomes a request for the lead
    if (count(all, 'approved') >= settings().maxMembers) return { status: 403, error: 'ทีมเต็มแล้ว ติดต่อหัวหน้าทีม' };
    if (count(all, 'pending') >= MAX_PENDING) return { status: 429, error: 'มีคำขอค้างอยู่เยอะ ลองใหม่ภายหลัง' };
    all[email] = { lead: false, name, status: 'pending', at: Date.now() };
    saveUsers(all);
    toLead({ type: 'request', name, email });
  } else if (u.name !== name) { u.name = name; saveUsers(all); }
  return { status: 200, email, name: all[email].displayName || name, char: all[email].char, lead: !!all[email].lead, state: statusOf(all[email]) };
}

// ---------- world state ----------
const clients = new Map(); // tab id -> { res, user, player }
// ponytail: one meeting at a time, kept in a JSON file so a restart doesn't lose it
let meeting = fs.existsSync(MEETING_FILE) ? JSON.parse(fs.readFileSync(MEETING_FILE)) : null;
// who has been in the room while it is live: { email: { name, char, ms } }. For the lead's report only, so it is never sent with the meeting
let present = meeting?.present || {}, lastSeen = meeting?.lastSeen || 0;
if (meeting) { delete meeting.present; delete meeting.lastSeen; }
const inMeetingRoom = p => p.x >= 32 * 32 && p.x < 46 * 32 && p.y >= 2 * 32 && p.y < 12 * 32; // the room's tiles in app/index.html (32,2 · 14x10)
const saveMeeting = () => meeting ? fs.writeFileSync(MEETING_FILE, JSON.stringify({ ...meeting, present, lastSeen })) : fs.rmSync(MEETING_FILE, { force: true });
// meeting notes: each person's own notes while the meeting is live; filed into history when it ends
const NOTES_FILE = here('notes.json'), HISTORY_FILE = here('meetings.json');
let notes = fs.existsSync(NOTES_FILE) ? JSON.parse(fs.readFileSync(NOTES_FILE, 'utf8')) : {};
let history = fs.existsSync(HISTORY_FILE) ? JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')) : [];
function writeAtomic(file, data) { fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); }
// a meeting goes into history when it ends, or as cancelled when another one takes its place before it started
function fileMeeting() {
  const all = users(), entry = { id: crypto.randomUUID(), topic: meeting.topic, when: meeting.when, ended: Date.now(),
    invited: Object.entries(all).filter(([, u]) => u.lead || statusOf(u) === 'approved' && meeting.attendees.includes(u.char)).map(([email, u]) => ({ email, name: u.displayName || u.name, char: u.char || (u.lead ? 'lead' : undefined) })),
    ...(meeting.live ? { present: Object.entries(present).map(([email, p]) => ({ email, ...p })), lastSeen } : { cancelled: true }),
    notes: meeting.live ? Object.values(notes).filter(n => n.text.trim()) : [] };
  const next = [entry, ...history];
  try { writeAtomic(HISTORY_FILE, next); } catch (err) { console.error('Saving meeting history failed:', err.message); return [503, 'บันทึกประวัติประชุมไม่สำเร็จ']; }
  history = next;
  if (meeting.live) { notes = {}; fs.rmSync(NOTES_FILE, { force: true }); }
}
// the lead's own words on the month, for each member and for the team as a whole; only the lead ever gets them
const EVAL_FILE = here('evals.json');
let evals = fs.existsSync(EVAL_FILE) ? JSON.parse(fs.readFileSync(EVAL_FILE, 'utf8')) : {}; // { '2026-12': { email or 'team': { level, good, next, at } } }
// private letters between the lead and one member: { member email: { msgs: [{ at, lead, text }], seen: { lead, member } } }
const MAIL_FILE = here('mail.json');
let mail = fs.existsSync(MAIL_FILE) ? JSON.parse(fs.readFileSync(MAIL_FILE, 'utf8')) : {};
function threadFor(u, email) { // as one side sees it; ponytail: the newest 200 letters, add "load older" if a thread ever outgrows that
  const t = mail[email] || { msgs: [], seen: {} }, side = u.lead ? 'lead' : 'member', other = u.lead ? 'member' : 'lead';
  const boss = !u.lead && Object.values(users()).find(x => x.lead);
  return { with: u.lead ? email : '', ...(boss && { name: boss.displayName || boss.name, char: boss.char }),
    msgs: t.msgs.slice(-200).map(m => ({ at: m.at, text: m.text, mine: m.lead === !!u.lead })), seen: t.seen[side] || 0, theirs: t.seen[other] || 0 };
}
const mailFor = u => (u.lead ? Object.keys(mail) : [u.email]).map(email => threadFor(u, email));
function saveMail(email, thread, from) { // from: who just wrote, if anyone; goes only to that member and the lead
  const next = { ...mail, [email]: thread };
  try { writeAtomic(MAIL_FILE, next); } catch (err) { console.error('Saving mail failed:', err.message); return [503, 'ส่งไม่สำเร็จ กรุณาลองอีกครั้ง']; }
  mail = next;
  for (const c of clients.values()) if (c.user.lead || c.user.email === email)
    push(c, { type: 'mail', thread: threadFor(c.user, email), fresh: !!from && !!from.lead !== !!c.user.lead });
}
const taskFile = here('tasks.json');
let tasks = fs.existsSync(taskFile) ? JSON.parse(fs.readFileSync(taskFile, 'utf8')) : [];
// a task belongs to one or more people, who share it: any of them can start it, tick steps and hand it in
tasks = tasks.map(({ assignee, assigneeName, ...t }) => t.people ? t : { ...t, people: [{ email: assignee, name: assigneeName }] }); // from when it was one person
const has = (task, email) => task.people.some(p => p.email === email);
const namesOf = task => { const all = users(); return task.people.map(p => all[p.email]?.displayName || p.name); };
// own: a task the lead gave themselves. It is theirs alone: never shared, no two-task limit, nobody reviews it
function tasksFor(u) { // with current names and characters; emails only for the lead
  const all = users();
  return tasks.filter(t => u.lead && !t.own || has(t, u.email)).map(t => ({ ...t, people: t.people.map(({ email, name }) =>
    ({ name: all[email]?.displayName || name, char: all[email]?.char, ...(u.lead && { email }) })) }));
}

function saveTask(task, next, was) { // was: the task before people were taken off it, so they hear about it too
  try {
    fs.writeFileSync(taskFile + '.tmp', JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(taskFile + '.tmp', taskFile);
  } catch (err) {
    console.error('Saving tasks failed:', err.message);
    return [503, 'บันทึกงานไม่สำเร็จ กรุณาลองอีกครั้ง'];
  }
  tasks = next;
  for (const c of clients.values()) {
    if (c.user.lead || has(task, c.user.email) || was && has(was, c.user.email)) push(c, { type: 'tasks', tasks: tasksFor(c.user), changed: task.id });
  }
}

// what someone is working on, soonest deadline first: everyone sees these titles over their head, nothing else of the task
const doing = email => tasks.filter(t => has(t, email) && t.startedAt && !t.doneAt).sort((a, b) => a.dueAt - b.dueAt).map(t => t.title);
function refreshDoing(email) {
  for (const [pid, x] of clients) if (x.player && x.user.email === email) {
    x.player.doing = doing(email);
    broadcast({ type: 'doing', id: pid, titles: x.player.doing });
  }
}
const players = () => [...clients.values()].filter(c => c.player).map(c => c.player);
function push(c, msg) { c.res.write(`data: ${JSON.stringify(msg)}\n\n`); }
function broadcast(msg, except) { for (const [id, c] of clients) if (id !== except) push(c, msg); }
function drop(id) {
  const c = clients.get(id);
  clients.delete(id);
  if (c?.player) broadcast({ type: 'leave', id });
}
function toLead(msg) { for (const c of clients.values()) if (c.user.lead) push(c, msg); }

// team panel (lead only): approve / reject / remove people, set the member limit
function team() {
  const online = new Set([...clients.values()].map(c => c.user.email));
  return { maxMembers: settings().maxMembers, people: Object.entries(users()).map(([email, u]) =>
    ({ email, name: u.displayName || u.name || email.split('@')[0], char: u.char, lead: !!u.lead, status: statusOf(u), online: online.has(email) })) };
}
function teamAction({ action, email, max }) {
  const all = users(), u = all[email];
  if (action === 'max') {
    if (!Number.isInteger(max) || max < count(all, 'approved') || max > 50) return [400, `ตั้งได้ ${count(all, 'approved')}-50 คน`];
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ ...settings(), maxMembers: max }));
  } else {
    if (!u || u.lead) return [400];
    if (action === 'approve') {
      if (count(all, 'approved') >= settings().maxMembers) return [409, 'เต็มโควตาแล้ว เพิ่มจำนวนสมาชิกก่อน'];
      u.status = 'approved';
    } else if (action === 'reject') u.status = 'rejected';
    else if (action === 'remove') {
      delete all[email];
      for (const c of clients.values()) if (c.user.email === email) c.res.end(); // sign them out now
    } else return [400];
    saveUsers(all);
  }
  toLead({ type: 'team' });
}

const MAX_OPEN = 2; // tasks one person may hold before handing something in (same number in app/index.html)

// a task with no people waits in the lead's pile; it may have no deadline yet (dueAt null, steps without times)
const roomFor = people => {
  const full = people.filter(p => tasks.filter(t => has(t, p.email) && !t.doneAt).length >= MAX_OPEN);
  if (full.length) return [409, `${full.map(p => p.name).join(', ')} มีงานที่ยังไม่ส่งครบ ${MAX_OPEN} งานแล้ว`];
};
const member = email => {
  const roster = users(), u = typeof email === 'string' && Object.hasOwn(roster, email) && roster[email];
  return u && !u.lead && statusOf(u) === 'approved' ? { email, name: u.displayName || u.name || email.split('@')[0] } : null;
};

const handlers = {
  assignTask(id, c, { taskId, title, brief, assignees, startAt, dueAt, steps = [] }) {
    if (!c.user.lead) return [403, 'เฉพาะหัวหน้าทีมที่มอบหมายงานได้'];
    if (typeof taskId !== 'string' || !/^[0-9a-f]{32}$/.test(taskId)) return [400, 'รหัสงานไม่ถูกต้อง'];
    if (typeof title !== 'string' || !title.trim() || title.length > 120 ||
        typeof brief !== 'string' || brief.length > 2000) return [400, 'กรุณาตรวจชื่อและรายละเอียดงาน'];
    const own = Array.isArray(assignees) && assignees.length === 1 && assignees[0] === c.user.email;
    const pile = Array.isArray(assignees) && !assignees.length, undated = pile && dueAt === null;
    if (undated) startAt = null;
    else if (![startAt, dueAt].every(t => Number.isSafeInteger(t) && Number.isFinite(new Date(t).getTime())) ||
        dueAt <= startAt) return [400, 'กำหนดส่งต้องอยู่หลังเวลาเริ่ม'];
    if (!Array.isArray(steps) || steps.length > 8 || !steps.every(s => typeof s?.text === 'string' && s.text.trim() && s.text.length <= 80 &&
        (undated || Number.isSafeInteger(s.at) && s.at > startAt && s.at <= dueAt))) return [400, 'เวลาของแต่ละขั้นต้องอยู่ระหว่างเริ่มกับกำหนดส่ง'];
    steps = steps.map(s => ({ text: s.text.trim(), at: undated ? null : s.at })).sort((a, b) => a.at - b.at);
    const people = own ? [{ email: c.user.email, name: c.user.name }] : Array.isArray(assignees) ? assignees.map(member) : [null];
    if (people.includes(null) || new Set(assignees).size !== assignees.length) return [400, 'เลือกได้เฉพาะสมาชิกที่ได้รับอนุมัติแล้ว'];
    const previous = tasks.find(t => t.id === taskId);
    if (previous?.people.length) { // already given out: only a repeat of the same request is fine
      if (previous.title !== title.trim() || previous.brief !== brief.trim() || previous.people.map(p => p.email).sort().join() !== [...assignees].sort().join() ||
          previous.startAt !== startAt || previous.dueAt !== dueAt ||
          JSON.stringify((previous.steps || []).map(({ text, at }) => ({ text, at }))) !== JSON.stringify(steps)) return [409, 'รหัสงานนี้ถูกใช้แล้ว'];
      return;
    }
    const full = !own && roomFor(people); if (full) return full;
    const task = { ...(own && { own }), id: taskId, title: title.trim(), brief: brief.trim(), people, startAt, dueAt, steps, startedAt: null };
    if (previous) return saveTask(task, tasks.map(t => t === previous ? task : t)); // edited in the pile, or given out from there
    return saveTask(task, [...tasks, task]);
  },
  // the card dropped on a member: gives out a task from the pile, or adds one more person to a task that is not handed in
  givePerson(id, c, { taskId, email, dueAt }) {
    if (!c.user.lead) return [403, 'เฉพาะหัวหน้าทีมที่มอบหมายงานได้'];
    const task = tasks.find(t => t.id === taskId), person = member(email), now = Date.now();
    if (!task || !person) return [400, 'ไม่พบงานหรือสมาชิกคนนี้'];
    if (has(task, email)) return;
    if (task.own) return [409, 'งานส่วนตัวของหัวหน้า เพิ่มคนไม่ได้'];
    if (task.doneAt) return [409, 'งานนี้ส่งแล้ว เพิ่มคนไม่ได้'];
    const full = roomFor([person]); if (full) return full;
    const next = { ...task, people: [...task.people, person] };
    if (!task.people.length) { // time in the pile is not theirs: the clock starts now, unless a later start was planned
      const due = dueAt ?? task.dueAt;
      if (!Number.isSafeInteger(due) || !Number.isFinite(new Date(due).getTime()) || due <= now) return [400, 'เลือกกำหนดส่งก่อน'];
      const start = task.startAt > now && task.startAt < due ? task.startAt : now, steps = task.steps || [];
      const fits = steps.every(s => s.at > start && s.at <= due);
      Object.assign(next, { startAt: start, dueAt: due, steps: fits ? steps : steps.map((s, i) => ({ text: s.text, at: Math.round(start + (due - start) * (i + 1) / (steps.length + 1)) })) });
    }
    const failed = saveTask(next, tasks.map(t => t === task ? next : t));
    if (failed) return failed;
    refreshDoing(email);
  },
  // back to the pile, as long as nobody has started
  takeBack(id, c, { taskId }) {
    if (!c.user.lead) return [403, 'เฉพาะหัวหน้าทีมที่เอางานกลับได้'];
    const task = tasks.find(t => t.id === taskId);
    if (!task || task.own) return [404, 'ไม่พบงานนี้'];
    if (task.startedAt || task.doneAt) return [409, 'งานนี้เริ่มไปแล้ว'];
    const next = { ...task, people: [], warnedAt: undefined };
    return saveTask(next, tasks.map(t => t === task ? next : t), task);
  },
  dropTask(id, c, { taskId }) {
    if (!c.user.lead) return [403, 'เฉพาะหัวหน้าทีมที่ลบงานได้'];
    const task = tasks.find(t => t.id === taskId);
    const mine = task?.own && has(task, c.user.email);
    if (task?.people.length && !mine) return [409, 'ลบได้เฉพาะงานที่ยังอยู่ในกอง'];
    const failed = task && saveTask(task, tasks.filter(t => t !== task));
    if (failed) return failed;
    if (mine) refreshDoing(c.user.email);
  },
  evaluate(id, c, { month, who, level, good, next }) {
    if (!c.user.lead) return [403];
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isInteger(level) || level < 0 || level > 4 ||
        ![good, next].every(t => typeof t === 'string' && t.length <= 2000)) return [400, 'ข้อมูลประเมินไม่ถูกต้อง'];
    if (who !== 'team' && !(typeof who === 'string' && Object.hasOwn(users(), who) && !users()[who].lead) && !tasks.some(t => !t.own && has(t, who))) return [400, 'ไม่พบสมาชิกคนนี้'];
    const all = { ...evals, [month]: { ...evals[month], [who]: { level, good, next, at: Date.now() } } };
    try { writeAtomic(EVAL_FILE, all); } catch (err) { console.error('Saving evaluations failed:', err.message); return [503, 'บันทึกไม่สำเร็จ']; }
    evals = all;
  },
  startTask(id, c, { taskId }) {
    const task = tasks.find(t => t.id === taskId && has(t, c.user.email));
    if (!task) return [403, 'เฉพาะผู้รับผิดชอบที่เริ่มงานนี้ได้'];
    if (task.startedAt) return;
    const started = { ...task, startedAt: Date.now() };
    const failed = saveTask(started, tasks.map(t => t === task ? started : t));
    if (failed) return failed;
    for (const p of task.people) refreshDoing(p.email);
  },
  // tick a step of a started task on or off
  stepTask(id, c, { taskId, step, done }) {
    const task = tasks.find(t => t.id === taskId && has(t, c.user.email));
    if (!task) return [403, 'เฉพาะผู้รับผิดชอบที่ติ๊กขั้นตอนได้'];
    if (!task.startedAt || task.doneAt || !Number.isInteger(step) || !task.steps?.[step]) return [409, 'ติ๊กได้เฉพาะงานที่กำลังทำ'];
    const next = { ...task, steps: task.steps.map((s, i) => i === step ? { ...s, doneAt: done ? Date.now() : undefined, by: done ? c.user.name : undefined } : s) };
    return saveTask(next, tasks.map(t => t === task ? next : t));
  },
  finishTask(id, c, { taskId }) {
    const task = tasks.find(t => t.id === taskId && has(t, c.user.email));
    if (!task) return [403, 'เฉพาะผู้รับผิดชอบที่ส่งงานนี้ได้'];
    if (!task.startedAt) return [409, 'กดเริ่มงานก่อน'];
    if (task.doneAt) return;
    // subs: every hand-in with who sent it and what the review said, for the monthly report
    const at = Date.now(), done = { ...task, doneAt: at, ...(task.own && { approvedAt: at }), subs: [...(task.subs || []), { at, by: c.user.name }] };
    const failed = saveTask(done, tasks.map(t => t === task ? done : t));
    if (failed) return failed;
    for (const p of task.people) refreshDoing(p.email);
    if (task.own) return;
    toLead({ type: 'taskDone', id: done.id, title: done.title, name: namesOf(done).join(', '), late: done.subs[0].at > done.dueAt }); // a redo after the deadline is not late
    for (const x of clients.values()) if (x !== c && has(done, x.user.email)) push(x, { type: 'mateDone', title: done.title, name: c.user.name });
  },
  // lead checks a finished task: pass it, or send it back to be redone
  reviewTask(id, c, { taskId, ok }) {
    if (!c.user.lead) return [403];
    const task = tasks.find(t => t.id === taskId);
    if (!task?.doneAt) return [409, 'งานนี้ยังไม่ส่ง'];
    if (task.approvedAt) return [409, 'งานนี้ผ่านแล้ว'];
    const subs = (task.subs || [{ at: task.doneAt }]).map((s, i, all) => i === all.length - 1 ? { ...s, ok: !!ok, reviewedAt: Date.now() } : s);
    const next = ok ? { ...task, subs, approvedAt: Date.now() } : { ...task, subs, doneAt: undefined, approvedAt: undefined, redo: (task.redo || 0) + 1 };
    const failed = saveTask(next, tasks.map(t => t === task ? next : t));
    if (failed) return failed;
    for (const p of task.people) refreshDoing(p.email);
    for (const x of clients.values()) if (has(task, x.user.email)) push(x, { type: 'reviewed', title: task.title, ok: !!ok });
  },
  join(id, c, { char }) {
    if (!CHARS.includes(char)) return [400];
    const all = users(), u = all[c.user.email];
    if (!u || statusOf(u) !== 'approved') return [403];
    if (u.char && u.char !== char) return [409, 'บัญชีนี้เลือกตัวละครแล้ว'];
    if (char === 'lead' && !c.user.lead) return [403, 'ตัว Lead เลือกได้เฉพาะหัวหน้าทีม'];
    if ([...clients.values()].some(x => x.player && x.user.email === c.user.email)) return [409, 'บัญชีนี้เข้าอยู่แล้วในอีกแท็บหรืออีกเครื่อง'];
    if (players().some(p => p.char === char)) return [409, 'ตัวละครนี้กำลังออนไลน์อยู่'];
    if (!u.char) { u.char = char; saveUsers(all); }
    c.player = { id, user: c.user.name, char, x: 0, y: 0, dir: 'down', moving: false, doing: doing(c.user.email), mic: 0 };
    push(c, { type: 'doing', id, titles: c.player.doing });
    broadcast({ type: 'join', player: c.player }, id);
  },
  rename(id, c, { name }) {
    name = typeof name === 'string' ? name.trim() : '';
    if (!name || name.length > 40 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return [400, 'กรอกชื่อบรรทัดเดียว ความยาว 1–40 ตัวอักษร'];
    const all = users(), u = all[c.user.email];
    if (!c.player || !u || statusOf(u) !== 'approved') return [403];
    u.displayName = name;
    saveUsers(all);
    c.user.name = c.player.user = name;
    broadcast({ type: 'rename', id, name });
    toLead({ type: 'team' });
  },
  move(id, c, { x, y, dir, moving }) {
    if (!c.player || !Number.isFinite(x) || !Number.isFinite(y)) return [400];
    Object.assign(c.player, { x, y, dir: String(dir), moving: !!moving });
    broadcast({ type: 'move', id, x, y, dir: c.player.dir, moving: c.player.moving }, id);
  },
  // a member always writes to the lead; the lead picks the member
  sendMail(id, c, { to, text }) {
    const email = c.user.lead ? to : c.user.email;
    if (!member(email)) return [400, 'ไม่พบสมาชิกคนนี้'];
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) return [400, 'ข้อความยาวได้ไม่เกิน 1,000 ตัวอักษร'];
    const t = mail[email] || { msgs: [], seen: {} }, at = Date.now();
    return saveMail(email, { msgs: [...t.msgs, { at, lead: !!c.user.lead, text: text.trim() }], seen: { ...t.seen, [c.user.lead ? 'lead' : 'member']: at } }, c.user);
  },
  readMail(id, c, { to }) {
    const email = c.user.lead ? to : c.user.email;
    if (typeof email !== 'string' || !Object.hasOwn(mail, email)) return [400];
    return saveMail(email, { ...mail[email], seen: { ...mail[email].seen, [c.user.lead ? 'lead' : 'member']: Date.now() } });
  },
  // shown next to the name in the meeting room: 0 off, 1 on, 2 talking
  mic(id, c, { state }) {
    if (!c.player || ![0, 1, 2].includes(state)) return [400];
    if (c.player.mic === state) return;
    c.player.mic = state;
    broadcast({ type: 'mic', id, state }, id);
  },
  schedule(id, c, { topic, when, attendees }) {
    if (!c.user.lead) return [403];
    if (!Number.isFinite(when) || !Array.isArray(attendees)) return [400];
    topic = String(topic).slice(0, 80) || 'ประชุมทีม';
    if (meeting && (meeting.live || meeting.topic !== topic)) { const failed = fileMeeting(); if (failed) return failed; } // the same topic again just moves it
    present = {}; lastSeen = 0;
    meeting = { topic, when, created: Date.now(), organizer: 'lead',
                attendees: attendees.filter(a => CHARS.includes(a) && a !== 'lead'), warned: false, live: false };
    saveMeeting();
    broadcast({ type: 'meeting', meeting, event: 'invite' });
  },
  end(id, c) {
    if (!c.user.lead || !meeting) return [403];
    const topic = meeting.topic;
    const failed = fileMeeting(); if (failed) return failed;
    meeting = null; saveMeeting();
    broadcast({ type: 'meeting', meeting: null, event: 'end', topic });
  },
  note(id, c, { text }) {
    if (!meeting?.live) return [409, 'ยังไม่ได้เริ่มประชุม'];
    if (typeof text !== 'string' || text.length > 20000) return [400, 'บันทึกยาวเกินไป'];
    notes[c.user.email] = { name: c.user.name, text, at: Date.now() };
    try { writeAtomic(NOTES_FILE, notes); } catch (err) { console.error('Saving notes failed:', err.message); return [503, 'บันทึกไม่สำเร็จ']; }
  },
  signal(id, c, { to, data }) { // WebRTC offer/answer/ICE, passed straight to the other person
    const t = clients.get(to);
    if (!t) return [404];
    push(t, { type: 'signal', from: id, data });
  },
};

// due soon: tell the lead once per task, 30 minutes ahead (sooner for short tasks). If the lead is away it waits for them.
const warnAhead = t => Math.min(30 * 60000, (t.dueAt - t.startAt) / 4); // same rule as nearDue in app/index.html
setInterval(() => {
  if (![...clients.values()].some(c => c.user.lead && c.player)) return;
  for (const t of tasks.filter(t => t.people.length && !t.doneAt && !t.warnedAt && Date.now() >= t.dueAt - warnAhead(t))) {
    const warned = { ...t, warnedAt: Date.now() };
    if (saveTask(warned, tasks.map(x => x === t ? warned : x))) return; // could not save: try again next round
    for (const c of clients.values()) if (t.own ? has(t, c.user.email) : c.user.lead) push(c, { type: 'dueSoon', id: t.id });
  }
}, 5000);

// meeting clock: reminder one minute before, then "it's time"
let counted = Date.now(), lastSaved = 0;
setInterval(() => {
  const now = Date.now(), passed = Math.min(now - counted, 2000); counted = now; // a laptop waking up is not attendance
  if (meeting?.live) for (const { player, user } of clients.values()) if (player && inMeetingRoom(player)) {
    const first = !present[user.email];
    present[user.email] = { name: user.name, char: player.char, ms: (present[user.email]?.ms || 0) + passed };
    if (first || now - lastSaved > 15000) { lastSaved = now; lastSeen = now; saveMeeting(); } // a restart in the middle keeps the count
    lastSeen = now;
  }
  if (!meeting || meeting.live) return;
  const left = meeting.when - Date.now();
  if (!meeting.warned && left <= 60000 && meeting.when - meeting.created > 60000) {
    meeting.warned = true; saveMeeting();
    broadcast({ type: 'meeting', meeting, event: 'reminder' });
  }
  if (left <= 0) {
    meeting.live = true; saveMeeting();
    broadcast({ type: 'meeting', meeting, event: 'start' });
  }
}, 500);

// ---------- http ----------
function readJson(req) {
  return new Promise(resolve => {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 64e3) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve(null); } });
  });
}
const json = (res, status, obj, headers = {}) =>
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(obj ? JSON.stringify(obj) : '');

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (localTest) {
    const host = req.headers.host;
    const opensLobby = req.method === 'GET' && ['/', '/app/'].includes(url.pathname);
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(host) ||
        (req.headers.origin && req.headers.origin !== `http://${host}`) ||
        (req.headers['sec-fetch-site'] === 'cross-site' && !opensLobby) ||
        req.headers.forwarded || req.headers['x-forwarded-for']) {
      return res.writeHead(403).end();
    }
  }
  const id = url.searchParams.get('id');

  if (localTest && url.pathname === '/config') return json(res, 200, { localTest: true });
  if (localTest && ['/login', '/logout'].includes(url.pathname)) return res.writeHead(404).end();
  if (url.pathname === '/login' && req.method === 'POST') {
    const r = await login(await readJson(req) || {}).catch(() => ({ status: 502, error: 'ติดต่อ Supabase ไม่ได้' }));
    if (r.status !== 200) return json(res, r.status, { error: r.error || 'เข้าสู่ระบบไม่สำเร็จ' });
    return json(res, 200, { name: r.name, char: r.char, lead: r.lead, status: r.state }, { 'set-cookie': cookie(req, makeToken(r.email, r.name), DAYS * 86400) });
  }
  if (url.pathname === '/logout' && req.method === 'POST') return json(res, 204, null, { 'set-cookie': cookie(req, '', 0) });
  if (url.pathname === '/config') return json(res, 200, SUPABASE ? { url: SUPABASE.url, key: SUPABASE.key } : {});
  if (url.pathname === '/me') { const u = userFrom(req, url); return u ? json(res, 200, { name: u.name, lead: u.lead, status: u.status, char: u.char }) : json(res, 401); }
  if (url.pathname === '/team') {
    const u = userFrom(req, url);
    if (!u?.lead) return json(res, 403);
    if (req.method !== 'POST') return json(res, 200, team());
    const [status = 200, error] = teamAction(await readJson(req) || {}) || [];
    return json(res, status, error ? { error } : team());
  }

  if (url.pathname === '/meetings') { // the team's meeting history, newest first
    const u = userFrom(req, url);
    return u && (u.lead || u.status === 'approved') ? json(res, 200, u.lead ? history : // who came, and what was cancelled, is for the lead's report
      history.filter(m => !m.cancelled).map(({ id, topic, when, ended, notes }) => ({ id, topic, when, ended, notes }))) : json(res, 401);
  }
  if (url.pathname === '/evals') return userFrom(req, url)?.lead ? json(res, 200, evals) : json(res, 403);
  if (url.pathname === '/events') {
    const user = userFrom(req, url);
    if (user?.status !== 'approved') return res.writeHead(401).end();
    if (!id || clients.has(id)) return res.writeHead(400).end();
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    // newest connection of an account wins: after a reload the old one can linger behind
    // nginx/Cloudflare for a while, and it would still hold the character
    for (const [oid, c] of clients) if (c.user.email === user.email) { push(c, { type: 'replaced' }); c.res.end(); drop(oid); }
    clients.set(id, { res, user, player: null });
    push(clients.get(id), { type: 'hello', players: players(), meeting, tasks: tasksFor(user), mail: mailFor(user), note: notes[user.email]?.text || '' });
    const ping = setInterval(() => res.write(': ping\n\n'), 20000); // keeps proxies/tunnels from closing it
    req.on('close', () => { clearInterval(ping); if (clients.get(id)?.res === res) drop(id); });
    return;
  }

  if (url.pathname === '/send' && req.method === 'POST') {
    const msg = await readJson(req);
    const c = clients.get(id), user = userFrom(req, url);
    if (!c || user?.status !== 'approved' || user.email !== c.user.email) return res.writeHead(401).end(); // a tab id only works for its own account
    const h = handlers[msg?.type];
    if (!h) return res.writeHead(400).end();
    const [status = 204, error] = h(id, c, msg) || [];
    return error ? json(res, status, { error }) : res.writeHead(status).end();
  }

  if (url.pathname === '/') return res.writeHead(302, { location: '/app/' }).end();
  // static files: only the game page and its art
  const rel = decodeURIComponent(url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
  const file = path.join(ROOT, rel);
  if (!PUBLIC.some(p => file.startsWith(path.join(ROOT, p)))) return res.writeHead(404).end('not found');
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
}).listen(PORT, localTest ? '127.0.0.1' : process.env.HOST, () => { // HOST=127.0.0.1 on the VPS: only Caddy reaches it
  const n = Object.keys(users()).length;
  console.log(`world server on http://${localTest ? '127.0.0.1' : 'localhost'}:${PORT}/app/  (${n} team members${n ? '' : ': add yourself with "node server/server.mjs adduser EMAIL --lead"'})`);
  if (!localTest && !SUPABASE) console.log('Google sign-in needs server/supabase.json: { "url": "https://xxxx.supabase.co", "key": "sb_publishable_..." }');
});
