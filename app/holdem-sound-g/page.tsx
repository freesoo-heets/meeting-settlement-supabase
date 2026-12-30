"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { audio } from "../gameSound";
import * as A from "../holdemSound";

type EventId =
  | "deal"
  | "flip"
  | "board"
  | "check"
  | "call"
  | "raise"
  | "allin"
  | "fold"
  | "myturn"
  | "hurry"
  | "showdown"
  | "pot"
  | "win"
  | "lose"
  | "emote";

type SetId =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "F"
  | "G"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M";

type ReverbKind = "none" | "close" | "room" | "plate" | "hall";

interface EventMeta {
  id: EventId;
  label: string;
  hint: string;
}

interface SoundSet {
  id: SetId;
  name: string;
  desc: string;
  badge: string;
  play: Record<EventId, () => void>;
}

const STORAGE_KEY = "holdemSoundPickG";

const EVENTS: EventMeta[] = [
  { id: "deal", label: "카드 나눠주기", hint: "deal" },
  { id: "flip", label: "내 카드 뒤집기", hint: "flip" },
  { id: "board", label: "공용 카드", hint: "board" },
  { id: "check", label: "체크", hint: "check" },
  { id: "call", label: "콜", hint: "call" },
  { id: "raise", label: "레이즈", hint: "raise" },
  { id: "allin", label: "올인", hint: "allin" },
  { id: "fold", label: "폴드", hint: "fold" },
  { id: "myturn", label: "내 차례", hint: "myturn" },
  { id: "hurry", label: "시간 임박", hint: "hurry" },
  { id: "showdown", label: "쇼다운", hint: "showdown" },
  { id: "pot", label: "팟 가져오기", hint: "pot" },
  { id: "win", label: "승리", hint: "win" },
  { id: "lose", label: "패배", hint: "lose" },
  { id: "emote", label: "이모트", hint: "emote" },
];

// ============================================================================
// 전역 오디오 엔진 (마스터 볼륨 · 컴프레서 · 합성 컨볼버 리버브 · 공유 노이즈)
// ============================================================================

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

function playEmoteDefaultA(): void {
  const s = begin("close", 0.12, 0.75);
  if (!s) return;
  voice(s, s.t, 0.08, { f: 520, f2: 880, g: 0.24, attack: 0.004, type: "triangle" });
  voice(s, s.t + 0.065, 0.11, { f: 780, f2: 1180, g: 0.22, attack: 0.004, type: "sine" });
}

// ============================================================================
// 13개 효과음 세트 정의 (A = 기존 holdemSound.ts, B~M = 12종 신규 합성 세트)
// ============================================================================

