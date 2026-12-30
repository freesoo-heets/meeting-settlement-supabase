"use client";

import { audio } from "./gameSound";

const VOLUME = 0.8;
const EPS = 0.00001;
const TAU = Math.PI * 2;

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const note = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Master = {
  ac: AudioContext;
  input: GainNode;
  noise: AudioBuffer;
  chips: AudioBuffer[];
};

type Ctx = {
  ac: AudioContext;
  out: AudioNode;
  master: Master;
  t: number;
};

let master: Master | null = null;

// 모든 효과음이 공유하는 마스터와 합성 버퍼.
function getMaster(ac: AudioContext): Master {
  if (master && master.ac === ac) return master;

  const input = ac.createGain();
  const compressor = ac.createDynamicsCompressor();
  const output = ac.createGain();

  input.gain.value = VOLUME;

  compressor.threshold.value = -14;
  compressor.knee.value = 8;
  compressor.ratio.value = 8;
  compressor.attack.value = 0.002;
  compressor.release.value = 0.12;

  output.gain.value = 0.82;

  input.connect(compressor).connect(output).connect(ac.destination);

  const noise = ac.createBuffer(1, Math.ceil(ac.sampleRate * 2), ac.sampleRate);
  const data = noise.getChannelData(0);

  for (let i = 0; i < data.length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }

  master = { ac, input, noise, chips: [] };
  return master;
}

function start(): Ctx | null {
  const ac = audio();
  if (!ac || ac.state === "closed") return null;

  const bus = getMaster(ac);

  return {
    ac,
    out: bus.input,
    master: bus,
    t: ac.currentTime + 0.012,
  };
}

// 스테레오를 지원하지 않는 브라우저에서는 중앙으로 재생.
function pan(c: Ctx, position: number): Ctx {
  if (typeof c.ac.createStereoPanner !== "function") return c;

  const panner = c.ac.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, position));
  panner.connect(c.out);

  return { ...c, out: panner };
}

function envelope(
  c: Ctx,
  t: number,
  dur: number,
  volume: number,
  attack: number,
  hold = 0,
): GainNode {
  const gain = c.ac.createGain();
  const peak = Math.max(EPS, volume);
  const rise = Math.min(attack, dur * 0.8);
  const release = Math.min(rise + hold, dur * 0.9);

  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + rise);

  if (release > rise) {
    gain.gain.setValueAtTime(peak, t + release);
  }

  gain.gain.exponentialRampToValueAtTime(EPS, t + dur);
  gain.gain.linearRampToValueAtTime(0, t + dur + 0.002);
  gain.connect(c.out);

  return gain;
}

type NoiseOptions = {
  f: number;
  f2?: number;
  q?: number;
  g: number;
  attack?: number;
  hold?: number;
  type?: BiquadFilterType;
  hp?: number;
  lp?: number;
};

function noise(c: Ctx, t: number, dur: number, o: NoiseOptions) {
  const { ac } = c;
  const src = ac.createBufferSource();
  const filter = ac.createBiquadFilter();
  const gain = envelope(c, t, dur, o.g, o.attack ?? 0.001, o.hold ?? 0);

  src.buffer = c.master.noise;

  filter.type = o.type ?? "bandpass";
  filter.Q.value = o.q ?? 0.9;
  filter.frequency.setValueAtTime(o.f, t);

  if (o.f2 !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(o.f2, t + dur);
  }

  src.connect(filter);

  let last: AudioNode = filter;

  if (o.hp !== undefined) {
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = o.hp;
    hp.Q.value = 0.5;
    last.connect(hp);
    last = hp;
  }

  if (o.lp !== undefined) {
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = o.lp;
    lp.Q.value = 0.5;
    last.connect(lp);
    last = lp;
  }

  last.connect(gain);

  const offset = rand(0, Math.max(0, c.master.noise.duration - dur - 0.01));

  src.start(t, offset);
  src.stop(t + dur + 0.003);
}

