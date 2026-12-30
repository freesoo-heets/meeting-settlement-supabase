"use client";

import { useEffect, useRef, useState } from "react";
import { audio } from "../gameSound";
import * as A from "../holdemSound";
import * as B from "../holdemSoundV2";

const EVENTS = [
  { id: "deal", name: "카드 나눠주기", group: "카드" },
  { id: "flip", name: "내 카드 뒤집기", group: "카드" },
  { id: "board", name: "공용 카드", group: "카드" },
  { id: "check", name: "체크", group: "액션" },
  { id: "call", name: "콜", group: "액션" },
  { id: "raise", name: "레이즈", group: "액션" },
  { id: "allin", name: "올인", group: "액션" },
  { id: "fold", name: "폴드", group: "액션" },
  { id: "myturn", name: "내 차례", group: "알림" },
  { id: "hurry", name: "시간 임박", group: "알림" },
  { id: "showdown", name: "쇼다운", group: "결과" },
  { id: "pot", name: "팟 가져오기", group: "결과" },
  { id: "win", name: "승리", group: "결과" },
  { id: "lose", name: "패배", group: "결과" },
  { id: "emote", name: "이모트", group: "기타" },
] as const;

const SETS = [
  {
    code: "A",
    name: "현재 사용 중",
    desc: "기존 게임 효과음과 기본 이모트",
    color: "#9baeff",
  },
  {
    code: "B",
    name: "기존 V2",
    desc: "두 번째 합성 세트와 전용 이모트",
    color: "#80caff",
  },
  {
    code: "C",
    name: "카지노 룸",
    desc: "묵직한 칩 클랙과 카드 스냅",
    color: "#eac17b",
  },
  {
    code: "D",
    name: "온라인 포커",
    desc: "짧고 정돈된 액션과 딩동 알림",
    color: "#5eead4",
  },
  {
    code: "E",
    name: "라이브 중계",
    desc: "드럼롤과 시네마틱 임팩트",
    color: "#fb947e",
  },
  {
    code: "F",
    name: "소프트 UI",
    desc: "둥근 사인파와 부드러운 팝",
    color: "#a5b4fc",
  },
  {
    code: "G",
    name: "8비트 아케이드",
    desc: "사각파와 계단식 전자음",
    color: "#a3e635",
  },
  {
    code: "H",
    name: "재즈 라운지",
    desc: "따뜻한 마림바와 재즈 화음",
    color: "#f9bd78",
  },
  {
    code: "I",
    name: "테이블 ASMR",
    desc: "종이 마찰과 섬세한 칩 질감",
    color: "#b4d1b5",
  },
  {
    code: "J",
    name: "판타지 RPG",
    desc: "반짝이는 차임과 마법 코인",
    color: "#d8b4fe",
  },
  {
    code: "K",
    name: "라스베이거스",
    desc: "슬롯 벨과 쏟아지는 코인",
    color: "#facc66",
  },
  {
    code: "L",
    name: "미니멀 틱",
    desc: "게임에 집중하는 작은 신호음",
    color: "#a8b4c9",
  },
  {
    code: "M",
    name: "우드 퍼커션",
    desc: "나무 블록과 손으로 치는 리듬",
    color: "#e7a881",
  },
  {
    code: "N",
    name: "앰비언트",
    desc: "공기감 있는 패드와 잔잔한 여운",
    color: "#8bd8ef",
  },
] as const;

type EventId = (typeof EVENTS)[number]["id"];
type SetCode = (typeof SETS)[number]["code"];
type SynthCode = Exclude<SetCode, "A" | "B">;
type Picks = Record<EventId, SetCode>;
type SoundMap = Record<EventId, () => void>;
type Playing = { code: SetCode; event: EventId };

const STORAGE_KEY = "holdemSoundPick";
const DEFAULT_VOLUME = 0.7;
const DEMO_INTERVAL = 900;

const DEFAULT_PICKS = Object.fromEntries(
  EVENTS.map(({ id }) => [id, "A"]),
) as Picks;

const LONG_EVENTS = new Set<EventId>(["showdown", "pot", "win", "lose"]);

const rand = (min: number, max: number) =>
  min + Math.random() * (max - min);

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

let masterVolume = DEFAULT_VOLUME;

type Master = {
  ac: AudioContext;
  input: GainNode;
  volume: GainNode;
};

let master: Master | null = null;

const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

function getMaster(ac: AudioContext): Master {
  if (master && master.ac === ac) return master;

  const input = ac.createGain();
  const compressor = ac.createDynamicsCompressor();
  const volume = ac.createGain();

  input.gain.value = 0.78;
  compressor.threshold.value = -13;
  compressor.knee.value = 8;
  compressor.ratio.value = 10;
  compressor.attack.value = 0.002;
  compressor.release.value = 0.085;
  volume.gain.value = masterVolume;

  input.connect(compressor);
  compressor.connect(volume);
  volume.connect(ac.destination);

  master = { ac, input, volume };
  return master;
}

function setMasterVolume(value: number) {
  masterVolume = clamp(value, 0, 1);
  if (!master || master.ac.state === "closed") return;

  const { ac, volume } = master;
  volume.gain.cancelScheduledValues(ac.currentTime);
  volume.gain.setTargetAtTime(masterVolume, ac.currentTime, 0.008);
}

type SoundContext = {
  ac: AudioContext;
  out: GainNode;
  t: number;
  limit: number;
};

function startSound(event: EventId): SoundContext | null {
  const ac = audio();
  if (!ac || ac.state === "closed" || masterVolume <= 0) return null;

  const bus = getMaster(ac);
  const t = ac.currentTime + 0.008;
  const limit = LONG_EVENTS.has(event) ? 1.965 : 0.865;
  const out = ac.createGain();

  out.gain.setValueAtTime(1, t);
  out.gain.setValueAtTime(1, t + limit - 0.015);
  out.gain.linearRampToValueAtTime(0, t + limit);
  out.connect(bus.input);

  return { ac, out, t, limit };
}

function getNoiseBuffer(ac: AudioContext) {
  const cached = noiseBuffers.get(ac);
  if (cached) return cached;

  const buffer = ac.createBuffer(
    1,
    Math.ceil(ac.sampleRate * 2.1),
    ac.sampleRate,
  );

  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }

  noiseBuffers.set(ac, buffer);
  return buffer;
}

function connectPosition(
  c: SoundContext,
  node: AudioNode,
  pan: number,
) {
  if (pan !== 0 && typeof c.ac.createStereoPanner === "function") {
    const panner = c.ac.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    node.connect(panner);
    panner.connect(c.out);
  } else {
    node.connect(c.out);
  }
}

function envelope(
  c: SoundContext,
  at: number,
  duration: number,
  gain: number,
  attack: number,
  hold: number,
  pan: number,
) {
  const node = c.ac.createGain();
  const a = Math.min(attack, duration * 0.65);
  const h = Math.min(hold, Math.max(0, duration - a - 0.001));
  const peak = Math.max(0.00001, gain);
  const end = at + duration;

  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(peak, at + a);

  if (h > 0) {
    node.gain.setValueAtTime(peak, at + a + h);
  }

  node.gain.exponentialRampToValueAtTime(
    Math.max(0.000001, peak * 0.002),
    end,
  );
  node.gain.setValueAtTime(0, end + 0.0001);

  connectPosition(c, node, pan);
  return node;
}

type ToneOptions = {
  end?: number;
  wave?: OscillatorType;
  attack?: number;
  hold?: number;
  pan?: number;
  detune?: number;
};

function tone(
  c: SoundContext,
  offset: number,
  frequency: number,
  duration: number,
  gain: number,
  options: ToneOptions = {},
) {
  const d = Math.min(duration, c.limit - offset);
  if (d < 0.002 || gain <= 0) return;

  const at = c.t + offset;
  const osc = c.ac.createOscillator();
  const maxFrequency = c.ac.sampleRate * 0.46;

  osc.type = options.wave ?? "sine";
  osc.detune.value = options.detune ?? 0;
  osc.frequency.setValueAtTime(
    clamp(frequency, 20, maxFrequency),
    at,
  );

  if (options.end !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(
      clamp(options.end, 20, maxFrequency),
      at + d,
    );
  }

  const gainNode = envelope(
    c,
    at,
    d,
    gain,
    options.attack ?? 0.002,
    options.hold ?? 0,
    options.pan ?? 0,
  );

  osc.connect(gainNode);
  osc.start(at);
  osc.stop(at + d);
}

type NoiseOptions = {
  end?: number;
  q?: number;
  attack?: number;
  hold?: number;
  pan?: number;
  type?: BiquadFilterType;
};

function noise(
  c: SoundContext,
  offset: number,
  frequency: number,
  duration: number,
  gain: number,
  options: NoiseOptions = {},
) {
  const d = Math.min(duration, c.limit - offset);
  if (d < 0.002 || gain <= 0) return;

  const at = c.t + offset;
  const source = c.ac.createBufferSource();
  const buffer = getNoiseBuffer(c.ac);
  const filter = c.ac.createBiquadFilter();
  const maxFrequency = c.ac.sampleRate * 0.46;

  source.buffer = buffer;

  filter.type = options.type ?? "bandpass";
  filter.Q.value = options.q ?? 1;
  filter.frequency.setValueAtTime(
    clamp(frequency, 30, maxFrequency),
    at,
  );

  if (options.end !== undefined) {
    filter.frequency.exponentialRampToValueAtTime(
      clamp(options.end, 30, maxFrequency),
      at + d,
    );
  }

  const gainNode = envelope(
    c,
    at,
    d,
    gain,
    options.attack ?? 0.001,
    options.hold ?? 0,
    options.pan ?? 0,
  );

  source.connect(filter);
  filter.connect(gainNode);
  source.start(
    at,
    Math.random() * Math.max(0, buffer.duration - d - 0.002),
    d,
  );
  source.stop(at + d);
}

function swish(
  c: SoundContext,
  t: number,
  duration: number,
  from: number,
  to: number,
  gain: number,
  pan = 0,
) {
  noise(c, t, from, duration, gain, {
    end: to,
    q: 0.75,
    attack: duration * 0.32,
    hold: duration * 0.08,
    pan,
  });
}

function chip(
  c: SoundContext,
  t: number,
  frequency = 2350,
  gain = 0.4,
  pan = 0,
  ring = 0.085,
) {
  noise(c, t, frequency * 1.65, 0.016, gain * 1.25, {
    q: 2.8,
    pan,
    attack: 0.0005,
  });
  tone(c, t, frequency, ring, gain * 0.27, {
    end: frequency * 0.985,
    attack: 0.0007,
    pan,
  });
  tone(c, t, frequency * 1.48, ring * 0.65, gain * 0.15, {
    attack: 0.0005,
    pan,
  });
  tone(c, t, frequency * 0.39, 0.032, gain * 0.12, {
    wave: "triangle",
    pan,
  });
}

function knock(
  c: SoundContext,
  t: number,
  frequency: number,
  gain: number,
  pan = 0,
) {
  noise(c, t, frequency * 2.6, 0.037, gain * 1.3, {
    type: "lowpass",
    q: 0.7,
    pan,
  });
  tone(c, t, frequency * 1.25, 0.075, gain * 0.65, {
    end: frequency * 0.82,
    pan,
    attack: 0.001,
  });
}

function snap(
  c: SoundContext,
  t: number,
  gain = 0.45,
  pan = 0,
) {
  noise(c, t, 5600, 0.012, gain, {
    q: 0.8,
    attack: 0.0004,
    pan,
  });
  noise(c, t + 0.003, 1550, 0.032, gain * 0.85, {
    q: 1.7,
    end: 800,
    pan,
  });
  tone(c, t, 620, 0.038, gain * 0.23, {
    end: 255,
    pan,
  });
}

function bell(
  c: SoundContext,
  t: number,
  frequency: number,
  duration: number,
  gain: number,
  pan = 0,
) {
  const partials = [
    [1, 1, 1],
    [2.01, 0.34, 0.72],
    [2.76, 0.16, 0.48],
    [4.12, 0.09, 0.32],
  ];

  partials.forEach(([ratio, level, length]) => {
    tone(c, t, frequency * ratio, duration * length, gain * level, {
      attack: 0.002,
      pan,
    });
  });
}

