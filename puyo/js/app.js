import { loadManifest, Pictures } from './assets.js';
import { Sound } from './sound.js';
import { Match } from './game.js';
import { Renderer } from './render.js';
import { Pad, KEYMAPS } from './pad.js';
import { Net, netErrorText, CODE_LENGTH, recordResults, fetchRanking, signIn, signInErrorText, whoAmI, signOut, recordGame, fetchRecords } from './net.js';
import { Fireworks } from './fireworks.js';
import { ITEMS } from './items.js';
import { randomSeed } from './rng.js';
import { levelOf } from './ai.js';
import * as achieve from './achieve.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
let manifest;
let pictures;
let renderer;
let sound = null;
let match = null;
let pads = [null, null];
let lastSetup = null;

// Characters 00-34 from the original. 05 is a joke card, not a fighter. Names only where the
// picture leaves no doubt; the rest show just their picture.
const ROSTER = Array.from({ length: 35 }, (_, i) => i).filter((i) => i !== 5);
const NAMES = {
  0: '아르르', 1: '스켈레톤 T', 10: '파노티', 11: '세리리', 15: '미이라', 19: '하피', 21: '나스 그레이브',
  23: '스케토우다라', 25: '위치', 28: '미노타우로스', 29: '드라코 켄타우로스', 30: '조우 다이마왕', 31: '셰조', 32: '루루', 33: '사탄', 34: '사탄',
};
const charName = (id) => NAMES[id] ?? `#${id}`;
// The SD figure sheet: three poses stacked, shown in CSS by background-size 100% 300%.
const figureUrl = (id) => `url("assets/p2/hd/GRP_SD_SD_${String(id).padStart(2, '0')}.png")`;
const NAME_MAX = 10;
const pick = { me: 0, cpu: 'random' };
let picking = 'me';

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* not remembered */ } },
};

// ---- account ---------------------------------------------------------------------------------
// The name is the player's id. A phone signs in once (name + password) and keeps the server's
// token, so it opens straight away after that. My record is kept with it, updated on this phone
// at once and then by the server; games played offline wait in a queue and go up later.

let account = null; // { name, token, record }
try { account = JSON.parse(store.get('puyo-account', '') || 'null'); } catch { account = null; }
const saveAccount = () => store.set('puyo-account', account ? JSON.stringify(account) : '');
let pending = [];
try { pending = JSON.parse(store.get('puyo-pending', '') || '[]'); } catch { pending = []; }
const savePending = () => store.set('puyo-pending', JSON.stringify(pending.slice(-50)));

// The same sums the server does (puyo_record_game), so the next result is right even offline.
function addToRecord(rec, g) {
  const r = { best_level: 0, best_chain: 0, best_score: 0, cpu: {}, cpu_games: 0, cpu_wins: 0, online_games: 0, online_wins: 0, all_clears: 0, ...rec };
  r.cpu = { ...r.cpu };
  if (g.kind === 'cpu') {
    const cell = r.cpu[g.level] ?? { w: 0, l: 0 };
    r.cpu[g.level] = { w: cell.w + (g.won ? 1 : 0), l: cell.l + (g.won ? 0 : 1) };
    r.cpu_games++;
    if (g.won) { r.cpu_wins++; r.best_level = Math.max(r.best_level, g.level); }
  } else {
    r.online_games++;
    if (g.won) r.online_wins++;
  }
  r.best_chain = Math.max(r.best_chain, g.chain);
  r.best_score = Math.max(r.best_score, g.score);
  r.all_clears += g.clears;
  return r;
}

function saveGame(g) {
  account.record = addToRecord(account.record, g);
  saveAccount();
  pending.push(g);
  savePending();
  flushGames();
}

// Sends the queued games, oldest first; the server's record replaces the one kept here.
let flushing = false;
async function flushGames() {
  if (flushing || !account || !pending.length) return;
  flushing = true;
  try {
    while (pending.length && account) {
      const res = await recordGame(account.token, pending[0]);
      pending.shift();
      savePending();
      if (res?.after && account) { account.record = res.after; saveAccount(); }
    }
  } catch (err) {
    if (String(err?.message).includes('not_signed_in')) signedOut('다른 곳에서 로그아웃됐어요. 다시 로그인해 주세요.');
  } finally {
    flushing = false;
  }
}

// Checks this phone's token with the server (quietly; offline keeps the account as it is).
async function refreshAccount() {
  if (!account) return;
  try {
    const me = await whoAmI(account.token);
    if (!me) { signedOut('다시 로그인해 주세요.'); return; }
    if (!pending.length) account.record = me.record;
    saveAccount();
    flushGames();
  } catch { /* offline */ }
}

function signedOut(message = '') {
  account = null;
  pending = [];
  saveAccount();
  savePending();
  showLogin(message);
}

let afterLogin = null; // where to go once signed in
function showLogin(message = '') {
  for (const id of ['home', 'menu', 'lobby', 'end']) $(id).hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = message;
  $('login-name').value = $('login-name').value || store.get('puyo-name', '');
  for (const el of document.querySelectorAll('#login [data-puyo]')) puyoStyle(el, 38);
}
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('login-name').value.trim(), pass = $('login-pass').value;
  $('login-go').disabled = true;
  $('login-error').textContent = '';
  try {
    const res = await signIn(name, pass);
    account = { name: res.name, token: res.token, record: null };
    try { account.record = (await whoAmI(res.token))?.record ?? null; } catch { /* filled in later */ }
    saveAccount();
    setName(res.name);
    $('login-pass').value = '';
    $('login').hidden = true;
    const go = afterLogin ?? showHome;
    afterLogin = null;
    go();
  } catch (err) {
    $('login-error').textContent = signInErrorText(err);
  } finally {
    $('login-go').disabled = false;
  }
});
$('home-switch').onclick = () => {
  if (account) signOut(account.token).catch(() => {});
  signedOut();
};

// A puyo from the 4x sheets as a CSS background: "R,0,0" is colour, frame column, frame row.
function puyoStyle(el, size) {
  const [c, fx, fy] = el.dataset.puyo.split(','), k = size / 32;
  Object.assign(el.style, {
    backgroundImage: `url("assets/p2/hd/GRP_PUYO_${c}.png")`,
    backgroundSize: `${640 * k}px ${64 * k}px`,
    backgroundPosition: `${-fx * 32 * k}px ${-fy * 32 * k}px`,
  });
}

// ---- music modes ---------------------------------------------------------------------------
// 오락실 모드: the original MIDI songs. 전장 모드: the OGG songs (assets/p2/bgm), each falling back
// to an original song where the browser can't play OGG.

const oggSongs = {};
const oggSong = (id, fallback) => (oggSongs[id] ??= { id, ogg: true, fallback });
const hasOgg = () => !!manifest?.bgm?.length;
const bgmMode = () => (hasOgg() && $('bgm').value === 'battle' ? 'battle' : 'arcade');
function gameSongs(mode) {
  const arcade = manifest.music.filter((s) => s.loop && s.id.startsWith('PUYO2'));
  if (mode !== 'battle' || !hasOgg()) return arcade;
  return manifest.bgm.map((id, k) => oggSong(id, arcade[k % arcade.length]));
}
const BGM_NAMES = { arcade: '오락실 모드', battle: '전장 모드' };
// How often each 전장 모드 song comes up, as picked by ear: 0 never, 1 normal, 2.5 the
// favourites (1, 2 and 7). Songs not listed don't play.
const BGM_WEIGHTS = { F2_01: 2.5, F2_02: 2.5, F2_05: 1, F2_06: 1, F2_07: 2.5, F2_08: 1, F2_09: 1, F2_11: 1 };
// A song for a game, the favourites more often; `r` (0-1) picks it, the same on both phones online.
function pickSong(songs, r) {
  const weights = songs.map((s) => (s.ogg ? BGM_WEIGHTS[s.id] ?? 0 : 1));
  let x = r * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < songs.length; i++) if ((x -= weights[i]) < 0) return songs[i];
  return songs[songs.length - 1];
}

function ensureSound() {
  sound ??= new Sound();
  sound.resume();
  syncMusicButtons();
  return sound;
}

// ---- menu --------------------------------------------------------------------------------