type ToneOptions = {
  f: number;
  f2?: number;
  g: number;
  attack?: number;
  hold?: number;
  glide?: number;
  type?: OscillatorType;
};

function tone(c: Ctx, t: number, dur: number, o: ToneOptions) {
  const osc = c.ac.createOscillator();
  const gain = envelope(c, t, dur, o.g, o.attack ?? 0.002, o.hold ?? 0);

  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, t);

  if (o.f2 !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      o.f2,
      t + Math.min(dur, o.glide ?? dur),
    );
  }

  osc.connect(gain);
  osc.start(t);
  osc.stop(t + dur + 0.003);
}

// 펠트와 테이블 내부의 짧고 둔탁한 공진.
function felt(c: Ctx, t: number, strength: number, pitch = 1) {
  const p = pitch * rand(0.95, 1.05);

  noise(c, t, 0.052, {
    type: "lowpass",
    f: 1150 * p,
    f2: 380 * p,
    q: 0.5,
    g: 0.55 * strength,
    attack: 0.0015,
  });

  noise(c, t + 0.001, 0.035, {
    f: 670 * p,
    q: 1.25,
    g: 0.22 * strength,
    attack: 0.001,
  });

  tone(c, t, 0.092, {
    f: 174 * p,
    f2: 91 * p,
    glide: 0.032,
    g: 0.135 * strength,
    attack: 0.002,
  });

  tone(c, t + 0.001, 0.058, {
    f: 312 * p,
    f2: 225 * p,
    glide: 0.025,
    g: 0.046 * strength,
    attack: 0.0017,
  });
}

// 코팅된 카드가 서로 비비거나 펠트를 스치는 마찰음.
function paper(
  c: Ctx,
  t: number,
  dur: number,
  from: number,
  to: number,
  strength: number,
) {
  const p = rand(0.92, 1.08);

  noise(c, t, dur, {
    f: from * p,
    f2: to * p,
    q: 0.68,
    g: 0.235 * strength,
    attack: dur * 0.22,
    hold: dur * 0.17,
    hp: 650,
    lp: 10500,
  });

  noise(c, t + dur * 0.05, dur * 0.88, {
    f: from * 0.42 * p,
    f2: to * 0.58 * p,
    q: 0.86,
    g: 0.155 * strength,
    attack: dur * 0.19,
    hold: dur * 0.13,
    hp: 260,
  });

  noise(c, t + dur * 0.16, dur * 0.57, {
    f: 7200 * p,
    f2: 4400 * p,
    q: 1.15,
    g: 0.072 * strength,
    attack: dur * 0.12,
    hold: dur * 0.08,
  });
}

// 카드 모서리가 휘었다가 풀릴 때의 가벼운 스냅.
function cardSnap(c: Ctx, t: number, strength: number, pitch = 1) {
  const p = pitch * rand(0.93, 1.07);

  noise(c, t, 0.012, {
    f: 4800 * p,
    f2: 2700 * p,
    q: 0.85,
    g: 0.34 * strength,
    attack: 0.00035,
  });

  noise(c, t + 0.001, 0.027, {
    f: 1680 * p,
    f2: 930 * p,
    q: 1.4,
    g: 0.23 * strength,
    attack: 0.0007,
  });

  tone(c, t, 0.028, {
    f: 1140 * p,
    f2: 560 * p,
    glide: 0.015,
    g: 0.058 * strength,
    attack: 0.0006,
  });

  tone(c, t + 0.0005, 0.019, {
    f: 2380 * p,
    f2: 1840 * p,
    g: 0.023 * strength,
    attack: 0.0004,
  });
}

