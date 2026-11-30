// Draws a match. Everything is laid out on the original 640x480 screen (fields of 6x12 cells of
// 32 px at (32, 32) and (416, 32)) and scaled to the window at full device resolution, so lines
// and puyos stay smooth at any size.
//
// Two looks: 'modern' draws the puyos as glossy vector blobs on glass panels over a soft-focus
// stage; 'classic' uses the original frame and puyo pictures (the 4x Scale2x copies, drawn
// smoothed). Text, warnings and effects are the same for both.
import { W, H, ROT, GARBAGE, DEATH_X } from './board.js';
import { place } from './ai.js';
import { SHOT_TIME } from './items.js';

export const SCREEN = { w: 640, h: 480 };
export const CELL = 32;
export const FIELDS = [{ x: 32, y: 32 }, { x: 416, y: 32 }];
const FIELD_W = W * CELL, FIELD_H = (H - 1) * CELL;

// Where things go. Fields are drawn at FIELDS and moved/scaled to `fields`. 'wide' is the
// original screen; 'tall' (phones held upright) gives the player's own field the full width
// and shows the other one small beside it.
// Height kept under the fields on a tall screen for the two characters (with names and stars);
// short screens shrink the game a little rather than lose them.
const FIGURE_STRIP = 90;
// Height of the tall layout without that strip: status bar, then my field drawn 1.05x.
const TALL_H = 516;
// Height of the row of touch buttons, in button widths (the right cluster: ⟳ low, the drop high).
const ROW = 1.55;

// Status bar on a tall screen, a little clear of the top edge.
const BAR = { x: 8, y: 10, w: 344, h: 56 };

// extra: screen units left below the fields on a tall screen, where the characters stand.
// pad: how far a field's border sticks out (the original frame 16, the glass panel 6).
// items: item battle, where the characters move small under the other field and the strip
// under the fields becomes the item window. shift: units the strip under the fields moves down
// (games but practice, where the row of buttons sits right under the fields instead of at the bottom).
function layout(tall, me, extra = 0, pad = 16, items = false, shift = 0) {
  if (!tall) {
    return {
      screen: SCREEN,
      fields: [{ x: 32, y: 32, s: 1 }, { x: 416, y: 32, s: 1 }],
      next: [{ x: 232, y: 32 }, { x: 328, y: 32 }],
      face: [{ x: 232, y: 172 }, { x: 328, y: 172 }],
      figure: [{ x: 272, y: 448 }, { x: 368, y: 448 }],
      items: { x: 236, y: 178, w: 168, h: 44 },
    };
  }
  // Upright: the status bar on top (the menu button at its left end, then time, names and
  // scores), my field, and in the column beside it NEXT (level with the top of my field) with
  // the other field right under it; below them the two characters face each other, and the row
  // of touch buttons sits under that.
  const o = 1 - me;
  const L = { screen: { w: 360, h: TALL_H + extra }, hud: true, fields: [], next: [], face: [null, null], figure: [null, null] };
  // Mine starts 7 units under the bar (border included); NEXT lines up with its border, and
  // the other field's border starts 8 units under NEXT (the original window is 144 tall, the
  // modern box 128).
  const s = 1.05, so = 0.48, top = BAR.y + BAR.h + 7 + pad * s;
  L.fields[me] = { x: 21, y: top, s };
  L.next[me] = { x: 248, y: top - pad * s };
  L.next[o] = null;
  L.fields[o] = { x: 256, y: L.next[me].y + (pad === 16 ? 144 : 128) + 8 + pad * so, s: so };
  L.menu = { x: BAR.x + 6, y: BAR.y + 8, size: 40 };
  L.emo = { x: BAR.x + BAR.w - 46, y: BAR.y + 8, size: 40 };
  const myBottom = top + FIELD_H * s + pad * s, colTop = L.fields[o].y + FIELD_H * so + pad * so;
  L.stripTop = myBottom + 6; // where the buttons go when they sit under the fields
  if (items) {
    // Item battle: both characters small in the column under the other field (feet above
    // their names), and the item window across the strip under the fields.
    // Stars (26 under the feet) stay clear of the item window.
    const fh = Math.min(48, (myBottom - colTop - 40) / 1.15), fy = colTop + 6 + fh * 1.15;
    L.figure[me] = { x: 274, y: fy, h: fh, name: true, small: true };
    L.figure[o] = { x: 328, y: fy, h: fh, name: true, small: true };
    L.items = { x: 8, y: myBottom + 6 + shift, w: 344, h: Math.max(56, TALL_H + extra - myBottom - 12) };
    return L;
  }
  if (extra >= FIGURE_STRIP) {
    // Small figures, feet above the name and the stars (the last 36 units).
    const fh = Math.min(extra - 42, 72), fy = TALL_H + extra - 38 + shift;
    L.figure[me] = { x: 100, y: fy, h: fh, name: true };
    L.figure[o] = { x: 260, y: fy, h: fh, name: true };
  }
  return L;
}

// The notch's height (env(safe-area-inset-top)), measured on a hidden probe.
let probe = null;
function safeTop() {
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:env(safe-area-inset-top,0px);visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
  }
  return probe.offsetHeight;
}

const clock = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

const FONT = '"Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", system-ui, sans-serif';

// Body colours: [light, base, dark].
const COLOURS = {
  1: ['#ffb3bf', '#ff3d5a', '#a3102a'],
  2: ['#b6f7c6', '#2fd16a', '#0d7f37'],
  3: ['#b5d6ff', '#3d8bff', '#1648b0'],
  4: ['#fff3a8', '#ffc61f', '#c27f00'],
  5: ['#e6c2ff', '#b057ff', '#6a1fb4'],
  [GARBAGE]: ['#ffffff', '#cfd6e6', '#7d86a0'],
};
const PLAYER_COLOURS = ['#ff5a7a', '#4aa3ff'];

// Nuisance warning icons, biggest first: [puyos, kind].
const WARN = [[720, 'crown'], [360, 'moon'], [180, 'star'], [30, 'rock'], [6, 'big'], [1, 'small']];

// Pieces of the original PUYO_RY sheet (640x240): [x, y, w, h].
const RY = {
  ren: [248, 32, 32, 14], // "연쇄"
  crown: [192, 128, 32, 32], star: [224, 128, 32, 32], rock: [256, 128, 32, 32],
  big: [288, 128, 32, 32], small: [320, 144, 16, 16], moon: [336, 128, 32, 32],
  allClear: [16, 144, 160, 48], // "싹쓸이!"
};
// Two fonts on the same sheet, 16 px wide: big pink (32 high) and white (16 high).
const GLYPHS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ :-.';
const FONTS = { big: { y: 0, h: 32 }, white: { y: 208, h: 16 } };
// The left NEXT window on the original frames, with its border.
const NEXT_WINDOW = [232, 56, 80, 144];
// The original frames' lower middle window, where the characters stand.
const STAGE_WINDOW = [240, 224, 160, 176];

const ease = (t) => 1 - (1 - t) ** 3;

// What the characters say. Arle calls her spells by chain step; the others share lines.
const LINES = {
  arleChain: ['에잇!', '파이어!', '아이스 스톰!', '다이아 큐트!', '브레인 담드!', '쥬겜!', '바요엔~!'],
  chain: ['간다!', '에잇!', '받아라!', '아직이야!', '이것도 받아!', '끝이다!', '최고다~!'],
  hurt: ['으앗!', '아야야…', '안 돼~!', '무거워!'],
  allClear: ['싹쓸이!'],
  win: ['이겼다!', '해냈어!', '내가 최고!'],
  lose: ['졌다…', '분해~!'],
  arleLose: ['바탄큐~'],
};
const pickLine = (list) => list[Math.floor(Math.random() * list.length)];
const BUBBLE_TIME = 1.5; // seconds a speech bubble stays
// From this chain step on, the line plays as a cut-in over the character's half of the strip
// under the fields, so it never covers the play.
const CUTIN_CHAIN = 3;
const CUTIN_TIME = 1.4;
const TOAST_TIME = 2.8; // "achievement" ribbon over the character

export class Renderer {
  constructor(canvas, pictures, manifest) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.pictures = pictures;
    this.manifest = manifest;
    this.skin = 'modern';
    this.me = 0; // whose field is the big one on a tall screen
    this.particles = [];
    this.rings = []; // original pop bursts (classic look)
    this.memo = [{}, {}];
    this.fx = [{}, {}]; // per board: shake, flash, cut-in, toast
    this.sprites = {};
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  // Loads what a match draws: the stage frame, puyo sheets for the classic look, portraits.
  async prepare({ frame, chars }) {
    const m = this.manifest;
    const [frameImg, ry, ...rest] = await Promise.all([
      this.pictures.load(frame, false),
      this.pictures.load('GRP/PUYO_RY'),
      ...Object.values(m.puyo).map((n) => this.pictures.load(n)),
    ]);
    this.frame = frameImg;
    this.ry = ry;
    this.sheets = {};
    Object.keys(m.puyo).forEach((k, i) => { this.sheets[k] = rest[i]; });
    this.faces = await Promise.all(chars.map((c) => this.pictures.face(c)));
    this.figures = await Promise.all(chars.map((c) => this.pictures.figure(c)));
    this.backdrop = null;
  }

