"use client";

// 🃏 홀덤 효과음 V3: /holdem-sound-g 에서 고른 조합 (제미나이 Neon 작성 세트에서 가져옴)
// deal=A flip=A board=A check=C call=A raise=A allin=A fold=C myturn=A hurry=C showdown=A pot=A win=K lose=K emote=K
// A = 기존 holdemSound.ts, C = 온라인 포커 프로, K = 미니멀 틱
import { audio } from "./gameSound";
import * as A from "./holdemSound";
type ReverbKind = "none" | "close" | "room" | "plate" | "hall";


let masterVolume = 0.85;

interface AudioRig {
  ac: AudioContext;
  master: GainNode;
  compressor: DynamicsCompressorNode;
  noiseWhite: AudioBuffer;
  noisePink: AudioBuffer;
  reverbs: Record<Exclude<ReverbKind, "none">, ConvolverNode>;
}

const rigCache = new WeakMap<AudioContext, AudioRig>();

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function rand(lo = 0, hi = 1): number {
  return lo + Math.random() * (hi - lo);
}

function midi(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function makeImpulse(
  ac: AudioContext,
  duration: number,
  decay: number,
  brightness: number,
  preDelaySec = 0.004,
): AudioBuffer {
  const rate = ac.sampleRate;
  const len = Math.max(1, Math.floor(rate * duration));
  const pre = Math.floor(rate * preDelaySec);
  const buf = ac.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buf.getChannelData(ch);
    let lp = 0;
    const alpha = clamp(brightness, 0.08, 0.96);
    for (let i = 0; i < len; i += 1) {
      if (i < pre) {
        data[i] = 0;
        continue;
      }
      const x = (i - pre) / Math.max(1, len - pre);
      const env = Math.pow(1 - x, decay);
      const white = Math.random() * 2 - 1;
      lp = lp + alpha * (white - lp);
      // 초기 반사음 몇 개를 자연스럽게 섞는다
      let early = 0;
      if (i === pre + Math.floor(rate * (0.009 + ch * 0.003))) early = 0.45;
      else if (i === pre + Math.floor(rate * (0.021 - ch * 0.004))) early = -0.32;
      else if (i === pre + Math.floor(rate * (0.034 + ch * 0.005))) early = 0.22;
      data[i] = (lp * env * 0.72 + early) * (1 - x * 0.2);
    }
  }
  return buf;
}

function makeNoiseBuffers(ac: AudioContext): { white: AudioBuffer; pink: AudioBuffer } {
  const len = Math.floor(ac.sampleRate * 2.5);
  const white = ac.createBuffer(1, len, ac.sampleRate);
  const pink = ac.createBuffer(1, len, ac.sampleRate);
  const wd = white.getChannelData(0);
  const pd = pink.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i += 1) {
    const w = Math.random() * 2 - 1;
    wd[i] = w;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    const p = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    pd[i] = clamp(p, -1, 1);
  }
  return { white, pink };
}

function getRig(): AudioRig | null {
  const ac = audio();
  if (!ac) return null;
  const existing = rigCache.get(ac);
  if (existing) {
    existing.master.gain.setTargetAtTime(masterVolume, ac.currentTime, 0.015);
    return existing;
  }
  const master = ac.createGain();
  master.gain.value = masterVolume;

  const compressor = ac.createDynamicsCompressor();
  compressor.threshold.value = -10;
  compressor.knee.value = 14;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.14;

  master.connect(compressor);
  compressor.connect(ac.destination);

  const { white, pink } = makeNoiseBuffers(ac);

  const makeRev = (dur: number, dec: number, br: number, pre: number, level: number) => {
    const conv = ac.createConvolver();
    conv.buffer = makeImpulse(ac, dur, dec, br, pre);
    const revOut = ac.createGain();
    revOut.gain.value = level;
    conv.connect(revOut);
    revOut.connect(master);
    return conv;
  };

  const rig: AudioRig = {
    ac,
    master,
    compressor,
    noiseWhite: white,
    noisePink: pink,
    reverbs: {
      close: makeRev(0.16, 3.8, 0.65, 0.002, 0.55),
      room: makeRev(0.42, 2.8, 0.48, 0.006, 0.62),
      plate: makeRev(0.62, 2.4, 0.72, 0.004, 0.56),
      hall: makeRev(1.18, 2.2, 0.42, 0.012, 0.68),
    },
  };
  rigCache.set(ac, rig);
  return rig;
}