const SOUND_SETS: SoundSet[] = [
  // --------------------------------------------------------------------------
  // A. 기존 세트 (holdemSound.ts)
  // --------------------------------------------------------------------------
  {
    id: "A",
    name: "기존 세트 (현재)",
    badge: "현재",
    desc: "현재 홀덤 게임에서 사용 중인 기본 holdemSound.ts 세트",
    play: {
      deal: () => A.sndDeal(),
      flip: () => A.sndFlip(),
      board: () => A.sndBoard(),
      check: () => A.sndCheck(),
      call: () => A.sndCall(),
      raise: () => A.sndRaise(),
      allin: () => A.sndAllin(),
      fold: () => A.sndFold(),
      myturn: () => A.sndMyTurn(),
      hurry: () => A.sndHurry(),
      showdown: () => A.sndShowdown(),
      pot: () => A.sndPot(),
      win: () => A.sndWin(),
      lose: () => A.sndLose(),
      emote: () => playEmoteDefaultA(),
    },
  },

  // --------------------------------------------------------------------------
  // B. 클래식 카지노 룸
  // --------------------------------------------------------------------------
  {
    id: "B",
    name: "클래식 카지노 룸",
    badge: "카지노",
    desc: "벨라지오 풍 클레이 칩·리넨 카드 스냅·따스한 룸 잔향의 정통 포커룸",
    play: {
      deal: () => {
        const s = begin("room", 0.24);
        if (!s) return;
        const p = rand(-0.3, 0.3);
        cardSlide(s, s.t, 0.085, { f1: 5400, f2: 1450, g: 0.42, pan: p });
        cardSnap(s, s.t + 0.032, 0.32, p + 0.08, 0.95);
      },
      flip: () => {
        const s = begin("room", 0.22);
        if (!s) return;
        cardSlide(s, s.t, 0.075, { f1: 1600, f2: 5800, g: 0.34, pan: -0.08 });
        cardSnap(s, s.t + 0.052, 0.48, 0.06, 1.08);
        cardFeltLand(s, s.t + 0.092, 0.34, 0.08);
      },
      board: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        cardSlide(s, s.t, 0.065, { f1: 4800, f2: 1700, g: 0.32, pan: -0.15 });
        cardSnap(s, s.t + 0.048, 0.42, 0, 1.0);
        cardFeltLand(s, s.t + 0.064, 0.62, 0.04);
      },
      check: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        const gap = rand(0.115, 0.145);
        feltKnock(s, s.t, 0.62, -0.06, 1.0);
        feltKnock(s, s.t + gap, 0.56, 0.04, 1.06);
      },
      call: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        chipHit(s, s.t, "clay", 0.62, -0.12, 0.98);
        chipHit(s, s.t + rand(0.055, 0.075), "clay", 0.54, 0.1, 1.04);
        cardFeltLand(s, s.t + 0.015, 0.24, 0);
      },
      raise: () => {
        const s = begin("room", 0.3);
        if (!s) return;
        chipStack(s, s.t, "clay", 3, 0.56, -0.25, 0.05);
        chipCascade(s, s.t + 0.11, "clay", 6, 0.28, 0.5, -0.1, 0.35, true);
      },
      allin: () => {
        const s = begin("room", 0.36);
        if (!s) return;
        burst(s, s.t, 0.22, { f: 1400, f2: 680, q: 0.7, g: 0.36, attack: 0.03, pink: true });
        timpaniHit(s, s.t + 0.02, 82, 0.34, 0.32, 0);
        chipCascade(s, s.t + 0.04, "clay", 18, 0.72, 0.52, -0.6, 0.6, true);
      },
      fold: () => {
        const s = begin("room", 0.22);
        if (!s) return;
        cardSlide(s, s.t, 0.15, { f1: 3800, f2: 880, g: 0.34, pan: -0.25, crisp: 0.85 });
        cardFeltLand(s, s.t + 0.11, 0.22, 0.22);
      },
      myturn: () => {
        const s = begin("room", 0.34);
        if (!s) return;
        fmBell(s, s.t, midi(74), 0.34, 0.22, 2.0, 1.4, -0.12);
        fmBell(s, s.t + 0.11, midi(81), 0.48, 0.24, 2.0, 1.2, 0.12);
      },
      hurry: () => {
        const s = begin("close", 0.16);
        if (!s) return;
        burst(s, s.t, 0.008, { f: 4600, q: 3.5, g: 0.45, attack: 0.001 });
        voice(s, s.t, 0.045, { f: 1320, g: 0.18, attack: 0.0015 });
        burst(s, s.t + 0.13, 0.008, { f: 5200, q: 3.5, g: 0.38, attack: 0.001 });
        voice(s, s.t + 0.13, 0.045, { f: 1560, g: 0.15, attack: 0.0015 });
      },
      showdown: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        for (let i = 0; i < 12; i += 1) {
          const u = i / 11;
          timpaniHit(s, s.t + i * 0.072, 92 + u * 18, 0.18, 0.12 + u * 0.24, (i % 2 === 0 ? -1 : 1) * 0.2);
          burst(s, s.t + i * 0.072, 0.035, { f: 2400, q: 1.1, g: 0.06 + u * 0.14, attack: 0.002 });
        }
        cardSnap(s, s.t + 0.9, 0.52, -0.1, 1.05);
        cardFeltLand(s, s.t + 0.92, 0.58, 0.1);
        fmBell(s, s.t + 0.92, midi(69), 0.75, 0.2, 2.0, 1.5, 0);
      },
      pot: () => {
        const s = begin("room", 0.34);
        if (!s) return;
        chipCascade(s, s.t, "clay", 26, 1.28, 0.48, -0.7, 0.7, true);
        chipStack(s, s.t + 1.22, "clay", 4, 0.42, 0.35, 0.55);
      },
      win: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        const notes = [67, 71, 74, 79];
        notes.forEach((m, i) => {
          brassNote(s, s.t + i * 0.11, midi(m), i === 3 ? 1.15 : 0.34, 0.16, -0.25 + i * 0.17);
          fmBell(s, s.t + i * 0.11, midi(m + 12), 0.65, 0.14, 2.0, 1.2, 0.25 - i * 0.16);
        });
        brassNote(s, s.t + 0.33, midi(67 - 12), 1.15, 0.18, 0);
        chipStack(s, s.t + 0.42, "clay", 4, 0.3, -0.3, 0.3);
      },
      lose: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        const notes = [64, 62, 59, 57];
        notes.forEach((m, i) => {
          const dt = i * 0.24;
          const d = i === 3 ? 0.95 : 0.34;
          voice(s, s.t + dt, d, { f: midi(m), g: 0.18, attack: 0.025, type: "triangle", lp: 1200, lp2: 450, pan: -0.15 + i * 0.1 });
          voice(s, s.t + dt, d, { f: midi(m - 12), g: 0.11, attack: 0.03, type: "sine", pan: 0 });
        });
      },
      emote: () => {
        const s = begin("room", 0.38);
        if (!s) return;
        // 샴페인 글라스 가벼운 짠
        fmBell(s, s.t, 2680, 0.38, 0.16, 2.75, 1.8, -0.15);
        fmBell(s, s.t + 0.022, 3140, 0.34, 0.13, 2.75, 1.5, 0.15);
      },
    },
  },

  // --------------------------------------------------------------------------
  // C. 온라인 포커 프로 (PS/GG 스타일)
  // --------------------------------------------------------------------------
  {
    id: "C",
    name: "온라인 포커 프로",
    badge: "PS·GG",
    desc: "PokerStars·GG 스타일의 또렷하고 빠른 UI 클릭, '딩동' 내 차례, 깔끔한 세라믹 칩",
    play: {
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
    },
  },

  // --------------------------------------------------------------------------
  // D. 라이브 TV 중계 (WSOP 스타일)
  // --------------------------------------------------------------------------
  {
    id: "D",
    name: "라이브 TV 중계",
    badge: "방송",
    desc: "드럼롤·시네마틱 서브 임팩트·브라스 승리 스팅어가 살아 있는 파이널 테이블 중계",
    play: {
      deal: () => {
        const s = begin("hall", 0.2);
        if (!s) return;
        cardSlide(s, s.t, 0.075, { f1: 5800, f2: 1500, g: 0.4, pan: rand(-0.25, 0.25) });
        voice(s, s.t, 0.045, { f: 220, f2: 110, g: 0.12, attack: 0.002 });
      },
      flip: () => {
        const s = begin("hall", 0.24);
        if (!s) return;
        cardSlide(s, s.t, 0.08, { f1: 1500, f2: 6400, g: 0.36 });
        cardSnap(s, s.t + 0.048, 0.5, 0, 1.1);
        voice(s, s.t + 0.05, 0.09, { f: 165, f2: 88, g: 0.2, attack: 0.002 });
      },
      board: () => {
        const s = begin("hall", 0.28);
        if (!s) return;
        cardSnap(s, s.t, 0.46, 0, 1.05);
        timpaniHit(s, s.t + 0.015, 105, 0.26, 0.32);
      },
      check: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        feltKnock(s, s.t, 0.68, -0.08, 0.92);
        feltKnock(s, s.t + 0.125, 0.62, 0.08, 0.98);
      },
      call: () => {
        const s = begin("hall", 0.26);
        if (!s) return;
        chipHit(s, s.t, "clay", 0.64, -0.1, 0.95);
        chipHit(s, s.t + 0.06, "clay", 0.58, 0.1, 1.0);
        timpaniHit(s, s.t + 0.01, 120, 0.18, 0.2);
      },
      raise: () => {
        const s = begin("hall", 0.32);
        if (!s) return;
        timpaniHit(s, s.t, 96, 0.32, 0.34);
        chipCascade(s, s.t + 0.02, "clay", 8, 0.36, 0.5, -0.3, 0.3, true);
        brassNote(s, s.t + 0.06, midi(62), 0.28, 0.12, 0);
      },
      allin: () => {
        const s = begin("hall", 0.44);
        if (!s) return;
        // 방송용 시네마틱 서브 임팩트 + 브라스 히트 + 칩 산사태
        voice(s, s.t, 0.72, { f: 92, f2: 36, g: 0.48, attack: 0.005, type: "sine" });
        burst(s, s.t, 0.32, { f: 1800, f2: 420, q: 0.8, g: 0.34, attack: 0.003, pink: true });
        brassNote(s, s.t + 0.02, midi(50), 0.62, 0.2, -0.25);
        brassNote(s, s.t + 0.02, midi(57), 0.62, 0.18, 0.25);
        chipCascade(s, s.t + 0.06, "clay", 18, 0.72, 0.46, -0.65, 0.65, true);
      },
      fold: () => {
        const s = begin("hall", 0.24);
        if (!s) return;
        burst(s, s.t, 0.18, { f: 2400, f2: 320, q: 1.0, g: 0.36, attack: 0.02, pink: true });
        cardSlide(s, s.t + 0.02, 0.14, { f1: 3600, f2: 900, g: 0.26 });
      },
      myturn: () => {
        const s = begin("hall", 0.32);
        if (!s) return;
        fmBell(s, s.t, midi(69), 0.32, 0.2, 2.0, 1.3, -0.15);
        fmBell(s, s.t + 0.1, midi(76), 0.45, 0.24, 2.0, 1.1, 0.15);
      },
      hurry: () => {
        const s = begin("room", 0.22);
        if (!s) return;
        timpaniHit(s, s.t, 130, 0.12, 0.32);
        burst(s, s.t, 0.014, { f: 3400, q: 2.5, g: 0.36, attack: 0.001 });
        timpaniHit(s, s.t + 0.14, 155, 0.12, 0.36);
      },
      showdown: () => {
        const s = begin("hall", 0.48);
        if (!s) return;
        // 방송 드럼롤 -> 시네마틱 브라스 히트
        for (let i = 0; i < 16; i += 1) {
          const u = i / 15;
          const dt = i * 0.058;
          timpaniHit(s, s.t + dt, 85 + u * 22, 0.16, 0.12 + u * 0.28, (i % 2 === 0 ? -1 : 1) * 0.25);
          burst(s, s.t + dt, 0.04, { f: 3200, q: 1.2, g: 0.08 + u * 0.18, attack: 0.002 });
        }
        const hitT = s.t + 0.96;
        voice(s, hitT, 0.85, { f: 98, f2: 40, g: 0.48, attack: 0.004 });
        brassNote(s, hitT, midi(57), 0.85, 0.2, -0.35);
        brassNote(s, hitT, midi(64), 0.85, 0.18, 0.35);
        burst(s, hitT, 0.65, { f: 6500, f2: 2600, q: 0.6, g: 0.22, attack: 0.004 });
      },
      pot: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        chipCascade(s, s.t, "clay", 26, 1.32, 0.48, -0.75, 0.75, true);
        padChord(s, s.t + 0.15, [62, 69, 74], 1.2, 0.12, 0.28, 1800);
      },
      win: () => {
        const s = begin("hall", 0.48);
        if (!s) return;
        timpaniHit(s, s.t, 98, 0.32, 0.36);
        timpaniHit(s, s.t + 0.24, 130.8, 0.55, 0.42);
        brassNote(s, s.t + 0.02, midi(62), 0.24, 0.18, -0.2);
        brassNote(s, s.t + 0.14, midi(66), 0.24, 0.18, 0.2);
        brassNote(s, s.t + 0.26, midi(69), 0.32, 0.2, -0.15);
        brassNote(s, s.t + 0.44, midi(74), 1.35, 0.24, 0);
        brassNote(s, s.t + 0.44, midi(62), 1.35, 0.2, -0.4);
        brassNote(s, s.t + 0.44, midi(69), 1.35, 0.18, 0.4);
        burst(s, s.t + 0.44, 0.9, { f: 7400, f2: 3200, q: 0.5, g: 0.18, attack: 0.01 });
      },
      lose: () => {
        const s = begin("hall", 0.46);
        if (!s) return;
        timpaniHit(s, s.t, 92, 0.4, 0.32);
        brassNote(s, s.t, midi(57), 0.42, 0.16, -0.2);
        brassNote(s, s.t + 0.34, midi(56), 0.42, 0.16, 0.2);
        brassNote(s, s.t + 0.68, midi(52), 1.1, 0.18, 0);
        voice(s, s.t + 0.68, 1.05, { f: midi(40), g: 0.22, attack: 0.04, type: "sine" });
      },
      emote: () => {
        const s = begin("hall", 0.3);
        if (!s) return;
        brassNote(s, s.t, midi(74), 0.12, 0.14, -0.15);
        brassNote(s, s.t + 0.08, midi(79), 0.2, 0.16, 0.15);
      },
    },
  },

  // --------------------------------------------------------------------------
  // E. 부드러운 모던 UI
  // --------------------------------------------------------------------------
  {
    id: "E",
    name: "부드러운 모던 UI",
    badge: "모던",
    desc: "매트 글래스 터치감과 둥근 필터 펄스, 오래 들어도 편안한 세련된 UI",
    play: {
      deal: () => {
        const s = begin("room", 0.22);
        if (!s) return;
        burst(s, s.t, 0.075, { f: 2600, f2: 1100, q: 0.9, g: 0.24, attack: 0.018, pink: true, pan: rand(-0.2, 0.2) });
        voice(s, s.t + 0.012, 0.06, { f: 420, f2: 280, g: 0.12, attack: 0.008, type: "sine" });
      },
      flip: () => {
        const s = begin("room", 0.22);
        if (!s) return;
        burst(s, s.t, 0.07, { f: 1200, f2: 3400, q: 1.0, g: 0.2, attack: 0.016, pink: true });
        voice(s, s.t + 0.02, 0.08, { f: 520, f2: 780, g: 0.14, attack: 0.01, type: "sine" });
      },
      board: () => {
        const s = begin("room", 0.24);
        if (!s) return;
        chipHit(s, s.t, "matte", 0.45, 0, 0.88);
        voice(s, s.t + 0.01, 0.09, { f: 240, f2: 150, g: 0.18, attack: 0.006, type: "sine" });
      },
      check: () => {
        const s = begin("room", 0.2);
        if (!s) return;
        chipHit(s, s.t, "matte", 0.38, -0.08, 0.72);
        chipHit(s, s.t + 0.105, "matte", 0.34, 0.08, 0.78);
      },
      call: () => {
        const s = begin("room", 0.24);
        if (!s) return;
        chipHit(s, s.t, "matte", 0.5, -0.1, 1.0);
        chipHit(s, s.t + 0.06, "matte", 0.46, 0.1, 1.12);
      },
      raise: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        [0, 2, 4, 7].forEach((semi, i) => {
          const dt = i * 0.048;
          chipHit(s, s.t + dt, "matte", 0.42 - i * 0.04, -0.25 + i * 0.16, 0.95 + i * 0.08);
          voice(s, s.t + dt, 0.16, { f: midi(69 + semi), g: 0.11, attack: 0.006, type: "sine", pan: -0.2 + i * 0.13 });
        });
      },
      allin: () => {
        const s = begin("hall", 0.36);
        if (!s) return;
        voice(s, s.t, 0.48, { f: 130, f2: 65, g: 0.26, attack: 0.025, type: "sine" });
        chipCascade(s, s.t + 0.03, "matte", 12, 0.52, 0.42, -0.45, 0.45, false);
        padChord(s, s.t + 0.04, [65, 72, 76], 0.65, 0.14, 0.12, 1900);
      },
      fold: () => {
        const s = begin("room", 0.2);
        if (!s) return;
        burst(s, s.t, 0.14, { f: 2200, f2: 620, q: 0.8, g: 0.2, attack: 0.025, pink: true });
        voice(s, s.t, 0.14, { f: 380, f2: 210, g: 0.11, attack: 0.015, type: "sine" });
      },
      myturn: () => {
        const s = begin("hall", 0.3);
        if (!s) return;
        voice(s, s.t, 0.32, { f: midi(72), g: 0.18, attack: 0.012, type: "sine", pan: -0.1 });
        voice(s, s.t + 0.11, 0.44, { f: midi(79), g: 0.2, attack: 0.014, type: "sine", pan: 0.1 });
        voice(s, s.t + 0.11, 0.38, { f: midi(91), g: 0.06, attack: 0.02, type: "sine", pan: 0.14 });
      },
      hurry: () => {
        const s = begin("room", 0.18);
        if (!s) return;
        voice(s, s.t, 0.075, { f: 980, f2: 920, g: 0.16, attack: 0.005, type: "sine" });
        voice(s, s.t + 0.14, 0.075, { f: 1120, f2: 1050, g: 0.14, attack: 0.005, type: "sine" });
      },
      showdown: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        padChord(s, s.t, [60, 67, 71], 0.72, 0.12, 0.35, 1600);
        voice(s, s.t + 0.65, 0.65, { f: midi(72), g: 0.2, attack: 0.015, type: "sine", pan: -0.18 });
        voice(s, s.t + 0.68, 0.72, { f: midi(79), g: 0.18, attack: 0.015, type: "sine", pan: 0.18 });
      },
      pot: () => {
        const s = begin("hall", 0.34);
        if (!s) return;
        chipCascade(s, s.t, "matte", 18, 1.05, 0.42, -0.6, 0.6, false);
        [72, 76, 79, 84].forEach((m, i) => {
          voice(s, s.t + 0.15 + i * 0.18, 0.45, { f: midi(m), g: 0.1, attack: 0.02, type: "sine", pan: -0.4 + i * 0.26 });
        });
      },
      win: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        const notes = [69, 73, 76, 80, 81];
        notes.forEach((m, i) => {
          fmBell(s, s.t + i * 0.1, midi(m), 0.95, 0.15, 2.0, 0.55, -0.35 + i * 0.18);
        });
        padChord(s, s.t + 0.12, [57, 64, 69], 1.45, 0.13, 0.25, 1800);
      },
      lose: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        [69, 67, 64].forEach((m, i) => {
          voice(s, s.t + i * 0.25, i === 2 ? 0.9 : 0.38, {
            f: midi(m),
            g: 0.16,
            attack: 0.025,
            type: "sine",
            pan: -0.15 + i * 0.15,
          });
        });
      },
      emote: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        voice(s, s.t, 0.11, { f: 480, f2: 960, g: 0.2, attack: 0.008, type: "sine" });
        voice(s, s.t + 0.055, 0.14, { f: 960, f2: 1280, g: 0.13, attack: 0.008, type: "sine" });
      },
    },
  },

  // --------------------------------------------------------------------------
  // F. 레트로 8비트 아케이드
  // --------------------------------------------------------------------------
  {
    id: "F",
    name: "레트로 8비트 아케이드",
    badge: "8-BIT",
    desc: "칩튠 펄스파·노이즈 퍼커션·아르페지오 팡파레로 즐기는 오락실 포커",
    play: {
      deal: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.045, { f: 4200, f2: 1200, q: 1.5, g: 0.26, attack: 0.001 });
        voice(s, s.t, 0.05, { f: 980, f2: 340, g: 0.16, attack: 0.001, type: "square" });
      },
      flip: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.04, { f: 440, f2: 880, g: 0.16, attack: 0.001, type: "square" });
        voice(s, s.t + 0.04, 0.06, { f: 880, f2: 1320, g: 0.15, attack: 0.001, type: "square" });
      },
      board: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        burst(s, s.t, 0.032, { f: 2600, q: 1.0, g: 0.28, attack: 0.001 });
        voice(s, s.t + 0.015, 0.075, { f: 260, f2: 130, g: 0.24, attack: 0.001, type: "triangle" });
      },
      check: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.035, { f: 340, f2: 220, g: 0.2, attack: 0.001, type: "square" });
        voice(s, s.t + 0.09, 0.035, { f: 420, f2: 280, g: 0.18, attack: 0.001, type: "square" });
      },
      call: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.06, { f: midi(83), g: 0.16, attack: 0.001, type: "square" });
        voice(s, s.t + 0.055, 0.14, { f: midi(88), g: 0.16, attack: 0.001, type: "square" });
      },
      raise: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        [72, 76, 79, 84, 88].forEach((m, i) => {
          voice(s, s.t + i * 0.045, 0.065, { f: midi(m), g: 0.16, attack: 0.001, type: "square", pan: -0.25 + i * 0.12 });
        });
      },
      allin: () => {
        const s = begin("close", 0.1, 0.85);
        if (!s) return;
        [60, 64, 67, 72, 76, 79, 84, 88].forEach((m, i) => {
          voice(s, s.t + i * 0.042, 0.075, { f: midi(m), g: 0.17, attack: 0.001, type: "square" });
        });
        voice(s, s.t, 0.45, { f: 140, f2: 520, g: 0.22, attack: 0.01, type: "triangle" });
        burst(s, s.t + 0.28, 0.26, { f: 1800, f2: 400, q: 0.8, g: 0.25, attack: 0.002 });
      },
      fold: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.14, { f: 620, f2: 180, g: 0.16, attack: 0.002, type: "square" });
      },
      myturn: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.08, { f: midi(79), g: 0.16, attack: 0.001, type: "square" });
        voice(s, s.t + 0.085, 0.16, { f: midi(84), g: 0.18, attack: 0.001, type: "square" });
      },
      hurry: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.042, { f: 1568, g: 0.16, attack: 0.001, type: "square" });
        voice(s, s.t + 0.085, 0.042, { f: 1976, g: 0.16, attack: 0.001, type: "square" });
      },
      showdown: () => {
        const s = begin("close", 0.08, 0.85);
        if (!s) return;
        for (let i = 0; i < 10; i += 1) {
          burst(s, s.t + i * 0.06, 0.03, { f: 2200 + i * 180, q: 1.5, g: 0.16 + i * 0.015, attack: 0.001 });
          voice(s, s.t + i * 0.06, 0.045, { f: midi(55 + i), g: 0.16, attack: 0.001, type: "triangle" });
        }
        [72, 76, 79].forEach((m, i) => {
          voice(s, s.t + 0.62, 0.48, { f: midi(m), g: 0.14, attack: 0.002, type: "square", pan: -0.25 + i * 0.25 });
        });
      },
      pot: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        for (let i = 0; i < 14; i += 1) {
          const dt = i * 0.068;
          const base = 81 + (i % 4) * 2;
          voice(s, s.t + dt, 0.045, { f: midi(base), g: 0.14, attack: 0.001, type: "square", pan: -0.5 + (i / 13) });
          voice(s, s.t + dt + 0.028, 0.055, { f: midi(base + 5), g: 0.12, attack: 0.001, type: "square", pan: -0.5 + (i / 13) });
        }
      },
      win: () => {
        const s = begin("close", 0.08, 0.85);
        if (!s) return;
        const mel: Array<[number, number, number]> = [
          [72, 0.0, 0.09],
          [76, 0.09, 0.09],
          [79, 0.18, 0.09],
          [84, 0.27, 0.22],
          [79, 0.5, 0.1],
          [84, 0.62, 0.62],
        ];
        for (const [m, dt, len] of mel) {
          voice(s, s.t + dt, len, { f: midi(m), g: 0.17, attack: 0.002, type: "square", pan: -0.1 });
          voice(s, s.t + dt, len, { f: midi(m - 12), g: 0.16, attack: 0.002, type: "triangle", pan: 0.1 });
        }
      },
      lose: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        const mel: Array<[number, number, number]> = [
          [71, 0.0, 0.16],
          [70, 0.17, 0.16],
          [69, 0.34, 0.16],
          [68, 0.51, 0.55],
        ];
        for (const [m, dt, len] of mel) {
          voice(s, s.t + dt, len, { f: midi(m), f2: dt > 0.4 ? midi(m - 2) : undefined, g: 0.17, attack: 0.002, type: "square" });
          voice(s, s.t + dt, len, { f: midi(m - 12), g: 0.15, attack: 0.002, type: "triangle" });
        }
      },
      emote: () => {
        const s = begin("none", 0, 0.85);
        if (!s) return;
        voice(s, s.t, 0.05, { f: midi(76), f2: midi(88), g: 0.16, attack: 0.001, type: "square" });
        voice(s, s.t + 0.06, 0.08, { f: midi(83), f2: midi(91), g: 0.16, attack: 0.001, type: "square" });
      },
    },
  },

  // --------------------------------------------------------------------------
  // G. 재즈 라운지 벨·마림바
  // --------------------------------------------------------------------------
  {
    id: "G",
    name: "재즈 라운지 벨·마림바",
    badge: "재즈",
    desc: "비브라폰·우드 마림바·브러시 스네어와 재즈 7th 화음의 고급 라운지 감성",
    play: {
      deal: () => {
        const s = begin("room", 0.32);
        if (!s) return;
        // 재즈 브러시 스네어 쓸기
        burst(s, s.t, 0.095, { f: 5600, f2: 2400, q: 0.8, g: 0.28, attack: 0.022, pan: rand(-0.25, 0.25) });
        marimbaHit(s, s.t + 0.02, midi(74), 0.09, 0.1, 0.1);
      },
      flip: () => {
        const s = begin("room", 0.32);
        if (!s) return;
        burst(s, s.t, 0.065, { f: 2200, f2: 6400, q: 0.9, g: 0.24, attack: 0.015 });
        marimbaHit(s, s.t + 0.03, midi(79), 0.14, 0.18, 0.06);
      },
      board: () => {
        const s = begin("room", 0.3);
        if (!s) return;
        burst(s, s.t, 0.02, { f: 3400, q: 2.2, g: 0.3, attack: 0.001 });
        marimbaHit(s, s.t + 0.012, midi(62), 0.18, 0.26, 0);
      },
      check: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        marimbaHit(s, s.t, midi(57), 0.11, 0.26, -0.1);
        marimbaHit(s, s.t + 0.115, midi(60), 0.11, 0.24, 0.1);
      },
      call: () => {
        const s = begin("room", 0.32);
        if (!s) return;
        marimbaHit(s, s.t, midi(69), 0.18, 0.24, -0.12);
        marimbaHit(s, s.t + 0.065, midi(72), 0.24, 0.24, 0.12);
        chipHit(s, s.t + 0.01, "wood", 0.28, 0, 1.15);
      },
      raise: () => {
        const s = begin("room", 0.36);
        if (!s) return;
        [67, 71, 74, 77, 81].forEach((m, i) => {
          marimbaHit(s, s.t + i * 0.048, midi(m), 0.26, 0.22, -0.3 + i * 0.15);
        });
      },
      allin: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        // 재즈 심벌 스웰 + 비브라폰 9th 코드
        burst(s, s.t, 0.58, { f: 7800, f2: 3400, q: 0.55, g: 0.2, attack: 0.08 });
        [60, 64, 67, 71, 74].forEach((m, i) => {
          fmBell(s, s.t + 0.03 + i * 0.025, midi(m), 0.72, 0.14, 3.0, 0.9, -0.4 + i * 0.2);
        });
        chipCascade(s, s.t + 0.08, "wood", 10, 0.48, 0.34, -0.4, 0.4, false);
      },
      fold: () => {
        const s = begin("room", 0.3);
        if (!s) return;
        burst(s, s.t, 0.14, { f: 4200, f2: 1100, q: 0.8, g: 0.22, attack: 0.025 });
        marimbaHit(s, s.t + 0.02, midi(64), 0.16, 0.16, -0.1);
        marimbaHit(s, s.t + 0.085, midi(59), 0.18, 0.14, 0.1);
      },
      myturn: () => {
        const s = begin("room", 0.38);
        if (!s) return;
        fmBell(s, s.t, midi(74), 0.36, 0.2, 3.0, 0.7, -0.14);
        fmBell(s, s.t + 0.11, midi(79), 0.48, 0.22, 3.0, 0.65, 0.14);
      },
      hurry: () => {
        const s = begin("close", 0.18);
        if (!s) return;
        // 재즈 하이햇 칙칙
        burst(s, s.t, 0.032, { f: 8800, q: 1.8, g: 0.32, attack: 0.001 });
        burst(s, s.t + 0.13, 0.024, { f: 9600, q: 2.2, g: 0.26, attack: 0.001 });
      },
      showdown: () => {
        const s = begin("hall", 0.4);
        if (!s) return;
        // 업라이트 베이스 워킹 + 브러시 롤 + 재즈 코드
        [45, 48, 50, 52].forEach((m, i) => {
          voice(s, s.t + i * 0.18, 0.22, { f: midi(m), g: 0.28, attack: 0.008, type: "triangle", lp: 580 });
          burst(s, s.t + i * 0.18, 0.12, { f: 5200, q: 0.9, g: 0.12 + i * 0.03, attack: 0.02 });
        });
        [64, 67, 71, 74].forEach((m, i) => {
          fmBell(s, s.t + 0.76 + i * 0.02, midi(m), 0.85, 0.15, 3.0, 0.8, -0.3 + i * 0.2);
        });
      },
      pot: () => {
        const s = begin("room", 0.38);
        if (!s) return;
        const scale = [67, 69, 71, 74, 76, 79, 81, 83, 86];
        scale.forEach((m, i) => {
          marimbaHit(s, s.t + i * 0.075, midi(m), 0.32, 0.18, -0.5 + (i / 8));
          if (i % 2 === 0) chipHit(s, s.t + i * 0.075 + 0.02, "clay", 0.24, -0.4 + (i / 8) * 0.8);
        });
      },
      win: () => {
        const s = begin("hall", 0.45);
        if (!s) return;
        // 재즈 Maj13 마무리 케이던스
        const grace = [67, 71, 74, 76, 79, 83];
        grace.forEach((m, i) => {
          fmBell(s, s.t + i * 0.075, midi(m), 1.05, 0.15, 3.0, 0.75, -0.4 + i * 0.16);
        });
        voice(s, s.t + 0.38, 1.2, { f: midi(48), g: 0.24, attack: 0.02, type: "triangle", lp: 520 });
        burst(s, s.t + 0.38, 0.85, { f: 8200, f2: 3600, q: 0.6, g: 0.14, attack: 0.02 });
      },
      lose: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        // 블루지 m7b5 하강
        [69, 67, 63, 62].forEach((m, i) => {
          fmBell(s, s.t + i * 0.22, midi(m), i === 3 ? 0.95 : 0.34, 0.16, 3.0, 0.65, -0.2 + i * 0.13);
        });
        voice(s, s.t + 0.66, 0.95, { f: midi(50), g: 0.18, attack: 0.02, type: "triangle", lp: 420 });
      },
      emote: () => {
        const s = begin("room", 0.34);
        if (!s) return;
        marimbaHit(s, s.t, midi(79), 0.12, 0.18, -0.1);
        fmBell(s, s.t + 0.055, midi(86), 0.26, 0.16, 3.0, 0.7, 0.12);
      },
    },
  },

  // --------------------------------------------------------------------------
  // H. ASMR 고현실 클로즈업
  // --------------------------------------------------------------------------
  {
    id: "H",
    name: "ASMR 고현실 클로즈업",
    badge: "ASMR",
    desc: "초근접 바이노럴 종이결·손톱 톡톡·도자기 칩 미세 공명의 극사실 사운드",
    play: {
      deal: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        // 좌->우 미세 종이 마찰
        cardSlide(s, s.t, 0.11, { f1: 7600, f2: 2400, g: 0.44, pan: -0.35, crisp: 1.35 });
        burst(s, s.t + 0.045, 0.055, { f: 5200, f2: 1800, q: 1.8, g: 0.24, attack: 0.01, pan: 0.32 });
      },
      flip: () => {
        const s = begin("close", 0.12);
        if (!s) return;
        // 카드 모서리 구부림 + 탄성 스냅
        burst(s, s.t, 0.048, { f: 6800, f2: 9200, q: 2.0, g: 0.26, attack: 0.012, pan: -0.15 });
        cardSnap(s, s.t + 0.042, 0.52, 0.12, 1.35);
        cardFeltLand(s, s.t + 0.088, 0.32, 0.15);
      },
      board: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        cardSlide(s, s.t, 0.045, { f1: 6400, f2: 2600, g: 0.28, pan: -0.2, crisp: 1.25 });
        cardSnap(s, s.t + 0.036, 0.42, 0, 1.2);
        cardFeltLand(s, s.t + 0.052, 0.56, 0.08);
      },
      check: () => {
        const s = begin("close", 0.16);
        if (!s) return;
        // 손톱 끝 + 패딩 너클 초근접 톡톡
        burst(s, s.t, 0.006, { f: 5400, q: 3.0, g: 0.34, attack: 0.001, pan: -0.18 });
        feltKnock(s, s.t + 0.003, 0.58, -0.18, 1.05);
        burst(s, s.t + 0.125, 0.006, { f: 5800, q: 3.0, g: 0.3, attack: 0.001, pan: 0.18 });
        feltKnock(s, s.t + 0.128, 0.52, 0.18, 1.12);
      },
      call: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        chipHit(s, s.t, "ceramic", 0.58, -0.28, 0.96);
        chipHit(s, s.t + 0.058, "ceramic", 0.52, 0.24, 1.04);
        burst(s, s.t + 0.015, 0.055, { f: 1400, q: 0.9, g: 0.18, attack: 0.01, pink: true });
      },
      raise: () => {
        const s = begin("close", 0.16);
        if (!s) return;
        // 칩 리플(손가락으로 칩 섞는 듯한 촤르륵)
        for (let i = 0; i < 9; i += 1) {
          const u = i / 8;
          const pan = -0.45 + u * 0.9;
          chipHit(s, s.t + i * 0.028 + rand(0, 0.006), "ceramic", 0.44 - u * 0.1, pan, 0.95 + u * 0.12);
        }
      },
      allin: () => {
        const s = begin("close", 0.18);
        if (!s) return;
        // 울 펠트 위로 묵직하게 칩 밀기 + 촘촘한 도자기 칩 산사태
        burst(s, s.t, 0.42, { f: 2200, f2: 780, q: 0.7, g: 0.38, attack: 0.04, pink: true, pan: -0.2 });
        chipCascade(s, s.t + 0.05, "ceramic", 22, 0.68, 0.48, -0.75, 0.75, true);
      },
      fold: () => {
        const s = begin("close", 0.12);
        if (!s) return;
        cardSlide(s, s.t, 0.16, { f1: 4800, f2: 1100, g: 0.36, pan: -0.35, crisp: 1.15 });
        cardSlide(s, s.t + 0.045, 0.13, { f1: 3200, f2: 900, g: 0.24, pan: 0.28, crisp: 0.9 });
      },
      myturn: () => {
        const s = begin("room", 0.32);
        if (!s) return;
        // 글래스 하프 섬세한 배음 울림
        voice(s, s.t, 0.48, { f: midi(81), g: 0.15, attack: 0.035, type: "sine", pan: -0.22 });
        voice(s, s.t + 0.12, 0.56, { f: midi(88), g: 0.14, attack: 0.04, type: "sine", pan: 0.22 });
      },
      hurry: () => {
        const s = begin("close", 0.1);
        if (!s) return;
        // 기계식 손목시계 이스케이프먼트 '틱-톡'
        burst(s, s.t, 0.004, { f: 7800, q: 4.5, g: 0.5, attack: 0.001, pan: -0.2 });
        voice(s, s.t, 0.015, { f: 3400, g: 0.12, attack: 0.001, pan: -0.2 });
        burst(s, s.t + 0.14, 0.004, { f: 6600, q: 4.5, g: 0.42, attack: 0.001, pan: 0.2 });
        voice(s, s.t + 0.14, 0.015, { f: 2850, g: 0.1, attack: 0.001, pan: 0.2 });
      },
      showdown: () => {
        const s = begin("close", 0.18);
        if (!s) return;
        // 카드 덱 리플 셔플 후 양쪽 카드 오픈
        for (let i = 0; i < 12; i += 1) {
          cardSnap(s, s.t + i * 0.034, 0.28 + i * 0.015, -0.5 + (i / 11), 1.15 + i * 0.02);
        }
        cardSlide(s, s.t + 0.52, 0.12, { f1: 5800, f2: 1800, g: 0.36, pan: -0.3 });
        cardFeltLand(s, s.t + 0.64, 0.52, -0.25);
        cardSlide(s, s.t + 0.72, 0.12, { f1: 5800, f2: 1800, g: 0.36, pan: 0.3 });
        cardFeltLand(s, s.t + 0.84, 0.52, 0.25);
      },
      pot: () => {
        const s = begin("close", 0.18);
        if (!s) return;
        chipCascade(s, s.t, "ceramic", 30, 1.38, 0.46, -0.82, 0.82, true);
        chipStack(s, s.t + 1.32, "ceramic", 4, 0.36, 0.45, 0.65);
      },
      win: () => {
        const s = begin("hall", 0.45);
        if (!s) return;
        // 싱잉볼 하모닉 블룸 + 깔끔한 칩 스택
        const bowl = [528, 1056, 1588, 2116];
        bowl.forEach((f, i) => {
          voice(s, s.t + i * 0.02, 1.65 - i * 0.18, {
            f,
            g: 0.16 / (i + 1),
            attack: 0.04 + i * 0.02,
            type: "sine",
            pan: -0.25 + i * 0.16,
          });
        });
        chipStack(s, s.t + 0.22, "ceramic", 5, 0.32, -0.4, 0.4);
      },
      lose: () => {
        const s = begin("room", 0.32);
        if (!s) return;
        cardSlide(s, s.t, 0.22, { f1: 2800, f2: 720, g: 0.28, pan: -0.2 });
        voice(s, s.t + 0.08, 0.85, { f: 392, f2: 349, g: 0.12, attack: 0.08, type: "sine", pan: 0.1 });
        voice(s, s.t + 0.24, 0.85, { f: 293.66, g: 0.11, attack: 0.1, type: "sine", pan: -0.1 });
      },
      emote: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        chipHit(s, s.t, "ceramic", 0.42, -0.15, 1.18);
        voice(s, s.t + 0.025, 0.09, { f: 720, f2: 1180, g: 0.14, attack: 0.004, type: "sine", pan: 0.15 });
      },
    },
  },

  // --------------------------------------------------------------------------
  // I. 판타지 게임 차임
  // --------------------------------------------------------------------------
  {
    id: "I",
    name: "판타지 게임 차임",
    badge: "판타지",
    desc: "신비로운 하프·크리스탈 벨·에테리얼 쉬머와 영웅적 마법 승전고",
    play: {
      deal: () => {
        const s = begin("hall", 0.36);
        if (!s) return;
        burst(s, s.t, 0.085, { f: 6200, f2: 2600, q: 1.4, g: 0.24, attack: 0.015, pan: rand(-0.25, 0.25) });
        fmBell(s, s.t + 0.01, midi(86), 0.16, 0.1, 2.5, 1.4, 0.1);
      },
      flip: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        [74, 81, 86].forEach((m, i) => {
          fmBell(s, s.t + i * 0.026, midi(m), 0.22, 0.11, 2.0, 1.2, -0.15 + i * 0.15);
        });
      },
      board: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        chipHit(s, s.t, "crystal", 0.44, 0, 0.85);
        timpaniHit(s, s.t + 0.01, 130, 0.22, 0.2);
      },
      check: () => {
        const s = begin("hall", 0.34);
        if (!s) return;
        chipHit(s, s.t, "wood", 0.46, -0.1, 0.9);
        chipHit(s, s.t + 0.11, "wood", 0.42, 0.1, 1.0);
      },
      call: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        chipHit(s, s.t, "crystal", 0.48, -0.12, 0.96);
        chipHit(s, s.t + 0.065, "crystal", 0.44, 0.12, 1.12);
      },
      raise: () => {
        const s = begin("hall", 0.44);
        if (!s) return;
        [72, 74, 79, 84, 86].forEach((m, i) => {
          fmBell(s, s.t + i * 0.044, midi(m), 0.36, 0.14, 2.75, 1.5, -0.35 + i * 0.18);
        });
      },
      allin: () => {
        const s = begin("hall", 0.52);
        if (!s) return;
        // 마법 공명 징 + 크리스탈 폭포
        timpaniHit(s, s.t, 74, 0.65, 0.38);
        fmBell(s, s.t, midi(50), 0.78, 0.2, 1.414, 2.6, 0);
        chipCascade(s, s.t + 0.05, "crystal", 12, 0.62, 0.42, -0.6, 0.6, false);
      },
      fold: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        burst(s, s.t, 0.22, { f: 3600, f2: 680, q: 1.6, g: 0.22, attack: 0.03 });
        fmBell(s, s.t, midi(76), 0.22, 0.1, 2.0, 0.8, -0.1);
        fmBell(s, s.t + 0.07, midi(71), 0.26, 0.08, 2.0, 0.6, 0.1);
      },
      myturn: () => {
        const s = begin("hall", 0.46);
        if (!s) return;
        fmBell(s, s.t, midi(76), 0.38, 0.18, 2.75, 1.2, -0.16);
        fmBell(s, s.t + 0.11, midi(83), 0.52, 0.2, 2.75, 1.0, 0.16);
      },
      hurry: () => {
        const s = begin("plate", 0.28);
        if (!s) return;
        fmBell(s, s.t, midi(91), 0.09, 0.16, 2.75, 1.6, -0.1);
        fmBell(s, s.t + 0.12, midi(93), 0.09, 0.16, 2.75, 1.6, 0.1);
      },
      showdown: () => {
        const s = begin("hall", 0.54);
        if (!s) return;
        for (let i = 0; i < 8; i += 1) {
          timpaniHit(s, s.t + i * 0.085, 86 + i * 4, 0.2, 0.14 + i * 0.025, (i % 2 === 0 ? -1 : 1) * 0.2);
        }
        const arp = [62, 69, 74, 78, 81, 86];
        arp.forEach((m, i) => {
          fmBell(s, s.t + 0.68 + i * 0.045, midi(m), 0.85, 0.15, 2.0, 1.3, -0.45 + i * 0.18);
        });
      },
      pot: () => {
        const s = begin("hall", 0.48);
        if (!s) return;
        chipCascade(s, s.t, "crystal", 18, 1.18, 0.42, -0.7, 0.7, false);
        [74, 78, 81, 86, 90].forEach((m, i) => {
          fmBell(s, s.t + 0.12 + i * 0.18, midi(m), 0.55, 0.12, 2.75, 1.1, -0.4 + i * 0.2);
        });
      },
      win: () => {
        const s = begin("hall", 0.54);
        if (!s) return;
        // 판타지 하프 글리산도 + 영웅 호른
        const harp = [62, 66, 69, 74, 78, 81, 86];
        harp.forEach((m, i) => {
          fmBell(s, s.t + i * 0.055, midi(m), 0.95, 0.14, 2.0, 1.1, -0.5 + i * 0.16);
        });
        brassNote(s, s.t + 0.34, midi(62), 1.3, 0.16, -0.25);
        brassNote(s, s.t + 0.34, midi(69), 1.3, 0.16, 0.25);
        brassNote(s, s.t + 0.34, midi(74), 1.35, 0.18, 0);
      },
      lose: () => {
        const s = begin("hall", 0.52);
        if (!s) return;
        [74, 72, 69, 65].forEach((m, i) => {
          fmBell(s, s.t + i * 0.24, midi(m), i === 3 ? 1.0 : 0.42, 0.15, 2.0, 0.8, -0.2 + i * 0.13);
        });
        padChord(s, s.t + 0.48, [50, 57, 62], 1.15, 0.12, 0.2, 1100);
      },
      emote: () => {
        const s = begin("hall", 0.44);
        if (!s) return;
        [81, 86, 93].forEach((m, i) => {
          fmBell(s, s.t + i * 0.042, midi(m), 0.28, 0.13, 2.75, 1.4, -0.18 + i * 0.18);
        });
      },
    },
  },

  // --------------------------------------------------------------------------
  // J. 라스베이거스 슬롯 코인
  // --------------------------------------------------------------------------
  {
    id: "J",
    name: "라스베이거스 슬롯 코인",
    badge: "베가스",
    desc: "황금 메탈 코인 샤워·기계식 릴 클릭·화려한 잭팟 벨의 쇼타임 사운드",
    play: {
      deal: () => {
        const s = begin("plate", 0.22);
        if (!s) return;
        burst(s, s.t, 0.025, { f: 5600, q: 2.2, g: 0.38, attack: 0.001 });
        cardSnap(s, s.t + 0.015, 0.36, rand(-0.2, 0.2), 1.3);
      },
      flip: () => {
        const s = begin("plate", 0.24);
        if (!s) return;
        chipHit(s, s.t, "coin", 0.3, -0.05, 1.15);
        cardSnap(s, s.t + 0.024, 0.4, 0.08, 1.25);
      },
      board: () => {
        const s = begin("plate", 0.24);
        if (!s) return;
        // 슬롯 릴 정지 찰칵
        burst(s, s.t, 0.02, { f: 2800, q: 2.0, g: 0.45, attack: 0.001 });
        voice(s, s.t, 0.055, { f: 260, f2: 120, g: 0.32, attack: 0.001, type: "triangle" });
        chipHit(s, s.t + 0.014, "coin", 0.24, 0, 0.88);
      },
      check: () => {
        const s = begin("plate", 0.2);
        if (!s) return;
        burst(s, s.t, 0.01, { f: 4800, q: 3.0, g: 0.42, attack: 0.001, pan: -0.08 });
        voice(s, s.t, 0.032, { f: 460, f2: 310, g: 0.2, attack: 0.001, pan: -0.08 });
        burst(s, s.t + 0.1, 0.01, { f: 5200, q: 3.0, g: 0.38, attack: 0.001, pan: 0.08 });
        voice(s, s.t + 0.1, 0.032, { f: 520, f2: 350, g: 0.18, attack: 0.001, pan: 0.08 });
      },
      call: () => {
        const s = begin("plate", 0.26);
        if (!s) return;
        chipHit(s, s.t, "coin", 0.54, -0.1, 0.98);
        chipHit(s, s.t + 0.058, "coin", 0.5, 0.1, 1.08);
      },
      raise: () => {
        const s = begin("plate", 0.3);
        if (!s) return;
        chipCascade(s, s.t, "coin", 8, 0.34, 0.48, -0.3, 0.3, false);
        fmBell(s, s.t + 0.05, midi(84), 0.24, 0.14, 2.75, 1.5, 0);
      },
      allin: () => {
        const s = begin("plate", 0.38);
        if (!s) return;
        // 잭팟 벨 + 코인 폭포
        for (let i = 0; i < 4; i += 1) {
          fmBell(s, s.t + i * 0.065, midi(84 + i * 2), 0.22, 0.18, 2.75, 1.9, -0.2 + i * 0.13);
        }
        chipCascade(s, s.t + 0.06, "coin", 20, 0.68, 0.46, -0.65, 0.65, false);
      },
      fold: () => {
        const s = begin("plate", 0.2);
        if (!s) return;
        burst(s, s.t, 0.14, { f: 3400, f2: 750, q: 1.2, g: 0.32, attack: 0.015 });
        voice(s, s.t, 0.12, { f: 340, f2: 140, g: 0.15, attack: 0.005, type: "triangle" });
      },
      myturn: () => {
        const s = begin("plate", 0.32);
        if (!s) return;
        // 카지노 데스크 벨 '딩-딩'
        fmBell(s, s.t, 2093, 0.28, 0.2, 2.76, 2.0, -0.08);
        fmBell(s, s.t + 0.11, 2637, 0.38, 0.22, 2.76, 1.8, 0.08);
      },
      hurry: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        for (let i = 0; i < 3; i += 1) {
          burst(s, s.t + i * 0.065, 0.008, { f: 6200, q: 3.5, g: 0.4, attack: 0.001 });
          voice(s, s.t + i * 0.065, 0.03, { f: 1480 + i * 180, g: 0.14, attack: 0.001, type: "triangle" });
        }
      },
      showdown: () => {
        const s = begin("plate", 0.36);
        if (!s) return;
        // 룰렛/슬롯 휠 가속 클릭 -> 벨 히트
        let cursor = s.t;
        for (let i = 0; i < 12; i += 1) {
          burst(s, cursor, 0.012, { f: 4200 + i * 240, q: 2.5, g: 0.32, attack: 0.001, pan: (i % 2 === 0 ? -1 : 1) * 0.2 });
          voice(s, cursor, 0.03, { f: 520 + i * 75, g: 0.14, attack: 0.001, type: "triangle" });
          cursor += 0.075 - i * 0.003;
        }
        fmBell(s, cursor + 0.03, midi(84), 0.72, 0.24, 2.76, 2.0, -0.2);
        fmBell(s, cursor + 0.05, midi(88), 0.72, 0.22, 2.76, 1.8, 0.2);
      },
      pot: () => {
        const s = begin("plate", 0.36);
        if (!s) return;
        // 라스베이거스 메탈 코인 대량 배출 샤워
        chipCascade(s, s.t, "coin", 34, 1.48, 0.46, -0.75, 0.75, false);
      },
      win: () => {
        const s = begin("plate", 0.42);
        if (!s) return;
        // 잭팟 벨 연타 + 코인 샤워 + 쇼타임 신스
        for (let i = 0; i < 6; i += 1) {
          fmBell(s, s.t + i * 0.095, midi(84 + (i % 2 === 0 ? 0 : 4)), 0.35, 0.18, 2.76, 1.9, (i % 2 === 0 ? -1 : 1) * 0.25);
        }
        brassNote(s, s.t + 0.3, midi(72), 1.15, 0.16, -0.3);
        brassNote(s, s.t + 0.3, midi(76), 1.15, 0.15, 0);
        brassNote(s, s.t + 0.3, midi(79), 1.15, 0.16, 0.3);
        chipCascade(s, s.t + 0.2, "coin", 18, 1.25, 0.36, -0.7, 0.7, false);
      },
      lose: () => {
        const s = begin("plate", 0.32);
        if (!s) return;
        // 쇼타임 아쉬운 와-와-와아 하강
        const notes = [65, 64, 63, 62];
        notes.forEach((m, i) => {
          const d = i === 3 ? 0.65 : 0.2;
          voice(s, s.t + i * 0.21, d, {
            f: midi(m),
            f2: i === 3 ? midi(m - 1.5) : undefined,
            g: 0.18,
            attack: 0.015,
            type: "sawtooth",
            lp: 1600,
            lp2: 520,
            q: 2.2,
          });
        });
      },
      emote: () => {
        const s = begin("plate", 0.26);
        if (!s) return;
        chipHit(s, s.t, "coin", 0.42, -0.1, 1.2);
        fmBell(s, s.t + 0.04, midi(91), 0.24, 0.18, 2.76, 1.6, 0.12);
      },
    },
  },

  // --------------------------------------------------------------------------
  // K. 미니멀 틱
  // --------------------------------------------------------------------------
  {
    id: "K",
    name: "미니멀 틱",
    badge: "미니멀",
    desc: "극도로 절제된 마이크로 클릭과 순음 펄스, 장시간 멀티테이블 집중용",
    play: {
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
    },
  },

  // --------------------------------------------------------------------------
  // L. 우드 블록·타악기
  // --------------------------------------------------------------------------
  {
    id: "L",
    name: "우드 블록·타악기",
    badge: "어쿠스틱",
    desc: "우드 블록·칼림바·봉고·쉐이커 중심의 따뜻하고 유기적인 어쿠스틱 타악",
    play: {
      deal: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        // 카바사/쉐이커 짧게 쉭
        burst(s, s.t, 0.068, { f: 6800, f2: 3400, q: 1.5, g: 0.32, attack: 0.012, pan: rand(-0.2, 0.2) });
        chipHit(s, s.t + 0.014, "wood", 0.26, 0.05, 1.45);
      },
      flip: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        burst(s, s.t, 0.055, { f: 3400, f2: 7200, q: 1.4, g: 0.26, attack: 0.01 });
        chipHit(s, s.t + 0.028, "wood", 0.44, 0, 1.32);
      },
      board: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        chipHit(s, s.t, "wood", 0.58, 0, 0.92);
        voice(s, s.t + 0.006, 0.08, { f: 210, f2: 155, g: 0.26, attack: 0.002 });
      },
      check: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        // 클라베스 똑똑
        chipHit(s, s.t, "wood", 0.56, -0.1, 1.15);
        chipHit(s, s.t + 0.11, "wood", 0.52, 0.1, 1.24);
      },
      call: () => {
        const s = begin("room", 0.28);
        if (!s) return;
        chipHit(s, s.t, "wood", 0.54, -0.12, 1.0);
        chipHit(s, s.t + 0.062, "wood", 0.5, 0.12, 1.18);
      },
      raise: () => {
        const s = begin("room", 0.3);
        if (!s) return;
        // 봉고 + 우드블록 리듬 필
        const pitches = [0.85, 1.0, 1.18, 1.35, 1.5];
        pitches.forEach((p, i) => {
          chipHit(s, s.t + i * 0.05, "wood", 0.48, -0.3 + i * 0.15, p);
        });
        voice(s, s.t, 0.14, { f: 220, f2: 145, g: 0.26, attack: 0.002 });
      },
      allin: () => {
        const s = begin("hall", 0.36);
        if (!s) return;
        // 젬베/타이코 묵직한 타격 + 나무 타악기 와르르
        timpaniHit(s, s.t, 94, 0.45, 0.42);
        burst(s, s.t, 0.18, { f: 5200, f2: 2400, q: 1.0, g: 0.26, attack: 0.01 });
        chipCascade(s, s.t + 0.04, "wood", 14, 0.58, 0.46, -0.55, 0.55, false);
      },
      fold: () => {
        const s = begin("room", 0.24);
        if (!s) return;
        burst(s, s.t, 0.14, { f: 5200, f2: 1800, q: 1.3, g: 0.26, attack: 0.02 });
        voice(s, s.t + 0.02, 0.11, { f: 280, f2: 140, g: 0.2, attack: 0.004 });
      },
      myturn: () => {
        const s = begin("room", 0.34);
        if (!s) return;
        // 칼림바 따뜻한 2음
        marimbaHit(s, s.t, midi(72), 0.32, 0.24, -0.1);
        marimbaHit(s, s.t + 0.11, midi(79), 0.42, 0.24, 0.1);
      },
      hurry: () => {
        const s = begin("close", 0.14);
        if (!s) return;
        chipHit(s, s.t, "wood", 0.48, -0.1, 1.55);
        chipHit(s, s.t + 0.12, "wood", 0.44, 0.1, 1.72);
      },
      showdown: () => {
        const s = begin("room", 0.36);
        if (!s) return;
        for (let i = 0; i < 10; i += 1) {
          const dt = i * 0.068;
          voice(s, s.t + dt, 0.1, { f: 180 + (i % 2) * 55 + i * 8, f2: 120 + i * 5, g: 0.18 + i * 0.02, attack: 0.002, pan: (i % 2 === 0 ? -1 : 1) * 0.25 });
          burst(s, s.t + dt, 0.025, { f: 4200, q: 1.8, g: 0.12 + i * 0.015, attack: 0.001 });
        }
        timpaniHit(s, s.t + 0.72, 115, 0.38, 0.36);
        chipHit(s, s.t + 0.72, "wood", 0.62, 0, 1.25);
      },
      pot: () => {
        const s = begin("room", 0.34);
        if (!s) return;
        chipCascade(s, s.t, "wood", 16, 1.05, 0.42, -0.65, 0.65, false);
        [72, 74, 76, 79, 81, 84].forEach((m, i) => {
          marimbaHit(s, s.t + 0.14 + i * 0.14, midi(m), 0.34, 0.18, -0.45 + i * 0.18);
        });
      },
      win: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        const notes: Array<[number, number]> = [
          [67, 0],
          [72, 0.09],
          [76, 0.18],
          [79, 0.27],
          [84, 0.38],
        ];
        notes.forEach(([m, dt], i) => {
          marimbaHit(s, s.t + dt, midi(m), 0.65, 0.24, -0.3 + i * 0.15);
        });
        timpaniHit(s, s.t + 0.38, 130.8, 0.55, 0.32);
        burst(s, s.t + 0.38, 0.28, { f: 6800, f2: 3200, q: 1.2, g: 0.2, attack: 0.01 });
      },
      lose: () => {
        const s = begin("room", 0.36);
        if (!s) return;
        [67, 64, 60].forEach((m, i) => {
          marimbaHit(s, s.t + i * 0.23, midi(m), i === 2 ? 0.68 : 0.3, 0.22, -0.15 + i * 0.15);
        });
        voice(s, s.t + 0.46, 0.45, { f: 165, f2: 110, g: 0.22, attack: 0.005 });
      },
      emote: () => {
        const s = begin("room", 0.26);
        if (!s) return;
        chipHit(s, s.t, "wood", 0.46, -0.1, 1.35);
        chipHit(s, s.t + 0.065, "wood", 0.46, 0.1, 1.75);
      },
    },
  },

  // --------------------------------------------------------------------------
  // M. 앰비언트 패드 승리음
  // --------------------------------------------------------------------------
  {
    id: "M",
    name: "앰비언트 패드 승리음",
    badge: "앰비언트",
    desc: "몽환적 아날로그 패드와 깊은 공간감, 여운이 남는 시네마틱 힐링 사운드",
    play: {
      deal: () => {
        const s = begin("hall", 0.38);
        if (!s) return;
        burst(s, s.t, 0.11, { f: 3200, f2: 960, q: 0.8, g: 0.24, attack: 0.025, pink: true, pan: rand(-0.3, 0.3) });
      },
      flip: () => {
        const s = begin("hall", 0.4);
        if (!s) return;
        burst(s, s.t, 0.1, { f: 1100, f2: 3800, q: 0.9, g: 0.22, attack: 0.025, pink: true });
        voice(s, s.t + 0.02, 0.18, { f: midi(74), g: 0.1, attack: 0.03, type: "sine" });
      },
      board: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        cardFeltLand(s, s.t, 0.44, 0);
        voice(s, s.t, 0.22, { f: midi(50), g: 0.14, attack: 0.025, type: "sine" });
      },
      check: () => {
        const s = begin("hall", 0.36);
        if (!s) return;
        feltKnock(s, s.t, 0.42, -0.1, 0.85);
        feltKnock(s, s.t + 0.13, 0.38, 0.1, 0.92);
      },
      call: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        chipHit(s, s.t, "matte", 0.36, -0.12, 0.85);
        voice(s, s.t, 0.26, { f: midi(69), g: 0.12, attack: 0.025, type: "sine", pan: -0.12 });
        voice(s, s.t + 0.075, 0.32, { f: midi(74), g: 0.12, attack: 0.03, type: "sine", pan: 0.12 });
      },
      raise: () => {
        const s = begin("hall", 0.48);
        if (!s) return;
        padChord(s, s.t, [62, 69, 76], 0.56, 0.14, 0.12, 1800);
        chipStack(s, s.t + 0.04, "matte", 4, 0.34, -0.25, 0.25);
      },
      allin: () => {
        const s = begin("hall", 0.58);
        if (!s) return;
        voice(s, s.t, 0.78, { f: 110, f2: 55, g: 0.32, attack: 0.06, type: "sine" });
        padChord(s, s.t + 0.04, [57, 64, 69, 76], 0.82, 0.18, 0.18, 2400);
        burst(s, s.t + 0.04, 0.55, { f: 1200, f2: 3600, q: 0.8, g: 0.16, attack: 0.25, pink: true });
      },
      fold: () => {
        const s = begin("hall", 0.44);
        if (!s) return;
        burst(s, s.t, 0.24, { f: 1800, f2: 420, q: 0.7, g: 0.22, attack: 0.05, pink: true });
        voice(s, s.t, 0.28, { f: midi(62), f2: midi(57), g: 0.1, attack: 0.04, type: "sine" });
      },
      myturn: () => {
        const s = begin("hall", 0.52);
        if (!s) return;
        voice(s, s.t, 0.48, { f: midi(71), g: 0.15, attack: 0.03, type: "sine", pan: -0.18 });
        voice(s, s.t + 0.13, 0.62, { f: midi(78), g: 0.16, attack: 0.035, type: "sine", pan: 0.18 });
      },
      hurry: () => {
        const s = begin("hall", 0.42);
        if (!s) return;
        // 깊은 소나 펄스
        voice(s, s.t, 0.26, { f: 784, g: 0.16, attack: 0.008, type: "sine" });
        voice(s, s.t + 0.02, 0.24, { f: 392, g: 0.1, attack: 0.012, type: "sine" });
      },
      showdown: () => {
        const s = begin("hall", 0.6);
        if (!s) return;
        padChord(s, s.t, [52, 59, 66], 0.85, 0.15, 0.45, 1600);
        voice(s, s.t + 0.75, 0.95, { f: midi(40), g: 0.24, attack: 0.05, type: "sine" });
        padChord(s, s.t + 0.75, [59, 64, 71, 76], 1.05, 0.16, 0.16, 2600);
      },
      pot: () => {
        const s = begin("hall", 0.54);
        if (!s) return;
        padChord(s, s.t, [62, 69, 74], 1.35, 0.13, 0.3, 1900);
        [74, 78, 81, 86, 90, 93].forEach((m, i) => {
          voice(s, s.t + 0.1 + i * 0.16, 0.65, { f: midi(m), g: 0.1, attack: 0.025, type: "sine", pan: -0.55 + i * 0.22 });
        });
      },
      win: () => {
        const s = begin("hall", 0.64);
        if (!s) return;
        // 웅장하고 따뜻한 앰비언트 Maj9 블룸 패드
        voice(s, s.t, 1.9, { f: midi(48), g: 0.22, attack: 0.22, type: "sine" });
        padChord(s, s.t + 0.04, [60, 67, 71, 74, 76], 1.85, 0.2, 0.38, 2800);
        [79, 83, 86, 91].forEach((m, i) => {
          fmBell(s, s.t + 0.24 + i * 0.18, midi(m), 1.05, 0.1, 2.0, 0.45, -0.4 + i * 0.27);
        });
      },
      lose: () => {
        const s = begin("hall", 0.6);
        if (!s) return;
        padChord(s, s.t, [57, 64, 67], 0.9, 0.15, 0.22, 1300);
        padChord(s, s.t + 0.55, [53, 60, 64], 1.3, 0.15, 0.28, 950);
      },
      emote: () => {
        const s = begin("hall", 0.48);
        if (!s) return;
        voice(s, s.t, 0.32, { f: midi(79), f2: midi(84), g: 0.13, attack: 0.02, type: "sine", pan: -0.15 });
        voice(s, s.t + 0.07, 0.38, { f: midi(86), g: 0.12, attack: 0.025, type: "sine", pan: 0.15 });
      },
    },
  },
];