function buildRoster() {
  const box = $('roster');
  box.innerHTML = '';
  const add = (id) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = id;
    if (id === 'random') {
      b.className = 'random';
      b.textContent = '?';
    } else {
      b.style.backgroundImage = `url("assets/p2/hd/GRP_SD_SD_${String(id).padStart(2, '0')}.png")`;
    }
    b.title = id === 'random' ? '랜덤' : charName(id);
    b.onclick = () => {
      if (picking === 'me' && id === 'random') return;
      pick[picking] = id;
      store.set(`puyo-${picking}`, String(id));
      sound?.sfx('select');
      renderRoster();
    };
    box.append(b);
  };
  add('random');
  ROSTER.forEach(add);
  renderRoster();
}

function renderRoster() {
  for (const b of $('roster').children) {
    const id = b.dataset.id === 'random' ? 'random' : Number(b.dataset.id);
    b.classList.toggle('me', pick.me === id);
    b.classList.toggle('cpu', pick.cpu === id);
    b.disabled = picking === 'me' && id === 'random';
  }
  for (const b of $('pick-who').children) b.classList.toggle('on', b.dataset.who === picking);
  const vs = pick.cpu === 'random' ? '랜덤' : charName(pick.cpu);
  $('roster-note').textContent = `나: ${charName(pick.me)} · 상대: ${vs}`;
}

for (const b of $('pick-who').children) b.onclick = () => { picking = b.dataset.who; renderRoster(); };

async function init() {
  manifest = await loadManifest();
  if (!manifest) {
    $('notice').textContent = '원본 데이터가 없어요. npm run puyo:assets 로 먼저 변환해 주세요.';
    $('start').textContent = '데이터 없음';
    return;
  }
  pictures = new Pictures(manifest);
  renderer = new Renderer(canvas, pictures, manifest);
  renderer.onLayout = placeControls;
  const me = Number(store.get('puyo-me', '0'));
  pick.me = ROSTER.includes(me) ? me : 0;
  const cpu = store.get('puyo-cpu', 'random');
  pick.cpu = cpu === 'random' || !ROSTER.includes(Number(cpu)) ? 'random' : Number(cpu);
  $('player-name').value = account?.name ?? '';
  $('skin').value = store.get('puyo-skin', 'classic');
  $('rounds').value = store.get('puyo-rounds', '2');
  $('rule').value = store.get('puyo-rule', 'classic') === 'item' ? 'item' : 'classic';
  $('bgm').value = store.get('puyo-bgm', 'arcade');
  for (const el of document.querySelectorAll('.bgm-pick')) el.hidden = !hasOgg();
  // Saved before the levels: easy / normal / hard.
  const opp = store.get('puyo-opponent', '4');
  $('opponent').value = opp === '' ? '' : String(levelOf(opp));
  buildRoster();
  buildCharGrid();
  $('start').disabled = false;
  $('practice').disabled = false;
  $('start').textContent = '시작';
  if (new URLSearchParams(location.search).has('sfx')) { $('intro').hidden = true; showSfxBoard(); return; }
  $('intro-tap').textContent = '화면을 터치해서 시작';
  $('intro').classList.add('ready');
}

const randomChar = (not) => {
  const list = ROSTER.filter((c) => c !== not);
  return list[Math.floor(Math.random() * list.length)];
};
const stageFrame = () => manifest.frames[Math.floor(Math.random() * manifest.frames.length)];
const myName = () => $('player-name').value.trim().slice(0, NAME_MAX);

function pickSetup() {
  const cpu = $('opponent').value || null;
  const name = myName() || '나';
  store.set('puyo-name', myName());
  store.set('puyo-opponent', $('opponent').value);
  store.set('puyo-rounds', $('rounds').value);
  store.set('puyo-rule', $('rule').value);
  const other = pick.cpu === 'random' ? randomChar(pick.me) : pick.cpu;
  return {
    toWin: Number($('rounds').value),
    bgm: bgmMode(),
    // Items need someone to aim at: not for two players on one keyboard.
    rule: cpu ? $('rule').value : 'classic',
    players: [
      { name, char: pick.me, cpu: null, title: cpu ? achieve.title() : '' },
      { name: cpu ? NAMES[other] ?? '컴퓨터' : '2P', char: other, cpu },
    ],
  };
}

// online: { me, host, send } for a friend match.
async function start(setup = pickSetup(), online = null) {
  fireworks.stop();
  ensureSound();
  $('start').disabled = true;
  $('start').textContent = '불러오는 중…';
  renderer.skin = $('skin').value;
  renderer.me = online?.me ?? 0;
  renderer.itemMode = setup.rule === 'item' && !setup.practice;
  renderer.buttonsUp = !setup.practice; // the row under the fields, the characters at the bottom (practice: row at the bottom)
  store.set('puyo-skin', renderer.skin);
  const frame = setup.frame ?? stageFrame();
  await renderer.prepare({ frame, chars: setup.players.map((p) => p.char) });
  renderer.reset();
  if (!online) lastSetup = { ...setup, frame };
  const local = !online && !setup.players[1].cpu && !setup.practice;
  pads = online
    ? [0, 1].map((i) => (i === online.me ? new Pad(KEYMAPS.solo) : null))
    : local ? [new Pad(KEYMAPS.left), new Pad(KEYMAPS.right)] : [new Pad(KEYMAPS.solo), null];
  const m = new Match({
    players: setup.players,
    pads,
    sound,
    toWin: setup.toWin,
    net: online,
    practice: !!setup.practice,
    rule: setup.rule,
    onItems: () => renderItems(),
    onEnd: (winner) => { if (match === m) setTimeout(() => showEnd(winner), 1200); },
    onFx: (i, e) => onFx(m, i, e),
  });
  // Practice: the emote button takes things back instead.
  $('t-emo').textContent = setup.practice ? '↶' : '😀';
  $('t-emo').style.fontSize = setup.practice ? '24px' : '';
  $('t-emo').setAttribute('aria-label', setup.practice ? '되돌리기' : '이모티콘');
  $('pause-restart').hidden = !setup.practice;
  match = m;
  hold.me = hold.friend = false;
  netBanner('');
  m.startRound(online?.seed);
  $('lobby').hidden = true;
  $('menu').hidden = true;
  $('end').hidden = true;
  setTouch(touchDevice);
  // Online both pick the same song, from the match's seed.
  const songs = gameSongs(setup.bgm);
  sound.playSong(pickSong(songs, online ? (online.seed % 10007) / 10007 : Math.random()));
  $('start').disabled = false;
  $('start').textContent = '시작';
}

// The result. When I played (not two on one keyboard): WIN or LOSE in the game's big letters,
// what the match left in my record (levels beaten as stars, best chain and score), the win
// fanfare with fireworks or the lose sound. Against the computer it also offers the next level
// (after a win) or one lower (after a loss).
const fireworks = new Fireworks($('end-fx'));
function showEnd(winner) {
  const me = net ? lobby?.me : match?.players[1].cpu ? 0 : null;
  const level = !net && match.players[1].cpu ? levelOf(match.players[1].cpu) : 0;
  const [a, b] = match.players;
  const mine = me != null ? match.players[me] : null;
  const won = me != null && winner === me;
  const art = me != null && winner >= 0 && renderer.wordArt($('end-art'), won ? 'WIN' : 'LOSE', won ? 3.4 : 3);
  $('end-art').hidden = !art;
  $('end-art').classList.toggle('lose', !won);
  let title = '무승부!';
  if (winner >= 0) title = me != null ? (won ? '승리!' : '패배…') : `${match.players[winner].name} 승리!`;
  $('end-title').textContent = art ? '' : title;
  $('end-title').hidden = !!art;
  $('end-note').textContent = `${a.name} ${a.wins} : ${b.wins} ${b.name}` + (level ? ` · Lv${level}` : '') + (net && !lobby?.host ? ' · 방장이 다시 시작하면 따라가요.' : '');
  $('again').hidden = !!net && (!lobby?.host || !net.connected);
  $('to-lobby').hidden = !net || !lobby?.host;
  $('end-results').hidden = true;
  $('end-rank').hidden = !net;
  // The item battle is for fun: no ranking points and nothing in the record.
  const items = !!match.items;
  $('end-saved').textContent = net ? (items ? '아이템전은 랭킹에 기록하지 않아요' : '랭킹에 기록하는 중…') : items ? '아이템전은 기록하지 않아요' : '';
  // My record for the achievements (not for two players on one keyboard).
  const fresh = me != null ? achieve.matchDone({ won, online: !!net, level }) : [];
  $('end-achieve').hidden = !fresh.length;
  $('end-achieve').textContent = fresh.length ? `🏆 새 업적: ${fresh.map((x) => `[${x.title}]`).join(' ')}` : '';
  showRecord(mine && winner >= 0 ? { won, level: items ? 0 : level, chain: mine.best, score: mine.score } : null);
  // Next level / one lower, against the computer.
  const next = level && won && level < 20 ? level + 1 : 0, lower = level && !won && winner >= 0 && level > 1 ? level - 1 : 0;
  $('end-next').hidden = !next;
  $('end-next').textContent = next ? `Lv${next} 도전하기` : '';
  $('end-next').onclick = () => playLevel(next);
  $('end-lower').hidden = !lower;
  $('end-lower').textContent = lower ? `Lv${lower}로 낮추기` : '';
  $('end-lower').onclick = () => playLevel(lower);
  $('again').textContent = level && !won && winner >= 0 ? `Lv${level} 다시 도전` : '다시 하기';
  $('again').classList.toggle('primary', !next);
  closeEmo();
  $('end').hidden = false;
  setTouch(false);
  if (me != null && winner >= 0) {
    sound?.stopMusic();
    sound?.jingle(won ? 'WIN' : 'LOSE');
    if (won) fireworks.start();
  }
  if (mine && account && !items) saveGame({ kind: net ? 'online' : 'cpu', level: level || null, won, chain: mine.best, score: mine.score, clears: mine.clears ?? 0 });
  if (net && lobby?.host && !items) finishOnline(winner);
  else if (lastResult?.id === lastMatchId) showResult(lastResult);
}