function setMasterVol(v: number): void {
  masterVolume = clamp(v, 0, 1);
  const ac = audio();
  if (!ac) return;
  const rig = rigCache.get(ac);
  if (rig) {
    rig.master.gain.setTargetAtTime(masterVolume, ac.currentTime, 0.015);
  }
}

interface SynthSession {
  rig: AudioRig;
  ac: AudioContext;
  t: number;
  dry: GainNode;
  wet: GainNode | null;
}

function begin(reverb: ReverbKind = "room", wetAmt = 0.24, gain = 1): SynthSession | null {
  const rig = getRig();
  if (!rig) return null;
  const { ac } = rig;
  const dry = ac.createGain();
  dry.gain.value = gain;
  dry.connect(rig.master);

  let wet: GainNode | null = null;
  if (reverb !== "none" && wetAmt > 0.001) {
    wet = ac.createGain();
    wet.gain.value = gain * wetAmt;
    wet.connect(rig.reverbs[reverb]);
  }
  return { rig, ac, t: ac.currentTime + 0.012, dry, wet };
}

function routeNode(s: SynthSession, node: AudioNode, pan = 0, wetScale = 1): void {
  const { ac } = s;
  let target: AudioNode = node;
  if (Math.abs(pan) > 0.01 && typeof ac.createStereoPanner === "function") {
    const p = ac.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    node.connect(p);
    target = p;
  }
  target.connect(s.dry);
  if (s.wet && wetScale > 0) {
    if (wetScale === 1) {
      target.connect(s.wet);
    } else {
      const wg = ac.createGain();
      wg.gain.value = wetScale;
      target.connect(wg);
      wg.connect(s.wet);
    }
  }
}

// ============================================================================
// 공통 음향 합성 프리미티브 (노이즈, 공진 칩, 카드 폴레이, 타악기, 멜로디)
// ============================================================================

interface NoiseOpts {
  f?: number;
  f2?: number;
  q?: number;
  g?: number;
  attack?: number;
  peakAt?: number;
  type?: BiquadFilterType;
  pink?: boolean;
  pan?: number;
  wet?: number;
  hp?: number;
}

function burst(s: SynthSession, t: number, dur: number, o: NoiseOpts = {}): void {
  const { ac, rig } = s;
  const d = Math.max(0.004, dur);
  const src = ac.createBufferSource();
  src.buffer = o.pink ? rig.noisePink : rig.noiseWhite;

  const filter = ac.createBiquadFilter();
  filter.type = o.type ?? "bandpass";
  filter.Q.value = o.q ?? 1.2;
  const f1 = Math.max(30, o.f ?? 2600);
  filter.frequency.setValueAtTime(f1, t);
  if (o.f2 && o.f2 > 20) {
    filter.frequency.exponentialRampToValueAtTime(o.f2, t + d);
  }

  let head: AudioNode = filter;
  if (o.hp && o.hp > 20) {
    const hp = ac.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = o.hp;
    filter.connect(hp);
    head = hp;
  }

  const g = ac.createGain();
  const peak = Math.max(0.0002, o.g ?? 0.4);
  const atk = clamp(o.attack ?? o.peakAt ?? 0.003, 0.001, d * 0.75);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);

  src.connect(filter);
  head.connect(g);
  routeNode(s, g, o.pan ?? 0, o.wet ?? 1);

  const maxOffset = Math.max(0.01, src.buffer.duration - d - 0.05);
  const offset = Math.random() * maxOffset;
  src.start(t, offset, d + 0.03);
  src.stop(t + d + 0.04);
}

interface ToneOpts {
  f: number;
  f2?: number;
  g?: number;
  attack?: number;
  type?: OscillatorType;
  lp?: number;
  lp2?: number;
  q?: number;
  pan?: number;
  wet?: number;
  detune?: number;
  fmFreq?: number;
  fmDepth?: number;
  fmDecay?: number;
}