function sequence(
  c: SoundContext,
  notes: readonly number[],
  gap: number,
  duration: number,
  gain: number,
  wave: OscillatorType = "sine",
  start = 0,
) {
  notes.forEach((midi, i) => {
    tone(
      c,
      start + i * gap,
      hz(midi),
      i === notes.length - 1 ? duration * 1.3 : duration,
      gain,
      { wave },
    );
  });
}

function chord(
  c: SoundContext,
  notes: readonly number[],
  t: number,
  duration: number,
  gain: number,
  wave: OscillatorType = "sine",
  attack = 0.015,
) {
  notes.forEach((midi, i) => {
    tone(c, t, hz(midi), duration, gain, {
      wave,
      attack,
      pan: (i - (notes.length - 1) / 2) * 0.15,
    });
  });
}

function chipRun(
  c: SoundContext,
  count: number,
  duration: number,
  base: number,
  gain: number,
  start = 0,
  spread = 0.45,
) {
  for (let i = 0; i < count; i += 1) {
    const k = i / Math.max(1, count - 1);
    const t = start + duration * k + (i === 0 ? 0 : rand(0, 0.008));

    chip(
      c,
      t,
      base * rand(0.84, 1.22),
      gain * rand(0.72, 1) * (1 - k * 0.35),
      (k * 2 - 1) * spread,
      rand(0.045, 0.09),
    );
  }
}

function drum(
  c: SoundContext,
  t: number,
  frequency: number,
  gain: number,
  duration = 0.25,
) {
  tone(c, t, frequency * 2.4, duration, gain, {
    end: frequency * 0.72,
    attack: 0.001,
  });
  tone(c, t, frequency * 1.1, duration * 0.9, gain * 0.48, {
    end: frequency * 0.8,
  });
  noise(c, t, 1800, 0.04, gain * 0.6, {
    end: 350,
    q: 0.7,
  });
}

// C · 실제 카지노 테이블
function casino(c: SoundContext, event: EventId) {
  switch (event) {
    case "deal":
      swish(c, 0, 0.095, 6300, 1250, 0.34, -0.18);
      snap(c, 0.073, 0.39, 0.12);
      break;
    case "flip":
      snap(c, 0, 0.29);
      swish(c, 0.012, 0.105, 950, 6900, 0.37);
      snap(c, 0.105, 0.46);
      break;
    case "board":
      for (let i = 0; i < 3; i += 1) {
        swish(c, i * 0.065, 0.065, 5000, 1300, 0.26, (i - 1) * 0.3);
        snap(c, i * 0.065 + 0.048, 0.32, (i - 1) * 0.3);
      }
      break;
    case "check":
      knock(c, 0, 285, 0.46);
      knock(c, 0.118, 255, 0.4);
      break;
    case "call":
      chip(c, 0, 2130, 0.56);
      chip(c, 0.032, 2750, 0.28);
      knock(c, 0.008, 180, 0.18);
      break;
    case "raise":
      chipRun(c, 6, 0.19, 2400, 0.45);
      knock(c, 0.206, 210, 0.24);
      break;
    case "allin":
      swish(c, 0, 0.52, 2200, 720, 0.33);
      chipRun(c, 17, 0.54, 2250, 0.39, 0.012, 0.65);
      knock(c, 0.56, 155, 0.38);
      break;
    case "fold":
      snap(c, 0, 0.26);
      swish(c, 0.008, 0.225, 4600, 490, 0.36, -0.38);
      break;
    case "myturn":
      bell(c, 0, hz(76), 0.38, 0.2);
      bell(c, 0.15, hz(72), 0.47, 0.19);
      break;
    case "hurry":
      chip(c, 0, 3100, 0.35);
      chip(c, 0.125, 3400, 0.36);
      break;
    case "showdown":
      for (let i = 0; i < 4; i += 1) {
        swish(c, i * 0.13, 0.11, 900, 6100, 0.27);
        snap(c, i * 0.13 + 0.085, 0.4);
      }
      knock(c, 0.54, 135, 0.48);
      break;
    case "pot":
      swish(c, 0, 0.83, 3400, 650, 0.33);
      chipRun(c, 26, 0.86, 2480, 0.36, 0, 0.8);
      chip(c, 0.94, 1980, 0.47);
      break;
    case "win":
      chipRun(c, 7, 0.27, 2430, 0.33);
      [67, 71, 74, 79].forEach((m, i) =>
        bell(c, 0.14 + i * 0.105, hz(m), 0.78, 0.16),
      );
      break;
    case "lose":
      swish(c, 0, 0.35, 3000, 380, 0.24);
      sequence(c, [62, 58, 55], 0.16, 0.45, 0.16, "triangle");
      break;
    case "emote":
      chip(c, 0, 1960, 0.3);
      bell(c, 0.06, hz(81), 0.22, 0.14);
      break;
  }
}

// D · 짧은 온라인 포커 UI
function online(c: SoundContext, event: EventId) {
  const click = (t: number, f: number, g = 0.32) => {
    noise(c, t, f * 2.5, 0.012, g, { q: 1.2 });
    tone(c, t, f, 0.035, g * 0.45, {
      end: f * 0.78,
      wave: "triangle",
      attack: 0.0008,
    });
  };

  const token = (t: number, f: number, g = 0.36) => {
    chip(c, t, f, g, 0, 0.052);
    tone(c, t, 480, 0.03, g * 0.2, { end: 320 });
  };

  switch (event) {
    case "deal":
      click(0, 1260, 0.48);
      noise(c, 0.004, 4300, 0.03, 0.2, { end: 1700 });
      break;
    case "flip":
      click(0, 830);
      swish(c, 0.006, 0.056, 1400, 5300, 0.22);
      click(0.05, 1710, 0.33);
      break;
    case "board":
      click(0, 1120, 0.4);
      click(0.059, 1440, 0.34);
      click(0.118, 1650, 0.33);
      break;
    case "check":
      knock(c, 0, 390, 0.36);
      knock(c, 0.091, 380, 0.32);
      break;
    case "call":
      token(0, 2700, 0.53);
      break;
    case "raise":
      [2120, 2420, 2750, 3080].forEach((f, i) =>
        token(i * 0.038, f, 0.38),
      );
      break;
    case "allin":
      swish(c, 0, 0.25, 1100, 4300, 0.19);
      for (let i = 0; i < 8; i += 1) {
        token(i * 0.034, 1900 + i * 175, 0.31);
      }
      tone(c, 0.27, 240, 0.18, 0.21, { end: 115 });
      break;
    case "fold":
      swish(c, 0, 0.11, 4900, 650, 0.32);
      click(0.082, 480, 0.2);
      break;
    case "myturn":
      tone(c, 0, hz(79), 0.29, 0.24, { attack: 0.005 });
      tone(c, 0.14, hz(76), 0.39, 0.22, { attack: 0.005 });
      tone(c, 0, hz(91), 0.11, 0.05);
      tone(c, 0.14, hz(88), 0.13, 0.045);
      break;
    case "hurry":
      [0, 0.14].forEach((t) => {
        tone(c, t, 1320, 0.065, 0.17, {
          wave: "triangle",
          hold: 0.018,
        });
      });
      break;
    case "showdown":
      swish(c, 0, 0.28, 650, 4600, 0.22);
      click(0.215, 1110, 0.4);
      click(0.295, 1450, 0.4);
      tone(c, 0.3, 185, 0.28, 0.2, { end: 105 });
      break;
    case "pot":
      swish(c, 0, 0.43, 4100, 750, 0.27);
      chipRun(c, 12, 0.38, 2600, 0.32, 0, 0.55);
      token(0.415, 3100, 0.4);
      break;
    case "win":
      sequence(c, [72, 76, 79, 84], 0.085, 0.26, 0.19, "triangle");
      chord(c, [60, 67, 76], 0.26, 0.42, 0.07);
      break;
    case "lose":
      sequence(c, [67, 64, 60], 0.12, 0.29, 0.15);
      break;
    case "emote":
      tone(c, 0, 550, 0.095, 0.15, { end: 910 });
      tone(c, 0.075, 1110, 0.12, 0.14, { end: 970 });
      break;
  }
}

// E · 라이브 TV 중계
function broadcast(c: SoundContext, event: EventId) {
  const impact = (t: number, gain: number) => {
    drum(c, t, 83, gain, 0.55);
    tone(c, t, 155, 0.47, gain * 0.42, {
      end: 48,
      wave: "triangle",
    });
    noise(c, t, 4500, 0.25, gain * 0.62, {
      end: 370,
      q: 0.55,
    });
  };

  const brass = (t: number, midi: number, length: number, gain: number) => {
    tone(c, t, hz(midi), length, gain, {
      wave: "triangle",
      attack: 0.014,
      hold: length * 0.22,
    });
    tone(c, t, hz(midi + 12), length * 0.8, gain * 0.32, {
      wave: "sawtooth",
      attack: 0.02,
      detune: 5,
    });
  };

  switch (event) {
    case "deal":
      swish(c, 0, 0.115, 700, 5000, 0.42);
      drum(c, 0.077, 205, 0.24, 0.12);
      break;
    case "flip":
      swish(c, 0, 0.17, 350, 7100, 0.42);
      snap(c, 0.135, 0.4);
      drum(c, 0.14, 145, 0.27, 0.2);
      break;
    case "board":
      [0, 0.085, 0.17].forEach((t, i) => {
        drum(c, t, 150 + i * 27, 0.25, 0.18);
        snap(c, t, 0.3);
      });
      break;
    case "check":
      drum(c, 0, 250, 0.28, 0.1);
      drum(c, 0.125, 205, 0.3, 0.13);
      break;
    case "call":
      chip(c, 0, 1850, 0.5);
      drum(c, 0, 120, 0.28, 0.21);
      break;
    case "raise":
      swish(c, 0, 0.25, 220, 4100, 0.28);
      [115, 155, 205].forEach((f, i) =>
        drum(c, i * 0.073, f, 0.28, 0.18),
      );
      chip(c, 0.22, 2870, 0.42);
      break;
    case "allin":
      noise(c, 0, 310, 0.31, 0.44, {
        end: 5600,
        attack: 0.26,
        q: 0.75,
      });
      impact(0.29, 0.49);
      brass(0.295, 43, 0.43, 0.15);
      brass(0.295, 50, 0.41, 0.12);
      break;
    case "fold":
      swish(c, 0, 0.26, 4800, 180, 0.35);
      tone(c, 0, 260, 0.25, 0.17, { end: 56 });
      break;
    case "myturn":
      brass(0, 67, 0.19, 0.18);
      brass(0.13, 74, 0.37, 0.2);
      bell(c, 0.13, hz(86), 0.29, 0.08);
      break;
    case "hurry":
      [0, 0.19, 0.38].forEach((t) => {
        drum(c, t, 150, 0.22, 0.12);
        tone(c, t, 950, 0.075, 0.15, { wave: "triangle" });
      });
      break;
    case "showdown":
      for (let i = 0; i < 19; i += 1) {
        const k = i / 18;
        const t = 1.02 * (1 - (1 - k) ** 1.45);

        drum(c, t, 95 + k * 32, 0.09 + k * 0.18, 0.15);
        noise(c, t, 2200, 0.075, 0.1 + k * 0.16, {
          end: 790,
          pan: i % 2 === 0 ? -0.19 : 0.19,
        });
      }

      noise(c, 0, 280, 1.07, 0.32, {
        end: 6500,
        attack: 0.95,
      });
      impact(1.09, 0.53);
      break;
    case "pot":
      swish(c, 0, 0.67, 500, 4700, 0.3);
      chipRun(c, 17, 0.57, 2350, 0.31);
      impact(0.6, 0.35);
      brass(0.61, 55, 0.4, 0.16);
      break;
    case "win":
      impact(0, 0.36);
      [60, 67, 72, 76].forEach((m, i) => {
        brass(i * 0.135, m, i === 3 ? 0.85 : 0.28, 0.16);
      });
      [48, 55, 60, 67].forEach((m) =>
        brass(0.405, m, 0.96, 0.095),
      );
      noise(c, 0.4, 7600, 0.88, 0.18, {
        type: "highpass",
        attack: 0.012,
      });
      break;
    case "lose":
      drum(c, 0, 110, 0.3, 0.5);
      brass(0, 55, 0.35, 0.15);
      brass(0.25, 51, 0.38, 0.14);
      brass(0.5, 48, 0.85, 0.14);
      tone(c, 0.5, 100, 0.9, 0.17, { end: 43 });
      break;
    case "emote":
      drum(c, 0, 275, 0.2, 0.12);
      brass(0.045, 74, 0.18, 0.14);
      brass(0.15, 79, 0.25, 0.13);
      break;
  }
}