// What the match left in my record, against my record before it (kept with the account).
function showRecord(r) {
  const box = $('end-record');
  box.hidden = !r;
  if (!r) return;
  const before = account?.record ?? {};
  const bestChain = before.best_chain ?? 0, bestScore = before.best_score ?? 0;
  const beaten = (lv) => (before.cpu?.[lv]?.w ?? 0) > 0;
  const chip = (label, value, unit, note, up) => `<div><small>${label}</small><strong>${value}${unit ? `<u>${unit}</u>` : ''}</strong><em class="${up ? 'up' : ''}">${note}</em></div>`;
  const chain = chip('최대 연쇄', r.chain, '연쇄', r.chain > bestChain ? '▲ 내 최고 기록' : `내 최고 ${bestChain}연쇄`, r.chain > bestChain);
  const score = chip('점수', r.score.toLocaleString('ko-KR'), '', r.score > bestScore ? '▲ 최고 점수' : `최고 ${bestScore.toLocaleString('ko-KR')}`, r.score > bestScore);
  box.classList.toggle('grey', !r.won);
  if (r.level && r.won) {
    const isNew = !beaten(r.level);
    let stars = '';
    for (let lv = 1; lv <= 20; lv++) {
      const on = lv === r.level || beaten(lv);
      stars += `<span class="${on ? '' : 'off'}${lv === r.level ? ' now' : ''}${lv === r.level + 1 && !beaten(lv) ? ' next' : ''}"><i></i><b>${lv}</b></span>`;
    }
    box.innerHTML = `<div class="rec-head"><span class="rec-title">Lv${r.level} 클리어!</span>${isNew ? '<span class="rec-new">NEW</span>' : ''}</div><div class="rec-chips">${chain}${score}</div><div class="rec-stars" aria-label="깬 레벨">${stars}</div>`;
    for (const i of box.querySelectorAll('.rec-stars i')) renderer.starStyle(i, 22);
  } else if (r.level) {
    const best = before.best_level ?? 0;
    box.innerHTML = `<div class="rec-chips">${chip('최고로 깬 레벨', best ? `Lv${best}` : '-', '', '그대로', false)}${chip('이번 최대 연쇄', r.chain, '연쇄', `내 최고 ${bestChain}연쇄`, false)}</div>`;
  } else {
    box.innerHTML = `<div class="rec-chips">${chain}${score}</div>`;
  }
}

// Plays the computer again at another level (from the result).
function playLevel(n) {
  if (!n || !lastSetup) return;
  $('opponent').value = String(n);
  store.set('puyo-opponent', String(n));
  start({ ...lastSetup, players: [lastSetup.players[0], { ...lastSetup.players[1], cpu: String(n) }] });
}

// ---- online results ------------------------------------------------------------------------
// The host works out both rows (win +3), records them, adds the new totals and tells the
// friend. Local games only show who won.

let lastMatchId = null;
let lastResult = null;

async function finishOnline(winner) {
  const rows = match.players.map((p, i) => ({
    match_id: lastMatchId,
    name: p.name,
    char: p.char,
    won: i === winner,
    points: i === winner ? 3 : 0,
    rounds: p.wins,
    score: Math.min(99999999, p.score),
    max_chain: Math.min(19, p.best),
  }));
  const result = { id: lastMatchId, rows, saved: false };
  showResult(result);
  try {
    await recordResults(rows);
    const ranking = await fetchRanking();
    for (const r of rows) {
      const i = ranking.findIndex((x) => x.name === r.name);
      if (i >= 0) Object.assign(r, { total: ranking[i].points, rank: i + 1 });
    }
    result.saved = true;
  } catch (err) {
    console.warn('result not recorded', err);
    result.failed = true;
  }
  showResult(result);
  for (const ms of [0, 600, 1800]) setTimeout(() => net?.send({ t: 'result', result }), ms);
}

function showResult(result) {
  lastResult = result;
  if ($('end').hidden || result.id !== lastMatchId) return;
  const list = $('end-results');
  list.innerHTML = '';
  for (const r of result.rows) {
    const li = document.createElement('li');
    li.className = r.won ? 'won' : '';
    li.innerHTML = '<span class="medal"></span><b></b><em></em><small></small>';
    li.querySelector('.medal').textContent = r.won ? '🏆' : '';
    li.querySelector('b').textContent = r.name;
    li.querySelector('em').textContent = `+${r.points}점`;
    li.querySelector('small').textContent = r.total != null ? `총 ${r.total}점 · ${r.rank}위` : `${r.score}점 · 최대 ${r.max_chain}연쇄`;
    list.append(li);
  }
  list.hidden = false;
  $('end-saved').textContent = result.saved ? '랭킹에 기록됐어요' : result.failed ? '랭킹에 기록하지 못했어요 (인터넷 연결 확인)' : '랭킹에 기록하는 중…';
}

function toMenu() {
  fireworks.stop();
  closePause();
  leaveOnline();
  match = null;
  $('lobby').hidden = true;
  $('end').hidden = true;
  $('net-status').textContent = '';
  setTouch(false);
  $('menu').hidden = false;
  playMenuSong();
}

// The title song plays on the intro, home, menu and lobby screens.
// Which music: 'arcade' (the original songs) or 'battle' (the OGG songs); in the lobby the room's.
function playMenuSong() {
  const title = manifest?.music.find((m) => m.id === 'PUYO2_00') ?? manifest?.music[0];
  const mode = lobby && !$('lobby').hidden ? lobby.bgm : bgmMode();
  const song = mode === 'battle' && manifest?.bgm?.length ? oggSong(manifest.bgm[0], title) : title;
  if (song && sound?.wanted !== song) sound?.playSong(song);
}

// ---- intro and home ------------------------------------------------------------------------

function leaveIntro() {
  if (!$('intro').classList.contains('ready') || $('intro').hidden) return;
  $('intro').hidden = true;
  ensureSound();
  playMenuSong();
  // Arriving from an invite goes straight to joining (after signing in, the first time).
  const go = invited ? () => { $('menu').hidden = false; } : showHome;
  if (!account) { afterLogin = go; showLogin(); return; }
  go();
  refreshAccount();
}
$('intro').addEventListener('pointerup', leaveIntro);
window.addEventListener('keydown', (e) => { if (!$('intro').hidden && (e.key === 'Enter' || e.key === ' ')) leaveIntro(); });