// 세라믹·클레이 칩의 비정수 공진 모드를 짧은 PCM 버퍼에 직접 합성.
// 여러 칩이 동시에 부딪혀도 칩 하나당 소스 하나만 재생한다.
function makeChipBuffer(ac: AudioContext, variant: number): AudioBuffer {
  const rate = ac.sampleRate;
  const length = Math.ceil(rate * 0.095);
  const buffer = ac.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);

  const ceramic = variant % 3 === 0;
  const pitch = rand(0.91, 1.09);
  const hardness = ceramic ? rand(1.04, 1.17) : rand(0.85, 1.03);
  const damping = ceramic ? rand(1.03, 1.23) : rand(0.78, 1.02);

  // 频率、振幅、衰减时间。
  const modes: Array<[number, number, number]> = [
    [rand(720, 940), 0.105, 0.0075],
    [rand(1440, 1690), 0.19, 0.011],
    [rand(2420, 2810), 0.29, 0.0095],
    [rand(3370, 3840), 0.23 * hardness, 0.0078],
    [rand(4550, 5250), 0.15 * hardness, 0.006],
    [rand(6100, 6900), 0.085 * hardness, 0.0042],
    [rand(7800, 8900), 0.035 * hardness, 0.0028],
  ];

  for (const [frequency, amplitude, decay] of modes) {
    const f = frequency * pitch;

    if (f >= rate * 0.46) continue;

    const phase = rand(-0.35, 0.35);
    const omega = (TAU * f) / rate;
    const fall = Math.exp(-1 / (rate * decay * damping));
    let level = amplitude * rand(0.87, 1.13);

    for (let i = 0; i < length; i += 1) {
      data[i] += Math.sin(omega * i + phase) * level;
      level *= fall;
    }
  }

  let previous = 0;
  let low = 0;
  let peak = 0;

  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    const white = Math.random() * 2 - 1;

    low += (white - low) * 0.29;

    const high = white - previous;
    previous = white;

    const contact =
      high * 0.19 * hardness * Math.exp(-t / 0.00125) +
      low * 0.37 * Math.exp(-t / 0.0048);

    const attack = 1 - Math.exp(-t / 0.000085);
    const tail = Math.min(1, (length - i - 1) / (rate * 0.004));

    data[i] = (data[i] + contact) * attack * tail;
    peak = Math.max(peak, Math.abs(data[i]));
  }

  const scale = 0.88 / Math.max(0.01, peak);

  for (let i = 0; i < length; i += 1) {
    data[i] *= scale;
  }

  return buffer;
}

function getChipBuffer(bus: Master): AudioBuffer {
  const index = Math.floor(Math.random() * 8);

  if (!bus.chips[index]) {
    bus.chips[index] = makeChipBuffer(bus.ac, index);
  }

  return bus.chips[index];
}

function chip(
  c: Ctx,
  t: number,
  strength: number,
  pitch = 1,
  position = 0,
) {
  const { ac } = c;
  const src = ac.createBufferSource();
  const gain = ac.createGain();
  const buffer = getChipBuffer(c.master);
  const rate = pitch * rand(0.94, 1.065);

  src.buffer = buffer;
  src.playbackRate.value = rate;
  gain.gain.value = strength * rand(0.84, 1.12);

  const target = Math.abs(position) > 0.005 ? pan(c, position) : c;

  src.connect(gain).connect(target.out);
  src.start(t);
  src.stop(t + buffer.duration / rate + 0.002);
}

// 칩이 첫 충돌 후 살짝 튀면서 발생하는 작은 재충돌.
function chipBounce(
  c: Ctx,
  t: number,
  strength: number,
  pitch: number,
  position: number,
) {
  chip(c, t, strength, pitch, position);

  chip(
    c,
    t + rand(0.009, 0.018),
    strength * rand(0.21, 0.37),
    pitch * rand(1.01, 1.09),
    position + rand(-0.035, 0.035),
  );
}