// F · 둥글고 부드러운 모바일 UI
function soft(c: SoundContext, event: EventId) {
  const pop = (
    t: number,
    from: number,
    to: number,
    duration = 0.16,
    gain = 0.25,
  ) => {
    tone(c, t, from, duration, gain, {
      end: to,
      attack: 0.006,
    });
    tone(c, t, from * 2, duration * 0.48, gain * 0.14, {
      end: to * 1.7,
      attack: 0.004,
    });
  };

  switch (event) {
    case "deal":
      pop(0, 680, 340, 0.085, 0.24);
      break;
    case "flip":
      pop(0, 370, 850, 0.13);
      pop(0.078, 970, 740, 0.12, 0.13);
      break;
    case "board":
      [460, 570, 690].forEach((f, i) =>
        pop(i * 0.069, f, f * 0.72, 0.12, 0.2),
      );
      break;
    case "check":
      pop(0, 420, 280, 0.075, 0.21);
      pop(0.105, 440, 295, 0.075, 0.18);
      break;
    case "call":
      pop(0, 810, 530, 0.14, 0.26);
      break;
    case "raise":
      [450, 620, 830].forEach((f, i) =>
        pop(i * 0.066, f, f * 1.14, 0.13, 0.21),
      );
      break;
    case "allin":
      pop(0, 220, 690, 0.29, 0.25);
      pop(0.16, 640, 1120, 0.27, 0.2);
      chord(c, [60, 67, 76], 0.29, 0.43, 0.1, "sine", 0.022);
      break;
    case "fold":
      pop(0, 490, 135, 0.22, 0.2);
      break;
    case "myturn":
      tone(c, 0, hz(76), 0.35, 0.22, { attack: 0.015 });
      tone(c, 0.15, hz(81), 0.48, 0.2, { attack: 0.015 });
      break;
    case "hurry":
      pop(0, 1030, 970, 0.095, 0.19);
      pop(0.15, 1030, 970, 0.095, 0.19);
      break;
    case "showdown":
      pop(0, 180, 550, 0.36, 0.21);
      pop(0.22, 280, 810, 0.37, 0.2);
      chord(c, [57, 64, 71], 0.4, 0.58, 0.11);
      break;
    case "pot":
      for (let i = 0; i < 8; i += 1) {
        pop(i * 0.052, 350 + i * 74, 290 + i * 84, 0.12, 0.15);
      }
      pop(0.44, 1020, 760, 0.28, 0.21);
      break;
    case "win":
      [64, 69, 73, 76].forEach((m, i) =>
        tone(c, i * 0.115, hz(m), 0.52, 0.16, {
          attack: 0.018,
        }),
      );
      chord(c, [57, 64, 73], 0.35, 0.85, 0.085, "sine", 0.06);
      break;
    case "lose":
      pop(0, 525, 435, 0.3, 0.17);
      pop(0.19, 415, 285, 0.46, 0.17);
      break;
    case "emote":
      pop(0, 450, 940, 0.13, 0.2);
      pop(0.09, 780, 1280, 0.16, 0.17);
      break;
  }
}

// G · 8비트 아케이드
function arcade(c: SoundContext, event: EventId) {
  const beep = (
    t: number,
    midi: number,
    duration = 0.065,
    gain = 0.1,
    wave: OscillatorType = "square",
  ) => {
    tone(c, t, hz(midi), duration, gain, {
      wave,
      attack: 0.001,
      hold: duration * 0.68,
    });
  };

  const steps = (
    notes: readonly number[],
    gap = 0.045,
    gain = 0.095,
    start = 0,
  ) => {
    notes.forEach((m, i) =>
      beep(start + i * gap, m, gap * 0.94, gain),
    );
  };

  const bitNoise = (t: number, duration: number, gain: number) => {
    const d = Math.min(duration, c.limit - t);
    if (d <= 0.002) return;

    const buffer = c.ac.createBuffer(
      1,
      Math.ceil(c.ac.sampleRate * d),
      c.ac.sampleRate,
    );
    const data = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(c.ac.sampleRate / 8500));
    let value = 0;

    for (let i = 0; i < data.length; i += 1) {
      if (i % step === 0) value = Math.random() < 0.5 ? -1 : 1;
      data[i] = value;
    }

    const source = c.ac.createBufferSource();
    const at = c.t + t;
    source.buffer = buffer;
    source.connect(envelope(c, at, d, gain, 0.001, 0, 0));
    source.start(at);
    source.stop(at + d);
  };

  switch (event) {
    case "deal":
      bitNoise(0, 0.045, 0.12);
      beep(0, 76, 0.028, 0.085);
      break;
    case "flip":
      steps([60, 67, 72, 79], 0.028);
      break;
    case "board":
      steps([67, 72, 76], 0.055);
      break;
    case "check":
      beep(0, 59, 0.035);
      beep(0.1, 59, 0.035);
      break;
    case "call":
      beep(0, 88, 0.042, 0.09);
      beep(0.042, 95, 0.09, 0.085);
      break;
    case "raise":
      steps([62, 66, 69, 74, 78], 0.035);
      break;
    case "allin":
      steps([48, 55, 60, 64, 67, 72, 76, 79, 84], 0.038);
      beep(0.345, 84, 0.19, 0.1);
      beep(0.345, 48, 0.23, 0.14, "triangle");
      break;
    case "fold":
      steps([72, 67, 63, 57, 50, 43], 0.03, 0.08);
      bitNoise(0.14, 0.07, 0.07);
      break;
    case "myturn":
      beep(0, 76, 0.095, 0.105);
      beep(0.125, 83, 0.14, 0.105);
      break;
    case "hurry":
      [0, 0.12, 0.24].forEach((t) =>
        beep(t, 88, 0.055, 0.1),
      );
      break;
    case "showdown":
      for (let i = 0; i < 12; i += 1) {
        bitNoise(i * 0.063, 0.043, 0.06 + i * 0.005);
        beep(i * 0.063, i % 2 === 0 ? 43 : 46, 0.05, 0.12, "triangle");
      }
      steps([55, 60, 63, 67, 72], 0.045, 0.1, 0.77);
      break;
    case "pot":
      for (let i = 0; i < 8; i += 1) {
        beep(i * 0.087, 79 + (i % 3), 0.03, 0.075);
        beep(i * 0.087 + 0.032, 86 + (i % 3), 0.046, 0.075);
      }
      break;
    case "win":
      steps([60, 64, 67, 72, 76, 79], 0.075, 0.1);
      beep(0.45, 84, 0.36, 0.1);
      beep(0.45, 72, 0.36, 0.07);
      [36, 43, 48, 55].forEach((m, i) =>
        beep(i * 0.15, m, 0.145, 0.16, "triangle"),
      );
      break;
    case "lose":
      steps([67, 63, 60, 58, 55, 51], 0.1, 0.085);
      beep(0.6, 48, 0.39, 0.12, "triangle");
      break;
    case "emote":
      steps([76, 83, 79, 88], 0.04, 0.085);
      break;
  }
}

// H · 마림바와 재즈 화음
function lounge(c: SoundContext, event: EventId) {
  const mallet = (
    t: number,
    midi: number,
    gain = 0.23,
    duration = 0.36,
    pan = 0,
  ) => {
    const f = hz(midi);

    tone(c, t, f, duration, gain, {
      attack: 0.003,
      pan,
    });
    tone(c, t, f * 3.98, duration * 0.28, gain * 0.25, {
      attack: 0.001,
      pan,
    });
    tone(c, t, f * 9.37, duration * 0.1, gain * 0.075, {
      pan,
    });
    noise(c, t, 950, 0.022, gain * 0.36, { pan });
  };

  const jazz = (
    t: number,
    notes: readonly number[],
    duration: number,
    gain = 0.115,
  ) => {
    notes.forEach((m, i) =>
      mallet(t + i * 0.014, m, gain, duration, i * 0.13 - 0.22),
    );
  };

  switch (event) {
    case "deal":
      mallet(0, 68, 0.22, 0.14);
      break;
    case "flip":
      mallet(0, 64, 0.17, 0.2);
      mallet(0.066, 71, 0.2, 0.26);
      break;
    case "board":
      [60, 64, 69].forEach((m, i) =>
        mallet(i * 0.065, m, 0.17, 0.26, (i - 1) * 0.25),
      );
      break;
    case "check":
      mallet(0, 54, 0.2, 0.115);
      mallet(0.133, 54, 0.17, 0.115);
      break;
    case "call":
      mallet(0, 70, 0.23, 0.27);
      mallet(0.008, 58, 0.12, 0.2);
      break;
    case "raise":
      [58, 65, 69, 72].forEach((m, i) =>
        mallet(i * 0.063, m, 0.17, 0.32),
      );
      break;
    case "allin":
      mallet(0, 41, 0.26, 0.52);
      jazz(0.02, [53, 60, 63, 69], 0.4);
      jazz(0.24, [58, 62, 65, 72], 0.55);
      break;
    case "fold":
      mallet(0, 61, 0.18, 0.2);
      mallet(0.095, 54, 0.16, 0.29);
      break;
    case "myturn":
      bell(c, 0, hz(74), 0.43, 0.16);
      mallet(0.15, 79, 0.21, 0.48);
      break;
    case "hurry":
      mallet(0, 79, 0.18, 0.13);
      mallet(0.16, 79, 0.18, 0.13);
      break;
    case "showdown":
      jazz(0, [50, 57, 60, 65], 0.54);
      jazz(0.32, [55, 59, 65, 68], 0.64);
      mallet(0.68, 72, 0.21, 0.66);
      break;
    case "pot":
      [53, 57, 60, 64, 67, 69, 72, 76].forEach((m, i) =>
        mallet(i * 0.068, m, 0.145, 0.3, -0.45 + i * 0.12),
      );
      jazz(0.56, [53, 60, 64, 69], 0.55);
      break;
    case "win":
      jazz(0, [50, 57, 60, 65], 0.49);
      jazz(0.255, [55, 59, 65, 69], 0.51);
      jazz(0.52, [48, 55, 59, 64, 69], 1.03);
      bell(c, 0.58, hz(76), 0.83, 0.095);
      break;
    case "lose":
      jazz(0, [57, 60, 64, 67], 0.58, 0.105);
      jazz(0.38, [50, 57, 60, 65], 0.86, 0.1);
      break;
    case "emote":
      mallet(0, 72, 0.19, 0.19);
      mallet(0.085, 75, 0.16, 0.2);
      mallet(0.16, 79, 0.18, 0.27);
      break;
  }
}