function voice(s: SynthSession, t: number, dur: number, o: ToneOpts): void {
  const { ac } = s;
  const d = Math.max(0.008, dur);
  const osc = ac.createOscillator();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(Math.max(20, o.f), t);
  if (o.f2 && o.f2 > 20) {
    osc.frequency.exponentialRampToValueAtTime(o.f2, t + d);
  }
  if (o.detune) osc.detune.value = o.detune;

  if (o.fmFreq && o.fmDepth) {
    const mod = ac.createOscillator();
    const modG = ac.createGain();
    mod.type = "sine";
    mod.frequency.setValueAtTime(o.fmFreq, t);
    modG.gain.setValueAtTime(o.fmDepth, t);
    modG.gain.exponentialRampToValueAtTime(0.01, t + (o.fmDecay ?? d * 0.6));
    mod.connect(modG);
    modG.connect(osc.frequency);
    mod.start(t);
    mod.stop(t + d + 0.04);
  }

  let chain: AudioNode = osc;
  if (o.lp) {
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = o.q ?? 0.9;
    lp.frequency.setValueAtTime(Math.max(40, o.lp), t);
    if (o.lp2) {
      lp.frequency.exponentialRampToValueAtTime(Math.max(40, o.lp2), t + d);
    }
    osc.connect(lp);
    chain = lp;
  }

  const g = ac.createGain();
  const peak = Math.max(0.0002, o.g ?? 0.22);
  const atk = clamp(o.attack ?? 0.004, 0.001, d * 0.65);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);

  chain.connect(g);
  routeNode(s, g, o.pan ?? 0, o.wet ?? 1);

  osc.start(t);
  osc.stop(t + d + 0.04);
}

// 물리 모델 기반 칩 합성: 접촉 임펄스 + 비조화 고유진동수(모달 공진) + 바디 공명
type ChipMaterial = "clay" | "ceramic" | "coin" | "wood" | "crystal" | "matte";

function chipHit(
  s: SynthSession,
  t: number,
  mat: ChipMaterial,
  gain = 0.55,
  pan = 0,
  pitchScale = 1,
): void {
  const jitter = pitchScale * rand(0.955, 1.045);
  if (mat === "clay") {
    // 카지노 클레이 칩: 단단하고 묵직한 '딸깍'
    burst(s, t, 0.011, { f: 4200 * jitter, q: 2.2, g: gain * 0.78, attack: 0.001, pan });
    burst(s, t, 0.026, { f: 1650 * jitter, q: 3.0, g: gain * 0.42, attack: 0.0015, pink: true, pan });
    const modes: Array<[number, number, number]> = [
      [2120, 0.024, 0.22],
      [3480, 0.020, 0.16],
      [5180, 0.015, 0.09],
    ];
    for (const [f, dec, amp] of modes) {
      voice(s, t, dec, { f: f * jitter, f2: f * jitter * 0.992, g: gain * amp, attack: 0.001, type: "sine", pan });
    }
    voice(s, t, 0.018, { f: 560 * jitter, f2: 320 * jitter, g: gain * 0.16, attack: 0.001, pan });
  } else if (mat === "ceramic") {
    // 고급 세라믹 칩: 맑고 또렷한 고역 공명 '찰칵'
    burst(s, t, 0.009, { f: 6400 * jitter, q: 2.8, g: gain * 0.8, attack: 0.001, pan });
    const modes: Array<[number, number, number]> = [
      [2940, 0.036, 0.24],
      [4620, 0.032, 0.20],
      [6850, 0.024, 0.13],
      [9100, 0.016, 0.06],
    ];
    for (const [f, dec, amp] of modes) {
      voice(s, t, dec, { f: f * jitter, g: gain * amp, attack: 0.001, type: "sine", pan });
    }
  } else if (mat === "coin") {
    // 라스베이거스 메탈 코인: 길게 반짝이는 금속성 링잉
    burst(s, t, 0.007, { f: 8200 * jitter, q: 2.4, g: gain * 0.65, attack: 0.001, pan });
    const modes: Array<[number, number, number]> = [
      [3520, 0.095, 0.20],
      [5840, 0.082, 0.17],
      [7960, 0.064, 0.12],
      [10800, 0.045, 0.07],
    ];
    for (const [f, dec, amp] of modes) {
      voice(s, t, dec, { f: f * jitter, g: gain * amp, attack: 0.001, type: "sine", pan });
    }
  } else if (mat === "wood") {
    // 나무 블록/타악기 칩: 속이 빈 따뜻한 나무 울림
    burst(s, t, 0.012, { f: 2100 * jitter, q: 3.5, g: gain * 0.55, attack: 0.001, pink: true, pan });
    voice(s, t, 0.055, { f: 820 * jitter, f2: 790 * jitter, g: gain * 0.36, attack: 0.0015, pan });
    voice(s, t, 0.036, { f: 1680 * jitter, g: gain * 0.18, attack: 0.001, pan });
    voice(s, t, 0.022, { f: 2950 * jitter, g: gain * 0.07, attack: 0.001, pan });
  } else if (mat === "crystal") {
    // 판타지 크리스탈 칩: 투명한 벨 하모닉스
    burst(s, t, 0.006, { f: 7400 * jitter, q: 2.0, g: gain * 0.35, attack: 0.001, pan });
    voice(s, t, 0.14, {
      f: 2480 * jitter,
      g: gain * 0.18,
      attack: 0.0015,
      fmFreq: 2480 * jitter * 2.76,
      fmDepth: 750,
      fmDecay: 0.04,
      pan,
    });
    voice(s, t, 0.11, { f: 4960 * jitter, g: gain * 0.09, attack: 0.002, pan });
  } else {
    // 모던 매트/글래스 칩: 둥글고 부드러운 클릭
    burst(s, t, 0.012, { f: 2800 * jitter, q: 1.6, g: gain * 0.32, attack: 0.002, pink: true, pan });
    voice(s, t, 0.045, { f: 1240 * jitter, f2: 980 * jitter, g: gain * 0.24, attack: 0.002, pan });
    voice(s, t, 0.03, { f: 2620 * jitter, g: gain * 0.08, attack: 0.002, pan });
  }
}