// 칩 더미가 펠트 위에서 밀리는 거친 마찰음.
function chipSweep(
  c: Ctx,
  t: number,
  dur: number,
  strength: number,
  reverse = false,
) {
  noise(c, t, dur, {
    f: reverse ? 820 : 2150,
    f2: reverse ? 2400 : 730,
    q: 0.72,
    g: 0.155 * strength,
    attack: dur * 0.2,
    hold: dur * 0.22,
    hp: 180,
    lp: 5200,
  });

  noise(c, t + 0.006, dur * 0.91, {
    type: "lowpass",
    f: reverse ? 510 : 980,
    f2: reverse ? 1250 : 410,
    q: 0.6,
    g: 0.21 * strength,
    attack: dur * 0.16,
    hold: dur * 0.21,
    hp: 90,
  });

  noise(c, t + dur * 0.11, dur * 0.72, {
    f: 3800,
    f2: 1750,
    q: 1.1,
    g: 0.052 * strength,
    attack: dur * 0.13,
    hold: dur * 0.15,
  });
}

type CascadeOptions = {
  count: number;
  dur: number;
  strength: number;
  spread: number;
  direction: number;
  pitch: number;
  bounceChance: number;
};

// 충돌 간격이 초반에 줄어들고 끝에서 다시 길어진다.
function cascade(c: Ctx, t: number, o: CascadeOptions) {
  const gaps: number[] = [];
  let total = 0;

  for (let i = 0; i < o.count - 1; i += 1) {
    const u = i / Math.max(1, o.count - 2);
    const distance = u < 0.43 ? (0.43 - u) / 0.43 : (u - 0.43) / 0.57;
    const gap = (0.35 + 1.32 * distance ** 1.9) * rand(0.56, 1.42);

    gaps.push(gap);
    total += gap;
  }

  let elapsed = 0;

  for (let i = 0; i < o.count; i += 1) {
    const u = i / Math.max(1, o.count - 1);
    const time = t + (elapsed / Math.max(total, EPS)) * o.dur;
    const swell = 0.72 + 0.28 * Math.sin(Math.PI * Math.min(1, u * 1.35));
    const fade = 1 - 0.67 * u ** 1.75;
    const strength = o.strength * swell * fade * rand(0.78, 1.15);
    const position =
      o.direction * o.spread * (u * 2 - 1) +
      rand(-o.spread * 0.42, o.spread * 0.42);
    const pitch = o.pitch * rand(0.95, 1.05);

    if (Math.random() < o.bounceChance) {
      chipBounce(c, time, strength, pitch, position);
    } else {
      chip(c, time, strength, pitch, position);
    }

    if (i < gaps.length) elapsed += gaps[i];
  }
}

// 카드 한 장을 빠르게 밀어 나눠 주는 소리.
export function sndDeal() {
  const c = start();
  if (!c) return;

  const side = rand(-0.13, 0.13);
  const card = pan(c, side);
  const dur = rand(0.082, 0.108);

  cardSnap(card, c.t, 0.48, 1.14);

  paper(
    card,
    c.t + rand(0.002, 0.005),
    dur,
    rand(5100, 6800),
    rand(1150, 1850),
    rand(0.86, 1.02),
  );

  const landing = c.t + dur * rand(0.72, 0.85);

  cardSnap(card, landing, 0.31, 0.88);
  felt(card, landing + 0.002, 0.26, 1.13);
}

// 카드를 들어 올린 뒤 모서리가 튕기며 뒤집히는 소리.
export function sndFlip() {
  const c = start();
  if (!c) return;

  const card = pan(c, rand(-0.09, 0.09));
  const dur = rand(0.105, 0.132);

  paper(card, c.t, dur * 0.72, 1050, 5800, 0.83);

  const edge = c.t + dur * 0.43;

  cardSnap(card, edge, 0.96, 1.08);
  cardSnap(card, edge + rand(0.009, 0.014), 0.4, 1.29);

  tone(card, edge, 0.046, {
    f: rand(760, 860),
    f2: rand(310, 390),
    glide: 0.026,
    g: 0.077,
    attack: 0.0008,
  });

  paper(card, edge + 0.005, dur * 0.69, 5500, 1350, 0.7);

  const landing = c.t + dur;

  cardSnap(card, landing, 0.54, 0.83);
  felt(card, landing + 0.001, 0.46, 1.04);
}