// I · 가까이에서 듣는 카드와 칩
function asmr(c: SoundContext, event: EventId) {
  const paper = (
    t: number,
    duration: number,
    direction: number,
    gain: number,
  ) => {
    const from = direction > 0 ? 1300 : 5800;
    const to = direction > 0 ? 6200 : 850;

    swish(c, t, duration, from, to, gain, direction * 0.23);
    noise(c, t, 8200, duration * 0.9, gain * 0.4, {
      type: "highpass",
      end: 3600,
      attack: duration * 0.25,
      pan: direction * 0.33,
    });

    for (let i = 0; i < 13; i += 1) {
      const k = i / 13;
      noise(
        c,
        t + k * duration + rand(0, 0.003),
        rand(1700, 7100),
        rand(0.006, 0.018),
        gain * rand(0.13, 0.38) * Math.sin(Math.PI * k),
        {
          q: rand(1.2, 4.5),
          pan: (k - 0.5) * direction * 0.8,
        },
      );
    }
  };

  const ceramic = (t: number, gain: number, pan: number) => {
    const f = rand(1820, 2350);

    chip(c, t, f, gain, pan, 0.065);
    noise(c, t + 0.002, 7300, 0.011, gain * 0.45, {
      q: 4,
      pan,
    });
    tone(c, t + 0.001, f * 2.18, 0.046, gain * 0.085, {
      pan,
    });
    knock(c, t + 0.004, rand(115, 150), gain * 0.25, pan);
  };

  const spill = (count: number, duration: number, gain: number) => {
    for (let i = 0; i < count; i += 1) {
      const k = i / Math.max(1, count - 1);
      const t = duration * k ** 1.2 + rand(0, 0.009);

      ceramic(
        t,
        gain * rand(0.6, 1) * (1 - k * 0.4),
        -0.55 + k * 1.1 + rand(-0.12, 0.12),
      );
    }
  };

  switch (event) {
    case "deal":
      paper(0, 0.14, -1, 0.29);
      snap(c, 0.115, 0.22, 0.24);
      break;
    case "flip":
      paper(0, 0.09, 1, 0.29);
      noise(c, 0.075, 6600, 0.018, 0.29, { q: 2.2 });
      paper(0.087, 0.115, -1, 0.23);
      snap(c, 0.184, 0.25);
      break;
    case "board":
      paper(0, 0.23, -1, 0.3);
      [0.07, 0.138, 0.208].forEach((t, i) =>
        snap(c, t, 0.25, (i - 1) * 0.35),
      );
      break;
    case "check":
      [0, 0.145].forEach((t, i) => {
        noise(c, t, 620, 0.07, 0.65 - i * 0.08, {
          type: "lowpass",
          q: 0.65,
        });
        knock(c, t, rand(175, 205), 0.25 - i * 0.03, -0.12);
        noise(c, t + 0.004, 3300, 0.018, 0.1);
      });
      break;
    case "call":
      ceramic(0, 0.49, -0.09);
      ceramic(0.021, 0.18, 0.1);
      break;
    case "raise":
      [0, 0.023, 0.073, 0.105, 0.169, 0.193].forEach((t, i) =>
        ceramic(t, rand(0.25, 0.4), i * 0.09 - 0.25),
      );
      break;
    case "allin":
      noise(c, 0, 1180, 0.58, 0.24, {
        end: 440,
        attack: 0.095,
        hold: 0.1,
        q: 0.5,
      });
      spill(23, 0.62, 0.32);
      break;
    case "fold":
      paper(0, 0.3, -1, 0.31);
      paper(0.038, 0.24, -1, 0.13);
      break;
    case "myturn":
      ceramic(0, 0.32, -0.19);
      bell(c, 0.06, hz(75), 0.48, 0.115, 0.12);
      break;
    case "hurry":
      [0, 0.155].forEach((t) => {
        noise(c, t, 6100, 0.025, 0.27, { q: 3 });
        tone(c, t, 1420, 0.075, 0.09);
      });
      break;
    case "showdown":
      paper(0, 0.19, 1, 0.27);
      snap(c, 0.158, 0.37, -0.35);
      paper(0.29, 0.19, 1, 0.27);
      snap(c, 0.45, 0.4, 0.35);
      paper(0.51, 0.28, -1, 0.18);
      break;
    case "pot":
      noise(c, 0, 1750, 1.1, 0.22, {
        end: 480,
        attack: 0.22,
        hold: 0.12,
      });
      spill(34, 1.06, 0.29);
      ceramic(1.14, 0.28, 0.46);
      ceramic(1.24, 0.15, 0.52);
      break;
    case "win":
      spill(12, 0.48, 0.31);
      [0.52, 0.61, 0.7].forEach((t, i) =>
        chip(c, t, 2230 + i * 330, 0.32, i * 0.15, 0.14),
      );
      bell(c, 0.72, hz(79), 0.56, 0.085);
      break;
    case "lose":
      paper(0, 0.38, -1, 0.22);
      ceramic(0.32, 0.19, -0.35);
      knock(c, 0.52, 125, 0.18);
      break;
    case "emote":
      ceramic(0, 0.27, -0.25);
      ceramic(0.07, 0.25, 0.25);
      break;
  }
}

// J · 판타지 차임과 마법 효과
function fantasy(c: SoundContext, event: EventId) {
  const magic = (
    t: number,
    midi: number,
    gain = 0.15,
    duration = 0.48,
    pan = 0,
  ) => {
    bell(c, t, hz(midi), duration, gain, pan);
    tone(c, t + 0.018, hz(midi + 12), duration * 0.6, gain * 0.27, {
      attack: 0.025,
      detune: 8,
      pan: -pan,
    });
  };

  const sparkle = (
    notes: readonly number[],
    gap: number,
    gain: number,
    start = 0,
  ) => {
    notes.forEach((m, i) => {
      magic(
        start + i * gap,
        m,
        gain * (1 - (i / notes.length) * 0.3),
        0.43,
        i % 2 === 0 ? -0.28 : 0.28,
      );
    });
  };

  switch (event) {
    case "deal":
      swish(c, 0, 0.1, 1300, 6800, 0.18);
      magic(0.04, 84, 0.11, 0.21);
      break;
    case "flip":
      sparkle([72, 79, 88], 0.05, 0.12);
      break;
    case "board":
      sparkle([76, 83, 88], 0.085, 0.135);
      break;
    case "check":
      magic(0, 69, 0.12, 0.13);
      magic(0.11, 69, 0.11, 0.13);
      break;
    case "call":
      chip(c, 0, 3000, 0.27);
      magic(0.012, 88, 0.14, 0.36);
      break;
    case "raise":
      sparkle([74, 81, 86, 93], 0.062, 0.14);
      break;
    case "allin":
      swish(c, 0, 0.42, 290, 7200, 0.24);
      sparkle([57, 64, 69, 76, 81, 88], 0.069, 0.13);
      chord(c, [45, 52, 57], 0.35, 0.47, 0.1);
      break;
    case "fold":
      swish(c, 0, 0.25, 7200, 620, 0.19);
      sparkle([81, 76, 69], 0.068, 0.095);
      break;
    case "myturn":
      magic(0, 81, 0.18, 0.45);
      magic(0.17, 88, 0.16, 0.57);
      break;
    case "hurry":
      magic(0, 88, 0.14, 0.15);
      magic(0.125, 89, 0.14, 0.15);
      break;
    case "showdown":
      swish(c, 0, 0.76, 300, 6900, 0.25);
      sparkle([57, 64, 69, 72, 76, 81, 84, 88], 0.085, 0.12);
      chord(c, [45, 52, 60, 64], 0.69, 0.9, 0.1, "sine", 0.035);
      magic(0.7, 93, 0.14, 0.88);
      break;
    case "pot":
      for (let i = 0; i < 12; i += 1) {
        const notes = [76, 81, 83, 88, 93];
        const m = notes[i % notes.length];
        chip(c, i * 0.065, hz(m) * 2, 0.21, rand(-0.5, 0.5));
        magic(i * 0.065, m, 0.075, 0.24);
      }
      break;
    case "win":
      sparkle([69, 73, 76, 81, 85, 88, 93], 0.095, 0.15);
      chord(c, [45, 52, 57, 64, 73], 0.39, 1.26, 0.08, "sine", 0.13);
      magic(0.68, 88, 0.14, 1.03, -0.25);
      magic(0.79, 93, 0.11, 0.95, 0.25);
      break;
    case "lose":
      sparkle([81, 76, 72, 69, 64], 0.14, 0.105);
      chord(c, [45, 52, 60], 0.44, 0.95, 0.085, "sine", 0.07);
      break;
    case "emote":
      sparkle([81, 88, 93], 0.046, 0.115);
      break;
  }
}

// K · 슬롯머신과 코인
function vegas(c: SoundContext, event: EventId) {
  const coin = (
    t: number,
    frequency: number,
    gain: number,
    pan = 0,
  ) => {
    noise(c, t, 6100, 0.014, gain * 0.85, { q: 2.4, pan });
    tone(c, t, frequency, 0.16, gain * 0.55, {
      end: frequency * 0.97,
      pan,
    });
    tone(c, t, frequency * 1.61, 0.105, gain * 0.27, { pan });
    tone(c, t, frequency * 2.47, 0.055, gain * 0.14, { pan });
    tone(c, t + 0.03, frequency * 0.78, 0.06, gain * 0.18, { pan });
  };

  const slotBell = (
    t: number,
    midi: number,
    duration = 0.46,
    gain = 0.16,
  ) => {
    bell(c, t, hz(midi), duration, gain);
    tone(c, t, hz(midi), duration * 0.62, gain * 0.38, {
      wave: "triangle",
      detune: -9,
      hold: 0.035,
    });
  };

  const coins = (count: number, duration: number, gain: number) => {
    for (let i = 0; i < count; i += 1) {
      const k = i / Math.max(1, count - 1);
      coin(
        duration * k + rand(0, 0.012),
        rand(1350, 2980),
        gain * rand(0.65, 1) * (1 - k * 0.25),
        rand(-0.65, 0.65),
      );
    }
  };

  switch (event) {
    case "deal":
      coin(0, 1870, 0.26);
      break;
    case "flip":
      coin(0, 1570, 0.2);
      coin(0.067, 2460, 0.23);
      break;
    case "board":
      [69, 73, 76].forEach((m, i) =>
        slotBell(i * 0.081, m, 0.21, 0.13),
      );
      break;
    case "check":
      knock(c, 0, 490, 0.27);
      knock(c, 0.092, 490, 0.27);
      coin(0.095, 1780, 0.12);
      break;
    case "call":
      coin(0, 2100, 0.32);
      slotBell(0.04, 88, 0.23, 0.1);
      break;
    case "raise":
      [1550, 1870, 2230, 2700].forEach((f, i) =>
        coin(i * 0.047, f, 0.23, i * 0.15 - 0.23),
      );
      slotBell(0.19, 84, 0.31, 0.13);
      break;
    case "allin":
      coins(15, 0.44, 0.2);
      [72, 76, 79, 84].forEach((m, i) =>
        slotBell(0.07 + i * 0.11, m, 0.36, 0.13),
      );
      break;
    case "fold":
      [74, 70, 65].forEach((m, i) =>
        slotBell(i * 0.06, m, 0.17, 0.1),
      );
      break;
    case "myturn":
      slotBell(0, 79, 0.35, 0.18);
      slotBell(0.16, 84, 0.48, 0.18);
      break;
    case "hurry":
      [0, 0.13, 0.26].forEach((t) =>
        slotBell(t, 86, 0.13, 0.135),
      );
      break;
    case "showdown":
      for (let i = 0; i < 15; i += 1) {
        const k = i / 14;
        const t = 0.88 * k ** 1.45;
        knock(c, t, 340 + i * 13, 0.17);
        coin(t, 1400 + i * 63, 0.12);
      }
      [72, 76, 79].forEach((m, i) =>
        slotBell(0.92 + i * 0.08, m, 0.55, 0.14),
      );
      break;
    case "pot":
      coins(38, 1.19, 0.19);
      [0.1, 0.44, 0.78, 1.12].forEach((t) =>
        slotBell(t, 84, 0.3, 0.1),
      );
      break;
    case "win":
      coins(27, 1.06, 0.155);
      [72, 76, 79, 84, 88, 91].forEach((m, i) =>
        slotBell(i * 0.115, m, 0.48, 0.145),
      );
      [72, 76, 79, 84].forEach((m) =>
        slotBell(0.86, m, 0.83, 0.1),
      );
      break;
    case "lose":
      [72, 71, 69, 66, 62].forEach((m, i) =>
        slotBell(i * 0.13, m, 0.26, 0.12),
      );
      tone(c, 0.53, 215, 0.51, 0.13, {
        end: 95,
        wave: "triangle",
      });
      break;
    case "emote":
      coin(0, 2180, 0.21);
      slotBell(0.055, 88, 0.26, 0.13);
      break;
  }
}