// 칩 쌓기(찰칵찰칵): 2~4개의 칩이 겹치며 살짝 가속되는 바운스
function chipStack(
  s: SynthSession,
  t: number,
  mat: ChipMaterial,
  count: number,
  gain = 0.52,
  panStart = -0.15,
  panEnd = 0.15,
): void {
  let cursor = t;
  for (let i = 0; i < count; i += 1) {
    const frac = count > 1 ? i / (count - 1) : 0;
    const p = panStart + (panEnd - panStart) * frac + rand(-0.04, 0.04);
    const g = gain * (1 - frac * 0.25) * rand(0.88, 1.06);
    chipHit(s, cursor, mat, g, p, 1 + frac * 0.06);
    cursor += rand(0.032, 0.056) * (1 - frac * 0.22);
  }
}

// 칩 와르르 쏟아짐: 펠트 슬라이드 베드 + 스테레오 산개 캐스케이드
function chipCascade(
  s: SynthSession,
  t: number,
  mat: ChipMaterial,
  count: number,
  dur: number,
  gain = 0.45,
  panFrom = -0.55,
  panTo = 0.55,
  withFeltBed = true,
): void {
  if (withFeltBed) {
    burst(s, t, dur * 0.85, {
      f: 1850,
      f2: 720,
      q: 0.7,
      g: gain * 0.34,
      attack: Math.min(0.06, dur * 0.2),
      pink: true,
      pan: (panFrom + panTo) * 0.3,
    });
  }
  for (let i = 0; i < count; i += 1) {
    const u = count > 1 ? i / (count - 1) : 0;
    // 초반 밀집, 후반에 몇 개가 톡톡 정리되는 물리 분포
    const timePos = Math.pow(u, 1.12) * dur + rand(-0.008, 0.012);
    const pan = clamp(panFrom + (panTo - panFrom) * u + rand(-0.18, 0.18), -0.85, 0.85);
    const env = Math.sin(Math.min(1, u * 1.15) * Math.PI * 0.78 + 0.22);
    const g = gain * (0.55 + 0.45 * env) * rand(0.75, 1.15);
    chipHit(s, Math.max(t, t + timePos), mat, g, pan, rand(0.92, 1.1));
  }
}