  resize() {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    // The touch buttons are one row along the bottom: ◀ ▶ on the left, ⟳ and the hard drop on the right.
    // Upright, the game sits above that row at full width and the characters fill whatever
    // height is left; on its side, the 4:3 screen is centred and the row runs under its margins.
    this.tall = h > w * 1.15;
    let btn = 0;
    if (this.tall) {
      // Four buttons over the width: 24 side padding, 10 between ◀ and ▶, at least 30 between
      // the groups, and the right group a quarter button and 24 wider, with ⟳ low and the hard
      // drop high (see the CSS), so a quick turn never lands on the drop.
      btn = this.touch ? Math.floor(Math.min((w - 24 - 10 - 30 - 24) / 4.25, 80)) : 0;
      const room = btn ? Math.round(btn * ROW) + 26 : 0;
      // Below the notch when the page runs full screen.
      const inset = safeTop();
      this.scale = Math.min(w / 360, (h - room - inset) / (TALL_H + FIGURE_STRIP));
      // In games (not practice) the row of buttons sits right under the fields and the characters (or the item
      // window) take the bottom of the screen.
      const shift = this.buttonsUp && room ? room / this.scale : 0;
      this.layout = layout(true, this.me, Math.max(0, (h - room - inset) / this.scale - TALL_H), this.classic ? 16 : 6, this.itemMode, shift);
      this.ox = (w - 360 * this.scale) / 2;
      this.oy = inset;
    } else {
      this.layout = layout(false, this.me);
      this.scale = Math.min(w / SCREEN.w, h / SCREEN.h);
      this.ox = (w - SCREEN.w * this.scale) / 2;
      this.oy = (h - SCREEN.h * this.scale) / 2;
      btn = Math.floor(Math.max(44, Math.min((this.ox - 24 - 20) / 3, 70)));
    }
    const place = (m) => m && { x: this.ox + m.x * this.scale, y: this.oy + m.y * this.scale, size: m.size * this.scale };
    const it = this.layout.items;
    // In games the row starts under the fields, moved down to the middle of the room left between
    // it and the characters (the item window follows the row straight away, so no room there).
    let rowTop = null;
    if (this.tall && this.buttonsUp && btn) {
      const L = this.layout, f = L.figure[this.me], rowEnd = L.stripTop + Math.round(btn * ROW) / this.scale;
      const gap = !this.itemMode && f ? f.y - f.h - 6 - rowEnd : 0;
      rowTop = this.oy + (L.stripTop + Math.max(0, gap / 2)) * this.scale;
    }
    this.controls = { tall: this.tall, btn, rowTop, menu: place(this.layout.menu), emo: place(this.layout.emo), items: it && { ...place(it), w: it.w * this.scale, h: it.h * this.scale } };
    this.onLayout?.(this.controls);
    this.dpr = dpr;
    this.px = this.scale * dpr; // device pixels per screen unit
    this.cellPx = CELL * this.scale * this.layout.fields[this.me].s; // CSS pixels per cell of my field
    this.sprites = {};
    this.backdrop = null;
  }

  // ---- puyo pictures ----------------------------------------------------------------------