// 공용 카드가 펠트 위에 평평하게 내려앉는 '탁'.
export function sndBoard() {
  const c = start();
  if (!c) return;

  const card = pan(c, rand(-0.085, 0.085));
  const dur = rand(0.065, 0.086);

  paper(card, c.t, dur, rand(4200, 5500), 1250, 0.87);
  cardSnap(card, c.t + 0.002, 0.32, 1.12);

  const landing = c.t + dur * 0.83;

  cardSnap(card, landing, 0.82, 0.92);
  felt(card, landing + 0.001, 1.05, 0.94);

  noise(card, landing + 0.003, 0.048, {
    f: 2450,
    f2: 780,
    q: 0.75,
    g: 0.19,
    attack: 0.0008,
  });

  cardSnap(card, landing + rand(0.008, 0.014), 0.21, 1.04);
}

// 손가락 관절로 펠트를 두 번 가볍게 두드리는 소리.
export function sndCheck() {
  const c = start();
  if (!c) return;

  const table = pan(c, rand(-0.1, 0.1));
  const gap = rand(0.104, 0.137);
  const pitch = rand(0.93, 1.06);

  for (let i = 0; i < 2; i += 1) {
    const t = c.t + i * gap;
    const strength = i === 0 ? rand(0.83, 0.98) : rand(0.67, 0.85);

    felt(table, t, strength, pitch);

    noise(table, t, 0.021, {
      f: rand(1250, 1580),
      f2: 680,
      q: 0.8,
      g: 0.185 * strength,
      attack: 0.0007,
    });

    tone(table, t + 0.0005, 0.044, {
      f: 440 * pitch,
      f2: 305 * pitch,
      glide: 0.018,
      g: 0.055 * strength,
      attack: 0.001,
    });
  }
}

// 칩 두 개를 테이블에 내려놓는 선명한 딸깍 소리.
export function sndCall() {
  const c = start();
  if (!c) return;

  const side = rand(-0.12, 0.12);
  const gap = rand(0.048, 0.076);
  const pitch = rand(0.96, 1.05);

  chipBounce(c, c.t, 0.53, pitch, side);
  felt(c, c.t + 0.001, 0.32, 1.08);

  chipBounce(
    c,
    c.t + gap,
    0.45,
    pitch * rand(0.95, 1.04),
    side + rand(-0.065, 0.065),
  );

  felt(c, c.t + gap + 0.001, 0.23, 1.04);
}

// 작은 칩 더미를 앞으로 밀어 넣는 소리.
export function sndRaise() {
  const c = start();
  if (!c) return;

  const direction = Math.random() < 0.5 ? -1 : 1;
  const dur = rand(0.26, 0.33);

  chipSweep(c, c.t, dur * 0.92, 0.78);
  felt(c, c.t + 0.009, 0.37, 0.93);

  cascade(c, c.t + 0.006, {
    count: Math.floor(rand(8, 11)),
    dur,
    strength: 0.4,
    spread: 0.16,
    direction,
    pitch: rand(0.96, 1.04),
    bounceChance: 0.32,
  });

  felt(c, c.t + dur * 0.55, 0.29, 1.03);
}

