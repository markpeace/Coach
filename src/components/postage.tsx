"use client";
import { useId } from "react";
import type { StampId } from "@/domain/stamps";

// Each print has its own palette, subject and repeating perforation.
const inks = {
  move: ["#244954", "#409687", "#e8d48c", "PEAKS"],
  win: ["#7a3429", "#ed8354", "#ffdc7c", "LIFT"],
  pause: ["#373051", "#8670a4", "#e7b5aa", "STILL"],
  mix: ["#86432e", "#ea744e", "#efb95a", "CAMP"],
  learn: ["#213d61", "#477ba1", "#88c6cb", "BEACON"],
  review: ["#2a4058", "#7189b0", "#e9bfa1", "TIDE"],
  record: ["#335348", "#73a285", "#f5cd7a", "GROW"],
  return: ["#713247", "#ca5d53", "#f8b879", "HOME"],
  rhythm: ["#204658", "#3f8282", "#f3b768", "GROVE"],
} as const;
const paper = "#fff4d8";
export function Postage({ id }: { id: StampId }) {
  const code = "s" + useId().replace(/:/g, "");
  const [dark, mid, light, word] = inks[id];
  const tree = (x: number, y: number, s: number) => (
    <path
      transform={`translate(${x} ${y})scale(${s})`}
      d="M-2 0V-6H-13L-7-15H-11L-4-24H-8L0-40L8-24H4L11-15H7L13-6H2V0Z"
    />
  );
  const star = (x: number, y: number, s = 1) => (
    <path
      transform={`translate(${x} ${y})scale(${s})`}
      d="M0-7L1.6-1.7L6 0 1.6 1.5 0 7-1.6 1.5-6 0-1.6-1.7Z"
    />
  );
  return (
    <svg viewBox="0 0 112 134" aria-hidden="true" className="postage">
      <defs>
        <mask id={code}>
          <rect width="112" height="134" fill="white" />
          {Array.from({ length: 10 }, (_, i) => (
            <g key={i}>
              <circle r="3" cx={6.5 + i * 11} cy="0" />
              <circle r="3" cx={6.5 + i * 11} cy="134" />
            </g>
          ))}
          {Array.from({ length: 12 }, (_, i) => (
            <g key={i}>
              <circle r="3" cy={6.5 + i * 11} cx="0" />
              <circle r="3" cy={6.5 + i * 11} cx="112" />
            </g>
          ))}
        </mask>
        <clipPath id={code + "art"}>
          <rect x="11" y="11" width="90" height="91" rx="1" />
        </clipPath>
      </defs>
      <g mask={`url(#${code})`}>
        <rect width="112" height="134" fill={paper} />
        <rect x="8" y="8" width="96" height="118" stroke={dark} strokeWidth="1.3" fill={dark} />
        <g clipPath={`url(#${code}art)`}>
          <rect x="10" y="10" width="92" height="93" fill={light} />
          <circle cx={id === "move" ? 34 : 73} cy="41" r="19" fill={paper} />
          <path fill={mid} d="M8 70L35 49 61 67 87 55 110 64V106H8Z" />
          <path fill={dark} d="M4 69Q23 61 54 83T110 73V108H4Z" />
          {(id === "move" || id === "mix") && (
            <>
              <path fill={mid} d="M10 89L62 24 107 84 110 104H10Z" />
              <path fill={dark} d="M62 24L100 69 108 102H24L55 73 46 70Z" />
              <path fill={paper} d="M34 59L62 24 89 56 67 43 73 57 59 46 42 68 48 49Z" />
              <path fill={dark} d="M7 70L52 94 104 67V109H7Z" />
              <g fill={dark}>
                {tree(23, 97, 1.2)}
                {tree(83, 90, 0.8)}
                {tree(97, 95, 1.15)}
              </g>
              {id === "mix" ? (
                <>
                  <path d="M29 95L56 58 84 95Z" fill={paper} />
                  <path d="M29 95L56 58 52 95Z" fill={light} />
                  <path d="M56 95L62 79 74 95Z" fill={dark} />
                </>
              ) : (
                <path fill={paper} d="M35 105Q72 90 52 86Q84 88 56 105Z" />
              )}
            </>
          )}
          {id === "win" && (
            <>
              <path fill={dark} d="M48 64C43 58 29 49 29 35C29 8 75 8 75 35C75 49 61 58 56 64Z" />
              <path fill={paper} d="M48 62C23 25 49 17 52 17C68 19 76 35 56 62Z" />
              <path fill={mid} d="M50 63Q40 22 52 17Q64 22 54 63Z" />
              <path fill={dark} d="M48 66H56L55 72H49Z" />
              <g fill={paper}>
                {star(22, 56, 0.8)}
                {star(86, 26)}
              </g>
              <path fill={paper} d="M7 84Q42 96 100 69L106 73Q48 98 7 91Z" />
            </>
          )}
          {id === "pause" && (
            <>
              <path fill={mid} d="M8 10H108V76Q51 95 10 56Z" />
              <path fill={paper} d="M67 21A24 24 0 1 0 82 62A26 26 0 0 1 67 21Z" />
              <g fill={paper}>
                {star(29, 31)}
                {star(85, 40, 0.8)}
                {star(34, 59, 0.64)}
                {star(76, 24, 0.5)}
              </g>
              <path fill={dark} d="M7 76L28 61 59 80 84 62 104 72V106H7Z" />
              <path fill={light} d="M10 84H101L70 87H30L68 93H10Z" />
            </>
          )}
          {(id === "review" || id === "learn" || id === "return") && (
            <>
              <path fill={dark} d="M5 70H109V105H5Z" />
              <path fill={mid} d="M9 83Q30 73 52 83T108 80V105H6Z" />
              <path
                d="M5 93Q33 84 56 94T108 91M64 75H94M14 79H35"
                stroke={paper}
                strokeWidth="2"
                fill="none"
              />
              {id === "learn" ? (
                <>
                  <path fill={dark} d="M6 89L23 75 60 63 77 88Z" />
                  <path d="M30 74L35 32H48L53 73Z" fill={paper} stroke={dark} strokeWidth="2" />
                  <path d="M29 33L41 20 54 33ZM30 46H52V50H30ZM33 58H50V64H33Z" fill={dark} />
                  <path fill={light} d="M38 36H45V43H38Z" />
                </>
              ) : (
                <>
                  <path d="M26 71H86L74 82H35Z" fill={paper} />
                  <path fill={dark} d="M53 23V68H22Z" />
                  <path fill={paper} d="M56 25V68H80Q66 55 56 25Z" />
                  <path
                    stroke={dark}
                    d="M55 22V71M24 32l6 4 7-4M71 24l6 4 5-4"
                    strokeWidth="2"
                    fill="none"
                  />
                  {id === "return" && <path d="M55 20H73L55 28Z" fill={dark} />}
                </>
              )}
            </>
          )}
          {id === "rhythm" && (
            <>
              <g fill={dark}>
                {tree(13, 97, 1.25)}
                {tree(36, 99, 2)}
                {tree(68, 101, 1.2)}
                {tree(96, 91, 1.4)}
              </g>
              <path d="M8 88Q53 81 105 100H8Z" fill={paper} />
              <path d="M50 105Q91 83 110 87V106Z" fill={mid} />
            </>
          )}
          {id === "record" && (
            <>
              <path d="M56 96Q62 61 42 39" stroke={dark} strokeWidth="4" fill="none" />
              <path
                d="M53 55Q25 53 22 24Q53 24 53 55M57 68Q61 34 92 33Q90 60 57 68M56 79Q30 78 22 60Q48 57 56 79Z"
                fill={dark}
              />
              <path d="M33 98Q57 77 86 98Z" fill={paper} />
            </>
          )}
        </g>
        <text
          fill={paper}
          x="56"
          y="119"
          textAnchor="middle"
          fontFamily="Georgia,serif"
          fontSize="12"
          fontWeight="bold"
          letterSpacing="1.8"
        >
          {word}
        </text>
      </g>
    </svg>
  );
}