// L · 거의 무음에 가까운 최소 신호
function minimal(c: SoundContext, event: EventId) {
  const tick = (
    t: number,
    frequency: number,
    gain = 0.048,
    duration = 0.028,
  ) => {
    tone(c, t, frequency, duration, gain, {
      end: frequency * 0.93,
      attack: 0.001,
    });
    noise(c, t, frequency * 2.1, 0.009, gain * 0.56, {
      q: 1.3,
    });
  };

  switch (event) {
    case "deal":
      tick(0, 1450, 0.043, 0.018);
      break;
    case "flip":
      tick(0, 940, 0.037);
      tick(0.038, 1530, 0.041);
      break;
    case "board":
      tick(0, 1280);
      tick(0.054, 1560, 0.035);
      break;
    case "check":
      tick(0, 510, 0.054, 0.033);
      tick(0.09, 510, 0.044, 0.033);
      break;
    case "call":
      tick(0, 1840, 0.055, 0.034);
      break;
    case "raise":
      [1100, 1450, 1800].forEach((f, i) =>
        tick(i * 0.039, f, 0.042),
      );
      break;
    case "allin":
      [650, 930, 1280, 1700].forEach((f, i) =>
        tick(i * 0.043, f, 0.051),
      );
      tick(0.19, 440, 0.058, 0.095);
      break;
    case "fold":
      noise(c, 0, 2300, 0.055, 0.075, { end: 720 });
      break;
    case "myturn":
      tick(0, 880, 0.078, 0.12);
      tick(0.125, 1175, 0.072, 0.16);
      break;
    case "hurry":
      tick(0, 1480, 0.075, 0.055);
      tick(0.12, 1480, 0.075, 0.055);
      break;
    case "showdown":
      tick(0, 410, 0.06, 0.09);
      tick(0.14, 620, 0.058, 0.09);
      tick(0.28, 830, 0.055, 0.12);
      break;
    case "pot":
      for (let i = 0; i < 6; i += 1) {
        tick(i * 0.04, 1050 + i * 115, 0.035);
      }
      break;
    case "win":
      [72, 76, 79].forEach((m, i) =>
        tick(i * 0.085, hz(m), 0.065, 0.19),
      );
      break;
    case "lose":
      tick(0, 490, 0.052, 0.15);
      tick(0.115, 365, 0.048, 0.2);
      break;
    case "emote":
      tick(0, 1340, 0.045);
      tick(0.052, 1760, 0.04);
      break;
  }
}

// M · 우드 블록과 핸드 퍼커션
function percussion(c: SoundContext, event: EventId) {
  const wood = (
    t: number,
    frequency: number,
    gain = 0.3,
    pan = 0,
    duration = 0.13,
  ) => {
    noise(c, t, frequency * 3.2, 0.024, gain * 0.9, {
      q: 2.2,
      pan,
      attack: 0.0005,
    });
    tone(c, t, frequency, duration, gain * 0.78, {
      end: frequency * 0.94,
      attack: 0.0008,
      pan,
    });
    tone(c, t, frequency * 2.73, duration * 0.42, gain * 0.31, {
      pan,
      attack: 0.0005,
    });
    tone(c, t, frequency * 4.11, duration * 0.21, gain * 0.12, {
      pan,
    });
  };

  const shaker = (t: number, gain: number) => {
    noise(c, t, 7600, 0.075, gain, {
      type: "highpass",
      end: 4000,
      attack: 0.008,
    });
  };

  switch (event) {
    case "deal":
      shaker(0, 0.22);
      wood(0.021, 740, 0.24, -0.12, 0.065);
      break;
    case "flip":
      wood(0, 485, 0.24, -0.25);
      wood(0.067, 890, 0.23, 0.25);
      break;
    case "board":
      [430, 580, 710].forEach((f, i) =>
        wood(i * 0.072, f, 0.23, (i - 1) * 0.3),
      );
      break;
    case "check":
      wood(0, 315, 0.33, -0.1, 0.085);
      wood(0.122, 305, 0.29, 0.1, 0.085);
      break;
    case "call":
      wood(0, 625, 0.35);
      break;
    case "raise":
      [340, 510, 680, 850].forEach((f, i) =>
        wood(i * 0.051, f, 0.25, i * 0.17 - 0.25),
      );
      break;
    case "allin":
      [0, 0.063, 0.126, 0.189, 0.252, 0.315].forEach((t, i) => {
        wood(t, i % 2 === 0 ? 410 : 625, 0.24, i % 2 === 0 ? -0.3 : 0.3);
        shaker(t, 0.11);
      });
      drum(c, 0.39, 105, 0.35, 0.35);
      wood(0.39, 280, 0.34, 0, 0.24);
      break;
    case "fold":
      shaker(0, 0.25);
      wood(0.035, 390, 0.2);
      wood(0.105, 245, 0.17);
      break;
    case "myturn":
      wood(0, 680, 0.3, -0.15, 0.22);
      wood(0.17, 1020, 0.31, 0.15, 0.28);
      break;
    case "hurry":
      [0, 0.135, 0.27].forEach((t) =>
        wood(t, 960, 0.26, 0, 0.075),
      );
      break;
    case "showdown":
      for (let i = 0; i < 14; i += 1) {
        const k = i / 13;
        wood(
          0.83 * (1 - (1 - k) ** 1.3),
          i % 2 === 0 ? 360 : 520,
          0.11 + k * 0.16,
          i % 2 === 0 ? -0.37 : 0.37,
          0.085,
        );
      }
      drum(c, 0.91, 115, 0.38, 0.43);
      wood(0.91, 240, 0.32, 0, 0.32);
      break;
    case "pot":
      for (let i = 0; i < 12; i += 1) {
        const t = i * 0.053;
        wood(t, rand(430, 880), 0.19, -0.5 + i * 0.09, 0.08);
        if (i % 3 === 0) shaker(t, 0.18);
      }
      wood(0.67, 315, 0.29);
      break;
    case "win":
      [60, 64, 67, 72, 76].forEach((m, i) => {
        wood(i * 0.108, hz(m), 0.27, i * 0.14 - 0.28, 0.27);
        shaker(i * 0.108, 0.12);
      });
      drum(c, 0.45, 125, 0.24, 0.46);
      wood(0.66, hz(79), 0.26, 0, 0.4);
      break;
    case "lose":
      [430, 345, 260, 180].forEach((f, i) =>
        wood(i * 0.165, f, 0.23 - i * 0.025, 0, 0.24),
      );
      break;
    case "emote":
      wood(0, 720, 0.22, -0.25);
      wood(0.063, 1150, 0.21, 0.25);
      wood(0.135, 865, 0.18);
      break;
  }
}

// N · 잔잔한 앰비언트 패드
function ambient(c: SoundContext, event: EventId) {
  const pad = (
    t: number,
    notes: readonly number[],
    duration: number,
    gain: number,
    attack = 0.09,
  ) => {
    notes.forEach((m, i) => {
      const pan = (i - (notes.length - 1) / 2) * 0.2;

      tone(c, t, hz(m), duration, gain, {
        attack,
        hold: duration * 0.15,
        pan,
        detune: -4,
      });
      tone(c, t + 0.012, hz(m), duration * 0.98, gain * 0.58, {
        attack: attack * 1.15,
        hold: duration * 0.12,
        pan: -pan,
        detune: 5,
      });
      tone(c, t + 0.025, hz(m + 12), duration * 0.72, gain * 0.13, {
        attack: attack * 1.2,
        pan,
      });
    });
  };

  const drop = (
    t: number,
    midi: number,
    gain = 0.14,
    duration = 0.28,
    pan = 0,
  ) => {
    const f = hz(midi);
    tone(c, t, f * 1.12, duration, gain, {
      end: f,
      attack: 0.012,
      pan,
    });
    tone(c, t + 0.04, f * 2, duration * 0.75, gain * 0.18, {
      attack: 0.026,
      pan: -pan,
    });
  };

  const air = (t: number, duration: number, gain: number) => {
    noise(c, t, 3400, duration, gain, {
      end: 850,
      q: 0.65,
      attack: duration * 0.32,
    });
  };

  switch (event) {
    case "deal":
      air(0, 0.14, 0.15);
      drop(0, 69, 0.1, 0.14);
      break;
    case "flip":
      swish(c, 0, 0.17, 700, 4100, 0.13);
      drop(0.04, 74, 0.12, 0.23);
      break;
    case "board":
      pad(0, [62, 69, 76], 0.39, 0.063, 0.035);
      air(0, 0.21, 0.11);
      break;
    case "check":
      drop(0, 57, 0.14, 0.12);
      drop(0.13, 57, 0.12, 0.12);
      break;
    case "call":
      drop(0, 74, 0.16, 0.26);
      drop(0.025, 62, 0.08, 0.25);
      break;
    case "raise":
      [62, 69, 74].forEach((m, i) =>
        drop(i * 0.074, m, 0.125, 0.31, (i - 1) * 0.2),
      );
      break;
    case "allin":
      swish(c, 0, 0.44, 320, 3200, 0.16);
      pad(0, [45, 52, 57, 64], 0.8, 0.075, 0.13);
      drop(0.25, 76, 0.13, 0.48);
      break;
    case "fold":
      air(0, 0.32, 0.16);
      tone(c, 0, 315, 0.33, 0.12, {
        end: 145,
        attack: 0.027,
      });
      break;
    case "myturn":
      drop(0, 76, 0.18, 0.42, -0.15);
      drop(0.17, 81, 0.17, 0.54, 0.15);
      pad(0.12, [57, 64], 0.56, 0.04, 0.08);
      break;
    case "hurry":
      drop(0, 83, 0.15, 0.135);
      drop(0.16, 83, 0.15, 0.135);
      break;
    case "showdown":
      pad(0, [45, 52, 60, 64], 1.08, 0.063, 0.22);
      swish(c, 0, 0.83, 300, 3700, 0.15);
      pad(0.66, [50, 57, 62, 69], 1.11, 0.067, 0.14);
      drop(0.72, 81, 0.12, 0.73);
      break;
    case "pot":
      air(0, 0.76, 0.17);
      [57, 64, 69, 74, 76, 81].forEach((m, i) =>
        drop(i * 0.105, m, 0.105, 0.47, -0.5 + i * 0.2),
      );
      pad(0.42, [50, 57, 64], 0.84, 0.055, 0.13);
      break;
    case "win":
      pad(0, [50, 57, 62, 66, 69], 1.31, 0.061, 0.19);
      pad(0.56, [55, 62, 66, 69, 74], 1.34, 0.058, 0.21);
      [74, 78, 81, 86].forEach((m, i) =>
        drop(0.16 + i * 0.17, m, 0.1, 0.88, i * 0.18 - 0.27),
      );
      air(0, 1.52, 0.07);
      break;
    case "lose":
      pad(0, [50, 57, 60, 65], 1.12, 0.057, 0.16);
      pad(0.45, [45, 52, 57, 60], 1.24, 0.054, 0.19);
      drop(0.05, 69, 0.11, 0.44);
      drop(0.38, 64, 0.1, 0.58);
      break;
    case "emote":
      drop(0, 76, 0.13, 0.22, -0.2);
      drop(0.084, 83, 0.12, 0.29, 0.2);
      break;
  }
}

const SYNTHS: Record<
  SynthCode,
  (context: SoundContext, event: EventId) => void
> = {
  C: casino,
  D: online,
  E: broadcast,
  F: soft,
  G: arcade,
  H: lounge,
  I: asmr,
  J: fantasy,
  K: vegas,
  L: minimal,
  M: percussion,
  N: ambient,
};

function defaultEmote() {
  const c = startSound("emote");
  if (!c) return;

  tone(c, 0, 590, 0.11, 0.17, {
    end: 880,
    wave: "triangle",
  });
  tone(c, 0.078, 990, 0.16, 0.15, {
    end: 1180,
    wave: "triangle",
  });
}