// 카드 물리 폴레이: 종이 마찰(slide) + 카드 스냅(snap) + 펠트 착지(felt)
function cardSlide(
  s: SynthSession,
  t: number,
  dur: number,
  opts: { f1?: number; f2?: number; g?: number; pan?: number; crisp?: number } = {},
): void {
  const g = opts.g ?? 0.38;
  const pan = opts.pan ?? rand(-0.2, 0.2);
  const crisp = opts.crisp ?? 1;
  // 종이 결 마찰 (중고역)
  burst(s, t, dur, {
    f: (opts.f1 ?? 5200) * rand(0.92, 1.08),
    f2: (opts.f2 ?? 1650) * rand(0.92, 1.08),
    q: 1.1,
    g: g * crisp,
    attack: dur * 0.22,
    pan,
    hp: 650,
  });
  // 펠트 스침 (중저역 핑크 노이즈)
  burst(s, t + dur * 0.05, dur * 0.9, {
    f: 1100,
    f2: 580,
    q: 0.7,
    g: g * 0.48,
    attack: dur * 0.28,
    pink: true,
    pan,
  });
}

function cardSnap(s: SynthSession, t: number, g = 0.42, pan = 0, brightness = 1): void {
  // 종이 탄성 휨('딱/휘릭')
  burst(s, t, 0.016, {
    f: 3800 * brightness * rand(0.94, 1.06),
    f2: 1900 * brightness,
    q: 1.8,
    g: g * 0.85,
    attack: 0.0012,
    pan,
  });
  voice(s, t, 0.024, {
    f: 310 * rand(0.93, 1.07),
    f2: 115,
    g: g * 0.32,
    attack: 0.0012,
    type: "triangle",
    pan,
  });
}

function cardFeltLand(s: SynthSession, t: number, g = 0.48, pan = 0): void {
  // 펠트 테이블 착지('탁')
  burst(s, t, 0.036, {
    type: "lowpass",
    f: 920 * rand(0.92, 1.08),
    f2: 340,
    q: 0.9,
    g: g * 0.72,
    attack: 0.002,
    pink: true,
    pan,
  });
  voice(s, t, 0.042, {
    f: 145 * rand(0.95, 1.05),
    f2: 68,
    g: g * 0.34,
    attack: 0.002,
    type: "sine",
    pan,
  });
}

// 펠트 위 너클 탭(체크)
function feltKnock(s: SynthSession, t: number, g = 0.55, pan = 0, pitch = 1): void {
  const j = pitch * rand(0.95, 1.05);
  burst(s, t, 0.028, { type: "bandpass", f: 420 * j, q: 1.4, g: g * 0.75, attack: 0.002, pink: true, pan });
  burst(s, t, 0.014, { type: "bandpass", f: 1450 * j, q: 2.0, g: g * 0.25, attack: 0.001, pan });
  voice(s, t, 0.055, { f: 148 * j, f2: 86 * j, g: g * 0.48, attack: 0.002, pan });
  voice(s, t, 0.032, { f: 315 * j, f2: 240 * j, g: g * 0.16, attack: 0.0015, pan });
}

// FM 벨 / 마림바 / 패드 / 브라스 / 팀파니 헬퍼
function fmBell(
  s: SynthSession,
  t: number,
  freq: number,
  dur: number,
  g = 0.22,
  ratio = 2.0,
  modIdx = 2.2,
  pan = 0,
): void {
  voice(s, t, dur, {
    f: freq,
    g,
    attack: 0.0025,
    type: "sine",
    fmFreq: freq * ratio,
    fmDepth: freq * modIdx,
    fmDecay: Math.min(dur * 0.45, 0.18),
    pan,
  });
  voice(s, t, dur * 0.65, { f: freq * 2, g: g * 0.22, attack: 0.002, type: "sine", pan });
}

function marimbaHit(s: SynthSession, t: number, freq: number, dur: number, g = 0.28, pan = 0): void {
  burst(s, t, 0.009, { f: Math.min(5500, freq * 4.5), q: 2.4, g: g * 0.45, attack: 0.001, pink: true, pan });
  voice(s, t, dur, { f: freq, g, attack: 0.002, type: "sine", pan });
  voice(s, t, dur * 0.34, { f: freq * 4, g: g * 0.22, attack: 0.0015, type: "sine", pan });
  voice(s, t, dur * 0.18, { f: freq * 9.2, g: g * 0.06, attack: 0.001, type: "sine", pan });
}