async function showHome() {
  $('menu').hidden = true;
  $('home').hidden = false;
  $('home-name').textContent = account?.name ?? '';
  $('home-figure').style.backgroundImage = figureUrl(pick.me);
  $('home-char').textContent = charName(pick.me);
  $('home-title').textContent = achieve.title() ? `[${achieve.title()}]` : '';
  const name = account?.name ?? '';
  for (const id of ['home-rank', 'home-points', 'home-record', 'home-chain']) $(id).textContent = '-';
  if (!name) return;
  try {
    const ranking = await fetchRanking();
    const i = ranking.findIndex((r) => r.name === name);
    const r = ranking[i];
    $('home-rank').textContent = r ? `${i + 1}위` : '-';
    $('home-points').textContent = r ? `${r.points}점` : '0점';
    $('home-record').textContent = r ? `${r.wins}승 ${r.games - r.wins}패` : '-';
    $('home-chain').textContent = r?.best_chain ? `${r.best_chain}연쇄` : '-';
  } catch { /* offline: the dashes stay */ }
}
function setName(name) {
  name = name.trim().slice(0, NAME_MAX);
  $('player-name').value = name;
  store.set('puyo-name', name);
}
$('home-play').onclick = () => {
  if (account) setName(account.name);
  $('home').hidden = true;
  $('menu').hidden = false;
  renderRoster();
};
$('menu-home').onclick = showHome;

// ---- character picker (home and lobby) -----------------------------------------------------

function buildCharGrid() {
  const box = $('char-grid');
  box.innerHTML = '';
  for (const id of ROSTER) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = id;
    b.title = charName(id);
    b.style.backgroundImage = figureUrl(id);
    b.onclick = () => {
      pick.me = id;
      store.set('puyo-me', String(id));
      sound?.sfx('select');
      renderCharGrid();
    };
    box.append(b);
  }
}

function renderCharGrid() {
  for (const b of $('char-grid').children) b.classList.toggle('me', Number(b.dataset.id) === pick.me);
  $('char-note').textContent = charName(pick.me);
}

function openChars() {
  renderCharGrid();
  $('chars').hidden = false;
}
$('home-chars').onclick = openChars;
$('home-figure').onclick = openChars;
$('chars-done').onclick = () => {
  $('chars').hidden = true;
  renderRoster();
  if (!$('home').hidden) showHome();
  if (lobby) myCharChanged();
};

// ---- ranking -------------------------------------------------------------------------------

// Three lists: online points (this month or all time), the highest computer level beaten, and
// the longest chain (both from everyone's records).
let rankMonth = true;
let rankKind = 'points';
const RANK_RULES = {
  points: '온라인 1:1 승리 +3점',
  level: '컴퓨터를 이긴 가장 높은 레벨 · 같으면 최대 연쇄가 큰 사람이 위',
  chain: '컴퓨터·온라인 대전에서 한 가장 긴 연쇄 (연습 모드 빼고)',
};
async function showRanking() {
  $('ranking').hidden = false;
  for (const b of $('rank-kind').children) b.classList.toggle('on', b.dataset.kind === rankKind);
  for (const b of $('rank-tabs').children) b.classList.toggle('on', (b.dataset.month === '1') === rankMonth);
  $('rank-tabs').hidden = rankKind !== 'points';
  $('rank-rule').textContent = RANK_RULES[rankKind];
  const list = $('rank-list');
  list.innerHTML = '<li class="empty">불러오는 중…</li>';
  const kind = rankKind;
  try {
    const rows = kind === 'points' ? await fetchRanking(rankMonth) : await fetchRecords(kind);
    if (kind !== rankKind) return;
    list.innerHTML = '';
    if (!rows.length) list.innerHTML = `<li class="empty">${kind === 'points' ? '아직 기록이 없어요. 온라인 대전에서 이기면 올라가요.' : '아직 기록이 없어요.'}</li>`;
    const me = myName();
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = r.name === me ? 'me' : '';
      li.innerHTML = '<span class="pos"></span><b></b><em></em><small></small>';
      li.querySelector('.pos').textContent = ['🥇', '🥈', '🥉'][i] ?? `${i + 1}`;
      li.querySelector('b').textContent = r.name;
      if (kind === 'points') {
        li.querySelector('em').textContent = `${r.points}점`;
        li.querySelector('small').textContent = `${r.wins}승 ${r.games - r.wins}패${r.best_chain ? ` · 최대 ${r.best_chain}연쇄` : ''}`;
      } else if (kind === 'level') {
        li.querySelector('em').textContent = `Lv${r.best_level}`;
        li.querySelector('small').textContent = `최대 ${r.best_chain}연쇄 · 컴퓨터 ${r.cpu_wins}승`;
      } else {
        li.querySelector('em').textContent = `${r.best_chain}연쇄`;
        li.querySelector('small').textContent = `${r.best_level ? `Lv${r.best_level}까지 깸 · ` : ''}최고 ${r.best_score.toLocaleString('ko-KR')}점`;
      }
      list.append(li);
    });
  } catch {
    list.innerHTML = '<li class="empty">랭킹을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.</li>';
  }
}
for (const b of $('rank-kind').children) b.onclick = () => { rankKind = b.dataset.kind; showRanking(); };

// My records: the highest level beaten, best chain and score, and wins and losses per level.
// Shown from what this phone keeps, then again with the server's numbers.
function showRecords() {
  renderRecords();
  $('records').hidden = false;
  refreshAccount().then(() => { if (!$('records').hidden) renderRecords(); });
}
function renderRecords() {
  const r = account?.record ?? {};
  $('rec-who').textContent = `${achieve.title() ? `[${achieve.title()}] ` : ''}${account?.name ?? ''} · ${charName(pick.me)}`;
  $('rec-level').textContent = r.best_level ? `Lv${r.best_level}` : '-';
  $('rec-chain').innerHTML = r.best_chain ? `${r.best_chain}<u>연쇄</u>` : '-';
  $('rec-score').textContent = r.best_score ? r.best_score.toLocaleString('ko-KR') : '-';
  const box = $('rec-levels');
  box.innerHTML = '';
  for (let lv = 1; lv <= 20; lv++) {
    const c = r.cpu?.[lv];
    const d = document.createElement('div');
    d.className = c?.w ? 'clear' : c?.l ? 'try' : '';
    d.innerHTML = `<b>${lv}${c?.w ? '<i style="background: none; color: var(--accent); font-style: normal; width: auto; height: auto; font-size: 11px">★</i>' : ''}</b><span>${c ? `${c.w}승 ${c.l}패` : '-'}</span>`;
    box.append(d);
  }
  const got = achieve.ACHIEVEMENTS.filter((a) => achieve.earned(a.id)).length;
  $('rec-other').textContent = `온라인 ${r.online_games ?? 0}판 ${r.online_wins ?? 0}승 · 컴퓨터 ${r.cpu_games ?? 0}판 ${r.cpu_wins ?? 0}승 · 전부 지우기 ${r.all_clears ?? 0}번 · 업적 ${got}/${achieve.ACHIEVEMENTS.length}` + (pending.length ? ` · 아직 안 올라간 기록 ${pending.length}판` : '');
}
$('home-records').onclick = showRecords;
$('records-close').onclick = () => { $('records').hidden = true; };
$('rank-open').onclick = showRanking;

// Achievements: all of them, the earned ones lit, the title worn marked.
function showAchieve() {
  const list = $('achieve-list'), worn = achieve.title();
  list.innerHTML = '';
  for (const a of achieve.ACHIEVEMENTS) {
    const got = achieve.earned(a.id);
    const li = document.createElement('li');
    li.className = got ? 'got' : '';
    li.innerHTML = '<span class="pos"></span><b></b><em></em><small></small>';
    li.querySelector('.pos').textContent = got ? '🏆' : '🔒';
    li.querySelector('b').textContent = `[${a.title}]`;
    li.querySelector('em').textContent = got && a.title === worn ? '착용 중' : '';
    li.querySelector('small').textContent = a.desc + (got ? ` · ${new Date(got).toLocaleDateString('ko-KR')}` : '');
    list.append(li);
  }
  $('achieve').hidden = false;
}
$('home-achieve').onclick = showAchieve;
$('achieve-close').onclick = () => { $('achieve').hidden = true; };
$('home-rank-open').onclick = showRanking;
$('end-rank').onclick = showRanking;
$('rank-close').onclick = () => { $('ranking').hidden = true; };
for (const b of $('rank-tabs').children) b.onclick = () => { rankMonth = b.dataset.month === '1'; showRanking(); };