type Picks = Record<EventId, SetId>;

const DEFAULT_PICKS: Picks = {
  deal: "A",
  flip: "A",
  board: "A",
  check: "A",
  call: "A",
  raise: "A",
  allin: "A",
  fold: "A",
  myturn: "A",
  hurry: "A",
  showdown: "A",
  pot: "A",
  win: "A",
  lose: "A",
  emote: "B",
};

const VALID_SET_IDS = new Set<SetId>(SOUND_SETS.map((s) => s.id));
const SET_MAP: Record<SetId, SoundSet> = SOUND_SETS.reduce((acc, item) => {
  acc[item.id] = item;
  return acc;
}, {} as Record<SetId, SoundSet>);

function loadPicks(): Picks {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PICKS };
    const parsed = JSON.parse(raw) as Partial<Record<EventId, string>>;
    const next: Picks = { ...DEFAULT_PICKS };
    for (const ev of EVENTS) {
      const val = parsed[ev.id];
      if (val && VALID_SET_IDS.has(val as SetId)) {
        next[ev.id] = val as SetId;
      }
    }
    return next;
  } catch {
    return { ...DEFAULT_PICKS };
  }
}

// ============================================================================
// 메인 페이지 컴포넌트
// ============================================================================

export default function HoldemSoundPickerPage() {
  const [picks, setPicks] = useState<Picks>(DEFAULT_PICKS);
  const [hydrated, setHydrated] = useState(false);
  const [volume, setVolume] = useState<number>(85);
  const [playingCell, setPlayingCell] = useState<string | null>(null);
  const [demoTarget, setDemoTarget] = useState<SetId | "MIX" | null>(null);
  const [copied, setCopied] = useState(false);

  const demoTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPicks(loadPicks());
    setHydrated(true);
    setMasterVol(0.85);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(picks));
    } catch {
      // localStorage 저장 실패 시 무시
    }
  }, [picks, hydrated]);

  const stopDemo = useCallback(() => {
    if (demoTimerRef.current !== null) {
      window.clearTimeout(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    setDemoTarget(null);
  }, []);

  useEffect(() => {
    return () => {
      if (demoTimerRef.current !== null) window.clearTimeout(demoTimerRef.current);
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const handleVolumeChange = (nextPct: number) => {
    const clamped = clamp(nextPct, 0, 100);
    setVolume(clamped);
    setMasterVol(clamped / 100);
  };

  const triggerCell = useCallback((setId: SetId, eventId: EventId) => {
    const s = SET_MAP[setId];
    if (!s) return;
    s.play[eventId]();
    const key = `${eventId}:${setId}`;
    setPlayingCell(key);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setPlayingCell((prev) => (prev === key ? null : prev));
    }, 520);
  }, []);

  const startDemo = useCallback(
    (target: SetId | "MIX") => {
      if (demoTarget === target) {
        stopDemo();
        return;
      }
      stopDemo();
      setDemoTarget(target);
      let idx = 0;
      const step = () => {
        if (idx >= EVENTS.length) {
          demoTimerRef.current = null;
          setDemoTarget(null);
          return;
        }
        const ev = EVENTS[idx];
        const sid = target === "MIX" ? picks[ev.id] : target;
        triggerCell(sid, ev.id);
        idx += 1;
        demoTimerRef.current = window.setTimeout(step, 900);
      };
      step();
    },
    [demoTarget, picks, stopDemo, triggerCell],
  );

  const selectSingle = (eventId: EventId, setId: SetId) => {
    setPicks((prev) => ({ ...prev, [eventId]: setId }));
  };

  const selectWholeSet = (setId: SetId) => {
    const next = {} as Picks;
    for (const ev of EVENTS) next[ev.id] = setId;
    setPicks(next);
  };

  const summaryText = useMemo(
    () => EVENTS.map((ev) => `${ev.id}=${picks[ev.id]}`).join(", "),
    [picks],
  );

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(summaryText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = summaryText;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main
      style={{
        minHeight: "100vh",
        backgroundColor: "#12151f",
        color: "#eef2ff",
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif',
        padding: "14px 12px 96px",
        boxSizing: "border-box",
      }}
    >
      <style>{`
        .hsg-scroll::-webkit-scrollbar { height: 10px; }
        .hsg-scroll::-webkit-scrollbar-track { background: #141826; border-radius: 6px; }
        .hsg-scroll::-webkit-scrollbar-thumb { background: #2c3550; border-radius: 6px; }
        .hsg-scroll::-webkit-scrollbar-thumb:hover { background: #3e4b70; }
        .hsg-btn:active { transform: scale(0.96); }
      `}</style>

      {/* 상단 헤더 + 마스터 볼륨 */}
      <header
        style={{
          maxWidth: 1480,
          margin: "0 auto 14px",
          background: "linear-gradient(135deg, #191e2e 0%, #141824 100%)",
          border: "1px solid #262e45",
          borderRadius: 16,
          padding: "16px 16px 14px",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <div>
            <h1
              style={{
                margin: 0,
                fontSize: "clamp(1.25rem, 4vw, 1.65rem)",
                fontWeight: 800,
                letterSpacing: "-0.02em",
                color: "#f8fafc",
              }}
            >
              홀덤 효과음 고르기 (제미나이)
            </h1>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: 13,
                color: "#9aa6c4",
                lineHeight: 1.45,
              }}
            >
              15개 이벤트 × {SOUND_SETS.length}개 세트 · 순수 Web Audio 합성(리버브·스테레오·모달 공진) · 가로로 밀어 비교하세요
            </p>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              backgroundColor: "#10131d",
              border: "1px solid #242c42",
              borderRadius: 12,
              padding: "8px 12px",
              minHeight: 48,
            }}
          >
            <label
              htmlFor="hsg-master-vol"
              style={{
                fontSize: 13,
                fontWeight: 700,
                color: "#cbd5f5",
                whiteSpace: "nowrap",
              }}
            >
              마스터 볼륨
            </label>
            <input
              id="hsg-master-vol"
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(e) => handleVolumeChange(Number(e.target.value))}
              style={{
                width: 130,
                accentColor: "#34d399",
                cursor: "pointer",
                height: 24,
              }}
            />
            <span
              style={{
                minWidth: 40,
                textAlign: "right",
                fontSize: 13,
                fontWeight: 700,
                color: "#34d399",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {volume}%
            </span>
            {demoTarget !== null && (
              <button
                type="button"
                className="hsg-btn"
                onClick={stopDemo}
                style={{
                  minHeight: 36,
                  padding: "0 12px",
                  borderRadius: 8,
                  border: "1px solid #ef4444",
                  backgroundColor: "rgba(239, 68, 68, 0.16)",
                  color: "#fca5a5",
                  fontWeight: 700,
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                시연 중지
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 매트릭스 테이블 */}
      <section
        style={{
          maxWidth: 1480,
          margin: "0 auto 18px",
          borderRadius: 16,
          border: "1px solid #252d43",
          backgroundColor: "#161a27",
          overflow: "hidden",
        }}
      >
        <div
          className="hsg-scroll"
          style={{
            overflowX: "auto",
            WebkitOverflowScrolling: "touch",
          }}
        >
          <table
            style={{
              borderCollapse: "separate",
              borderSpacing: 0,
              width: "max-content",
              minWidth: "100%",
            }}
          >
            <thead>
              <tr>
                <th
                  style={{
                    position: "sticky",
                    left: 0,
                    zIndex: 4,
                    backgroundColor: "#181d2c",
                    borderBottom: "1px solid #28314a",
                    borderRight: "2px solid #2c3654",
                    padding: "14px 12px",
                    textAlign: "left",
                    verticalAlign: "bottom",
                    minWidth: 136,
                    maxWidth: 152,
                    boxShadow: "4px 0 12px rgba(0,0,0,0.35)",
                  }}
                >
                  <div style={{ fontSize: 14, fontWeight: 800, color: "#f8fafc" }}>
                    이벤트 ({EVENTS.length})
                  </div>
                  <div style={{ fontSize: 11, color: "#8e9bb8", marginTop: 4 }}>
                    재생 버튼으로 듣고 라디오로 선택
                  </div>
                </th>

                {SOUND_SETS.map((set) => {
                  const isDemoing = demoTarget === set.id;
                  const countSelected = EVENTS.filter((ev) => picks[ev.id] === set.id).length;
                  return (
                    <th
                      key={set.id}
                      style={{
                        backgroundColor: isDemoing ? "#1b2838" : "#181d2c",
                        borderBottom: "1px solid #28314a",
                        borderRight: "1px solid #232b40",
                        padding: "12px 10px",
                        textAlign: "left",
                        verticalAlign: "top",
                        minWidth: 176,
                        maxWidth: 192,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          marginBottom: 4,
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            fontSize: 14,
                            fontWeight: 800,
                            color: "#f8fafc",
                          }}
                        >
                          <span
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: 24,
                              height: 24,
                              borderRadius: 7,
                              backgroundColor: set.id === "A" ? "#334155" : "#1e3a5f",
                              color: set.id === "A" ? "#e2e8f0" : "#7dd3fc",
                              fontSize: 12,
                              fontWeight: 800,
                            }}
                          >
                            {set.id}
                          </span>
                          <span style={{ lineHeight: 1.2 }}>{set.name}</span>
                        </span>
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginBottom: 6,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: 999,
                            backgroundColor: "#22293e",
                            color: "#94a3b8",
                          }}
                        >
                          {set.badge}
                        </span>
                        {countSelected > 0 && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: "2px 6px",
                              borderRadius: 999,
                              backgroundColor: "rgba(52, 211, 153, 0.16)",
                              color: "#34d399",
                            }}
                          >
                            {countSelected}개 선택됨
                          </span>
                        )}
                      </div>

                      <p
                        style={{
                          margin: "0 0 10px",
                          fontSize: 11,
                          fontWeight: 400,
                          color: "#97a3bf",
                          lineHeight: 1.38,
                          minHeight: 30,
                        }}
                      >
                        {set.desc}
                      </p>

                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        <button
                          type="button"
                          className="hsg-btn"
                          onClick={() => selectWholeSet(set.id)}
                          style={{
                            width: "100%",
                            minHeight: 44,
                            padding: "6px 8px",
                            borderRadius: 10,
                            border: "1px solid #334160",
                            backgroundColor: "#20283d",
                            color: "#e2e8f0",
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          이 세트로 전체 선택
                        </button>
                        <button
                          type="button"
                          className="hsg-btn"
                          onClick={() => startDemo(set.id)}
                          style={{
                            width: "100%",
                            minHeight: 44,
                            padding: "6px 8px",
                            borderRadius: 10,
                            border: isDemoing
                              ? "1px solid #34d399"
                              : "1px solid #2e4a44",
                            backgroundColor: isDemoing
                              ? "rgba(52, 211, 153, 0.2)"
                              : "rgba(16, 185, 129, 0.12)",
                            color: isDemoing ? "#6ee7b7" : "#34d399",
                            fontSize: 12,
                            fontWeight: 800,
                            cursor: "pointer",
                          }}
                        >
                          {isDemoing ? "■ 시연 중지" : "▶ 전체 시연"}
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {EVENTS.map((ev, rowIdx) => {
                const picked = picks[ev.id];
                const rowBg = rowIdx % 2 === 0 ? "#141824" : "#171c2b";
                return (
                  <tr key={ev.id}>
                    <th
                      scope="row"
                      style={{
                        position: "sticky",
                        left: 0,
                        zIndex: 2,
                        backgroundColor: rowBg,
                        borderBottom: "1px solid #22293e",
                        borderRight: "2px solid #2c3654",
                        padding: "10px 12px",
                        textAlign: "left",
                        boxShadow: "4px 0 12px rgba(0,0,0,0.3)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 700,
                          color: "#f1f5f9",
                          lineHeight: 1.25,
                        }}
                      >
                        {ev.label}
                      </div>
                      <div
                        style={{
                          marginTop: 4,
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 11,
                          color: "#8391b0",
                        }}
                      >
                        <span>{ev.hint}</span>
                        <span
                          style={{
                            padding: "1px 6px",
                            borderRadius: 6,
                            backgroundColor: "rgba(52, 211, 153, 0.16)",
                            color: "#34d399",
                            fontWeight: 800,
                          }}
                        >
                          {picked}
                        </span>
                      </div>
                    </th>

                    {SOUND_SETS.map((set) => {
                      const isPicked = picked === set.id;
                      const isPlaying = playingCell === `${ev.id}:${set.id}`;
                      return (
                        <td
                          key={set.id}
                          style={{
                            backgroundColor: isPlaying
                              ? "rgba(56, 189, 248, 0.18)"
                              : isPicked
                                ? "rgba(52, 211, 153, 0.09)"
                                : rowBg,
                            borderBottom: "1px solid #22293e",
                            borderRight: "1px solid #1f263a",
                            padding: "8px 10px",
                            transition: "background-color 140ms ease",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 8,
                            }}
                          >
                            <button
                              type="button"
                              className="hsg-btn"
                              aria-label={`${set.name} ${ev.label} 재생`}
                              onClick={() => triggerCell(set.id, ev.id)}
                              style={{
                                flex: 1,
                                minHeight: 44,
                                minWidth: 64,
                                borderRadius: 10,
                                border: isPlaying
                                  ? "1px solid #38bdf8"
                                  : isPicked
                                    ? "1px solid #2f6e5b"
                                    : "1px solid #2b344d",
                                backgroundColor: isPlaying
                                  ? "#0ea5e9"
                                  : "#1e2538",
                                color: isPlaying ? "#08121e" : "#e2e8f0",
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 4,
                              }}
                            >
                              <span>{isPlaying ? "♪" : "▶"}</span>
                              <span>{isPlaying ? "재생" : "듣기"}</span>
                            </button>

                            <label
                              style={{
                                minWidth: 48,
                                minHeight: 44,
                                borderRadius: 10,
                                border: isPicked
                                  ? "1px solid #34d399"
                                  : "1px solid #283149",
                                backgroundColor: isPicked
                                  ? "rgba(52, 211, 153, 0.2)"
                                  : "#1a2030",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                                gap: 4,
                                cursor: "pointer",
                                padding: "0 8px",
                                userSelect: "none",
                              }}
                            >
                              <input
                                type="radio"
                                name={`pick-${ev.id}`}
                                value={set.id}
                                checked={isPicked}
                                onChange={() => selectSingle(ev.id, set.id)}
                                style={{
                                  width: 18,
                                  height: 18,
                                  accentColor: "#34d399",
                                  cursor: "pointer",
                                  margin: 0,
                                }}
                              />
                              <span
                                style={{
                                  fontSize: 12,
                                  fontWeight: 800,
                                  color: isPicked ? "#6ee7b7" : "#8b98b8",
                                }}
                              >
                                {set.id}
                              </span>
                            </label>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 하단 내 선택 요약 + 복사 + 내 조합 시연 */}
      <section
        style={{
          maxWidth: 1480,
          margin: "0 auto",
          background: "linear-gradient(135deg, #191e2e 0%, #141825 100%)",
          border: "1px solid #273049",
          borderRadius: 16,
          padding: 16,
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            marginBottom: 10,
          }}
        >
          <h2
            style={{
              margin: 0,
              fontSize: 16,
              fontWeight: 800,
              color: "#f8fafc",
            }}
          >
            내 선택 요약
          </h2>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="hsg-btn"
              onClick={() => startDemo("MIX")}
              style={{
                minHeight: 44,
                padding: "0 16px",
                borderRadius: 10,
                border:
                  demoTarget === "MIX"
                    ? "1px solid #38bdf8"
                    : "1px solid #334a6b",
                backgroundColor:
                  demoTarget === "MIX"
                    ? "rgba(56, 189, 248, 0.2)"
                    : "rgba(56, 189, 248, 0.1)",
                color: "#7dd3fc",
                fontSize: 13,
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              {demoTarget === "MIX" ? "■ 선택 조합 시연 중지" : "▶ 내 선택 조합 시연"}
            </button>
            <button
              type="button"
              className="hsg-btn"
              onClick={handleCopy}
              style={{
                minHeight: 44,
                minWidth: 104,
                padding: "0 18px",
                borderRadius: 10,
                border: copied ? "1px solid #34d399" : "1px solid #10b981",
                backgroundColor: copied ? "#059669" : "#10b981",
                color: "#061510",
                fontSize: 14,
                fontWeight: 800,
                cursor: "pointer",
              }}
            >
              {copied ? "복사됨 ✓" : "복사"}
            </button>
          </div>
        </div>

        <div
          style={{
            backgroundColor: "#0f121b",
            border: "1px solid #242c42",
            borderRadius: 12,
            padding: "12px 14px",
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
            fontSize: 13,
            lineHeight: 1.65,
            color: "#cbd5f5",
            wordBreak: "break-word",
          }}
        >
          {summaryText}
        </div>
      </section>
    </main>
  );
}