  // A modern puyo body with its face, drawn once per colour at the current size.
  sprite(c) {
    const key = c;
    if (this.sprites[key]) return this.sprites[key];
    const s = Math.ceil(CELL * this.px);
    const cv = document.createElement('canvas');
    cv.width = cv.height = s;
    const x = cv.getContext('2d');
    x.scale(s / CELL, s / CELL);
    const [light, base, dark] = COLOURS[c];
    const r = CELL * 0.47, cx = CELL / 2, cy = CELL / 2 + 0.5;
    // Body: a soft ball, lit from the top left.
    const g = x.createRadialGradient(cx - r * 0.35, cy - r * 0.45, r * 0.1, cx, cy, r);
    g.addColorStop(0, light);
    g.addColorStop(0.45, base);
    g.addColorStop(1, dark);
    x.fillStyle = g;
    x.beginPath();
    x.ellipse(cx, cy, r, r * 0.94, 0, 0, Math.PI * 2);
    x.fill();
    x.strokeStyle = 'rgba(0,0,0,0.28)';
    x.lineWidth = 1;
    x.stroke();
    // Shine.
    x.fillStyle = 'rgba(255,255,255,0.75)';
    x.beginPath();
    x.ellipse(cx - r * 0.42, cy - r * 0.5, r * 0.22, r * 0.12, -0.6, 0, Math.PI * 2);
    x.fill();
    // Eyes.
    if (c === GARBAGE) {
      x.fillStyle = 'rgba(60,66,90,0.85)';
      for (const ex of [-0.3, 0.3]) { x.beginPath(); x.arc(cx + ex * r, cy - r * 0.05, r * 0.13, 0, Math.PI * 2); x.fill(); }
    } else {
      for (const ex of [-0.32, 0.32]) {
        x.fillStyle = '#fff';
        x.beginPath(); x.ellipse(cx + ex * r, cy - r * 0.02, r * 0.24, r * 0.28, 0, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#1b1530';
        x.beginPath(); x.ellipse(cx + ex * r + r * 0.04, cy + r * 0.06, r * 0.12, r * 0.15, 0, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#fff';
        x.beginPath(); x.arc(cx + ex * r + r * 0.08, cy - r * 0.02, r * 0.045, 0, Math.PI * 2); x.fill();
      }
    }
    this.sprites[key] = cv;
    return cv;
  }

  // Draws one puyo centred at (cx, cy) in screen units. mask: neighbours of the same colour
  // (1 up, 2 left, 4 down, 8 right) for the classic sheets; sx/sy squash; flash 0-1 whitens.
  puyo(ctx, c, cx, cy, { mask = 0, sx = 1, sy = 1, alpha = 1, flash = 0, size = CELL } = {}) {
    const w = size * sx, h = size * sy;
    const x0 = cx - w / 2, y0 = cy + size / 2 - h; // squash from the bottom
    ctx.globalAlpha = alpha;
    if (this.classic && this.sheets) {
      const sheet = c === GARBAGE ? this.sheets.garbage : this.sheets[c];
      if (sheet) {
        const k = 32 * sheet.scale;
        const [col, row] = c === GARBAGE ? [0, 4] : [mask, 0];
        ctx.drawImage(sheet.img, col * k, row * k, k, k, x0, y0, w, h);
      }
    } else {
      ctx.drawImage(this.sprite(c), x0, y0, w, h);
    }
    if (flash > 0) {
      ctx.globalAlpha = alpha * flash;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.ellipse(cx, y0 + h / 2, w * 0.47, h * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Same-colour neighbours are joined by a bridge of the body colour (modern look).
  bridges(ctx, grid, fx, fy, skip) {
    for (let y = 1; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = grid[y * W + x];
        if (!c || c === GARBAGE || skip.has(y * W + x)) continue;
        const [light, base, dark] = COLOURS[c];
        const cx = fx + x * CELL + CELL / 2, cy = fy + (y - 1) * CELL + CELL / 2;
        const t = CELL * 0.36; // half the bridge's thickness
        if (x + 1 < W && grid[y * W + x + 1] === c && !skip.has(y * W + x + 1)) {
          const g = ctx.createLinearGradient(0, cy - t, 0, cy + t);
          g.addColorStop(0, light); g.addColorStop(0.35, base); g.addColorStop(1, dark);
          ctx.fillStyle = g;
          roundRect(ctx, cx, cy - t, CELL, t * 2, t * 0.6);
          ctx.fill();
        }
        if (y + 1 < H && grid[(y + 1) * W + x] === c && !skip.has((y + 1) * W + x)) {
          const g = ctx.createLinearGradient(cx - t, 0, cx + t, 0);
          g.addColorStop(0, light); g.addColorStop(0.35, base); g.addColorStop(1, dark);
          ctx.fillStyle = g;
          roundRect(ctx, cx - t, cy, t * 2, CELL, t * 0.6);
          ctx.fill();
        }
      }
    }
  }

  maskAt(grid, x, y) {
    const c = grid[y * W + x];
    if (!c || c === GARBAGE) return 0;
    const same = (nx, ny) => nx >= 0 && nx < W && ny >= 1 && ny < H && grid[ny * W + nx] === c;
    return (same(x, y - 1) ? 1 : 0) | (same(x - 1, y) ? 2 : 0) | (same(x, y + 1) ? 4 : 0) | (same(x + 1, y) ? 8 : 0);
  }

  // ---- background -------------------------------------------------------------------------

  drawBackdrop(ctx) {
    if (!this.backdrop) {
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(SCREEN.w * this.px);
      cv.height = Math.ceil(SCREEN.h * this.px);
      const x = cv.getContext('2d');
      x.scale(this.px, this.px);
      if (this.classic && this.frame) {
        x.imageSmoothingQuality = 'high';
        x.drawImage(this.frame.img, 0, 0, 640, 480, 0, 0, 640, 480);
        // Upright phones: the frame only as a dimmed backdrop; fields bring their own border.
        if (!this.framed) { x.fillStyle = 'rgba(0,0,0,0.65)'; x.fillRect(0, 0, SCREEN.w, SCREEN.h); }
      } else {
        const g = x.createLinearGradient(0, 0, 0, SCREEN.h);
        g.addColorStop(0, '#141a3a');
        g.addColorStop(1, '#2a1240');
        x.fillStyle = g;
        x.fillRect(0, 0, SCREEN.w, SCREEN.h);
        // The stage's own frame, out of focus, for its colours.
        if (this.frame) {
          x.save();
          x.globalAlpha = 0.45;
          x.filter = 'blur(10px) saturate(1.3)';
          x.drawImage(this.frame.img, 0, 0, 640, 480, -20, -20, 680, 520);
          x.restore();
        }
        const v = x.createRadialGradient(320, 240, 120, 320, 240, 420);
        v.addColorStop(0, 'rgba(10,8,30,0)');
        v.addColorStop(1, 'rgba(6,4,20,0.65)');
        x.fillStyle = v;
        x.fillRect(0, 0, SCREEN.w, SCREEN.h);
      }
      this.backdrop = cv;
    }
    if (this.framed) ctx.drawImage(this.backdrop, 0, 0, SCREEN.w, SCREEN.h);
  }

  get classic() { return this.skin === 'classic'; }
  // The whole original frame picture only fits the wide screen.
  get framed() { return this.classic && !this.tall; }

  // A piece of the frame picture, copied to the same place (callers move it with the transform).
  frameCut(ctx, [sx, sy, sw, sh], dx = sx, dy = sy) {
    if (this.frame) ctx.drawImage(this.frame.img, sx, sy, sw, sh, dx, dy, sw, sh);
  }

  ryCut(ctx, key, x, y, w, h) {
    if (!this.ry) return;
    const [sx, sy, sw, sh] = RY[key], k = this.ry.scale;
    ctx.drawImage(this.ry.img, sx * k, sy * k, sw * k, sh * k, x, y, w ?? sw, h ?? sh);
  }

  // Text in one of the original fonts; returns the width. align: 'left' | 'right' | 'center'.
  // wide < 1 draws the letters narrower than they are tall.
  glyphs(ctx, text, x, y, font = 'white', align = 'left', size = 1, wide = 1) {
    if (!this.ry) return 0;
    const f = FONTS[font], k = this.ry.scale;
    const step = 16 * size * wide;
    const w = step * text.length;
    let cx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    for (const ch of text.toUpperCase()) {
      const i = GLYPHS.indexOf(ch);
      if (i >= 0 && ch !== ' ') ctx.drawImage(this.ry.img, i * 16 * k, f.y * k, 16 * k, f.h * k, cx, y, step, f.h * size);
      cx += step;
    }
    return w;
  }

  // A word in the original big pink letters on a canvas of its own (the result's WIN / LOSE);
  // false before the letters have loaded.
  wordArt(canvas, text, scale) {
    if (!this.ry) return false;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = text.length * 16 * scale, h = 32 * scale;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    this.glyphs(ctx, text, 0, 0, 'big', 'left', scale);
    return true;
  }

  // A star from the original sheet, as a CSS background for an element `size` px square.
  starStyle(el, size) {
    if (!this.ry) return;
    const [sx, sy, sw] = RY.star, k = size / sw, img = this.ry.img;
    Object.assign(el.style, {
      backgroundImage: `url("${img.src}")`,
      backgroundSize: `${(img.width / this.ry.scale) * k}px ${(img.height / this.ry.scale) * k}px`,
      backgroundPosition: `${-sx * k}px ${-sy * k}px`,
    });
  }

  // ---- effects ----------------------------------------------------------------------------

  // A board event (from the match): a chain step shakes its field harder the longer the chain and
  // flashes it from 3 on; a load of nuisance landing shakes the field it lands on; an all clear
  // flashes gold.
  onEvent(i, e, t) {
    const fx = this.fx[i];
    if (e.type === 'pop') {
      fx.shake = { t, amp: Math.min(1 + e.chain * 1.4, 11) };
      if (e.chain >= CUTIN_CHAIN && this.tall) fx.busyUntil = t + CUTIN_TIME; // a toast waits for the cut-in
      if (e.chain >= 3) fx.flash = { t, a: Math.min(0.1 + e.chain * 0.05, 0.45), colour: '#fff' };
    } else if (e.type === 'garbage' && e.n >= 6) {
      fx.shake = { t, amp: Math.min(3 + e.n * 0.2, 9) };
    } else if (e.type === 'allClear') {
      fx.flash = { t, a: 0.5, colour: '#ffd84a' };
    }
  }

  // A line over a character (an emote, or the computer answering one), up a little longer.
  say(i, text, t) {
    const m = (this.memo[i].fig ??= { chain: 0, warn: 0 });
    m.bubble = { text, t0: t, dur: 2.4 };
  }

  // The achievement ribbon over a character, after the cut-in when there is one.
  toast(i, text, t) { this.fx[i].toast = { text, t: Math.max(t, this.fx[i].busyUntil ?? 0) }; }

  // ---- frame ------------------------------------------------------------------------------

  // match: { boards, players: [{ name, char, wins }], state, message, result, time }
  draw(match) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#070912';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.px, 0, 0, this.px, this.ox * this.dpr, this.oy * this.dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    this.drawBackdrop(ctx);
    if (!this.framed) {
      // The soft-focus stage fills the whole window, not just the 640x480 screen.
      const cw = this.canvas.width, ch = this.canvas.height, bw = this.backdrop.width, bh = this.backdrop.height;
      const k = Math.max(cw / bw, ch / bh);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.backdrop, (cw - bw * k) / 2, (ch - bh * k) / 2, bw * k, bh * k);
      ctx.setTransform(this.px, 0, 0, this.px, this.ox * this.dpr, this.oy * this.dpr);
    }
    match.boards.forEach((b, i) => {
      if (match.practice && i) return; // practice: one field, the panel takes the other's place
      const at = this.layout.fields[i], home = FIELDS[i];
      ctx.save();
      // Shaking: a quick wobble that dies out in a third of a second.
      const sh = this.fx[i].shake, st = sh ? match.time - sh.t : 1;
      const wob = st < 0.35 ? sh.amp * (1 - st / 0.35) : 0;
      ctx.translate(at.x - home.x * at.s + Math.sin(match.time * 97) * wob * 0.6, at.y - home.y * at.s + Math.cos(match.time * 83) * wob * 0.4);
      ctx.scale(at.s, at.s);
      this.drawField(ctx, b, i, match);
      const fl = this.fx[i].flash, ft = fl ? match.time - fl.t : 1;
      if (ft < 0.25) {
        ctx.globalAlpha = fl.a * (1 - ft / 0.25);
        ctx.fillStyle = fl.colour;
        ctx.fillRect(home.x, home.y, FIELD_W, FIELD_H);
        ctx.globalAlpha = 1;
      }
      this.drawParticles(ctx, i);
      this.drawResult(ctx, i, match);
      ctx.restore();
    });
    this.drawCentre(ctx, match);
    if (match.items) this.drawItems(ctx, match);
    this.drawHud(ctx, match);
    this.drawBanner(ctx, match);
  }

  drawField(ctx, b, i, match) {
    const { x: fx, y: fy } = FIELDS[i];
    const memo = this.memo[i];
    const modern = !this.classic;
    // Upright phones, original look: the field with its border, cut out of the frame.
    if (this.classic && !this.framed) this.frameCut(ctx, [fx - 16, fy - 16, FIELD_W + 32, FIELD_H + 32]);
    if (modern) {
      // Glass panel.
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = 'rgba(8,10,26,0.72)';
      roundRect(ctx, fx - 6, fy - 6, FIELD_W + 12, FIELD_H + 12, 14);
      ctx.fill();
      ctx.restore();
      const edge = ctx.createLinearGradient(fx, fy, fx, fy + FIELD_H);
      edge.addColorStop(0, PLAYER_COLOURS[i]);
      edge.addColorStop(1, 'rgba(255,255,255,0.15)');
      ctx.strokeStyle = edge;
      ctx.lineWidth = 2;
      roundRect(ctx, fx - 6, fy - 6, FIELD_W + 12, FIELD_H + 12, 14);
      ctx.stroke();
      // Faint cell dots.
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
        ctx.beginPath(); ctx.arc(fx + x * CELL + CELL / 2, fy + (y - 1) * CELL + CELL / 2, 2, 0, Math.PI * 2); ctx.fill();
      }
      // The spot that ends the game.
      ctx.strokeStyle = 'rgba(255,80,110,0.45)';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      const dx = fx + DEATH_X * CELL + CELL / 2, dy = fy + CELL / 2;
      ctx.beginPath();
      ctx.moveTo(dx - 7, dy - 7); ctx.lineTo(dx + 7, dy + 7);
      ctx.moveTo(dx + 7, dy - 7); ctx.lineTo(dx - 7, dy + 7);
      ctx.stroke();
    }

    // Pops finishing: burst into particles.
    const popKeys = b.popping.map((p) => p.y * W + p.x).join(',');
    if (memo.pops && memo.pops.length && !b.popping.length) {
      for (const p of memo.pops) {
        const x = fx + p.x * CELL + CELL / 2, y = fy + (p.y - 1) * CELL + CELL / 2;
        if (this.classic) this.rings.push({ x, y, c: p.c, t: 0, field: i });
        else this.burst(x, y, p.c, i);
      }
    }
    memo.pops = b.popping.length ? b.popping.map((p) => ({ ...p })) : memo.popKeys === popKeys ? memo.pops : [];
    memo.popKeys = popKeys;

    // When the board is lost, the whole stack sinks out of the field.
    let sink = 0, fade = 1;
    if (b.dead) {
      memo.deadAt ??= match.time;
      const t = Math.min(1, (match.time - memo.deadAt) / 1.2);
      sink = ease(t) * FIELD_H * 0.9;
      fade = 1 - t * 0.8;
    } else memo.deadAt = null;

    ctx.save();
    ctx.beginPath();
    ctx.rect(fx - 2, fy - 2, FIELD_W + 4, FIELD_H + 4);
    ctx.clip();
    ctx.translate(0, sink);
    ctx.globalAlpha = fade;

    const popSet = new Set(b.popping.map((p) => p.y * W + p.x));
    const popT = b.phase === 'pop' ? 1 - b.timer / 42 : 0;
    if (modern) this.bridges(ctx, b.grid, fx, fy, new Set());
    for (let y = 1; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = b.grid[y * W + x];
        if (!c) continue;
        const cx = fx + x * CELL + CELL / 2, cy = fy + (y - 1) * CELL + CELL / 2;
        const land = b.land[y * W + x] || 0;
        const squash = land > 0 ? Math.sin(land * Math.PI) * 0.22 : 0;
        const opts = { mask: this.maskAt(b.grid, x, y), sx: 1 + squash * 0.6, sy: 1 - squash, alpha: fade };
        if (popSet.has(y * W + x)) {
          if (popT < 0.72) opts.flash = Math.floor(b.timer / 3) % 2 ? 0.75 : 0.1;
          else { const k = (popT - 0.72) / 0.28; opts.sx = opts.sy = 1 + k * 0.35; opts.alpha = fade * (1 - k); opts.flash = 0.6; }
        }
        this.puyo(ctx, c, cx, cy, opts);
      }
    }
    // Loose puyos falling (also the nuisance coming down).
    for (const f of b.falling) {
      if (f.done) continue;
      this.puyo(ctx, f.c, fx + f.x * CELL + CELL / 2, fy + (f.y - 1) * CELL + CELL / 2, { alpha: fade });
    }
    // The pair being played, with where it would land.
    const p = b.piece;
    if (p && !b.dead) {
      const [dx, dy] = ROT[p.r];
      this.ghost(ctx, b, p, fx, fy);
      const pulse = 0.5 + 0.5 * Math.sin(match.time * 10);
      const ax = fx + p.x * CELL + CELL / 2, ay = fy + (p.y - 1) * CELL + CELL / 2;
      this.puyo(ctx, p.b, ax + dx * CELL, ay + dy * CELL, { alpha: fade });
      this.puyo(ctx, p.a, ax, ay, { alpha: fade, flash: modern ? 0 : pulse * 0.25 });
      if (modern) {
        // The axis puyo (the one the pair turns around) wears a soft ring.
        ctx.strokeStyle = `rgba(255,255,255,${0.35 + pulse * 0.35})`;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(ax, ay + 0.5, CELL * 0.5, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;

    // Chain label.
    if (b.chainShow > 0 && b.chainAt) {
      const life = 1 - b.chainShow / 80;
      const cx = fx + Math.min(W - 1.5, Math.max(1.5, b.chainAt.x + 0.5)) * CELL;
      const cy = fy + (b.chainAt.y - 1) * CELL - life * 28;
      // Longer chains pop bigger.
      const big = 1 + Math.min(b.lastChain - 1, 6) * 0.12;
      const pop = big * (life < 0.15 ? 0.6 + (life / 0.15) * 0.55 : life < 0.25 ? 1.15 - ((life - 0.15) / 0.1) * 0.15 : 1);
      const alpha = life > 0.8 ? (1 - life) / 0.2 : 1;
      if (this.classic) {
        // The original: the count in the big font, then "연쇄".
        const n = String(b.lastChain), w = n.length * 16 + 34;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(cx, cy);
        ctx.scale(pop, pop);
        this.glyphs(ctx, n, -w / 2, -16, 'big');
        this.ryCut(ctx, 'ren', -w / 2 + n.length * 16 + 2, 2);
        ctx.restore();
      } else {
        // Yellow, then orange, then red as the chain grows.
        const heat = b.lastChain >= 6 ? ['#fff0f0', '#ff6a6a', '#c0102a'] : b.lastChain >= 4 ? ['#fff4e0', '#ffae3a', '#d05a00'] : undefined;
        this.label(ctx, `${b.lastChain}연쇄!`, cx, cy, 22 * pop, { alpha, colours: heat });
      }
    }
    if (b.allClearShow > 0) {
      const life = 1 - b.allClearShow / 120;
      const alpha = life > 0.8 ? (1 - life) / 0.2 : 1;
      if (this.classic) {
        ctx.globalAlpha = alpha;
        const bob = Math.sin(life * Math.PI * 6) * 3;
        this.ryCut(ctx, 'allClear', fx + FIELD_W / 2 - 80, fy + FIELD_H * 0.38 + bob);
        ctx.globalAlpha = 1;
      } else {
        this.label(ctx, 'ALL CLEAR', fx + FIELD_W / 2, fy + FIELD_H * 0.42, 24, { alpha, colours: ['#fffbe0', '#ffd34d', '#ff8a00'] });
        this.label(ctx, '전부 지웠다!', fx + FIELD_W / 2, fy + FIELD_H * 0.42 + 26, 14, { alpha });
      }
    }

    // Nuisance about to fall, as icons above the field.
    this.warnings(ctx, b.warning ?? b.pending ?? 0, fx, fy - 4);

    // Score (upright, it is in the status bar instead).
    if (this.layout.hud) return;
    if (this.classic && b.maxChain > 1) {
      ctx.font = `800 10px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.strokeText(`최대 ${b.maxChain}연쇄`, fx + 2, fy + FIELD_H + 17);
      ctx.fillStyle = '#ffd84a';
      ctx.fillText(`최대 ${b.maxChain}연쇄`, fx + 2, fy + FIELD_H + 17);
    }
    if (this.classic) {
      this.glyphs(ctx, String(b.score).padStart(8, ' '), fx + FIELD_W, fy + FIELD_H + 8, 'white', 'right');
      return;
    }
    const sy = fy + FIELD_H + 12;
    if (modern) {
      ctx.fillStyle = 'rgba(8,10,26,0.72)';
      roundRect(ctx, fx - 6, sy, FIELD_W + 12, 28, 10);
      ctx.fill();
    }
    ctx.font = `800 11px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText('SCORE', fx + 4, sy + 14);
    ctx.font = `800 19px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#fff';
    ctx.fillText(String(b.score).padStart(8, '0'), fx + FIELD_W - 2, sy + 15);
  }

  ghost(ctx, b, p, fx, fy) {
    const [dx, dy] = ROT[p.r];
    // The field is settled while a pair is in play, so the first gap from the bottom is where it lands.
    const land = (x) => { let y = H - 1; while (y >= 0 && b.grid[y * W + x]) y--; return y; };
    let ya, yb;
    if (dx === 0) {
      const y = land(p.x);
      if (dy > 0) { yb = y; ya = y - 1; } else { ya = y; yb = y - 1; }
    } else { ya = land(p.x); yb = land(p.x + dx); }
    const dot = (x, y, c) => {
      if (y < 1) return;
      ctx.fillStyle = COLOURS[c][1];
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.arc(fx + x * CELL + CELL / 2, fy + (y - 1) * CELL + CELL / 2, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    dot(p.x, ya, p.a);
    dot(p.x + dx, yb, p.b);
  }

  warnings(ctx, n, fx, y) {
    let x = fx + 4;
    let left = n;
    let count = 0;
    for (const [v, kind] of WARN) {
      while (left >= v && count < 6) {
        this.warnIcon(ctx, kind, x + 12, y - 12);
        x += kind === 'small' ? 18 : 28;
        left -= v;
        count++;
      }
    }
  }

  warnIcon(ctx, kind, x, y) {
    if (this.classic && this.ry) {
      const [, , w, h] = RY[kind];
      this.ryCut(ctx, kind, x - w / 2, y + 12 - h);
      return;
    }
    ctx.save();
    if (kind === 'small' || kind === 'big') {
      const s = kind === 'small' ? 14 : 24;
      ctx.drawImage(this.sprite(GARBAGE), x - s / 2, y - s / 2 + (kind === 'small' ? 4 : 0), s, s);
    } else if (kind === 'rock') {
      const g = ctx.createLinearGradient(x - 11, y - 11, x + 11, y + 11);
      g.addColorStop(0, '#c9cbd6'); g.addColorStop(1, '#5d6275');
      ctx.fillStyle = g;
      roundRect(ctx, x - 11, y - 10, 22, 21, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.stroke();
    } else if (kind === 'star') {
      ctx.fillStyle = '#ffd84a';
      ctx.strokeStyle = '#b57a00';
      ctx.lineWidth = 1.5;
      star(ctx, x, y, 12, 5.5);
      ctx.fill(); ctx.stroke();
    } else if (kind === 'moon') {
      ctx.fillStyle = '#ffe680';
      ctx.beginPath();
      ctx.arc(x, y, 11, 0, Math.PI * 2);
      ctx.arc(x + 5, y - 3, 9, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
    } else {
      ctx.fillStyle = '#ffcf3a';
      ctx.strokeStyle = '#a86b00';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x - 12, y + 8); ctx.lineTo(x - 12, y - 6); ctx.lineTo(x - 6, y); ctx.lineTo(x, y - 10);
      ctx.lineTo(x + 6, y); ctx.lineTo(x + 12, y - 6); ctx.lineTo(x + 12, y + 8); ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  drawCentre(ctx, match) {
    const L = this.layout;
    if (match.practice) this.drawPractice(ctx, match);
    match.boards.forEach((b, i) => {
      if (match.practice && i) return;
      // NEXT and the one after.
      if (L.next[i]) this.drawNext(ctx, b, i, L.next[i]);
      if (this.framed) {
        // On the original frame: the characters in the lower window, names under it.
        ctx.save();
        ctx.beginPath();
        ctx.rect(...STAGE_WINDOW);
        ctx.clip();
        const at = { x: i === 0 ? 280 : 360, y: 402 };
        this.drawFigure(ctx, b, i, at, match);
        ctx.restore();
        this.drawName(ctx, i, i === 0 ? 272 : 368, 418, match);
        this.drawBubble(ctx, i, at.x, at.y - 96, match);
      } else {
        if (L.face[i]) this.drawFace(ctx, b, i, L.face[i], match);
        const f = L.figure[i];
        if (f) {
          const cut = this.fx[i].cutin;
          if (cut && this.tall && match.time - cut.t < CUTIN_TIME) {
            this.react(b, i, match);
            this.drawCutin(ctx, i, f, cut, match);
          } else {
            this.drawFigure(ctx, b, i, f, match);
            // Above the tallest pose and the highest hop.
            if (!this.drawToast(ctx, i, f, match)) this.drawBubble(ctx, i, f.x, f.y - (f.h ?? 93) * 1.3 - 4, match);
          }
          if (f.name) this.drawName(ctx, i, f.x, f.y + 10, match, f.small);
        }
      }
    });
  }

  // Watches a board for things worth a reaction: a chain step, a load of nuisance on its way,
  // an all clear, losing, winning. Returns the character's mood memo.
  react(b, i, match) {
    const m = (this.memo[i].fig ??= { chain: 0, warn: 0 });
    const t = match.time;
    const arle = match.players[i].char === 0;
    const say = (text) => { m.bubble = { text, t0: t }; };
    const chainNow = b.chainShow > 0 ? b.lastChain : 0;
    if (chainNow && chainNow !== m.chain) {
      const line = arle ? LINES.arleChain[Math.min(chainNow, 7) - 1] : LINES.chain[Math.min(chainNow, 7) - 1];
      if (chainNow >= CUTIN_CHAIN && this.tall && this.layout.figure[i] && !this.layout.figure[i].small) { this.fx[i].cutin = { text: line, n: chainNow, t }; m.bubble = null; } else say(line);
    }
    m.chain = chainNow;
    const warn = b.warning ?? b.pending ?? 0;
    if (warn - m.warn >= 6) { m.hitAt = t; say(pickLine(LINES.hurt)); }
    m.warn = warn;
    if (b.allClearShow > 0 && !m.allClear) say(LINES.allClear[0]);
    m.allClear = b.allClearShow > 0;
    if (b.dead && !m.dead) say(pickLine(arle ? LINES.arleLose : LINES.lose));
    m.dead = b.dead;
    const won = match.result?.winner === i;
    if (won && !m.won) say(pickLine(LINES.win));
    m.won = won;
    return m;
  }

  drawBubble(ctx, i, x, y, match) {
    const m = this.memo[i].fig;
    const bub = m?.bubble;
    if (!bub) return;
    const age = match.time - bub.t0, life = bub.dur ?? BUBBLE_TIME;
    if (age > life || age < 0) { m.bubble = null; return; }
    const pop = age < 0.12 ? 0.6 + (age / 0.12) * 0.4 : 1;
    const alpha = age > life - 0.3 ? (life - age) / 0.3 : 1;
    ctx.save();
    ctx.font = `800 12px ${FONT}`;
    const tw = ctx.measureText(bub.text).width, bw = tw + 16, bh = 22;
    const sw = this.layout.screen.w;
    const bx = Math.min(sw - bw / 2 - 4, Math.max(bw / 2 + 4, x));
    ctx.globalAlpha = alpha;
    ctx.translate(bx, y);
    ctx.scale(pop, pop);
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = 'rgba(20,10,40,0.85)';
    ctx.lineWidth = 2;
    roundRect(ctx, -bw / 2, -bh, bw, bh, 10);
    ctx.fill();
    ctx.stroke();
    // Tail towards the speaker's head.
    const tx = x - bx;
    ctx.beginPath();
    ctx.moveTo(tx - 5, -1); ctx.lineTo(tx, 7); ctx.lineTo(tx + 5, -1);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(tx - 5, 0); ctx.lineTo(tx, 7); ctx.lineTo(tx + 5, 0);
    ctx.stroke();
    ctx.fillStyle = '#1b1530';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bub.text, 0, -bh / 2 + 1);
    ctx.restore();
  }

  // The name, after the title worn (in gold) when there is one; the rounds won under it.
  // small: the narrow spot under the other field (item battle): the name alone, squeezed.
  drawName(ctx, i, x, y, match, small = false) {
    const p = match.players[i];
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    const tag = p.title && !this.framed && !small ? `[${p.title}] ` : '';
    ctx.font = `800 10px ${FONT}`;
    const tw = tag ? ctx.measureText(tag).width : 0;
    ctx.font = `800 11px ${FONT}`;
    const nw = ctx.measureText(p.name).width;
    const k = Math.min(1, (tag ? 150 : small ? 52 : 78) / (tw + nw)); // squeeze to fit the half
    let left = x - ((tw + nw) * k) / 2;
    ctx.textAlign = 'left';
    if (tag) {
      ctx.font = `800 10px ${FONT}`;
      ctx.strokeText(tag, left, y, tw * k);
      ctx.fillStyle = '#ffd84a';
      ctx.fillText(tag, left, y, tw * k);
      left += tw * k;
      ctx.font = `800 11px ${FONT}`;
    }
    ctx.strokeText(p.name, left, y, nw * k);
    ctx.fillStyle = '#fff';
    ctx.fillText(p.name, left, y, nw * k);
    if (!match.practice) this.drawWins(ctx, p, x, y + 16, match);
  }

  // A big chain's cut-in over the character's half of the strip: a slanted band in the
  // player's colour with speed lines, the portrait sliding in from the outside, the spell or
  // line and the chain count beside it. Slides in, holds, slides out.
  drawCutin(ctx, i, f, cut, match) {
    const age = match.time - cut.t;
    const inT = Math.min(1, age / 0.16), outT = Math.max(0, (age - (CUTIN_TIME - 0.22)) / 0.22);
    const left = f.x < this.layout.screen.w / 2; // which side of the strip
    const dir = left ? -1 : 1; // the outside
    const half = 160, x0 = f.x - half / 2, top = f.y - Math.max(f.h, 52) - 4, h = Math.max(f.h, 52) + 2;
    const slide = (1 - ease(inT)) * half * dir + ease(outT) * half * -dir;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - 10, top - 4, half + 20, h + 8);
    ctx.clip();
    ctx.translate(slide, 0);
    ctx.globalAlpha = 1 - outT * 0.6;
    // Band.
    const skew = 14;
    ctx.beginPath();
    ctx.moveTo(x0 + skew, top); ctx.lineTo(x0 + half + 8, top); ctx.lineTo(x0 + half - skew, top + h); ctx.lineTo(x0 - 8, top + h);
    ctx.closePath();
    const g = ctx.createLinearGradient(x0, top, x0 + half, top + h);
    const col = PLAYER_COLOURS[i];
    g.addColorStop(0, 'rgba(10,8,30,0.92)'); g.addColorStop(0.5, col); g.addColorStop(1, 'rgba(10,8,30,0.92)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Speed lines running towards the inside.
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    for (let k = 0; k < 9; k++) {
      const ly = top + 5 + ((k * 37) % (h - 10));
      const run = ((match.time * 420 + k * 53) % (half + 60)) - 30;
      const lx = left ? x0 + run : x0 + half - run;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx - dir * 22, ly); ctx.stroke();
    }
    ctx.restore();
    // Portrait on the outside.
    const face = this.faces?.[i];
    const fh = h - 8, fw = fh * (80 / 56);
    const fx = left ? x0 + 6 : x0 + half - 6 - fw;
    if (face) {
      ctx.save();
      roundRect(ctx, fx, top + 4, fw, fh, 8);
      ctx.clip();
      ctx.fillStyle = '#111';
      ctx.fillRect(fx, top + 4, fw, fh);
      if (!left) { ctx.translate(fx * 2 + fw, 0); ctx.scale(-1, 1); }
      ctx.drawImage(face.img, face.x, face.y, face.w, Math.min(face.h, face.w * 0.7), fx, top + 4, fw, fh);
      ctx.restore();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      roundRect(ctx, fx, top + 4, fw, fh, 8);
      ctx.stroke();
    }
    // The line and the count on the inside.
    const tx = left ? fx + fw + 6 : x0 + 4, tw = half - fw - 16;
    const pop = 0.7 + 0.3 * ease(Math.min(1, age / 0.25));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.font = `900 ${Math.round(16 * pop)}px ${FONT}`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(cut.text, tx + tw / 2, top + h * 0.42, tw);
    ctx.fillStyle = '#fff';
    ctx.fillText(cut.text, tx + tw / 2, top + h * 0.42, tw);
    ctx.font = `900 12px ${FONT}`;
    ctx.lineWidth = 3;
    ctx.strokeText(`${cut.n}연쇄!`, tx + tw / 2, top + h * 0.78, tw);
    ctx.fillStyle = cut.n >= 6 ? '#ff7a7a' : '#ffd84a';
    ctx.fillText(`${cut.n}연쇄!`, tx + tw / 2, top + h * 0.78, tw);
    ctx.restore();
  }

  // ---- item battle --------------------------------------------------------------------------

  // Fog over a NEXT window, the effects running on each field (top left), and the note that
  // pops over a field when an item is used on it.
  drawItems(ctx, match) {
    const L = this.layout, it = match.items;
    match.boards.forEach((b, i) => {
      const at = L.fields[i];
      if (!at) return;
      const fieldW = FIELD_W * at.s, fieldH = FIELD_H * at.s;
      const nx = L.next[i];
      if (nx && it.active(i, 'fog')) {
        const h = this.classic && !this.framed ? 144 : 128;
        ctx.save();
        ctx.fillStyle = 'rgba(200, 205, 230, 0.96)';
        roundRect(ctx, nx.x, nx.y, this.classic ? 88 : 80, h, 10);
        ctx.fill();
        ctx.strokeStyle = 'rgba(150, 155, 190, 0.9)';
        ctx.lineWidth = 6;
        ctx.clip();
        for (let k = -h; k < 100; k += 14) { ctx.beginPath(); ctx.moveTo(nx.x + k, nx.y); ctx.lineTo(nx.x + k + h, nx.y + h); ctx.stroke(); }
        ctx.restore();
        this.label(ctx, '🌫', nx.x + 40, nx.y + h / 2 - 10, 26, { colours: ['#fff', '#fff', '#fff'] });
        ctx.font = `900 11px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#2a2f4a';
        ctx.fillText('가려짐', nx.x + 40, nx.y + h / 2 + 20);
      }
      const badges = it.badges(i);
      ctx.font = `900 ${Math.round(11 * Math.max(0.8, at.s))}px ${FONT}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      badges.forEach((text, k) => {
        const w = ctx.measureText(text).width + 12, h = 16 * Math.max(0.8, at.s), x = at.x + 4, y = at.y + 4 + k * (h + 3);
        ctx.fillStyle = 'rgba(6, 8, 20, 0.78)';
        roundRect(ctx, x, y, w, h, h / 2);
        ctx.fill();
        ctx.fillStyle = '#ffd84a';
        ctx.fillText(text, x + 6, y + h / 2 + 0.5);
      });
      // The note naming an attack that just hit this field: small, at its top, gone in a second.
      for (const n of it.liveNotes()) {
        if (n.i !== i) continue;
        const age = match.time - n.t;
        const alpha = age < 0.12 ? age / 0.12 : age > 0.9 ? Math.max(0, (1.2 - age) / 0.3) : 1;
        const size = Math.round(Math.max(11, 14 * at.s));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = `900 ${size}px ${FONT}`;
        const w = Math.min(ctx.measureText(n.text).width + 18, fieldW), h = size + 10;
        const x = at.x + fieldW / 2, y = at.y + (badges.length ? 26 : 6) * Math.max(0.8, at.s) + h / 2;
        ctx.fillStyle = 'rgba(200, 20, 60, 0.9)';
        roundRect(ctx, x - w / 2, y - h / 2, w, h, h / 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(n.text, x, y + 1, w - 10);
        ctx.restore();
      }
    });
    this.drawShots(ctx, match);
  }

  // Attacks flying from one field to the other: the item's icon on an arc with a glowing tail,
  // and a burst where it lands.
  drawShots(ctx, match) {
    const L = this.layout, it = match.items;
    const centre = (i) => { const f = L.fields[i]; return f && [f.x + (FIELD_W * f.s) / 2, f.y + (FIELD_H * f.s) * 0.4]; };
    for (const shot of it.liveShots()) {
      const a = centre(shot.from), b = centre(shot.to);
      if (!a || !b) continue;
      const age = match.time - shot.t, k = Math.min(1, age / SHOT_TIME);
      // Arc over the top: the control point above the middle.
      const cx = (a[0] + b[0]) / 2, cy = Math.min(a[1], b[1]) - 110;
      const at = (t) => [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cx + t ** 2 * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cy + t ** 2 * b[1]];
      ctx.save();
      if (k < 1) {
        for (let j = 6; j >= 1; j--) {
          const [tx, ty] = at(Math.max(0, k - j * 0.035));
          ctx.globalAlpha = 0.5 * (1 - j / 7);
          ctx.fillStyle = '#ffd84a';
          ctx.beginPath();
          ctx.arc(tx, ty, 9 - j, 0, Math.PI * 2);
          ctx.fill();
        }
        const [x, y] = at(k);
        ctx.globalAlpha = 1;
        // A glowing ball carrying the item's icon.
        const g = ctx.createRadialGradient(x - 5, y - 6, 2, x, y, 22);
        g.addColorStop(0, '#fffbe0'); g.addColorStop(0.55, '#ffcf3a'); g.addColorStop(1, 'rgba(255, 140, 30, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
        ctx.shadowBlur = 4;
        ctx.font = `900 24px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shot.icon, x, y);
      } else {
        // The burst: a ring and sparks, over a third of a second.
        const t = Math.min(1, (age - SHOT_TIME) / 0.35);
        ctx.globalAlpha = 1 - t;
        ctx.strokeStyle = '#ffd84a';
        ctx.lineWidth = 4 * (1 - t) + 1;
        ctx.beginPath();
        ctx.arc(b[0], b[1], 10 + t * 46, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#fff3b0';
        for (let j = 0; j < 8; j++) {
          const ang = (j / 8) * Math.PI * 2, r = 12 + t * 52;
          ctx.beginPath();
          ctx.arc(b[0] + Math.cos(ang) * r, b[1] + Math.sin(ang) * r, 3 * (1 - t) + 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  // ---- practice ---------------------------------------------------------------------------

  // Where the second field would be: what the pair in hand would set off where it is now (the
  // landing spot is the faint dots in the field), the best chain so far, and how to take back.
  drawPractice(ctx, match) {
    const b = match.boards[0], at = this.layout.fields[1], mine = this.layout.fields[0];
    // Down to the bottom of my field (upright the small field ends higher).
    const s = at.s, x = at.x - 6 * s, y = at.y - 6 * s, w = (FIELD_W + 12) * s;
    const h = Math.max((FIELD_H + 12) * s, mine.y + (FIELD_H + 6) * mine.s - y);
    const k = Math.max(0.75, Math.min(1.6, w / 100)); // text size for the panel's width
    ctx.save();
    ctx.fillStyle = 'rgba(8,10,26,0.78)';
    roundRect(ctx, x, y, w, h, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cx = x + w / 2;
    const text = (t, ty, size, colour, weight = 800) => {
      ctx.font = `${weight} ${Math.round(size * k)}px ${FONT}`;
      ctx.fillStyle = colour;
      ctx.fillText(t, cx, ty, w - 8);
    };
    let ty = y + 16 * k;
    text('연습 모드', ty, 12, '#ffd84a', 900);
    ty += 24 * k;
    if (b.dead) {
      text('막혔어요!', ty, 13, '#ff7a7a', 900);
      text('↶ 로 되돌리거나', ty + 20 * k, 10, '#dfe4ff');
      text('메뉴 → 처음부터', ty + 35 * k, 10, '#dfe4ff');
    } else {
      text('여기 놓으면', ty, 10, 'rgba(255,255,255,0.7)');
      const n = this.previewChain(b);
      text(n == null ? '-' : n ? `${n}연쇄!` : '연쇄 없음', ty + 20 * k, n ? 17 : 12, n >= 4 ? '#ff9a5a' : n ? '#ffd84a' : 'rgba(255,255,255,0.55)', 900);
    }
    ty += 64 * k;
    text('최대 연쇄', ty, 10, 'rgba(255,255,255,0.7)');
    text(`${b.maxChain ?? 0}`, ty + 19 * k, 16, '#fff', 900);
    ty += 46 * k;
    text('놓은 뿌요', ty, 10, 'rgba(255,255,255,0.7)');
    text(`${Math.max(0, (b.history?.length ?? 1) - (b.phase === 'move' ? 1 : 0))}개`, ty + 19 * k, 14, '#fff', 900);
    // How to play it, at the bottom.
    const tips = ['저절로 안 떨어져요', '︾ 로 내려놓기', '↶ 되돌리기'];
    tips.forEach((t, j) => text(t, y + h - (tips.length - j) * 14 * k - 4, 9, 'rgba(255,255,255,0.55)', 700));
    ctx.restore();
  }

  // The chain the pair in hand would set off dropped where it is now; null without a pair.
  previewChain(b) {
    const p = b.piece;
    if (b.phase !== 'move' || !p) return null;
    const key = `${b.next}:${p.x}:${p.r}`;
    if (this.preview?.key !== key) this.preview = { key, n: place(b.grid, p.x, p.r, p.a, p.b)?.chain ?? 0 };
    return this.preview.n;
  }

  // Status bar in practice: my score on the left, the title in the middle, best chain on the right.
  drawPracticeHud(ctx, match) {
    const b = match.boards[0];
    ctx.fillStyle = 'rgba(6,8,20,0.82)';
    roundRect(ctx, BAR.x, BAR.y, BAR.w, BAR.h, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const mid = BAR.x + BAR.w / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 18px ${FONT}`;
    ctx.fillStyle = '#ffd84a';
    ctx.fillText('연습 모드', mid, BAR.y + 20);
    ctx.font = `700 10px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText('시간 · 상대 없음', mid, BAR.y + 41);
    const gap = 66;
    for (const [label, value, x, align] of [['점수', String(b.score), mid - gap, 'right'], ['최대 연쇄', String(b.maxChain ?? 0), mid + gap, 'left']]) {
      ctx.textAlign = align;
      ctx.font = `800 11px ${FONT}`;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText(label, x, BAR.y + 16);
      this.hudText(ctx, value, x, BAR.y + 39, 20, align, '#fff', 0.8);
    }
  }

  // "업적 달성" ribbon over a character while it lasts; false when there is none.
  drawToast(ctx, i, f, match) {
    const ts = this.fx[i].toast;
    if (!ts) return false;
    const age = match.time - ts.t;
    if (age < 0) return false;
    if (age > TOAST_TIME) { this.fx[i].toast = null; return false; }
    const pop = age < 0.15 ? 0.6 + (age / 0.15) * 0.4 : 1;
    const alpha = age > TOAST_TIME - 0.4 ? (TOAST_TIME - age) / 0.4 : 1;
    const head = '🏆 업적 달성!', text = `[${ts.text}]`;
    ctx.save();
    ctx.font = `800 11px ${FONT}`;
    const w = Math.min(156, Math.max(ctx.measureText(head).width, ctx.measureText(text).width + 4) + 18), h = 34;
    const sw = this.layout.screen.w;
    const cx = Math.min(sw - w / 2 - 4, Math.max(w / 2 + 4, f.x)), cy = f.y - (f.h ?? 93) * 1.3 - 4 - h / 2;
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(pop, pop);
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, '#fff3b0'); g.addColorStop(1, '#ffb52e');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#7a4a00';
    ctx.lineWidth = 1.5;
    roundRect(ctx, -w / 2, -h / 2, w, h, 10);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#5a3200';
    ctx.font = `800 10px ${FONT}`;
    ctx.fillText(head, 0, -7, w - 10);
    ctx.font = `900 12px ${FONT}`;
    ctx.fillText(text, 0, 8, w - 10);
    ctx.restore();
    return true;
  }

  drawWins(ctx, p, x, y, match) {
    for (let k = 0; k < match.toWin; k++) {
      const sx = x + (k - (match.toWin - 1) / 2) * 16;
      ctx.fillStyle = k < p.wins ? '#ffd84a' : 'rgba(255,255,255,0.25)';
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 1.5;
      star(ctx, sx, y, 6, 2.8);
      ctx.fill();
      ctx.stroke();
    }
  }

  drawNext(ctx, b, i, { x, y }) {
    if (this.classic) {
      // The original NEXT window (the frame already has it on the wide screen).
      // Upright its window top lines up with y.
      if (!this.framed) { y -= 14; this.frameCut(ctx, NEXT_WINDOW, x + 4, y + 14); }
    } else {
      ctx.fillStyle = 'rgba(8,10,26,0.72)';
      roundRect(ctx, x, y, 80, 128, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = `800 10px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillText('NEXT', x + 40, y + 11);
    }
    const [n1, n2] = b.nextPairs;
    const near = i === 0 ? x + 28 : x + 52, far = i === 0 ? x + 58 : x + 22;
    if (n1) { this.puyo(ctx, n1[1], near, y + 38, {}); this.puyo(ctx, n1[0], near, y + 70, {}); }
    if (n2) { this.puyo(ctx, n2[1], far, y + 74, { size: 22 }); this.puyo(ctx, n2[0], far, y + 96, { size: 22 }); }
  }

  // Portrait card, name and the rounds won.
  drawFace(ctx, b, i, { x: px, y: py }, match) {
    const p = match.players[i];
    ctx.save();
    roundRect(ctx, px, py, 80, 56, 10);
    ctx.clip();
    ctx.fillStyle = '#111';
    ctx.fillRect(px, py, 80, 56);
    const face = this.faces?.[i];
    if (face) {
      const sw = face.w, sh = face.w * 0.7;
      ctx.save();
      if (i === 1) { ctx.translate(px * 2 + 80, 0); ctx.scale(-1, 1); }
      ctx.drawImage(face.img, face.x, face.y, sw, Math.min(face.h, sh), px, py, 80, 56);
      ctx.restore();
    }
    if (b.dead) { ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(px, py, 80, 56); }
    ctx.restore();
    ctx.strokeStyle = PLAYER_COLOURS[i];
    ctx.lineWidth = 2;
    roundRect(ctx, px, py, 80, 56, 10);
    ctx.stroke();
    ctx.font = `700 11px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText(p.name, px + 40, py + 66, 78);
    this.drawWins(ctx, p, px + 40, py + 82, match);
  }

  // The character standing at the bottom, bouncing when its chain goes off.
  // size: drawn height (default: 80 wide). The one on the right faces left.
  // Never quite still: breathes while idle, jumps on its chains and when it wins, flinches when
  // nuisance is coming, slumps when it loses.
  drawFigure(ctx, b, i, { x: cx, y: by, h: size }, match) {
    const fig = this.figures?.[i];
    if (!fig) return;
    const m = this.react(b, i, match);
    const t = match.time;
    // `size` is the standing pose's height; every pose keeps the same pixel scale, but no pose
    // may be wider than 1.6 times that or taller than 1.2 times (wings, big monsters).
    const P = fig.poses, stand = P[0];
    const base = size ?? 80 * (stand.h / stand.w);
    const px = Math.min(base / stand.h, (base * 1.6) / Math.max(...P.map((q) => q.w)), (base * 1.2) / Math.max(...P.map((q) => q.h)));
    const k = base / 93; // motion scales with the drawn size
    const won = match.result?.winner === i;
    const hurt = m.hitAt != null && t - m.hitAt < 0.5;
    let pose = 0, dx = 0, dy = 0, sx = 1, sy = 1;
    if (b.dead) {
      pose = 2;
      sy = 0.92;
    } else if (won) {
      pose = 1;
      dy = -Math.abs(Math.sin(t * 6)) * 10 * k;
    } else if (b.chainShow > 40) {
      pose = 1;
      dy = -Math.sin(((80 - b.chainShow) / 40) * Math.PI) * 12 * k;
    } else if (hurt) {
      pose = 2;
      dx = Math.sin(t * 60) * 3 * k;
    } else {
      // Breathing, a little out of step between the two.
      const s = Math.sin(t * 2.6 + i * 1.7);
      sy = 1 + s * 0.025;
      sx = 1 - s * 0.015;
      dy = -Math.max(0, Math.sin(t * 1.3 + i)) * 1.5 * k;
      // Worried when a lot of nuisance is waiting.
      if ((b.warning ?? 0) >= 12) dx = Math.sin(t * 25) * 1.2 * k;
    }
    ctx.save();
    ctx.translate(cx + dx, by + dy);
    if (cx > this.layout.screen.w / 2) ctx.scale(-1, 1);
    ctx.scale(sx, sy);
    const q = P[pose] ?? stand, w = q.w * px, h = q.h * px;
    ctx.drawImage(fig.img, q.x, q.y, q.w, q.h, -w / 2, -h, w, h);
    ctx.restore();
  }

  // ---- status bar ------------------------------------------------------------------------

  // Play time; upright also both players' score, chain and best chain, and the rounds won.
  // Practice: no time, just my score and best chain.
  drawHud(ctx, match) {
    const L = this.layout;
    const time = clock(match.playTime ?? 0);
    if (match.practice) { if (L.hud) this.drawPracticeHud(ctx, match); return; }
    if (!L.hud) {
      // Wide: the time over the top border, in the middle.
      ctx.fillStyle = 'rgba(6,8,20,0.75)';
      roundRect(ctx, 276, 4, 88, 24, 12);
      ctx.fill();
      this.hudText(ctx, time, 320, 16, 16, 'center', '#fff');
      return;
    }
    // Upright: time and the rounds won in the middle, each name over its score either side.
    ctx.fillStyle = 'rgba(6,8,20,0.82)';
    roundRect(ctx, BAR.x, BAR.y, BAR.w, BAR.h, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    const mid = BAR.x + BAR.w / 2;
    this.hudText(ctx, time, mid, BAR.y + 22, 24, 'center', '#fff', 0.85);
    const me = this.me, other = 1 - me;
    for (const [i, dir] of [[me, -1], [other, 1]]) {
      const p = match.players[i];
      for (let k = 0; k < match.toWin; k++) {
        ctx.fillStyle = k < p.wins ? '#ffd84a' : 'rgba(255,255,255,0.22)';
        star(ctx, mid + dir * (8 + k * 13), BAR.y + 45, 5, 2.3);
        ctx.fill();
      }
    }
    // Clear of the menu button at the bar's left end and the emote button at its right end.
    const gap = this.classic ? 64 : 54; // half the time's width and a little
    this.hudSide(ctx, match, me, mid - gap, 'right');
    this.hudSide(ctx, match, other, mid + gap, 'left');
  }

  // One player's side of the status bar, against the time: the name over the score. While a
  // chain is popping, 'N연쇄!' takes the name's place.
  hudSide(ctx, match, i, x, align) {
    const b = match.boards[i], p = match.players[i];
    const now = b.chainShow > 0 ? b.lastChain : 0;
    const y = BAR.y;
    ctx.font = `800 12px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align;
    ctx.fillStyle = now ? '#ffd84a' : PLAYER_COLOURS[i];
    ctx.fillText(now ? `${now}연쇄!` : p.name.length > 4 ? `${p.name.slice(0, 4)}…` : p.name, x, y + 16);
    this.hudText(ctx, String(b.score), x, y + 39, 20, align, '#fff', 0.8);
  }

  // Numbers and times in the status bar: the original white font, or plain text when modern.
  hudText(ctx, text, x, y, size, align, colour, wide = 1) {
    if (this.classic && this.ry) {
      this.glyphs(ctx, text, x, y - size / 2, 'white', align, size / 16, wide);
      return;
    }
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = colour;
    ctx.fillText(text, x, y + 1);
  }

  // READY / GO.
  drawBanner(ctx, match) {
    if (!match.message) return;
    const { text, sub, t = 1 } = match.message;
    const k = ease(Math.min(1, t * 3));
    const { w, h } = this.layout.screen;
    this.label(ctx, text, w / 2, h * 0.46, 46 * (0.6 + 0.4 * k), { alpha: k });
    if (sub) this.label(ctx, sub, w / 2, h * 0.46 + 38, 16, { alpha: k, colours: ['#ffffff', '#dfe8ff', '#9fb4ff'] });
  }

  // The round result over a field.
  drawResult(ctx, i, match) {
    if (!match.result) return;
    const { x, y } = FIELDS[i];
    const won = match.result.winner === i;
    const draw = match.result.winner === -1;
    this.label(ctx, draw ? 'DRAW' : won ? 'WIN!' : 'LOSE', x + FIELD_W / 2, y + FIELD_H * 0.38, 38,
      { colours: won ? ['#fffbe0', '#ffd34d', '#ff8a00'] : ['#ffffff', '#c7d0ea', '#6f7a9e'] });
  }

  // Big outlined text with a gradient, centred.
  label(ctx, text, x, y, size, { alpha = 1, colours = ['#fff6d8', '#ffcf3a', '#ff6a00'] } = {}) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.22;
    ctx.strokeStyle = 'rgba(20,10,40,0.9)';
    ctx.strokeText(text, x, y);
    const g = ctx.createLinearGradient(0, y - size / 2, 0, y + size / 2);
    g.addColorStop(0, colours[0]);
    g.addColorStop(0.5, colours[1]);
    g.addColorStop(1, colours[2]);
    ctx.fillStyle = g;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  // ---- particles --------------------------------------------------------------------------

  burst(x, y, c, field) {
    const colour = (COLOURS[c] || COLOURS[GARBAGE])[1];
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2 + Math.random() * 0.6;
      const v = 1.5 + Math.random() * 2.5;
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, r: 2.5 + Math.random() * 3, life: 1, colour, field });
    }
  }

  step() {
    for (const p of this.particles) {
      p.x += p.vx; p.y += p.vy;
      p.vy += 0.22;
      p.vx *= 0.97;
      p.life -= 0.03;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const r of this.rings) r.t++;
    this.rings = this.rings.filter((r) => r.t < 18);
  }

  drawParticles(ctx, field) {
    // The original pop: a ring of little puyos (sheet row 1, cells 1 and 2) spreading out.
    for (const r of this.rings) {
      if (r.field !== field) continue;
      const sheet = this.sheets?.[r.c === GARBAGE ? 'garbage' : r.c];
      if (!sheet || r.c === GARBAGE) continue;
      const k = 32 * sheet.scale, size = 32 * (1 + r.t / 18);
      ctx.globalAlpha = 1 - (r.t / 18) ** 2;
      ctx.drawImage(sheet.img, (r.t < 9 ? 1 : 2) * k, k, k, k, r.x - size / 2, r.y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;
    for (const p of this.particles) {
      if (p.field !== field) continue;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.colour;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.5 + p.life * 0.5), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = Math.max(0, p.life) * 0.8;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(p.x - p.r * 0.3, p.y - p.r * 0.3, p.r * 0.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Forget per-board animation state between rounds.
  reset() {
    this.memo = [{}, {}];
    this.fx = [{}, {}];
    this.particles = [];
    this.rings = [];
  }

  // Screen point (CSS pixels) to screen units, for taps on the canvas.
  toScreen(clientX, clientY) {
    return { x: (clientX - this.ox) / this.scale, y: (clientY - this.oy) / this.scale };
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function star(ctx, x, y, outer, inner) {
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 ? inner : outer;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}