$('start').onclick = () => start();
// Practice: my character alone, nothing against me and no clock (see Match `practice`).
function practiceSetup() {
  const name = myName() || '나';
  store.set('puyo-name', myName());
  return { practice: true, toWin: 1, bgm: bgmMode(), players: [{ name, char: pick.me, cpu: null, title: achieve.title() }, { name: '', char: pick.me, cpu: null }] };
}
$('practice').onclick = () => start(practiceSetup());
$('pause-restart').onclick = () => { closePause(); start(practiceSetup()); };
function undo() {
  if (match?.undo()) sound?.sfx('turn', 0, 0.6);
}
$('again').onclick = () => (net ? hostStart() : start(lastSetup));
$('to-menu').onclick = toMenu;

// ---- input ---------------------------------------------------------------------------------

const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space']);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (match && $('end').hidden) togglePause();
    return;
  }
  if (!match || !$('menu').hidden || !$('pause').hidden) return;
  if (document.activeElement?.tagName === 'INPUT') return;
  if (GAME_KEYS.has(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (match.practice && (e.code === 'Backspace' || e.code === 'KeyU')) { undo(); return; }
  if (match.items && /^Digit[123]$/.test(e.code)) { useItem(Number(e.code.slice(5)) - 1); return; }
  for (const p of pads) if (p?.key(e.code, true)) break;
});
window.addEventListener('keyup', (e) => { for (const p of pads) p?.key(e.code, false); });
window.addEventListener('blur', () => pads.forEach((p) => p?.release()));

const touchDevice = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
document.body.classList.toggle('touch', touchDevice);
function setTouch(on) {
  $('touch').hidden = !on;
  if (!renderer) return;
  renderer.touch = on;
  renderer.resize();
  renderItems();
}

// The renderer picks the button size from the room it leaves for the row of buttons.
function placeControls({ btn, menu, emo, items, rowTop }) {
  // Upright (not practice): the row of buttons right under the fields, the characters below it.
  Object.assign($('touch').style, rowTop != null ? { top: `${rowTop}px`, bottom: 'auto', paddingBottom: '0' } : { top: '', bottom: '', paddingBottom: '' });
  if (items) {
    Object.assign($('items').style, { left: `${items.x}px`, top: `${items.y}px`, width: `${items.w}px`, height: `${items.h}px` });
    // Upright the window has room for big buttons (icon, name and what it does); on its side the
    // row is narrow: icons only.
    $('items').classList.toggle('big', items.h >= 60);
    $('items').classList.toggle('hint', items.h >= 96);
    $('items').classList.toggle('icons', items.w < 200);
  }
  if (btn) $('touch').style.setProperty('--btn', `${btn}px`);
  // Upright the menu and emote buttons sit at the ends of the status bar; otherwise in the top corners.
  for (const [id, at] of [['t-menu', menu], ['t-emo', emo]]) {
    const b = $(id).style;
    if (at) Object.assign(b, { left: `${at.x}px`, top: `${at.y}px`, right: 'auto', width: `${at.size}px`, height: `${at.size}px` });
    else Object.assign(b, { left: '', top: '', right: '', width: '', height: '' });
  }
  closeEmo();
}
const myPad = () => pads[net ? lobby.me : 0];
// A touch in a cluster goes to the button under it, or else the nearest one (a press in a gap
// is never lost; the drop only takes one right at its edge), and stays with that button until the finger lifts, wherever it slides.
const fingers = new Map(); // pointerId -> button
const buttonAt = (cluster, x, y) => {
  let best = null, bestD = Infinity;
  for (const b of cluster.querySelectorAll('[data-act]')) {
    const r = b.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
    const d = dx * dx + dy * dy;
    // A wrong drop can't be undone, a wrong turn can: a touch outside the buttons only goes to
    // the drop when it is right at its edge.
    if (b.dataset.act === 'hard' && d > 14 * 14) continue;
    if (d < bestD) { best = b; bestD = d; }
  }
  return best;
};
const holding = (b) => [...fingers.values()].includes(b);
for (const cluster of document.querySelectorAll('#touch .cluster')) {
  cluster.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const b = buttonAt(cluster, e.clientX, e.clientY);
    if (!b) return;
    try { cluster.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    const already = holding(b);
    fingers.set(e.pointerId, b);
    if (already) return;
    b.classList.add('held');
    // A short buzz confirms the drop, so a wrong one is felt at once.
    if (b.dataset.act === 'hard') buzz(12);
    myPad()?.press(b.dataset.act, true);
  });
  const release = (e) => {
    const b = fingers.get(e.pointerId);
    if (!b) return;
    fingers.delete(e.pointerId);
    if (holding(b)) return;
    b.classList.remove('held');
    myPad()?.press(b.dataset.act, false);
  };
  cluster.addEventListener('pointerup', release);
  cluster.addEventListener('pointercancel', release);
  cluster.addEventListener('lostpointercapture', release);
  cluster.addEventListener('contextmenu', (e) => e.preventDefault());
}
$('t-menu').onclick = () => togglePause();

// Finger on the field: drag sideways to move a column at a time, flick down to drop straight
// to the bottom, tap to turn (always the same way, like the turn button). There is no slow
// pull down: it was too easy to start by mistake.
let gesture = null;
canvas.addEventListener('pointerdown', (e) => {
  if (!match || !myPad() || !$('pause').hidden || !$('end').hidden) return;
  e.preventDefault();
  const t = performance.now();
  gesture = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, t0: t, moved: false, trail: [[t, e.clientY]] };
});
canvas.addEventListener('pointermove', (e) => {
  const g = gesture, pad = myPad();
  if (!g || g.id !== e.pointerId || !pad) return;
  const step = Math.max(18, renderer.cellPx * 0.75);
  while (Math.abs(e.clientX - g.x) >= step) {
    const dir = Math.sign(e.clientX - g.x);
    pad.nudge(dir);
    g.x += dir * step;
    g.moved = true;
  }
  const now = performance.now();
  g.trail.push([now, e.clientY]);
  while (g.trail.length > 2 && now - g.trail[0][0] > 120) g.trail.shift();
  const dy = e.clientY - g.y0, dx = Math.abs(e.clientX - g.x0);
  if (dy > step * 1.2 && dy > dx) g.moved = true;
});
const endGesture = (e) => {
  const g = gesture;
  if (!g || g.id !== e.pointerId) return;
  gesture = null;
  const pad = myPad();
  if (!pad) return;
  const now = performance.now(), dt = now - g.t0, dy = e.clientY - g.y0;
  // A quick flick down at the end (speed over the last tenth of a second) drops the pair to
  // the bottom at once.
  const [t1, y1] = g.trail[0];
  const speed = (e.clientY - y1) / Math.max(1, now - t1);
  if (dy > renderer.cellPx * 1.5 && speed > 0.7 && dy > Math.abs(e.clientX - g.x0)) pad.press('hard', true);
  else if (!g.moved && dt < 350) pad.press('cw', true);
};
canvas.addEventListener('pointerup', endGesture);
canvas.addEventListener('pointercancel', () => { gesture = null; });

// ---- effects outside the canvas ---------------------------------------------------------
// Every board event: the renderer shakes and flashes; on my own board the phone buzzes (harder
// for longer chains) and achievements are checked, a new one shown over my character.

const myIndex = () => (net ? lobby?.me ?? 0 : match?.players[1].cpu || match?.practice ? 0 : null);
let vibeOn = store.get('puyo-vibe', 'on') !== 'off';
function buzz(pattern) {
  if (vibeOn && touchDevice) try { navigator.vibrate?.(pattern); } catch { /* not allowed */ }
}
function syncVibeButtons() {
  for (const id of ['menu-vibe', 'pause-vibe']) $(id).textContent = vibeOn ? '진동 켜짐' : '진동 꺼짐';
}
for (const id of ['menu-vibe', 'pause-vibe']) {
  $(id).onclick = () => { vibeOn = !vibeOn; store.set('puyo-vibe', vibeOn ? 'on' : 'off'); syncVibeButtons(); buzz(30); };
}
syncVibeButtons();