// 큰 칩 더미가 무너지며 연속적으로 쏟아지는 소리.
export function sndAllin() {
  const c = start();
  if (!c) return;

  const direction = Math.random() < 0.5 ? -1 : 1;
  const dur = rand(0.65, 0.76);

  chipSweep(pan(c, -0.14 * direction), c.t, dur * 0.87, 1.16);
  chipSweep(pan(c, 0.12 * direction), c.t + 0.11, dur * 0.72, 0.74);

  felt(c, c.t + 0.012, 0.73, 0.82);

  cascade(c, c.t + 0.008, {
    count: Math.floor(rand(20, 25)),
    dur,
    strength: 0.34,
    spread: 0.27,
    direction,
    pitch: rand(0.91, 0.98),
    bounceChance: 0.29,
  });

  cascade(c, c.t + dur * 0.16, {
    count: 7,
    dur: dur * 0.57,
    strength: 0.21,
    spread: 0.19,
    direction: -direction,
    pitch: 1.07,
    bounceChance: 0.14,
  });

  felt(c, c.t + dur * 0.35, 0.46, 0.89);
  felt(c, c.t + dur * 0.62, 0.31, 0.97);

  chip(c, c.t + dur + rand(0.037, 0.063), 0.115, 1.06, 0.19 * direction);
}

// 두 장의 카드를 겹쳐 딜러 쪽으로 밀어 버리는 소리.
export function sndFold() {
  const c = start();
  if (!c) return;

  const direction = Math.random() < 0.5 ? -1 : 1;
  const first = pan(c, -0.09 * direction);
  const second = pan(c, 0.14 * direction);
  const dur = rand(0.15, 0.19);

  cardSnap(first, c.t, 0.38, 0.91);
  paper(first, c.t + 0.002, dur, 4200, 720, 0.91);
  paper(second, c.t + rand(0.012, 0.023), dur * 0.91, 3300, 850, 0.59);

  noise(second, c.t + 0.017, dur, {
    f: 1150,
    f2: 430,
    q: 0.6,
    g: 0.13,
    attack: dur * 0.2,
    hold: dur * 0.17,
    hp: 170,
  });

  const landing = c.t + dur * 0.84;

  cardSnap(second, landing, 0.3, 0.78);
  cardSnap(second, landing + rand(0.008, 0.016), 0.17, 0.91);
  felt(second, landing + 0.002, 0.29, 0.92);
}

// 부드러운 벨의 기본음과 짧은 비정수 배음.
function bell(c: Ctx, t: number, frequency: number, dur: number, strength: number) {
  const partials: Array<[number, number, number]> = [
    [1, 1, 1],
    [2.01, 0.24, 0.64],
    [3.04, 0.105, 0.39],
    [4.17, 0.043, 0.25],
  ];

  for (const [ratio, gain, length] of partials) {
    tone(c, t, dur * length, {
      f: frequency * ratio,
      g: strength * gain,
      attack: ratio === 1 ? 0.006 : 0.0025,
      hold: ratio === 1 ? 0.019 : 0.003,
    });
  }
}

// 내 차례를 알리는 부드럽고 맑은 두 음.
export function sndMyTurn() {
  const c = start();
  if (!c) return;

  bell(c, c.t, note(76), 0.48, 0.155);
  bell(c, c.t + 0.155, note(81), 0.65, 0.165);
}

// 반복 재생해도 피로감이 적은 짧은 시계 틱.
export function sndHurry() {
  const c = start();
  if (!c) return;

  noise(c, c.t, 0.012, {
    f: 4900,
    q: 1.25,
    g: 0.21,
    attack: 0.0003,
  });

  tone(c, c.t, 0.044, {
    f: 1760,
    f2: 1510,
    glide: 0.012,
    g: 0.105,
    attack: 0.0005,
  });

  tone(c, c.t + 0.0006, 0.025, {
    f: 2910,
    g: 0.039,
    attack: 0.0004,
  });
}

// 저음 드럼의 가죽 타격과 짧은 몸통 공진.
function drum(c: Ctx, t: number, strength: number, pitch: number) {
  tone(c, t, 0.155, {
    f: 129 * pitch,
    f2: 73 * pitch,
    glide: 0.039,
    g: 0.19 * strength,
    attack: 0.0022,
  });

  tone(c, t + 0.001, 0.11, {
    f: 193 * pitch,
    f2: 136 * pitch,
    glide: 0.028,
    g: 0.075 * strength,
    attack: 0.0016,
  });

  noise(c, t, 0.052, {
    type: "lowpass",
    f: 1450,
    f2: 470,
    q: 0.6,
    g: 0.245 * strength,
    attack: 0.001,
    hp: 135,
  });
}