const LEGACY_A: SoundMap = {
  deal: A.sndDeal,
  flip: A.sndFlip,
  board: A.sndBoard,
  check: A.sndCheck,
  call: A.sndCall,
  raise: A.sndRaise,
  allin: A.sndAllin,
  fold: A.sndFold,
  myturn: A.sndMyTurn,
  hurry: A.sndHurry,
  showdown: A.sndShowdown,
  pot: A.sndPot,
  win: A.sndWin,
  lose: A.sndLose,
  emote: defaultEmote,
};

const LEGACY_B: SoundMap = {
  deal: B.sndDeal,
  flip: B.sndFlip,
  board: B.sndBoard,
  check: B.sndCheck,
  call: B.sndCall,
  raise: B.sndRaise,
  allin: B.sndAllin,
  fold: B.sndFold,
  myturn: B.sndMyTurn,
  hurry: B.sndHurry,
  showdown: B.sndShowdown,
  pot: B.sndPot,
  win: B.sndWin,
  lose: B.sndLose,
  emote: B.sndEmote,
};

function playSound(code: SetCode, event: EventId) {
  if (masterVolume <= 0) return;

  if (code === "A" || code === "B") {
    if (!audio()) return;
    const sounds = code === "A" ? LEGACY_A : LEGACY_B;
    sounds[event]();
    return;
  }

  const c = startSound(event);
  if (!c) return;
  SYNTHS[code](c, event);
}

function isSetCode(value: unknown): value is SetCode {
  return SETS.some(({ code }) => code === value);
}

function readPicks(): Picks {
  const result = { ...DEFAULT_PICKS };

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return result;

    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return result;
    }

    const saved = parsed as Record<string, unknown>;

    for (const { id } of EVENTS) {
      const code = saved[id];
      if (isSetCode(code)) result[id] = code;
    }
  } catch {
    return result;
  }

  return result;
}