function onFx(m, i, e) {
  if (m !== match) return;
  renderer.onEvent(i, e, m.time);
  if (i !== myIndex()) return;
  // Practice can take pairs back, so it earns nothing.
  const earn = !m.practice;
  let fresh = [];
  switch (e.type) {
    case 'pop':
      buzz(e.chain >= 5 ? [50, 40, 90] : Math.min(14 + e.chain * 12, 70));
      if (earn) fresh = achieve.chainDone(e.chain);
      break;
    case 'garbage': if (e.n >= 6) buzz([30, 30, 50]); break;
    case 'allClear':
      buzz([40, 40, 40, 40, 80]);
      m.players[i].clears = (m.players[i].clears ?? 0) + 1;
      if (earn) fresh = achieve.allClear();
      break;
    case 'dead': buzz(220); break;
  }
  if (!fresh.length) return;
  renderer.toast(i, fresh[fresh.length - 1].title, m.time);
  m.players[i].title = achieve.title();
  net?.send({ t: 'title', v: m.players[i].title });
}

// Quick reactions: 😀 at the right end of the status bar opens six; the one picked shows as a
// speech bubble over my character, on my friend's screen too. The computer sometimes answers.
const EMOTES = ['😆 ㅋㅋㅋ', '👍 좋아!', '🔥 덤벼라!', '🙏 제발~', '😅 미안!', '🤝 GG'];
const CPU_REPLIES = ['흥!', '어림없어!', '😆 ㅋㅋㅋ', '두고 봐!', '🔥 덤벼라!'];
const EMO_WAIT = 1500;
let emoAt = 0;
for (const [k, text] of EMOTES.entries()) {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  b.onclick = () => sendEmo(k);
  $('emo-pick').append(b);
}
function openEmo() {
  if (!match || !$('pause').hidden || !$('end').hidden) return;
  const r = $('t-emo').getBoundingClientRect(), box = $('emo-pick');
  box.hidden = false;
  const w = box.offsetWidth;
  box.style.top = `${r.bottom + 6}px`;
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
}
function closeEmo() { $('emo-pick').hidden = true; }
$('t-emo').onclick = () => { if (match?.practice) undo(); else if ($('emo-pick').hidden) openEmo(); else closeEmo(); };
function sendEmo(k) {
  closeEmo();
  const now = performance.now(), i = myIndex() ?? 0;
  if (!match || now - emoAt < EMO_WAIT) return;
  emoAt = now;
  $('t-emo').classList.add('wait');
  setTimeout(() => $('t-emo').classList.remove('wait'), EMO_WAIT);
  renderer.say(i, EMOTES[k], match.time);
  sound?.sfx('select', 0, 0.5);
  if (net) net.send({ t: 'emo', k });
  else if (match.players[1 - i].cpu && Math.random() < 0.6) {
    const m = match;
    setTimeout(() => { if (match === m && !m.over) renderer.say(1 - i, CPU_REPLIES[Math.floor(Math.random() * CPU_REPLIES.length)], m.time); }, 700 + Math.random() * 900);
  }
}
// From the friend: an emote or a new title.
function friendFx(msg) {
  const i = 1 - (lobby?.me ?? 0);
  if (!match) return;
  if (msg.t === 'emo' && EMOTES[msg.k]) renderer.say(i, EMOTES[msg.k], match.time);
  if (msg.t === 'title') match.players[i].title = String(msg.v ?? '').slice(0, 12);
}

// Item battle: my gauge and slots (tap a slot, or 1 2 3 on a keyboard).
function renderItems() {
  const it = match?.items, i = myIndex();
  $('items').hidden = !it || i == null || !$('end').hidden || !$('menu').hidden;
  if ($('items').hidden) return;
  const p = it.players[i], full = p.slots.length >= 3;
  $('items-fill').style.width = `${full ? 100 : (p.gauge / 3) * 100}%`;
  $('items-count').textContent = full ? '칸이 꽉 찼어요' : `${p.gauge}/3`;
  for (const b of $('items').querySelectorAll('[data-slot]')) {
    const kind = p.slots[b.dataset.slot], item = ITEMS[kind];
    // A newly filled slot drops its item in with a little bounce.
    const arrived = item && b.dataset.kind !== kind && b.classList.contains('empty');
    b.dataset.kind = kind ?? '';
    b.className = item ? (item.foe ? 'foe' : 'self') : 'empty';
    if (arrived) { void b.offsetWidth; b.classList.add('arrive'); }
    b.innerHTML = item ? `<i>${item.icon}</i><span>${item.name}</span><small>${ITEM_HINTS[kind]}</small>` : '빈 칸';
    b.title = item ? ITEM_HINTS[kind] : '';
    b.setAttribute('aria-label', item ? `${item.name} 쓰기` : '빈 칸');
  }
}
// What each item does, under its name.
const ITEM_HINTS = { double: '다음 연쇄 ×2', shield: '방해뿌요 1번 막기', clear: '맨 아래 줄', fog: '상대 8초', reverse: '상대 5초', speed: '상대 6초' };
function useItem(n) {
  const i = myIndex();
  if (match?.items && i != null && $('pause').hidden) match.items.use(i, n);
}
for (const b of $('items').querySelectorAll('[data-slot]')) {
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); useItem(Number(b.dataset.slot)); });
}

// In-game menu: the match waits while it is open. Online both games wait: each side tells the
// other whether its menu is open (a few times, numbered so a late copy can't undo a newer one),
// and the match runs only while neither is.
let quitArmed = null;
const hold = { me: false, friend: false, n: 0, seen: -1 };
function applyHold() {
  if (match && !match.over) match.paused = hold.me || hold.friend;
  if (net) netBanner(hold.friend ? '친구가 일시정지했어요. 잠시 기다려 주세요…' : '');
}
function sendHold() {
  if (!net) return;
  const msg = { t: 'pause', on: hold.me, n: ++hold.n };
  for (const ms of [0, 300, 1000]) setTimeout(() => net?.send(msg), ms);
}
function friendHold(msg) {
  if (msg.n <= hold.seen) return;
  hold.seen = msg.n;
  hold.friend = !!msg.on;
  applyHold();
}
function togglePause() {
  if ($('pause').hidden) openPause(); else closePause();
}
function openPause() {
  if (!match) return;
  $('pause-note').textContent = net ? '친구 게임도 함께 멈춰요. 나가면 친구와의 게임이 끝나요.'
    : match.practice ? '연습 모드: 뿌요가 저절로 떨어지지 않아요. ︾(PC는 Space)로 내려놓고, ↶(PC는 Backspace)로 되돌려요. 점수·업적은 기록되지 않아요.' : '';
  $('pause').hidden = false;
  closeEmo();
  pads.forEach((p) => p?.release());
  hold.me = true;
  applyHold();
  sendHold();
}
function closePause() {
  $('pause').hidden = true;
  $('quit').textContent = '게임 나가기';
  clearTimeout(quitArmed);
  quitArmed = null;
  if (!hold.me) return;
  hold.me = false;
  applyHold();
  sendHold();
}
$('resume').onclick = closePause;
$('quit').onclick = () => {
  if (!quitArmed) {
    $('quit').textContent = '정말 나갈까요? 한 번 더 누르세요';
    quitArmed = setTimeout(() => { $('quit').textContent = '게임 나가기'; quitArmed = null; }, 3000);
    return;
  }
  toMenu();
};

function syncMusicButtons() {
  const label = sound?.musicOn === false ? '배경음악 꺼짐' : '배경음악 켜짐 ♪';
  for (const id of ['menu-music', 'pause-music']) $(id).textContent = label;
}
for (const id of ['menu-music', 'pause-music']) {
  $(id).onclick = () => { ensureSound().toggleMusic(); syncMusicButtons(); };
}

