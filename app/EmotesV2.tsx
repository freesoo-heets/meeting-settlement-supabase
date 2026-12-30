"use client";

import { useId } from "react";

export const EMOTES2 = [
  { kind: "thumb", label: "엄지척" },
  { kind: "laugh", label: "웃음" },
  { kind: "cry", label: "눈물" },
  { kind: "angry", label: "화내기" },
  { kind: "question", label: "물음표" },
  { kind: "hurry", label: "재촉하기" },
  { kind: "wow", label: "놀람" },
  { kind: "think", label: "생각 중" },
  { kind: "cool", label: "자신감" },
] as const;

export type Emote2Kind = (typeof EMOTES2)[number]["kind"];

export function EmoteIconV2({ kind }: { kind: Emote2Kind }) {
  const uid = `emote2-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const id = (name: string) => `${uid}-${name}`;
  const paint = (name: string) => `url(#${id(name)})`;

  const ink = "#482509";
  const dark = "#341923";
  const angry = kind === "angry";
  const isFace = kind !== "thumb" && kind !== "hurry";

  const faceY =
    kind === "question" || kind === "think" || angry ? 54 : 50;
  const faceR =
    kind === "question" || kind === "think" || angry ? 41 : 44;

  const eye = (x: number, y: number, rx = 5.3, ry = 7.1) => (
    <g>
      <ellipse cx={x} cy={y + 1.5} rx={rx} ry={ry} fill="#fff4ac" opacity=".5" />
      <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={paint("eye")} />
      <circle
        cx={x - rx * 0.29}
        cy={y - ry * 0.4}
        r={rx * 0.31}
        fill="#fff"
        opacity=".95"
      />
    </g>
  );

  const blush = (x: number, y: number, rx = 12, ry = 8) => (
    <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={paint("blush")} />
  );

  const sparkle = (x: number, y: number, size: number) => (
    <g transform={`translate(${x} ${y}) scale(${size / 10})`}>
      <path
        d="M0-10C1.5-3.5 3.5-1.5 10 0 3.5 1.5 1.5 3.5 0 10-1.5 3.5-3.5 1.5-10 0-3.5-1.5-1.5-3.5 0-10Z"
        fill="#fff"
        stroke="#fff"
        strokeWidth="4.5"
      />
      <path
        d="M0-10C1.5-3.5 3.5-1.5 10 0 3.5 1.5 1.5 3.5 0 10-1.5 3.5-3.5 1.5-10 0-3.5-1.5-1.5-3.5 0-10Z"
        fill={paint("star")}
        stroke="#dc850a"
        strokeWidth="1.6"
      />
      <path d="M0-5 1 0 0 5-1 0Z" fill="#fffbe2" />
    </g>
  );

  const questionMark = (
    x: number,
    y: number,
    scale: number,
    rotation: number,
  ) => (
    <g
      transform={`translate(${x} ${y}) rotate(${rotation}) scale(${scale})`}
    >
      <path
        d="M-8-6C-8-16 9-17 9-7 9-1 0-1 0 5"
        fill="none"
        stroke="#fff"
        strokeWidth="11"
      />
      <circle cy="13" r="5.8" fill="#fff" />
      <path
        d="M-8-6C-8-16 9-17 9-7 9-1 0-1 0 5"
        fill="none"
        stroke={paint("purple")}
        strokeWidth="6.5"
      />
      <circle cy="13" r="3.45" fill="#7132ce" />
      <path
        d="M-5-9Q-2-13 3-11"
        fill="none"
        stroke="#e5cbff"
        strokeWidth="1.8"
      />
    </g>
  );

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={id("face")} cx="35%" cy="26%" r="76%">
          <stop offset="0" stopColor="#fff6af" />
          <stop offset=".28" stopColor="#ffe570" />
          <stop offset=".62" stopColor="#ffce37" />
          <stop offset=".84" stopColor="#ffb323" />
          <stop offset="1" stopColor="#ed8311" />
        </radialGradient>

        <radialGradient id={id("angry")} cx="38%" cy="30%" r="77%">
          <stop offset="0" stopColor="#ffb27d" />
          <stop offset=".32" stopColor="#ff8052" />
          <stop offset=".65" stopColor="#f64a32" />
          <stop offset=".88" stopColor="#df2c27" />
          <stop offset="1" stopColor="#b91e25" />
        </radialGradient>

        <linearGradient id={id("rim")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4b32a" />
          <stop offset="1" stopColor="#bd620c" />
        </linearGradient>

        <linearGradient id={id("gloss")} x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".8" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>

        <radialGradient id={id("blush")}>
          <stop offset="0" stopColor="#ff653e" stopOpacity=".78" />
          <stop offset=".52" stopColor="#ff743e" stopOpacity=".45" />
          <stop offset="1" stopColor="#ff8a42" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={id("eye")} x1="0" y1="0" x2=".2" y2="1">
          <stop offset="0" stopColor="#23151c" />
          <stop offset=".65" stopColor="#42231a" />
          <stop offset="1" stopColor="#70401c" />
        </linearGradient>

        <radialGradient id={id("white")} cx="35%" cy="25%" r="80%">
          <stop offset="0" stopColor="#fff" />
          <stop offset=".7" stopColor="#fffdf8" />
          <stop offset="1" stopColor="#e0d9d3" />
        </radialGradient>

        <linearGradient id={id("mouth")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a1520" />
          <stop offset=".65" stopColor="#70212a" />
          <stop offset="1" stopColor="#a42c34" />
        </linearGradient>

        <linearGradient id={id("tongue")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff9b9c" />
          <stop offset=".5" stopColor="#ff6878" />
          <stop offset="1" stopColor="#ed4059" />
        </linearGradient>

        <linearGradient id={id("teeth")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e2e8f4" />
          <stop offset=".48" stopColor="#fff" />
          <stop offset="1" stopColor="#fffaf0" />
        </linearGradient>

        <linearGradient id={id("water")} x1="0" y1="0" x2=".8" y2="1">
          <stop offset="0" stopColor="#e0fbff" />
          <stop offset=".25" stopColor="#91e5ff" />
          <stop offset=".65" stopColor="#43bafd" />
          <stop offset="1" stopColor="#2584e8" />
        </linearGradient>

        <linearGradient id={id("tear")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#328cea" />
          <stop offset=".22" stopColor="#6bd3ff" />
          <stop offset=".48" stopColor="#a7efff" />
          <stop offset=".8" stopColor="#52c1ff" />
          <stop offset="1" stopColor="#2886df" />
        </linearGradient>

        <radialGradient id={id("sky")} cx="34%" cy="22%" r="82%">
          <stop offset="0" stopColor="#f1faff" />
          <stop offset=".55" stopColor="#d5eaff" />
          <stop offset="1" stopColor="#92c5fa" />
        </radialGradient>

        <radialGradient id={id("skin")} cx="35%" cy="22%" r="84%">
          <stop offset="0" stopColor="#fff0ce" />
          <stop offset=".4" stopColor="#ffdb9c" />
          <stop offset=".78" stopColor="#ffbc69" />
          <stop offset="1" stopColor="#ed8b3d" />
        </radialGradient>

        <linearGradient id={id("cuff")} x1="0" y1="0" x2=".8" y2="1">
          <stop offset="0" stopColor="#6bb8ff" />
          <stop offset=".42" stopColor="#3886f5" />
          <stop offset="1" stopColor="#1b48b9" />
        </linearGradient>

        <linearGradient id={id("purple")} x1="0" y1="0" x2=".25" y2="1">
          <stop offset="0" stopColor="#b174ff" />
          <stop offset=".55" stopColor="#8b43ed" />
          <stop offset="1" stopColor="#5c27bd" />
        </linearGradient>

        <linearGradient id={id("red")} x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" stopColor="#ff8263" />
          <stop offset=".38" stopColor="#ff493d" />
          <stop offset=".76" stopColor="#ed2b35" />
          <stop offset="1" stopColor="#bc172b" />
        </linearGradient>

        <linearGradient id={id("metal")} x1="0" y1="0" x2="1" y2=".3">
          <stop offset="0" stopColor="#40516a" />
          <stop offset=".3" stopColor="#9aadc4" />
          <stop offset=".52" stopColor="#e0e9f4" />
          <stop offset=".78" stopColor="#788ca8" />
          <stop offset="1" stopColor="#35465e" />
        </linearGradient>

        <radialGradient id={id("dial")} cx="38%" cy="32%" r="72%">
          <stop offset="0" stopColor="#fff" />
          <stop offset=".75" stopColor="#f6faff" />
          <stop offset="1" stopColor="#cbd9ed" />
        </radialGradient>

        <linearGradient id={id("lens")} x1=".15" y1="0" x2=".7" y2="1">
          <stop offset="0" stopColor="#344b72" />
          <stop offset=".35" stopColor="#172c4d" />
          <stop offset=".68" stopColor="#11192c" />
          <stop offset="1" stopColor="#25243d" />
        </linearGradient>

        <linearGradient id={id("reflection")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#d8f5ff" stopOpacity=".95" />
          <stop offset="1" stopColor="#85baff" stopOpacity=".2" />
        </linearGradient>

        <linearGradient id={id("star")} x1="0" y1="0" x2=".3" y2="1">
          <stop offset="0" stopColor="#fff8ad" />
          <stop offset=".5" stopColor="#ffe044" />
          <stop offset="1" stopColor="#ffa51a" />
        </linearGradient>

        <filter
          id={id("shadow")}
          x="-25%"
          y="-25%"
          width="150%"
          height="160%"
          colorInterpolationFilters="sRGB"
        >
          <feDropShadow
            dx="0"
            dy="1.8"
            stdDeviation="1.35"
            floodColor="#4b2a18"
            floodOpacity=".25"
          />
        </filter>

        <filter
          id={id("detailShadow")}
          x="-35%"
          y="-35%"
          width="170%"
          height="180%"
          colorInterpolationFilters="sRGB"
        >
          <feDropShadow
            dx=".3"
            dy="1.6"
            stdDeviation="1.1"
            floodColor="#502312"
            floodOpacity=".28"
          />
        </filter>

        <clipPath id={id("laughMouth")}>
          <path d="M24 53Q50 57 76 53C75 70 65 81 50 81S25 70 24 53Z" />
        </clipPath>

        <clipPath id={id("wowMouth")}>
          <ellipse cx="50" cy="70" rx="11" ry="13.5" />
        </clipPath>
      </defs>

      {isFace && (
        <g filter={paint("shadow")}>
          <circle cx="50" cy={faceY} r={faceR + 3} fill="#fff" />
          <circle
            cx="50"
            cy={faceY}
            r={faceR}
            fill={paint(angry ? "angry" : "face")}
            stroke={angry ? "#a52321" : paint("rim")}
            strokeWidth="2.3"
          />

          <g
            transform={`translate(50 ${faceY}) scale(${faceR / 44}) translate(-50 -50)`}
          >
            <path
              d="M14 39C17 18 36 8 54 10 68 11 80 20 84 31 69 20 54 20 39 24 28 27 20 33 14 39Z"
              fill={paint("gloss")}
              opacity=".69"
            />
            <path
              d="M21 27Q30 15 45 14"
              stroke="#fff"
              strokeWidth="4.3"
              opacity=".56"
            />
            <ellipse
              cx="15.8"
              cy="35.5"
              rx="2.4"
              ry="3.5"
              transform="rotate(25 15.8 35.5)"
              fill="#fff"
              opacity=".54"
            />
            <path
              d="M14 68C21 87 43 95 63 88 75 84 83 76 87 65 78 79 65 85 50 85 34 85 22 79 14 68Z"
              fill={angry ? "#9e1320" : "#d8740b"}
              opacity=".19"
            />
            <path
              d="M29 84Q49 96 70 84"
              stroke={angry ? "#ff9e74" : "#ffe17b"}
              strokeWidth="2"
              opacity=".43"
            />
          </g>
        </g>
      )}

      {kind === "thumb" && (
        <>
          <g filter={paint("shadow")}>
            <circle cx="50" cy="50" r="47" fill="#fff" />
            <circle
              cx="50"
              cy="50"
              r="44"
              fill={paint("sky")}
              stroke="#78a9e4"
              strokeWidth="2.3"
            />
            <path
              d="M13 44C16 20 40 8 60 13 72 16 80 23 84 34 63 19 34 21 13 44Z"
              fill={paint("gloss")}
            />
            <path
              d="M20 76Q49 97 79 75"
              stroke="#e4f6ff"
              strokeWidth="3"
              opacity=".65"
            />
          </g>

          <g filter={paint("detailShadow")}>
            <path
              d="M32 46H39C44 42 48 35 50 29L53 19C54 14 60 13 64 17 68 21 67 28 65 34L63 41H76C84 41 87 48 83 54 86 58 84 63 81 65 83 70 80 74 77 75 77 80 73 83 67 83H49C44 83 40 80 36 80H32Z"
              fill="#fff"
              stroke="#fff"
              strokeWidth="7"
            />
            <path
              d="M32 46H39C44 42 48 35 50 29L53 19C54 14 60 13 64 17 68 21 67 28 65 34L63 41H76C84 41 87 48 83 54 86 58 84 63 81 65 83 70 80 74 77 75 77 80 73 83 67 83H49C44 83 40 80 36 80H32Z"
              fill={paint("skin")}
              stroke="#8c481d"
              strokeWidth="3.1"
            />

            <path
              d="M39 48C47 44 52 32 55 22 56 18 59 18 61 20"
              stroke="#fff5d9"
              strokeWidth="3.7"
              opacity=".88"
            />
            <path
              d="M64 45H76Q81 45 80 49"
              stroke="#fff0c9"
              strokeWidth="3.2"
            />
            <path
              d="M82 54H68Q63 54 63 49M81 65H67Q62 65 62 60M77 75H66Q62 75 61 71"
              stroke="#b66830"
              strokeWidth="2.8"
            />
            <path
              d="M43 51Q55 53 56 65"
              stroke="#cc7938"
              strokeWidth="2.6"
              opacity=".82"
            />
            <path
              d="M43 75Q49 79 56 79H67"
              stroke="#e98c3f"
              strokeWidth="3"
              opacity=".62"
            />

            <rect
              x="18"
              y="43"
              width="21"
              height="42"
              rx="5"
              fill="#fff"
              stroke="#fff"
              strokeWidth="5"
            />
            <rect
              x="18"
              y="43"
              width="21"
              height="42"
              rx="5"
              fill={paint("cuff")}
              stroke="#173e8b"
              strokeWidth="3"
            />
            <path
              d="M23 69V50Q23 48 26 48H33"
              stroke="#a7d9ff"
              strokeWidth="3.3"
              opacity=".9"
            />
            <path
              d="M22 80H34"
              stroke="#143a9a"
              strokeWidth="2.5"
              opacity=".65"
            />
            <circle
              cx="29"
              cy="74"
              r="3.6"
              fill={paint("white")}
              stroke="#184caa"
              strokeWidth="1.5"
            />
          </g>

          {sparkle(25, 26, 8.5)}
          {sparkle(78, 27, 5.3)}
        </>
      )}

      {kind === "laugh" && (
        <>
          {blush(22, 53, 13, 10)}
          {blush(78, 53, 13, 10)}

          <path
            d="M23 42Q32 27 42 41M58 41Q68 27 77 42"
            stroke="#fff0a0"
            strokeWidth="6"
            transform="translate(0 2)"
            opacity=".7"
          />
          <path
            d="M23 42Q32 27 42 41M58 41Q68 27 77 42"
            stroke={ink}
            strokeWidth="5.3"
          />

          <path
            d="M24 55Q50 59 76 55C75 72 65 83 50 83S25 72 24 55Z"
            fill="#ffec91"
            opacity=".75"
          />
          <g clipPath={`url(#${id("laughMouth")})`}>
            <path
              d="M24 53Q50 57 76 53C75 70 65 81 50 81S25 70 24 53Z"
              fill={paint("mouth")}
            />
            <path
              d="M30 80Q36 67 50 71 64 67 70 80L66 86H34Z"
              fill={paint("tongue")}
            />
            <path
              d="M39 74Q44 72 48 74"
              stroke="#ffc3b8"
              strokeWidth="2.2"
              opacity=".8"
            />
            <path
              d="M23 51H77L74 60Q50 67 26 60Z"
              fill={paint("teeth")}
            />
          </g>
          <path
            d="M24 53Q50 57 76 53C75 70 65 81 50 81S25 70 24 53Z"
            stroke="#572119"
            strokeWidth="3.2"
          />
          <path
            d="M20 50Q23 47 27 49M73 49Q77 47 80 50"
            stroke="#d77826"
            strokeWidth="2.8"
          />
        </>
      )}

      {kind === "cry" && (
        <>
          {blush(21, 58, 12, 9)}
          {blush(79, 58, 12, 9)}

          <path
            d="M23 31Q33 33 40 25M60 25Q67 33 77 31"
            stroke="#834512"
            strokeWidth="4.3"
          />

          <g filter={paint("detailShadow")}>
            <path
              d="M24 46Q32 41 40 46C38 57 40 66 40 77 40 86 37 92 31 92 24 92 21 87 23 80 26 68 23 57 24 46Z"
              fill={paint("tear")}
              stroke="#237cc7"
              strokeWidth="2.2"
            />
            <path
              d="M60 46Q68 41 76 46C77 57 74 68 77 80 79 87 76 92 69 92 63 92 60 86 60 77 60 66 62 57 60 46Z"
              fill={paint("tear")}
              stroke="#237cc7"
              strokeWidth="2.2"
            />
            <path
              d="M29 51Q30 65 28 79M65 51Q65 64 65 76"
              stroke="#efffff"
              strokeWidth="3.1"
              opacity=".9"
            />
            <path
              d="M28 85Q29 88 32 87M65 84Q66 88 70 87"
              stroke="#e3fbff"
              strokeWidth="2.8"
            />
          </g>

          <path
            d="M21 46Q31 36 42 46M58 46Q69 36 79 46"
            stroke={ink}
            strokeWidth="5.2"
          />
          <path
            d="M42 73Q50 61 58 73"
            stroke="#ffe797"
            strokeWidth="5"
            transform="translate(0 2)"
          />
          <path
            d="M42 73Q50 61 58 73"
            stroke={ink}
            strokeWidth="4.7"
          />
          <path
            d="M46 78Q50 76 54 78"
            stroke="#df8c29"
            strokeWidth="2.6"
          />
        </>
      )}

      {kind === "angry" && (
        <>
          <path
            d="M19 42Q30 48 43 49M57 49Q70 48 81 42"
            stroke="#a62820"
            strokeWidth="7"
            opacity=".24"
          />

          <path
            d="M21 35 42 45M79 35 58 45"
            stroke="#ffad78"
            strokeWidth="6.8"
            transform="translate(0 2)"
            opacity=".54"
          />
          <path
            d="M21 35 42 45M79 35 58 45"
            stroke="#43151a"
            strokeWidth="6.3"
          />

          {eye(35, 54, 5.5, 6.6)}
          {eye(65, 54, 5.5, 6.6)}

          <path
            d="M34 78Q50 61 66 78"
            stroke="#ff9b6d"
            strokeWidth="5.5"
            transform="translate(0 2)"
            opacity=".55"
          />
          <path
            d="M34 78Q50 61 66 78"
            stroke="#45131b"
            strokeWidth="5.4"
          />

          <path
            d="M45 38 48 43M55 38 52 43"
            stroke="#bb3425"
            strokeWidth="2.6"
          />

          <g filter={paint("detailShadow")}>
            <path
              d="M73 6Q73 16 64 16M83 6Q83 16 92 16M64 26Q73 26 73 35M92 26Q83 26 83 35"
              stroke="#fff"
              strokeWidth="8"
            />
            <path
              d="M73 6Q73 16 64 16M83 6Q83 16 92 16M64 26Q73 26 73 35M92 26Q83 26 83 35"
              stroke="#b91e2e"
              strokeWidth="4.2"
            />
          </g>

          <path
            d="M9 27C4 23 7 16 13 17 12 10 22 8 25 14 30 10 36 14 34 20"
            stroke="#fff"
            strokeWidth="6.5"
          />
          <path
            d="M9 27C4 23 7 16 13 17 12 10 22 8 25 14 30 10 36 14 34 20"
            stroke="#a9bbce"
            strokeWidth="3"
          />
        </>
      )}

      {kind === "question" && (
        <>
          {blush(24, 64, 10, 7)}
          {blush(76, 60, 10, 7)}

          <g transform="rotate(-6 50 54)">
            <path
              d="M25 39Q32 30 42 35M59 39Q67 38 74 44"
              stroke="#73400d"
              strokeWidth="4.3"
            />
            {eye(35, 52, 5.2, 6.7)}
            {eye(65, 52, 5.2, 6.7)}

            <path
              d="M39 75Q47 68 59 74"
              stroke="#ffec96"
              strokeWidth="5"
              transform="translate(0 2)"
            />
            <path
              d="M39 75Q47 68 59 74"
              stroke={ink}
              strokeWidth="4.6"
            />
          </g>

          <g filter={paint("detailShadow")}>
            {questionMark(53, 17, 0.64, -18)}
            {questionMark(72, 19, 0.94, 7)}
            {questionMark(90, 27, 0.53, 24)}
          </g>
        </>
      )}

      {kind === "hurry" && (
        <>
          <g filter={paint("shadow")}>
            <path
              d="M48 20V10H60V20M76 24 83 16"
              stroke="#fff"
              strokeWidth="12"
            />
            <rect
              x="42"
              y="4"
              width="24"
              height="11"
              rx="4"
              fill="#fff"
              stroke="#fff"
              strokeWidth="4"
            />
            <rect
              x="48"
              y="10"
              width="12"
              height="12"
              rx="2"
              fill={paint("metal")}
              stroke="#34455f"
              strokeWidth="2.5"
            />
            <rect
              x="42"
              y="4"
              width="24"
              height="11"
              rx="4"
              fill={paint("metal")}
              stroke="#34455f"
              strokeWidth="2.5"
            />
            <path
              d="M47 7H60"
              stroke="#edf6ff"
              strokeWidth="2"
              opacity=".85"
            />
            <g transform="rotate(40 81 19)">
              <rect
                x="75"
                y="12"
                width="12"
                height="15"
                rx="3"
                fill={paint("metal")}
                stroke="#34455f"
                strokeWidth="2.5"
              />
            </g>

            <circle cx="53" cy="55" r="41.5" fill="#fff" />
            <circle
              cx="53"
              cy="55"
              r="38.5"
              fill={paint("red")}
              stroke="#b51f2a"
              strokeWidth="2.6"
            />
            <circle
              cx="53"
              cy="55"
              r="31.5"
              fill={paint("dial")}
              stroke="#b51f2a"
              strokeWidth="2.5"
            />

            <path
              d="M53 26A29 29 0 0 1 78.1 69.5L53 55Z"
              fill="#ffdad2"
            />
            <path
              d="M53 27A28 28 0 0 1 77.25 69"
              stroke="#ff6755"
              strokeWidth="3.5"
            />

            {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map(
              (angle) => (
                <path
                  key={angle}
                  d={angle % 90 === 0 ? "M53 28V33" : "M53 28V30.5"}
                  transform={`rotate(${angle} 53 55)`}
                  stroke="#52647c"
                  strokeWidth={angle % 90 === 0 ? 3.4 : 2.2}
                />
              ),
            )}

            <path
              d="M53 57V35"
              stroke="#bcc8d8"
              strokeWidth="5.8"
            />
            <path
              d="M53 55V33"
              stroke="#1e3049"
              strokeWidth="5.4"
            />
            <path
              d="M53 55 70 65"
              stroke="#e72831"
              strokeWidth="5"
            />
            <circle cx="53" cy="55" r="5.5" fill="#24364d" />
            <circle cx="53" cy="55" r="2.3" fill="#e5f1ff" />

            <path
              d="M22 40Q32 20 55 20"
              stroke="#ffb9a3"
              strokeWidth="3.1"
              opacity=".9"
            />
            <path
              d="M27 36Q34 27 44 26"
              stroke="#fff"
              strokeWidth="2.6"
              opacity=".8"
            />
          </g>

          <path
            d="M6 39H17M4 53H14M7 67H17"
            stroke="#fff"
            strokeWidth="8"
          />
          <path
            d="M6 39H17M4 53H14M7 67H17"
            stroke="#f39816"
            strokeWidth="4.5"
          />

          <g filter={paint("detailShadow")}>
            <rect
              x="45"
              y="72"
              width="51"
              height="24"
              rx="12"
              fill="#fff"
              stroke="#fff"
              strokeWidth="5"
            />
            <rect
              x="45"
              y="72"
              width="51"
              height="24"
              rx="12"
              fill={paint("red")}
              stroke="#bb1d2c"
              strokeWidth="2"
            />
            <path
              d="M53 76H87"
              stroke="#ffb5a4"
              strokeWidth="1.9"
              opacity=".75"
            />
            <text
              x="70.5"
              y="90"
              fill="#fff"
              fontSize="16"
              fontWeight="900"
              textAnchor="middle"
              letterSpacing="-.7"
            >
              빨리!
            </text>
          </g>
        </>
      )}

      {kind === "wow" && (
        <>
          {blush(20, 58, 11, 8)}
          {blush(80, 58, 11, 8)}

          <path
            d="M21 27Q30 17 40 24M60 24Q70 17 79 27"
            stroke="#79400e"
            strokeWidth="4.1"
          />

          {[32, 68].map((x) => (
            <g key={x}>
              <ellipse
                cx={x}
                cy="42"
                rx="12.3"
                ry="14"
                fill="#dc841b"
                opacity=".45"
              />
              <ellipse
                cx={x}
                cy="40.5"
                rx="12.3"
                ry="14"
                fill={paint("white")}
                stroke="#6d3a13"
                strokeWidth="2.8"
              />
              <ellipse
                cx={x + (x < 50 ? 1.4 : -1.4)}
                cy="41.5"
                rx="6.6"
                ry="8.2"
                fill={paint("eye")}
              />
              <circle
                cx={x + (x < 50 ? -0.8 : -3.6)}
                cy="38.5"
                r="2.5"
                fill="#fff"
              />
              <circle
                cx={x + (x < 50 ? 3.7 : 0.9)}
                cy="45"
                r="1.2"
                fill="#fff"
                opacity=".7"
              />
            </g>
          ))}

          <ellipse
            cx="50"
            cy="72"
            rx="11.3"
            ry="13.8"
            fill="#fff09d"
            opacity=".75"
          />
          <ellipse
            cx="50"
            cy="70"
            rx="11"
            ry="13.5"
            fill={paint("mouth")}
          />
          <g clipPath={`url(#${id("wowMouth")})`}>
            <ellipse
              cx="50"
              cy="83"
              rx="10"
              ry="6.8"
              fill={paint("tongue")}
            />
          </g>
          <ellipse
            cx="50"
            cy="70"
            rx="11"
            ry="13.5"
            stroke="#552016"
            strokeWidth="3.3"
          />

          <g filter={paint("detailShadow")}>
            <path
              d="M86 9C85 17 76 24 76 31 76 37 80 41 86 41S96 37 96 31C96 24 89 18 86 9Z"
              fill="#fff"
              stroke="#fff"
              strokeWidth="5"
            />
            <path
              d="M86 9C85 17 76 24 76 31 76 37 80 41 86 41S96 37 96 31C96 24 89 18 86 9Z"
              fill={paint("water")}
              stroke="#237bc5"
              strokeWidth="2.7"
            />
            <path
              d="M85 20Q80 27 81 31"
              stroke="#fff"
              strokeWidth="3.2"
              opacity=".95"
            />
            <circle cx="83" cy="35" r="1.5" fill="#eafcff" />
          </g>
        </>
      )}

      {kind === "think" && (
        <>
          {blush(24, 62, 10, 7)}
          {blush(76, 59, 10, 7)}

          <path
            d="M23 39Q31 28 43 35M59 42Q67 37 75 40"
            stroke="#79410f"
            strokeWidth="4.4"
          />

          {eye(36, 49, 5.3, 6.8)}
          {eye(68, 48, 5.3, 6.8)}

          <path
            d="M35 68Q45 64 56 69"
            stroke="#ffed9c"
            strokeWidth="4.8"
            transform="translate(0 2)"
          />
          <path
            d="M35 68Q45 64 56 69"
            stroke={ink}
            strokeWidth="4.5"
          />

          <g filter={paint("detailShadow")}>
            <path
              d="M45 76 59 71 70 59C75 53 83 59 79 65L71 76C76 77 78 82 75 86L66 94Q63 96 57 95L43 91C36 89 34 82 39 78Q41 76 45 76Z"
              fill="#fff"
              stroke="#fff"
              strokeWidth="5.5"
            />
            <path
              d="M45 76 59 71 70 59C75 53 83 59 79 65L71 76C76 77 78 82 75 86L66 94Q63 96 57 95L43 91C36 89 34 82 39 78Q41 76 45 76Z"
              fill={paint("skin")}
              stroke="#8d491d"
              strokeWidth="3"
            />
            <path
              d="M43 80 60 75 73 61"
              stroke="#fff1cb"
              strokeWidth="3"
              opacity=".9"
            />
            <path
              d="M71 76 65 81M73 84 67 88M47 85 56 87"
              stroke="#b86b2d"
              strokeWidth="2.7"
            />
          </g>

          <g filter={paint("detailShadow")}>
            <circle
              cx="56"
              cy="30"
              r="3.1"
              fill="#fff"
              stroke="#9c8abf"
              strokeWidth="1.7"
            />
            <path
              d="M60 25C54 25 50 21 50 16S55 7 61 7H84C91 7 95 11 95 17S91 27 84 27H68L62 32 63 25Z"
              fill="#fff"
              stroke="#fff"
              strokeWidth="5"
            />
            <path
              d="M60 25C54 25 50 21 50 16S55 7 61 7H84C91 7 95 11 95 17S91 27 84 27H68L62 32 63 25Z"
              fill={paint("white")}
              stroke="#9175bb"
              strokeWidth="2.3"
            />
            <circle cx="62" cy="17" r="3" fill="#7043ae" />
            <circle cx="72.5" cy="17" r="3" fill="#7043ae" />
            <circle cx="83" cy="17" r="3" fill="#7043ae" />
          </g>
        </>
      )}

      {kind === "cool" && (
        <>
          {blush(21, 59, 10, 7)}
          {blush(79, 59, 10, 7)}

          <g transform="rotate(-5 50 48)">
            <path
              d="M12 36H88L84 51Q81 61 68 61 55 61 52 46H48Q45 61 32 61 19 61 16 51Z"
              fill="#a95b12"
              opacity=".3"
              transform="translate(0 3)"
            />

            <g filter={paint("detailShadow")}>
              <path
                d="M10 32Q28 29 44 33L50 35 56 33Q72 29 90 32L89 40 85 42C84 53 80 59 69 59 58 59 54 53 52 43Q50 41 48 43C46 53 42 59 31 59 20 59 16 53 15 42L11 40Z"
                fill="#171827"
                stroke="#111323"
                strokeWidth="2.8"
              />
              <path
                d="M19 37Q31 34 44 38C43 49 40 55 31 55 22 55 20 49 19 37Z"
                fill={paint("lens")}
                stroke="#44536d"
                strokeWidth="1.5"
              />
              <path
                d="M56 38Q69 34 81 37C80 49 78 55 69 55 60 55 57 49 56 38Z"
                fill={paint("lens")}
                stroke="#44536d"
                strokeWidth="1.5"
              />

              <path
                d="M22 39 28 38 22 46ZM31 38 38 38 26 51Q24 49 24 47Z"
                fill={paint("reflection")}
              />
              <path
                d="M59 39 65 38 60 46ZM68 38 75 38 63 51Q61 49 61 47Z"
                fill={paint("reflection")}
              />

              <path
                d="M14 34Q28 32 42 35M58 35Q72 32 86 34"
                stroke="#65718b"
                strokeWidth="1.9"
                opacity=".85"
              />
              <circle cx="15" cy="37" r="1.6" fill="#d5e5f7" />
              <circle cx="85" cy="37" r="1.6" fill="#d5e5f7" />
            </g>

            <path
              d="M32 69Q50 76 70 64C67 77 57 82 47 79Q37 77 32 69Z"
              fill="#ffed98"
              transform="translate(0 2)"
              opacity=".7"
            />
            <path
              d="M32 69Q50 76 70 64C67 77 57 82 47 79Q37 77 32 69Z"
              fill={paint("teeth")}
              stroke="#532810"
              strokeWidth="3.5"
            />
            <path
              d="M67 63Q70 61 74 64"
              stroke="#7c4214"
              strokeWidth="3"
            />
          </g>

          {sparkle(81, 17, 10.5)}
          {sparkle(91, 32, 5.2)}
          {sparkle(13, 67, 6.5)}
        </>
      )}
    </svg>
  );
}