// 쇼다운 직전의 점점 빨라지는 드럼 롤과 상승하는 긴장음.
export function sndShowdown() {
  const c = start();
  if (!c) return;

  const dur = 0.92;
  const count = 15;
  const left = pan(c, -0.075);
  const right = pan(c, 0.075);

  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    const time = dur * (1.42 * u - 0.42 * u * u);
    const strength = (0.34 + 0.61 * u ** 1.3) * rand(0.9, 1.06);

    drum(
      i % 2 === 0 ? left : right,
      c.t + time + rand(0, 0.003),
      strength,
      rand(0.96, 1.04),
    );
  }

  tone(c, c.t + 0.015, dur + 0.045, {
    f: 128,
    f2: 294,
    glide: dur,
    g: 0.075,
    attack: dur * 0.79,
    hold: 0.063,
  });

  tone(c, c.t + 0.035, dur, {
    f: 193,
    f2: 443,
    glide: dur * 0.96,
    g: 0.035,
    attack: dur * 0.77,
    hold: 0.055,
  });

  noise(c, c.t + 0.025, dur + 0.01, {
    f: 420,
    f2: 4100,
    q: 0.82,
    g: 0.115,
    attack: dur * 0.78,
    hold: 0.045,
    hp: 230,
    lp: 6800,
  });

  drum(c, c.t + dur + 0.046, 1.12, 0.82);

  tone(c, c.t + dur + 0.046, 0.27, {
    f: 88,
    f2: 53,
    glide: 0.09,
    g: 0.14,
    attack: 0.003,
  });
}

// 넓게 흩어진 칩들을 한쪽으로 쓸어 모으는 소리.
export function sndPot() {
  const c = start();
  if (!c) return;

  const direction = Math.random() < 0.5 ? -1 : 1;
  const dur = rand(0.83, 0.96);
  const first = pan(c, -0.21 * direction);
  const second = pan(c, 0.16 * direction);

  chipSweep(first, c.t, dur * 0.64, 1.08, true);
  chipSweep(second, c.t + dur * 0.31, dur * 0.68, 1.12);

  const count = Math.floor(rand(23, 29));

  for (let i = 0; i < count; i += 1) {
    const u = i / (count - 1);
    const progress = 0.5 - 0.5 * Math.cos(Math.PI * u);
    const time = c.t + dur * (0.38 * u + 0.62 * progress);
    const center = lerp(-0.24, 0.17, progress) * direction;
    const spread = lerp(0.23, 0.045, progress);
    const position = center + rand(-spread, spread);
    const strength =
      (0.22 + 0.11 * Math.sin(Math.PI * u)) *
      (1 - 0.58 * u ** 3) *
      rand(0.72, 1.12);
    const pitch = lerp(1.05, 0.93, progress) * rand(0.95, 1.05);
    const hit = time + rand(0, 0.012);

    if (Math.random() < 0.32) {
      chipBounce(c, hit, strength, pitch, position);
    } else {
      chip(c, hit, strength, pitch, position);
    }
  }

  felt(second, c.t + dur * 0.72, 0.39, 0.85);
  felt(second, c.t + dur * 0.92, 0.28, 0.91);

  chipBounce(
    c,
    c.t + dur + rand(0.025, 0.047),
    0.17,
    0.96,
    direction * 0.17,
  );

  chip(c, c.t + dur + rand(0.087, 0.12), 0.09, 1.04, direction * 0.14);
}