function brassNote(s: SynthSession, t: number, freq: number, dur: number, g = 0.16, pan = 0): void {
  for (const det of [-7, 0, 7]) {
    voice(s, t, dur, {
      f: freq,
      g: g * 0.42,
      attack: Math.min(0.055, dur * 0.22),
      type: "sawtooth",
      detune: det,
      lp: freq * 5.2,
      lp2: freq * 1.9,
      q: 1.4,
      pan: clamp(pan + det * 0.02, -0.9, 0.9),
    });
  }
}

function padChord(
  s: SynthSession,
  t: number,
  notes: number[],
  dur: number,
  g = 0.12,
  attack = 0.22,
  bright = 2400,
): void {
  notes.forEach((m, i) => {
    const f = midi(m);
    const pan = notes.length > 1 ? -0.45 + (0.9 * i) / (notes.length - 1) : 0;
    voice(s, t, dur, {
      f,
      g: g / Math.sqrt(notes.length),
      attack,
      type: "sawtooth",
      detune: -6,
      lp: bright,
      lp2: bright * 0.42,
      q: 0.8,
      pan,
    });
    voice(s, t, dur, {
      f,
      g: (g * 0.85) / Math.sqrt(notes.length),
      attack: attack * 1.15,
      type: "triangle",
      detune: 6,
      lp: bright * 1.1,
      pan: -pan * 0.6,
    });
  });
}

function timpaniHit(s: SynthSession, t: number, freq: number, dur: number, g = 0.34, pan = 0): void {
  burst(s, t, 0.024, { f: 380, q: 1.0, g: g * 0.55, attack: 0.002, pink: true, pan });
  voice(s, t, dur, { f: freq * 1.18, f2: freq * 0.92, g, attack: 0.003, type: "sine", pan });
  voice(s, t, dur * 0.65, { f: freq * 1.51, f2: freq * 1.46, g: g * 0.35, attack: 0.003, type: "triangle", pan });
}