// `?sfx`: every original sound on a button, and the songs, to find out which is which.
function showSfxBoard() {
  $('menu').hidden = true;
  $('sfx').hidden = false;
  const list = $('sfx-list');
  for (const [bank, clips] of Object.entries(manifest.sfx)) {
    const row = document.createElement('div');
    row.className = 'sfx-row';
    row.append(Object.assign(document.createElement('b'), { textContent: bank }));
    clips.forEach((ms, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = String(i);
      b.title = `${ms}ms`;
      b.onclick = () => ensureSound().play(`${bank}_${String(i).padStart(2, '0')}`);
      row.append(b);
    });
    list.append(row);
  }
  const row = document.createElement('div');
  row.className = 'sfx-row';
  row.append(Object.assign(document.createElement('b'), { textContent: '음악' }));
  for (const song of manifest.music) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = song.id.replace('PUYO2_', '').replace('NAZOP_', 'N');
    b.onclick = () => ensureSound().playSong(song);
    row.append(b);
  }
  // 전장 모드 songs, numbered as in the data (F2_01 is 1).
  for (const id of manifest.bgm ?? []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `전장${Number(id.slice(3))}`;
    b.onclick = () => ensureSound().playSong(oggSong(id, null));
    row.append(b);
  }
  const stop = Object.assign(document.createElement('button'), { type: 'button', textContent: '■' });
  stop.onclick = () => sound?.stopMusic();
  row.append(stop);
  list.append(row);
}

// ---- online 1:1 --------------------------------------------------------------------------
// The host opens a room and waits in the lobby; the friend joins with the code and says hello
// with their name and character; the host presses Start. Each screen runs its own board and
// streams it to the other (game.js), nuisance goes across as messages.

let net = null;
let lobby = null; // { host, me, code, hostName, hostChar, guestName, guestChar, guestState }
let goMsg = null; // host: the start message, repeated until the friend's board shows up

function netStatus(text) { $('net-status').textContent = text; }
function lobbyStatus(text) { $('lobby-status').textContent = text; }

function onlineName() {
  const name = myName();
  if (!name) {
    netStatus('먼저 내 이름을 입력해 주세요.');
    $('player-name').focus();
    return null;
  }
  store.set('puyo-name', name);
  return name;
}

function showLobby() {
  fireworks.stop();
  match = null;
  // A title won in the last match shows in the lobby too.
  const t = achieve.title();
  if (lobby.host) lobby.hostTitle = t;
  else if (lobby.guestTitle !== t) { lobby.guestTitle = t; net?.send({ t: 'char', c: pick.me, title: t }); }
  setTouch(false);
  $('menu').hidden = true;
  $('end').hidden = true;
  $('lobby').hidden = false;
  renderLobby();
}

function renderLobby() {
  $('lobby-code').textContent = lobby.code;
  const seat = (el, name, char, state, me, title) => {
    el.classList.toggle('waiting', state !== 'joined');
    el.classList.toggle('mine', me);
    el.querySelector('.seat-figure').style.backgroundImage = state === 'joined' && char != null ? figureUrl(char) : 'none';
    el.querySelector('.seat-name').textContent = state === 'joined' ? `${name ?? ''}${me ? ' (나)' : ''}` : state === 'connecting' ? '들어오는 중…' : '기다리는 중…';
    el.querySelector('.seat-char').textContent = state === 'joined' && char != null ? charName(char) + (title ? ` · [${title}]` : '') : '';
  };
  seat($('seat-host'), lobby.hostName ?? '방장', lobby.hostChar, lobby.hostName ? 'joined' : 'waiting', lobby.host, lobby.hostTitle);
  seat($('seat-guest'), lobby.guestName, lobby.guestChar, lobby.guestState, !lobby.host, lobby.guestTitle);
  $('lobby-rounds').value = String(lobby.toWin ?? 2);
  $('lobby-rounds').disabled = !lobby.host;
  $('lobby-bgm').value = lobby.bgm ?? 'arcade';
  $('lobby-bgm').disabled = !lobby.host;
  $('lobby-rule').value = lobby.rule ?? 'classic';
  $('lobby-rule').disabled = !lobby.host;
  // The friend shows the room's settings once the host has sent them.
  $('lobby-settings').textContent = lobby.host || lobby.bgm == null ? '' : `승부: ${{ 1: '1판', 2: '2선승', 3: '3선승' }[lobby.toWin ?? 2]} · 규칙: ${lobby.rule === 'item' ? '아이템전' : '정통'} · 배경음악: ${BGM_NAMES[lobby.bgm ?? 'arcade']} (방장이 정해요)`;
  $('lobby-start').hidden = !lobby.host;
  $('lobby-start').disabled = lobby.guestState !== 'joined';
}

// My character changed in the lobby: the host tells the friend the new lineup, the friend
// tells the host.
function myCharChanged() {
  if (lobby.host) { lobby.hostChar = pick.me; net?.send(lobbyMsg()); }
  else { lobby.guestChar = pick.me; net?.send({ t: 'char', c: pick.me }); }
  renderLobby();
}
$('lobby-chars').onclick = openChars;
$('lobby-rule').onchange = () => {
  if (!lobby?.host) return;
  lobby.rule = $('lobby-rule').value;
  store.set('puyo-rule', lobby.rule);
  net?.send(lobbyMsg());
};
$('lobby-bgm').onchange = () => {
  if (!lobby?.host) return;
  lobby.bgm = $('lobby-bgm').value;
  net?.send(lobbyMsg());
  playMenuSong();
};
$('bgm').onchange = () => { store.set('puyo-bgm', $('bgm').value); playMenuSong(); };
$('lobby-rounds').onchange = () => {
  if (!lobby?.host) return;
  lobby.toWin = Number($('lobby-rounds').value);
  store.set('puyo-rounds', String(lobby.toWin));
  net?.send(lobbyMsg());
};

function openNet() {
  net?.close();
  Object.assign(hold, { me: false, friend: false, n: 0, seen: -1 });
  net = new Net({
    onIncoming: () => { lobby.guestState = 'connecting'; lobbyStatus('친구가 들어오고 있어요…'); renderLobby(); },
    onConnected: () => { if (!lobby.host) net.send({ t: 'hello', name: lobby.guestName, char: lobby.guestChar, title: lobby.guestTitle }); },
    onMessage: (msg) => { if (net) (lobby.host ? fromGuest : fromHost)(msg); },
    onClosed: () => friendLeft(),
    onLost: () => netBanner(lobby?.host ? '친구 연결이 잠시 끊겼어요. 다시 들어오길 기다리는 중…' : '방장과 연결이 잠시 끊겼어요. 다시 연결하는 중…'),
    onBack: () => netBanner(''),
    onError: (err) => {
      if (lobby?.host) { lobby.guestState = 'waiting'; renderLobby(); }
      ($('lobby').hidden ? netStatus : lobbyStatus)(netErrorText(err));
    },
  });
  return net;
}

async function hostRoom() {
  const name = onlineName();
  if (!name) return;
  ensureSound();
  netStatus('방을 만드는 중…');
  try {
    const code = await openNet().host();
    lobby = { host: true, me: 0, code, hostName: name, hostChar: pick.me, hostTitle: achieve.title(), guestState: 'waiting', toWin: Number($('rounds').value), bgm: bgmMode(), rule: $('rule').value };
    netStatus('');
    showLobby();
    lobbyStatus('친구에게 방 번호를 알려 주거나 초대 링크를 보내세요.');
  } catch (err) {
    netStatus(netErrorText(err));
  }
}

async function joinRoom() {
  const code = $('code').value.trim();
  if (!new RegExp(`^\\d{${CODE_LENGTH}}$`).test(code)) { netStatus(`방 번호 ${CODE_LENGTH}자리를 입력해 주세요.`); return; }
  const name = onlineName();
  if (!name) return;
  ensureSound();
  lobby = { host: false, me: 1, code, guestName: name, guestChar: pick.me, guestTitle: achieve.title(), guestState: 'joined' };
  showLobby();
  lobbyStatus('방에 연결하는 중…');
  try {
    await openNet().join(code);
  } catch (err) {
    lobbyStatus(netErrorText(err));
  }
}

const lobbyMsg = () => ({
  t: 'lobby', host: lobby.hostName, hostChar: lobby.hostChar, hostTitle: lobby.hostTitle, guest: lobby.guestName, guestChar: lobby.guestChar, guestTitle: lobby.guestTitle, toWin: lobby.toWin, bgm: lobby.bgm, rule: lobby.rule,
});
const sendNet = (msg) => net?.send(msg);

function setupFrom(msg) {
  return {
    toWin: msg.toWin,
    frame: msg.frame,
    bgm: msg.bgm === 'battle' ? 'battle' : 'arcade',
    rule: msg.rule === 'item' ? 'item' : 'classic',
    players: [{ name: msg.host, char: msg.hostChar, cpu: null, title: msg.hostTitle ?? '' }, { name: msg.guest, char: msg.guestChar, cpu: null, title: msg.guestTitle ?? '' }],
  };
}