// 밝은 팡파르를 위한 기본음과 가벼운 브라스 배음.
function fanfareNote(
  c: Ctx,
  t: number,
  midi: number,
  dur: number,
  strength: number,
) {
  const f = note(midi);
  const hold = Math.min(0.115, dur * 0.28);

  tone(c, t, dur, {
    f: f * 0.987,
    f2: f,
    glide: 0.018,
    g: 0.14 * strength,
    attack: 0.007,
    hold,
  });

  tone(c, t + 0.001, dur * 0.83, {
    f: f * 1.99,
    f2: f * 2,
    glide: 0.014,
    g: 0.052 * strength,
    attack: 0.005,
    hold: hold * 0.8,
  });

  tone(c, t + 0.002, dur * 0.68, {
    f: f * 3,
    g: 0.027 * strength,
    attack: 0.004,
    hold: hold * 0.55,
  });

  tone(c, t, dur * 0.45, {
    f: f * 4,
    g: 0.011 * strength,
    attack: 0.003,
    hold: hold * 0.3,
  });
}

// 승리의 밝은 5음 팡파르.
export function sndWin() {
  const c = start();
  if (!c) return;

  const phrase: Array<[number, number, number, number]> = [
    [0, 67, 0.19, 0.85],
    [0.105, 71, 0.19, 0.91],
    [0.21, 74, 0.23, 0.98],
    [0.353, 78, 0.17, 0.82],
    [0.458, 79, 0.72, 1.08],
  ];

  for (const [offset, midi, dur, strength] of phrase) {
    fanfareNote(c, c.t + offset, midi, dur, strength);
  }

  bell(c, c.t + 0.462, note(91), 0.53, 0.038);

  tone(c, c.t + 0.458, 0.53, {
    f: note(67),
    g: 0.063,
    attack: 0.012,
    hold: 0.086,
  });
}

// 패배 시 부드럽게 가라앉는 짧은 하강음.
export function sndLose() {
  const c = start();
  if (!c) return;

  const phrase: Array<[number, number, number, number]> = [
    [0, 69, 0.32, 0.13],
    [0.175, 65, 0.36, 0.115],
    [0.37, 62, 0.68, 0.105],
  ];

  for (const [offset, midi, dur, volume] of phrase) {
    const f = note(midi);
    const t = c.t + offset;

    tone(c, t, dur, {
      f: f * 1.008,
      f2: f * 0.986,
      glide: dur * 0.84,
      g: volume,
      attack: 0.018,
      hold: 0.035,
    });

    tone(c, t + 0.003, dur * 0.72, {
      f: f * 2.002,
      f2: f * 1.978,
      g: volume * 0.145,
      attack: 0.014,
      hold: 0.018,
    });
  }

  tone(c, c.t + 0.38, 0.63, {
    f: note(50),
    f2: note(50) * 0.985,
    g: 0.045,
    attack: 0.026,
    hold: 0.043,
  });
}

// 이모트용 짧고 둥근 물방울 팝.
export function sndEmote() {
  const c = start();
  if (!c) return;

  const p = rand(0.97, 1.04);

  tone(c, c.t, 0.105, {
    f: 395 * p,
    f2: 975 * p,
    glide: 0.039,
    g: 0.17,
    attack: 0.003,
    hold: 0.014,
  });

  tone(c, c.t + 0.009, 0.078, {
    f: 790 * p,
    f2: 1510 * p,
    glide: 0.027,
    g: 0.047,
    attack: 0.002,
    hold: 0.006,
  });

  tone(c, c.t + 0.039, 0.073, {
    f: 975 * p,
    f2: 810 * p,
    glide: 0.046,
    g: 0.042,
    attack: 0.002,
  });

  noise(c, c.t, 0.013, {
    f: 2600,
    f2: 1350,
    q: 0.85,
    g: 0.065,
    attack: 0.0006,
  });
}

export function sndForLog(line: string) {
  const i = line.lastIndexOf(": ");
  if (i < 0) return;

  const what = line.slice(i + 2);

  if (what.includes("올인")) sndAllin();
  else if (what.startsWith("레이즈")) sndRaise();
  else if (what.startsWith("콜")) sndCall();
  else if (what.startsWith("체크")) sndCheck();
  else if (what.startsWith("폴드")) sndFold();
}