const SET_C = {
      deal: () => {
        const s = begin("plate", 0.14);
        if (!s) return;
        cardSlide(s, s.t, 0.055, { f1: 6800, f2: 2200, g: 0.38, pan: rand(-0.22, 0.22), crisp: 1.2 });
        cardSnap(s, s.t + 0.018, 0.36, 0, 1.25);
      },
      flip: () => {
        const s = begin("plate", 0.15);
        if (!s) return;
        cardSlide(s, s.t, 0.052, { f1: 2400, f2: 7200, g: 0.35, crisp: 1.25 });
        cardSnap(s, s.t + 0.032, 0.44, 0.05, 1.3);
      },
      board: () => {
        const s = begin("plate", 0.16);
        if (!s) return;
        cardSnap(s, s.t, 0.42, -0.06, 1.2);
        cardFeltLand(s, s.t + 0.022, 0.56, 0.05);
      },
      check: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        feltKnock(s, s.t, 0.52, -0.05, 1.28);
        feltKnock(s, s.t + 0.095, 0.48, 0.05, 1.38);
      },
      call: () => {
        const s = begin("plate", 0.16);
        if (!s) return;
        chipHit(s, s.t, "ceramic", 0.58, -0.08, 1.02);
        chipHit(s, s.t + 0.048, "ceramic", 0.52, 0.08, 1.07);
      },
      raise: () => {
        const s = begin("plate", 0.18);
        if (!s) return;
        chipStack(s, s.t, "ceramic", 5, 0.52, -0.25, 0.25);
        voice(s, s.t, 0.12, { f: 320, f2: 560, g: 0.1, attack: 0.005, type: "sine" });
      },
      allin: () => {
        const s = begin("plate", 0.26);
        if (!s) return;
        voice(s, s.t, 0.22, { f: 110, f2: 52, g: 0.36, attack: 0.004, type: "sine" });
        voice(s, s.t, 0.26, { f: midi(64), f2: midi(76), g: 0.14, attack: 0.01, type: "triangle" });
        chipCascade(s, s.t + 0.02, "ceramic", 16, 0.56, 0.48, -0.5, 0.5, true);
      },
      fold: () => {
        const s = begin("plate", 0.12);
        if (!s) return;
        cardSlide(s, s.t, 0.11, { f1: 4200, f2: 950, g: 0.3, crisp: 0.9 });
      },
      myturn: () => {
        const s = begin("plate", 0.24);
        if (!s) return;
        // 정석 온라인 포커 '딩-동' 2음 벨
        fmBell(s, s.t, midi(81), 0.28, 0.26, 2.0, 0.9, -0.08);
        fmBell(s, s.t + 0.125, midi(76), 0.42, 0.24, 2.0, 0.8, 0.08);
      },
      hurry: () => {
        const s = begin("close", 0.1);
        if (!s) return;
        voice(s, s.t, 0.048, { f: 1760, g: 0.22, attack: 0.002, type: "triangle" });
        voice(s, s.t + 0.11, 0.048, { f: 1760, g: 0.18, attack: 0.002, type: "triangle" });
      },
      showdown: () => {
        const s = begin("plate", 0.28);
        if (!s) return;
        burst(s, s.t, 0.55, { f: 900, f2: 5200, q: 1.5, g: 0.22, attack: 0.42 });
        voice(s, s.t, 0.58, { f: 180, f2: 440, g: 0.14, attack: 0.4, type: "triangle" });
        timpaniHit(s, s.t + 0.58, 110, 0.35, 0.34);
        fmBell(s, s.t + 0.58, midi(76), 0.6, 0.22, 2.0, 1.2);
        fmBell(s, s.t + 0.62, midi(83), 0.65, 0.18, 2.0, 1.0);
      },
      pot: () => {
        const s = begin("plate", 0.22);
        if (!s) return;
        chipCascade(s, s.t, "ceramic", 22, 0.92, 0.46, -0.65, 0.65, true);
        fmBell(s, s.t + 0.78, midi(84), 0.35, 0.14, 2.0, 0.7, 0.4);
      },
      win: () => {
        const s = begin("plate", 0.32);
        if (!s) return;
        const arp = [72, 76, 79, 84, 86];
        arp.forEach((m, i) => {
          fmBell(s, s.t + i * 0.075, midi(m), i === 4 ? 0.9 : 0.4, 0.2, 2.0, 1.0, -0.3 + i * 0.15);
        });
        voice(s, s.t + 0.3, 0.85, { f: midi(60), g: 0.16, attack: 0.02, type: "triangle" });
      },
      lose: () => {
        const s = begin("plate", 0.24);
        if (!s) return;
        voice(s, s.t, 0.26, { f: midi(67), g: 0.18, attack: 0.01, type: "triangle", lp: 1800 });
        voice(s, s.t + 0.18, 0.48, { f: midi(63), g: 0.18, attack: 0.015, type: "triangle", lp: 1400 });
      },
      emote: () => {
        const s = begin("plate", 0.18);
        if (!s) return;
        voice(s, s.t, 0.09, { f: 640, f2: 1280, g: 0.22, attack: 0.003, type: "sine" });
        fmBell(s, s.t + 0.045, midi(88), 0.18, 0.14, 2.0, 0.8, 0.1);
      },
    };