export default function HoldemSoundPage() {
  const [picks, setPicks] = useState<Picks>(() => ({ ...DEFAULT_PICKS }));
  const [volume, setVolume] = useState(DEFAULT_VOLUME);
  const [ready, setReady] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [demo, setDemo] = useState<SetCode | "mix" | null>(null);
  const [demoIndex, setDemoIndex] = useState(-1);
  const [copied, setCopied] = useState<"idle" | "success" | "failed">("idle");
  const [audioError, setAudioError] = useState(false);

  const demoTimer = useRef<number | null>(null);
  const highlightTimer = useRef<number | null>(null);
  const copyTimer = useRef<number | null>(null);
  const runId = useRef(0);
  const summaryRef = useRef<HTMLTextAreaElement | null>(null);
  const matrixRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMasterVolume(DEFAULT_VOLUME);
    setPicks(readPicks());
    setReady(true);

    return () => {
      runId.current += 1;

      if (demoTimer.current !== null) {
        window.clearTimeout(demoTimer.current);
      }
      if (highlightTimer.current !== null) {
        window.clearTimeout(highlightTimer.current);
      }
      if (copyTimer.current !== null) {
        window.clearTimeout(copyTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!ready) return;

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(picks));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [picks, ready]);

  const summary = EVENTS.map(({ id }) => `${id}=${picks[id]}`).join(", ");

  const counts = SETS.map((set) => ({
    ...set,
    count: EVENTS.filter(({ id }) => picks[id] === set.code).length,
  }));

  const selectedCounts = counts.filter(({ count }) => count > 0);
  const currentEvent = demoIndex >= 0 ? EVENTS[demoIndex] : undefined;
  const currentSet = SETS.find(({ code }) => code === playing?.code);

  function selectOne(event: EventId, code: SetCode) {
    setPicks((previous) => ({ ...previous, [event]: code }));
    setCopied("idle");
  }

  function selectAll(code: SetCode) {
    const next = Object.fromEntries(
      EVENTS.map(({ id }) => [id, code]),
    ) as Picks;

    setPicks(next);
    setCopied("idle");
  }

  function stopDemo() {
    runId.current += 1;

    if (demoTimer.current !== null) {
      window.clearTimeout(demoTimer.current);
      demoTimer.current = null;
    }

    if (highlightTimer.current !== null) {
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = null;
    }

    setDemo(null);
    setDemoIndex(-1);
    setPlaying(null);
  }

  function audition(code: SetCode, event: EventId) {
    if (highlightTimer.current !== null) {
      window.clearTimeout(highlightTimer.current);
    }

    try {
      if (masterVolume > 0 && !audio()) {
        setAudioError(true);
        return;
      }

      setAudioError(false);
      playSound(code, event);
      setPlaying({ code, event });

      highlightTimer.current = window.setTimeout(() => {
        setPlaying(null);
        highlightTimer.current = null;
      }, LONG_EVENTS.has(event) ? 1150 : 520);
    } catch {
      setAudioError(true);
    }
  }

  function playOne(code: SetCode, event: EventId) {
    stopDemo();
    audition(code, event);
  }

  function startDemo(target: SetCode | "mix") {
    if (demo === target) {
      stopDemo();
      return;
    }

    stopDemo();

    const token = runId.current;
    const snapshot = { ...picks };

    setDemo(target);

    function next(index: number) {
      if (token !== runId.current) return;

      if (index >= EVENTS.length) {
        demoTimer.current = null;
        setDemo(null);
        setDemoIndex(-1);
        return;
      }

      const event = EVENTS[index].id;
      const code = target === "mix" ? snapshot[event] : target;

      setDemoIndex(index);
      audition(code, event);

      demoTimer.current = window.setTimeout(
        () => next(index + 1),
        DEMO_INTERVAL,
      );
    }

    next(0);
  }

  async function copySummary() {
    if (copyTimer.current !== null) {
      window.clearTimeout(copyTimer.current);
    }

    try {
      await navigator.clipboard.writeText(summary);
      setCopied("success");
    } catch {
      const field = summaryRef.current;
      let success = false;

      if (field) {
        field.focus();
        field.select();
        field.setSelectionRange(0, field.value.length);

        try {
          success = document.execCommand("copy");
        } catch {
          success = false;
        }
      }

      setCopied(success ? "success" : "failed");
    }

    copyTimer.current = window.setTimeout(() => {
      setCopied("idle");
      copyTimer.current = null;
    }, 2600);
  }

  function moveMatrix(direction: number) {
    const element = matrixRef.current;
    if (!element) return;

    element.scrollBy({
      left: direction * Math.max(156, element.clientWidth * 0.72),
      behavior: "smooth",
    });
  }

  return (
    <main className="hsp">
      <style>{`
        .hsp {
          --bg: #12151f;
          --surface: #191e2c;
          --surface-raised: #202637;
          --line: #303749;
          --muted: #9ca8bf;
          --text: #eef2fa;
          --accent: #66e5c1;
          --event-width: 116px;
          --set-width: 156px;
          min-height: 100vh;
          min-height: 100dvh;
          background: var(--bg);
          color: var(--text);
          color-scheme: dark;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI",
            "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
          padding: 24px 14px calc(40px + env(safe-area-inset-bottom));
          line-height: 1.5;
          -webkit-font-smoothing: antialiased;
        }

        .hsp, .hsp * {
          box-sizing: border-box;
        }

        .hsp button,
        .hsp input,
        .hsp textarea {
          font: inherit;
        }

        .hsp button {
          min-height: 44px;
          border: 1px solid var(--line);
          border-radius: 10px;
          color: var(--text);
          background: var(--surface-raised);
          cursor: pointer;
          touch-action: manipulation;
          transition: background-color .14s, border-color .14s,
            color .14s, transform .1s;
          -webkit-tap-highlight-color: transparent;
        }

        .hsp button:active {
          transform: scale(.97);
        }

        .hsp button:focus-visible,
        .hsp input:focus-visible,
        .hsp textarea:focus-visible,
        .hsp [tabindex]:focus-visible {
          outline: 3px solid #9df5df;
          outline-offset: 3px;
        }

        .hsp button:disabled {
          opacity: .5;
          cursor: default;
        }

        .hsp h1,
        .hsp h2,
        .hsp p {
          margin: 0;
        }

        .hsp .wrap {
          width: 100%;
          max-width: 1660px;
          margin: 0 auto;
        }

        .hsp .masthead {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-start;
          justify-content: space-between;
          gap: 20px;
          margin-bottom: 22px;
        }

        .hsp .intro {
          min-width: 0;
          flex: 1 1 420px;
        }

        .hsp .eyebrow {
          display: flex;
          align-items: center;
          gap: 8px;
          color: var(--accent);
          font-size: 11px;
          line-height: 18px;
          font-weight: 750;
          letter-spacing: .15em;
          margin-bottom: 9px;
        }

        .hsp .wave {
          height: 18px;
          display: inline-flex;
          gap: 3px;
          align-items: center;
        }

        .hsp .wave i {
          display: block;
          width: 3px;
          border-radius: 4px;
          background: currentColor;
        }

        .hsp .wave i:nth-child(1) { height: 6px; }
        .hsp .wave i:nth-child(2) { height: 13px; }
        .hsp .wave i:nth-child(3) { height: 18px; }
        .hsp .wave i:nth-child(4) { height: 10px; }
        .hsp .wave i:nth-child(5) { height: 5px; }

        .hsp h1 {
          font-size: clamp(26px, 5.4vw, 37px);
          letter-spacing: -.055em;
          line-height: 1.25;
          font-weight: 800;
        }

        .hsp .intro p {
          color: var(--muted);
          margin-top: 10px;
          font-size: 14px;
          word-break: keep-all;
        }

        .hsp .volume-card {
          flex: 1 1 280px;
          max-width: 410px;
          padding: 14px 17px;
          background: var(--surface);
          border: 1px solid var(--line);
          border-radius: 15px;
        }

        .hsp .volume-label {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          font-size: 14px;
          font-weight: 700;
        }

        .hsp .volume-label output {
          color: var(--accent);
          font-variant-numeric: tabular-nums;
        }

        .hsp .volume-control {
          display: flex;
          align-items: center;
          gap: 12px;
          min-height: 44px;
        }

        .hsp .volume-control input {
          width: 100%;
          min-width: 0;
          height: 44px;
          margin: 0;
          cursor: pointer;
          accent-color: var(--accent);
        }

        .hsp .volume-control .mute {
          flex: 0 0 auto;
          padding: 0 12px;
          min-width: 66px;
          background: #252d40;
          font-size: 12px;
          font-weight: 650;
        }

        .hsp .hint {
          color: var(--muted);
          font-size: 12px;
          line-height: 1.55;
          word-break: keep-all;
        }

        .hsp .volume-card .hint {
          margin-top: 5px;
        }

        .hsp .toolbar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 10px 16px;
          margin: 0 0 12px;
        }

        .hsp .section-title {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 9px;
        }

        .hsp h2 {
          font-size: 18px;
          font-weight: 750;
          letter-spacing: -.035em;
        }

        .hsp .badge {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 24px;
          border-radius: 7px;
          padding: 3px 8px;
          background: #252d40;
          color: #b8c5dc;
          font-size: 11px;
          font-weight: 700;
          white-space: nowrap;
        }

        .hsp .tools {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 7px;
        }

        .hsp .tools button,
        .hsp .summary-actions button {
          padding: 0 14px;
          font-size: 13px;
          font-weight: 650;
          white-space: nowrap;
        }

        .hsp button.primary {
          background: var(--accent);
          color: #0c2823;
          border-color: var(--accent);
          font-weight: 800;
        }

        .hsp button.stop {
          background: #41272f;
          color: #ffb5bc;
          border-color: #76414e;
        }

        .hsp button.arrow {
          width: 44px;
          padding: 0;
          font-size: 21px;
          line-height: 1;
        }

        .hsp .scroll-hint {
          display: flex;
          align-items: center;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 6px 14px;
          margin-bottom: 12px;
        }

        .hsp .legend {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          color: #b8c5dc;
          font-size: 12px;
        }

        .hsp .legend-dot {
          width: 12px;
          height: 12px;
          border: 2px solid var(--accent);
          background: var(--accent);
          box-shadow: inset 0 0 0 2px #142c2b;
          border-radius: 50%;
        }

        .hsp .status {
          position: sticky;
          top: 8px;
          z-index: 20;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 10px 12px;
          margin-bottom: 12px;
          border: 1px solid #345d59;
          background: #18302f;
          border-radius: 12px;
          box-shadow: 0 8px 24px #0003;
        }

        .hsp .status-content {
          flex: 1;
          min-width: 0;
        }

        .hsp .status-text {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 13px;
          font-weight: 700;
          color: #b6f6e5;
          flex-wrap: wrap;
        }

        .hsp .status-text small {
          font-size: 11px;
          font-weight: 500;
          color: #9acbc1;
          font-variant-numeric: tabular-nums;
        }

        .hsp .status button {
          padding: 0 13px;
          font-size: 13px;
          font-weight: 700;
          flex-shrink: 0;
        }

        .hsp .progress {
          height: 4px;
          border-radius: 5px;
          overflow: hidden;
          background: #31504c;
          margin-top: 8px;
        }

        .hsp .progress span {
          height: 100%;
          display: block;
          border-radius: inherit;
          background: var(--accent);
          transition: width .22s ease;
        }

        .hsp .warning {
          color: #ffca94;
          border: 1px solid #664c36;
          background: #30261e;
          padding: 10px 13px;
          border-radius: 10px;
          font-size: 13px;
          margin: 0 0 12px;
        }

        .hsp .matrix {
          max-width: 100%;
          max-height: min(78dvh, 1150px);
          overflow: auto;
          border: 1px solid var(--line);
          border-radius: 15px;
          background: var(--surface);
          scrollbar-color: #49566e #191e2c;
          scrollbar-width: thin;
          overscroll-behavior-x: contain;
          -webkit-overflow-scrolling: touch;
          isolation: isolate;
        }

        .hsp .matrix::-webkit-scrollbar {
          width: 10px;
          height: 10px;
        }

        .hsp .matrix::-webkit-scrollbar-track {
          background: #191e2c;
        }

        .hsp .matrix::-webkit-scrollbar-thumb {
          background: #49566e;
          border-radius: 8px;
          border: 2px solid #191e2c;
        }

        .hsp table {
          border-collapse: separate;
          border-spacing: 0;
          table-layout: fixed;
          width: max-content;
          min-width: 100%;
          font-size: 13px;
          text-align: center;
        }

        .hsp th,
        .hsp td {
          padding: 0;
          border-right: 1px solid #2c3345;
          border-bottom: 1px solid #2c3345;
        }

        .hsp tr > :last-child {
          border-right: none;
        }

        .hsp tbody tr:last-child > * {
          border-bottom: none;
        }

        .hsp thead th {
          position: sticky;
          top: 0;
          z-index: 5;
          vertical-align: top;
          background: #1d2333;
          box-shadow: 0 2px 0 #364057;
          width: var(--set-width);
          min-width: var(--set-width);
          max-width: var(--set-width);
        }

        .hsp .event-col {
          position: sticky;
          left: 0;
          z-index: 3;
          width: var(--event-width);
          min-width: var(--event-width);
          max-width: var(--event-width);
          text-align: left;
          padding: 10px 10px 10px 12px;
          background: #1b2130;
          box-shadow: 3px 0 6px #090e1928;
          border-right: 1px solid #3b455c;
        }

        .hsp thead .event-col {
          top: 0;
          z-index: 8;
          background: #222a3b;
          vertical-align: middle;
          box-shadow: 3px 0 6px #090e1928, 0 2px 0 #364057;
        }

        .hsp .corner-title {
          display: block;
          font-size: 14px;
          font-weight: 800;
          margin-bottom: 9px;
        }

        .hsp .corner-desc {
          color: var(--muted);
          font-size: 11px;
          line-height: 1.75;
          font-weight: 500;
          word-break: keep-all;
        }

        .hsp .set-head {
          padding: 11px 10px 12px;
          display: flex;
          flex-direction: column;
          text-align: left;
          gap: 7px;
        }

        .hsp .set-line {
          display: flex;
          align-items: center;
          justify-content: space-between;
          min-height: 26px;
          gap: 6px;
        }

        .hsp .set-code {
          font-size: 19px;
          line-height: 1.2;
          font-weight: 850;
          letter-spacing: -.04em;
        }

        .hsp .set-count {
          font-size: 11px;
          color: #a4b2c9;
          font-weight: 500;
          font-variant-numeric: tabular-nums;
        }

        .hsp .set-name {
          display: block;
          white-space: nowrap;
          font-size: 14px;
          letter-spacing: -.04em;
          line-height: 1.3;
          font-weight: 750;
        }

        .hsp .set-desc {
          min-height: 35px;
          color: var(--muted);
          font-size: 11px;
          line-height: 1.5;
          font-weight: 450;
          word-break: keep-all;
          letter-spacing: -.015em;
        }

        .hsp .set-head button {
          width: 100%;
          padding: 0 3px;
          font-size: 12px;
          letter-spacing: -.035em;
          font-weight: 650;
          white-space: nowrap;
          border-radius: 8px;
        }

        .hsp .set-head .all-selected {
          color: var(--accent);
          border-color: #397867;
          background: #1a3934;
        }

        .hsp .set-head .demo-button {
          background: #293247;
          border-color: #3b465f;
        }

        .hsp .set-head .demo-button.stop {
          color: #ffb5bc;
          background: #41272f;
          border-color: #76414e;
        }

        .hsp tbody tr {
          background: #181d2a;
        }

        .hsp tbody tr:nth-child(even) {
          background: #1a202e;
        }

        .hsp tbody tr:nth-child(even) .event-col {
          background: #1e2535;
        }

        .hsp tbody tr.group-start > * {
          border-top: 2px solid #3b455b;
        }

        .hsp .event-name {
          display: block;
          color: #e2e9f5;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: -.035em;
          word-break: keep-all;
        }

        .hsp .event-meta {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 4px;
          margin-top: 4px;
        }

        .hsp .event-id {
          color: #8e9db6;
          font-size: 11px;
          font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
          font-weight: 450;
        }

        .hsp .picked-code {
          min-width: 20px;
          height: 20px;
          padding: 0 5px;
          border-radius: 5px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          background: #234039;
          color: var(--accent);
          font-size: 11px;
          font-weight: 800;
        }

        .hsp tbody .active-row .event-col {
          background: #23413e;
        }

        .hsp tbody .active-row .event-name {
          color: #9ff5da;
        }

        .hsp .cell {
          width: var(--set-width);
          min-width: var(--set-width);
          max-width: var(--set-width);
          height: 68px;
          transition: background-color .13s;
        }

        .hsp .cell-inner {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          padding: 8px 7px;
        }

        .hsp .cell.selected {
          background: #1a3433;
          box-shadow: inset 0 0 0 1px #316359;
        }

        .hsp .cell.playing {
          background: #2a4546;
          box-shadow: inset 0 0 0 2px #65dcbd;
        }

        .hsp .play {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 9px;
          width: 78px;
          height: 46px;
          padding: 0;
          background: #252d40;
          border-color: #364158;
          font-weight: 800;
          font-size: 16px;
          font-variant-numeric: tabular-nums;
        }

        .hsp .play svg {
          flex: 0 0 auto;
          width: 12px;
          height: 14px;
        }

        .hsp .selected .play {
          border-color: #3c796c;
          background: #235047;
        }

        .hsp .playing .play {
          background: #65e1bd;
          border-color: #65e1bd;
          color: #0f302a !important;
        }

        .hsp .radio {
          display: flex;
          justify-content: center;
          align-items: center;
          width: 44px;
          height: 46px;
          flex: 0 0 44px;
          border-radius: 10px;
          cursor: pointer;
          touch-action: manipulation;
          -webkit-tap-highlight-color: transparent;
        }

        .hsp .radio input {
          appearance: none;
          -webkit-appearance: none;
          margin: 0;
          width: 21px;
          height: 21px;
          border-radius: 50%;
          border: 2px solid #64718b;
          background: #181e2b;
          cursor: pointer;
          display: grid;
          place-content: center;
        }

        .hsp .radio input::before {
          content: "";
          display: block;
          width: 11px;
          height: 11px;
          border-radius: 50%;
          background: var(--accent);
          transform: scale(0);
          transition: transform .12s ease;
        }

        .hsp .radio input:checked {
          border-color: var(--accent);
          background: #183a33;
        }

        .hsp .radio input:checked::before {
          transform: scale(1);
        }

        .hsp .radio:has(input:disabled) {
          opacity: .45;
          cursor: default;
        }

        .hsp .after-table {
          display: flex;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 7px 15px;
          margin-top: 12px;
        }

        .hsp .summary-card {
          margin-top: 28px;
          padding: 18px;
          border-radius: 16px;
          border: 1px solid var(--line);
          background: var(--surface);
        }

        .hsp .summary-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 13px;
          margin-bottom: 14px;
        }

        .hsp .summary-actions {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }

        .hsp .summary-actions .primary {
          min-width: 86px;
        }

        .hsp .selection-chips {
          display: flex;
          gap: 7px;
          flex-wrap: wrap;
          margin-bottom: 13px;
        }

        .hsp .selection-chip {
          display: inline-flex;
          gap: 7px;
          align-items: center;
          padding: 5px 10px;
          border: 1px solid #354158;
          background: #222a3b;
          color: #d0daeb;
          font-size: 12px;
          border-radius: 8px;
        }

        .hsp .selection-chip strong {
          font-weight: 800;
        }

        .hsp .selection-chip small {
          font-size: 11px;
          color: #a5b3cb;
        }

        .hsp .summary-text {
          display: block;
          width: 100%;
          resize: vertical;
          min-height: 110px;
          color: #d4f7ed;
          background: #101520;
          border: 1px solid #344157;
          border-radius: 10px;
          padding: 13px 14px;
          font-size: 13px;
          font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
          line-height: 1.85;
          overflow-wrap: anywhere;
        }

        .hsp .summary-footer {
          display: flex;
          gap: 10px;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          margin-top: 12px;
        }

        .hsp .saved {
          color: #84d9bc;
        }

        .hsp .copy-error {
          color: #ffca94;
          margin-top: 10px;
          font-size: 13px;
        }

        .hsp .visually-hidden {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          white-space: nowrap;
          border: 0;
        }

        @media (hover: hover) {
          .hsp button:not(:disabled):hover {
            border-color: #7686a5;
            background: #303b52;
          }

          .hsp button.primary:hover {
            color: #0c2823;
            border-color: #95f4d9;
            background: #95f4d9;
          }

          .hsp button.stop:hover {
            background: #57313a;
            border-color: #a55a68;
          }

          .hsp .radio:hover {
            background: #ffffff0b;
          }

          .hsp .radio:hover input {
            border-color: var(--accent);
          }

          .hsp .playing .play:hover {
            background: #8af1d3;
            border-color: #8af1d3;
          }
        }

        @media (min-width: 700px) {
          .hsp {
            --event-width: 148px;
            --set-width: 168px;
            padding: 36px 28px 60px;
          }

          .hsp .masthead {
            align-items: center;
            margin-bottom: 29px;
          }

          .hsp .intro p {
            font-size: 15px;
          }

          .hsp .event-col {
            padding: 12px 15px;
          }

          .hsp .event-name {
            font-size: 14px;
          }

          .hsp .set-head {
            padding: 13px 12px 14px;
          }

          .hsp .set-desc {
            font-size: 12px;
            min-height: 37px;
          }

          .hsp .play {
            width: 86px;
          }

          .hsp .summary-card {
            padding: 24px;
          }

          .hsp .summary-text {
            min-height: 90px;
          }
        }

        @media (max-width: 480px) {
          .hsp .volume-card {
            max-width: none;
          }

          .hsp .tools {
            width: 100%;
          }

          .hsp .tools .mix-button {
            flex: 1;
          }

          .hsp .summary-actions {
            width: 100%;
          }

          .hsp .summary-actions button {
            flex: 1;
          }

          .hsp .summary-card {
            padding: 15px;
          }

          .hsp .summary-text {
            min-height: 150px;
          }
        }

        @media (max-height: 600px) {
          .hsp .matrix {
            max-height: 85dvh;
          }

          .hsp thead th {
            position: relative;
            top: auto;
          }

          .hsp thead .event-col {
            position: sticky;
            top: auto;
            left: 0;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .hsp *,
          .hsp *::before,
          .hsp *::after {
            transition: none !important;
            scroll-behavior: auto !important;
          }
        }
      `}</style>

      <div className="wrap">
        <header className="masthead">
          <div className="intro">
            <div className="eyebrow">
              <span className="wave" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              HOLDEM SOUND LAB
            </div>

            <h1>홀덤 효과음 고르기</h1>

            <p>
              알파벳 버튼으로 소리를 듣고, 옆의 동그라미를 눌러 이벤트마다
              마음에 드는 효과음을 선택하세요.
            </p>
          </div>

          <section className="volume-card" aria-label="볼륨 설정">
            <div className="volume-label">
              <label htmlFor="holdem-master-volume">마스터 볼륨</label>
              <output htmlFor="holdem-master-volume">
                {Math.round(volume * 100)}%
              </output>
            </div>

            <div className="volume-control">
              <input
                id="holdem-master-volume"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                aria-valuetext={`${Math.round(volume * 100)}퍼센트`}
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  setVolume(next);
                  setMasterVolume(next);
                }}
              />

              <button
                type="button"
                className="mute"
                aria-pressed={volume === 0}
                onClick={() => {
                  const next = volume === 0 ? DEFAULT_VOLUME : 0;
                  setVolume(next);
                  setMasterVolume(next);
                }}
              >
                {volume === 0 ? "켜기" : "음소거"}
              </button>
            </div>

            <p className="hint">
              C~N에 볼륨이 적용됩니다. A·B는 기존 음량을 유지하며, 0%에서는
              모든 세트의 새 재생을 멈춥니다.
            </p>
          </section>
        </header>

        <section aria-labelledby="holdem-matrix-title">
          <div className="toolbar">
            <div className="section-title">
              <h2 id="holdem-matrix-title">효과음 비교</h2>
              <span className="badge">
                {EVENTS.length}개 이벤트 × {SETS.length}개 세트
              </span>
            </div>

            <div className="tools">
              <button
                type="button"
                className={`mix-button ${demo === "mix" ? "stop" : "primary"}`}
                onClick={() => startDemo("mix")}
                aria-pressed={demo === "mix"}
                disabled={!ready}
              >
                {demo === "mix" ? "■ 시연 중지" : "▶ 내 선택 시연"}
              </button>

              <button
                type="button"
                className="arrow"
                aria-label="왼쪽 세트 보기"
                onClick={() => moveMatrix(-1)}
              >
                ‹
              </button>

              <button
                type="button"
                className="arrow"
                aria-label="오른쪽 세트 보기"
                onClick={() => moveMatrix(1)}
              >
                ›
              </button>
            </div>
          </div>

          <div className="scroll-hint">
            <span className="hint">
              표를 좌우로 밀어 A~N 세트를 비교하세요.
            </span>
            <span className="legend">
              <span className="legend-dot" aria-hidden="true" />
              선택한 효과음
            </span>
          </div>

          {demo !== null && currentEvent && (
            <div className="status" role="status" aria-live="polite">
              <div className="status-content">
                <div className="status-text">
                  <span>{demo === "mix" ? "내 선택" : `${demo} 세트`}</span>
                  <span aria-hidden="true">·</span>
                  <span>{currentEvent.name}</span>
                  <small>
                    {demoIndex + 1} / {EVENTS.length}
                  </small>
                </div>

                <div
                  className="progress"
                  role="progressbar"
                  aria-label="전체 시연 진행률"
                  aria-valuemin={0}
                  aria-valuemax={EVENTS.length}
                  aria-valuenow={demoIndex + 1}
                >
                  <span
                    style={{
                      width: `${((demoIndex + 1) / EVENTS.length) * 100}%`,
                    }}
                  />
                </div>
              </div>

              <button type="button" className="stop" onClick={stopDemo}>
                ■ 중지
              </button>
            </div>
          )}

          {audioError && (
            <p className="warning" role="alert">
              소리를 재생하지 못했습니다. 브라우저의 오디오 지원 여부와 재생
              권한을 확인해 주세요.
            </p>
          )}

          {volume === 0 && (
            <p className="warning" role="status">
              현재 음소거 상태입니다. 볼륨을 올리면 효과음을 들을 수 있습니다.
            </p>
          )}

          <div
            className="matrix"
            ref={matrixRef}
            tabIndex={0}
            role="region"
            aria-label="효과음 비교표. 가로와 세로로 스크롤할 수 있습니다."
          >
            <table>
              <caption className="visually-hidden">
                홀덤 효과음 15개 이벤트와 14개 후보 세트 비교표
              </caption>

              <thead>
                <tr>
                  <th scope="col" className="event-col">
                    <span className="corner-title">이벤트</span>
                    <div className="corner-desc">
                      ▶ 소리 듣기
                      <br />
                      ◉ 세트 선택
                      <br />
                      ↔ 좌우 비교
                    </div>
                  </th>

                  {counts.map((set) => {
                    const allSelected = set.count === EVENTS.length;
                    const isDemo = demo === set.code;

                    return (
                      <th key={set.code} scope="col">
                        <div className="set-head">
                          <div className="set-line">
                            <span
                              className="set-code"
                              style={{ color: set.color }}
                            >
                              {set.code}
                            </span>

                            <span className="set-count">
                              {set.count > 0
                                ? `${set.count}개 선택`
                                : "선택 없음"}
                            </span>
                          </div>

                          <span className="set-name">{set.name}</span>
                          <span className="set-desc">{set.desc}</span>

                          <button
                            type="button"
                            className={allSelected ? "all-selected" : ""}
                            onClick={() => selectAll(set.code)}
                            disabled={!ready}
                            aria-pressed={allSelected}
                            aria-label={`${set.code} ${set.name} 세트로 전체 선택`}
                          >
                            {allSelected
                              ? "✓ 전체 선택됨"
                              : "이 세트로 전체 선택"}
                          </button>

                          <button
                            type="button"
                            className={`demo-button ${isDemo ? "stop" : ""}`}
                            onClick={() => startDemo(set.code)}
                            aria-label={`${set.code} ${set.name} ${
                              isDemo ? "시연 중지" : "전체 시연"
                            }`}
                            aria-pressed={isDemo}
                          >
                            {isDemo ? "■ 시연 중지" : "▶ 전체 시연"}
                          </button>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {EVENTS.map((event, index) => {
                  const groupStart =
                    index > 0 && EVENTS[index - 1].group !== event.group;

                  const active = playing?.event === event.id;

                  return (
                    <tr
                      key={event.id}
                      className={[
                        groupStart ? "group-start" : "",
                        active ? "active-row" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <th scope="row" className="event-col">
                        <span className="event-name">{event.name}</span>

                        <div className="event-meta">
                          <span className="event-id">{event.id}</span>

                          <span
                            className="picked-code"
                            aria-label={`현재 선택 ${picks[event.id]} 세트`}
                          >
                            {picks[event.id]}
                          </span>
                        </div>
                      </th>

                      {SETS.map((set) => {
                        const selected = picks[event.id] === set.code;
                        const isPlaying =
                          playing?.event === event.id &&
                          playing.code === set.code;

                        return (
                          <td
                            key={set.code}
                            className={[
                              "cell",
                              selected ? "selected" : "",
                              isPlaying ? "playing" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          >
                            <div className="cell-inner">
                              <button
                                type="button"
                                className="play"
                                style={{ color: set.color }}
                                aria-label={`${event.name} ${set.code} ${set.name} 재생`}
                                title={`${event.name} · ${set.name}`}
                                onClick={() => playOne(set.code, event.id)}
                              >
                                {isPlaying ? (
                                  <svg
                                    viewBox="0 0 12 14"
                                    fill="currentColor"
                                    aria-hidden="true"
                                  >
                                    <rect x="0" y="4" width="2" height="6" rx="1" />
                                    <rect x="3.3" y="1" width="2" height="12" rx="1" />
                                    <rect x="6.6" y="3" width="2" height="8" rx="1" />
                                    <rect x="10" y="5" width="2" height="4" rx="1" />
                                  </svg>
                                ) : (
                                  <svg
                                    viewBox="0 0 12 14"
                                    fill="currentColor"
                                    aria-hidden="true"
                                  >
                                    <path d="M1 1.5a1 1 0 0 1 1.5-.86l9 5.5a1 1 0 0 1 0 1.72l-9 5.5A1 1 0 0 1 1 12.5z" />
                                  </svg>
                                )}

                                <span>{set.code}</span>
                              </button>

                              <label
                                className="radio"
                                title={`${event.name}에 ${set.code} 선택`}
                              >
                                <input
                                  type="radio"
                                  name={`holdem-sound-${event.id}`}
                                  value={set.code}
                                  checked={selected}
                                  disabled={!ready}
                                  aria-label={`${event.name}에 ${set.code} ${set.name} 선택`}
                                  onChange={() =>
                                    selectOne(event.id, set.code)
                                  }
                                />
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

          <div className="after-table">
            <p className="hint">
              전체 시연은 카드 나눠주기부터 이모트까지 0.9초 간격으로 재생합니다.
            </p>

            <p className="hint" aria-live="polite">
              {playing && currentSet
                ? `${playing.code} · ${currentSet.name} · ${
                    EVENTS.find(({ id }) => id === playing.event)?.name
                  }`
                : "A의 이모트는 이 페이지에서 별도로 합성합니다."}
            </p>
          </div>
        </section>

        <section
          className="summary-card"
          aria-labelledby="holdem-summary-title"
        >
          <div className="summary-top">
            <div className="section-title">
              <h2 id="holdem-summary-title">내 선택 요약</h2>
              <span className="badge">
                {selectedCounts.length}개 세트 사용
              </span>
            </div>

            <div className="summary-actions">
              <button
                type="button"
                className={demo === "mix" ? "stop" : ""}
                onClick={() => startDemo("mix")}
                disabled={!ready}
                aria-pressed={demo === "mix"}
              >
                {demo === "mix" ? "■ 시연 중지" : "▶ 내 선택 시연"}
              </button>

              <button
                type="button"
                className="primary"
                onClick={() => void copySummary()}
                disabled={!ready}
              >
                {copied === "success" ? "✓ 복사 완료" : "선택 복사"}
              </button>
            </div>
          </div>

          <div className="selection-chips">
            {selectedCounts.map((set) => (
              <span key={set.code} className="selection-chip">
                <strong style={{ color: set.color }}>{set.code}</strong>
                <span>{set.name}</span>
                <small>{set.count}개</small>
              </span>
            ))}
          </div>

          <textarea
            ref={summaryRef}
            className="summary-text"
            value={summary}
            readOnly
            spellCheck={false}
            rows={3}
            aria-label="선택한 효과음 목록"
            onFocus={(event) => event.currentTarget.select()}
          />

          <div className="summary-footer">
            <p
              className={`hint ${ready && !saveFailed ? "saved" : ""}`}
              role="status"
            >
              {!ready
                ? "저장된 선택을 불러오는 중입니다."
                : saveFailed
                  ? "기기에 저장할 수 없어 현재 화면에서만 선택이 유지됩니다."
                  : "✓ 이 기기에 자동 저장되었습니다."}
            </p>

            <p className="hint">선택한 조합을 복사해 공유할 수 있습니다.</p>
          </div>

          <div aria-live="polite">
            {copied === "failed" && (
              <p className="copy-error">
                자동 복사를 사용할 수 없습니다. 위의 선택 목록을 길게 눌러
                복사해 주세요.
              </p>
            )}

            {copied === "success" && (
              <span className="visually-hidden">
                선택 목록을 클립보드에 복사했습니다.
              </span>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