// Host: starts (or restarts) the match.
async function hostStart() {
  if (!lobby?.host || lobby.guestState !== 'joined') return;
  goMsg = { ...lobbyMsg(), t: 'go', id: Math.random().toString(36).slice(2), seed: randomSeed(), toWin: lobby.toWin ?? 2, frame: stageFrame() };
  lastMatchId = goMsg.id;
  net.send(goMsg);
  await start(setupFrom(goMsg), { me: 0, host: true, seed: goMsg.seed, send: sendNet });
}

setInterval(() => {
  if (!goMsg || !lobby?.host || !net?.connected) return;
  if (match?.peerSeed != null) { goMsg = null; return; }
  net.send(goMsg);
}, 1500);

function backToLobby() {
  if (!lobby?.host) return;
  goMsg = null;
  net?.send(lobbyMsg());
  showLobby();
  playMenuSong();
  lobbyStatus(lobby.guestState === 'joined' ? '캐릭터를 바꾸고 준비되면 게임 시작을 누르세요.' : '친구에게 방 번호를 알려 주세요.');
}

function chime() {
  sound?.sfx('decide');
}

function fromGuest(msg) {
  if (msg.t === 'bye') { net.dropGuest(); friendLeft(); return; }
  if (msg.t === 'hello') {
    lobby.guestName = String(msg.name || '친구').slice(0, NAME_MAX);
    lobby.guestChar = ROSTER.includes(msg.char) ? msg.char : 0;
    lobby.guestTitle = String(msg.title ?? '').slice(0, 12);
    lobby.guestState = 'joined';
    if (!$('lobby').hidden) renderLobby();
    lobbyStatus(`${lobby.guestName} 님이 들어왔어요. 게임 시작을 누르세요.`);
    chime();
    net.send(lobbyMsg());
    return;
  }
  if (msg.t === 'pause') { friendHold(msg); return; }
  if (msg.t === 'emo' || msg.t === 'title') { friendFx(msg); return; }
  if (msg.t === 'char') {
    if (ROSTER.includes(msg.c)) lobby.guestChar = msg.c;
    if ('title' in msg) lobby.guestTitle = String(msg.title ?? '').slice(0, 12);
    if (!$('lobby').hidden) renderLobby();
    net.send(lobbyMsg());
    return;
  }
  match?.receive(msg);
}

let joinedGo = null;
async function fromHost(msg) {
  if (msg.t === 'bye') { friendLeft(); return; }
  if (msg.t === 'lobby') {
    // While playing, a lineup update only waits for the next visit to the lobby.
    Object.assign(lobby, { hostName: msg.host, hostChar: msg.hostChar, hostTitle: msg.hostTitle ?? '', guestName: msg.guest, guestChar: msg.guestChar, guestState: 'joined', toWin: msg.toWin, bgm: msg.bgm ?? 'arcade', rule: msg.rule ?? 'classic' });
    if (match && $('end').hidden) return;
    const first = $('lobby').hidden;
    showLobby();
    playMenuSong();
    if (first) lobbyStatus('캐릭터를 바꾸고 방장이 게임을 시작하길 기다려 주세요.');
    return;
  }
  if (msg.t === 'result') { showResult(msg.result); return; }
  if (msg.t === 'pause') { friendHold(msg); return; }
  if (msg.t === 'emo' || msg.t === 'title') { friendFx(msg); return; }
  if (msg.t === 'go') {
    if (msg.id === joinedGo) return;
    joinedGo = msg.id;
    lastMatchId = msg.id;
    await start(setupFrom(msg), { me: 1, host: false, seed: msg.seed, send: sendNet });
    return;
  }
  match?.receive(msg);
}

function netBanner(text) {
  $('net-banner').textContent = text;
  $('net-banner').hidden = !text;
}

function friendLeft() {
  if (!net || !lobby) return;
  Object.assign(hold, { friend: false, seen: -1 });
  netBanner('');
  closePause();
  if (lobby.host) {
    lobby.guestState = 'waiting';
    lobby.guestName = null;
    goMsg = null;
    if (match) { match.paused = true; endWithText('친구와 연결이 끊겼어요'); return; }
    renderLobby();
    lobbyStatus('친구가 나갔어요. 같은 번호로 다시 들어올 수 있어요.');
  } else {
    net.close();
    net = null;
    if (match) { match.paused = true; endWithText('방장과 연결이 끊겼어요'); return; }
    lobbyStatus('방장이 방을 닫았어요.');
  }
}

function endWithText(text) {
  $('end-title').textContent = text;
  $('end-note').textContent = '';
  $('again').hidden = true;
  $('to-lobby').hidden = !lobby?.host;
  $('end').hidden = false;
  setTouch(false);
}

function leaveOnline() {
  const leaving = net;
  leaving?.send({ t: 'bye' });
  setTimeout(() => leaving?.close(), 500);
  netBanner('');
  net = null;
  lobby = null;
  goMsg = null;
  joinedGo = null;
}

$('host').onclick = hostRoom;
$('join').onclick = joinRoom;
$('lobby-start').onclick = hostStart;
$('lobby-leave').onclick = () => toMenu();
$('to-lobby').onclick = backToLobby;
// An invite link opens the game with the room number filled in. Phones get their share sheet
// (KakaoTalk and the like); elsewhere the link is copied.
const inviteLink = (code) => `${location.origin}${location.pathname}?room=${code}`;
$('share-link').onclick = async () => {
  const url = inviteLink(lobby.code);
  const text = `뿌요뿌요 같이 하자! 방 번호 ${lobby.code}`;
  try {
    if (navigator.share) { await navigator.share({ title: '뿌요뿌요 2', text, url }); return; }
  } catch (err) { if (err?.name === 'AbortError') return; }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    $('share-link').textContent = '복사됨! 카톡에 붙여넣기';
    setTimeout(() => { $('share-link').textContent = '초대 링크 보내기'; }, 2000);
  } catch { lobbyStatus(`이 링크를 보내 주세요: ${url}`); }
};
// Arriving from an invite: fill in the room number and say what to do next.
const invited = new URLSearchParams(location.search).get('room');
if (invited && /^\d+$/.test(invited)) {
  $('code').value = invited;
  netStatus(`${invited}번 방에 초대받았어요! ${store.get('puyo-name', '') ? '' : '이름을 넣고 '}참가를 누르세요.`);
  $('join').classList.add('pulse');
}
$('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinRoom(); });
window.addEventListener('pagehide', () => net?.send({ t: 'bye' }));

// ---- loop ----------------------------------------------------------------------------------

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (match && renderer) {
    match.update(dt);
    for (let k = Math.round(dt * 60); k > 0; k--) renderer.step();
    renderer.draw(match);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- full screen, installing, in-app browsers ----------------------------------------------

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const canFullscreen = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);

async function enterFullscreen() {
  if (!canFullscreen || standalone || document.fullscreenElement || document.webkitFullscreenElement) return;
  const el = document.documentElement;
  try {
    await (el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen());
  } catch { /* the browser said no; play on as is */ }
}

if (touchDevice && canFullscreen && !standalone) {
  for (const id of ['start', 'again', 'host', 'join', 'lobby-start']) $(id).addEventListener('click', enterFullscreen);
  for (const id of ['menu-full', 'pause-full']) { $(id).hidden = false; $(id).onclick = enterFullscreen; }
}
if (isIOS && !standalone) $('ios-help').hidden = false;
// Installable as an app (Chrome and Samsung Internet want a service worker for that).
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});

if (/KAKAOTALK/i.test(ua)) {
  const openOutside = () => { location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(location.href)}`; };
  $('kakao').hidden = false;
  $('kakao-open').onclick = openOutside;
  $('kakao-stay').onclick = () => { $('kakao').hidden = true; };
  let tried = false;
  try { tried = sessionStorage.getItem('kakao-external') === '1'; sessionStorage.setItem('kakao-external', '1'); } catch { /* try once anyway */ }
  if (!tried) openOutside();
}

$('build').textContent = `버전 ${typeof BUILD_ID === 'undefined' ? 'dev' : BUILD_ID}`;
init();

// For automated checks.
window.puyo = { get match() { return match; }, get renderer() { return renderer; }, get sound() { return sound; } };