const SET_K = {
      deal: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.018, { f: 3800, f2: 1800, q: 1.8, g: 0.32, attack: 0.002, pan: rand(-0.15, 0.15) });
      },
      flip: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.016, { f: 2200, f2: 4800, q: 2.0, g: 0.32, attack: 0.002 });
        voice(s, s.t + 0.006, 0.025, { f: 1100, f2: 1450, g: 0.12, attack: 0.002 });
      },
      board: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.018, { f: 1400, q: 1.4, g: 0.34, attack: 0.001, pink: true });
        voice(s, s.t, 0.032, { f: 280, f2: 180, g: 0.2, attack: 0.0015 });
      },
      check: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.022, { f: 520, f2: 380, g: 0.2, attack: 0.0015, pan: -0.05 });
        voice(s, s.t + 0.085, 0.022, { f: 520, f2: 380, g: 0.18, attack: 0.0015, pan: 0.05 });
      },
      call: () => {
        const s = begin("close", 0.08, 0.85);
        if (!s) return;
        voice(s, s.t, 0.024, { f: 1480, f2: 1320, g: 0.18, attack: 0.001, pan: -0.06 });
        voice(s, s.t + 0.045, 0.024, { f: 1680, f2: 1520, g: 0.16, attack: 0.001, pan: 0.06 });
      },
      raise: () => {
        const s = begin("close", 0.08, 0.85);
        if (!s) return;
        [1200, 1450, 1720, 2040].forEach((f, i) => {
          voice(s, s.t + i * 0.036, 0.028, { f, g: 0.16 - i * 0.015, attack: 0.001, pan: -0.18 + i * 0.12 });
        });
      },
      allin: () => {
        const s = begin("close", 0.12, 0.85);
        if (!s) return;
        voice(s, s.t, 0.18, { f: 180, f2: 92, g: 0.3, attack: 0.003 });
        for (let i = 0; i < 8; i += 1) {
          voice(s, s.t + 0.02 + i * 0.032, 0.024, { f: 1500 + i * 160, g: 0.13, attack: 0.001, pan: -0.35 + i * 0.1 });
        }
      },
      fold: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.065, { f: 2400, f2: 780, q: 1.0, g: 0.22, attack: 0.01, pink: true });
      },
      myturn: () => {
        const s = begin("close", 0.14, 0.85);
        if (!s) return;
        voice(s, s.t, 0.12, { f: 880, g: 0.18, attack: 0.003 });
        voice(s, s.t + 0.095, 0.18, { f: 1320, g: 0.16, attack: 0.003 });
      },
      hurry: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.005, { f: 5600, q: 4.0, g: 0.42, attack: 0.001 });
        voice(s, s.t, 0.024, { f: 2200, g: 0.14, attack: 0.001 });
      },
      showdown: () => {
        const s = begin("close", 0.14, 0.85);
        if (!s) return;
        for (let i = 0; i < 6; i += 1) {
          voice(s, s.t + i * 0.08, 0.04, { f: 660 + i * 110, g: 0.14, attack: 0.002 });
        }
        voice(s, s.t + 0.52, 0.42, { f: 1320, g: 0.2, attack: 0.004 });
        voice(s, s.t + 0.52, 0.42, { f: 660, g: 0.14, attack: 0.004 });
      },
      pot: () => {
        const s = begin("close", 0.14, 0.85);
        if (!s) return;
        for (let i = 0; i < 12; i += 1) {
          voice(s, s.t + i * 0.055, 0.032, { f: 1400 + i * 95, g: 0.12, attack: 0.0015, pan: -0.5 + (i / 11) });
        }
      },
      win: () => {
        const s = begin("room", 0.2, 0.85);
        if (!s) return;
        [72, 76, 79].forEach((m, i) => {
          voice(s, s.t + i * 0.09, 0.48, { f: midi(m), g: 0.16, attack: 0.006, pan: -0.15 + i * 0.15 });
        });
      },
      lose: () => {
        const s = begin("room", 0.18, 0.85);
        if (!s) return;
        voice(s, s.t, 0.22, { f: midi(67), g: 0.15, attack: 0.006 });
        voice(s, s.t + 0.16, 0.36, { f: midi(62), g: 0.14, attack: 0.008 });
      },
      emote: () => {
        const s = begin("close", 0.1, 0.85);
        if (!s) return;
        voice(s, s.t, 0.065, { f: 740, f2: 1120, g: 0.18, attack: 0.003 });
      },
    };

export const sndDeal = () => A.sndDeal();
export const sndFlip = () => A.sndFlip();
export const sndBoard = () => A.sndBoard();
export const sndCheck = () => SET_C.check();
export const sndCall = () => A.sndCall();
export const sndRaise = () => A.sndRaise();
export const sndAllin = () => A.sndAllin();
export const sndFold = () => SET_C.fold();
export const sndMyTurn = () => A.sndMyTurn();
export const sndHurry = () => SET_C.hurry();
export const sndShowdown = () => A.sndShowdown();
export const sndPot = () => A.sndPot();
export const sndWin = () => SET_K.win();
export const sndLose = () => SET_K.lose();
export const sndEmote = () => SET_K.emote();

// 로그 한 줄 → 행동 소리 ("이름: 콜 20", "이름: 올인 500" …)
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