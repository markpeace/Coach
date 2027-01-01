import { useId } from "react";

// A wide travel print on desktop. The right-hand valley stands alone on small screens.
export function Landscape() {
  const id = useId().replace(/:/g, "");
  const ink = (key: string) => "url(#" + id + key + ")";
  const grove = (
    count: number,
    x: number,
    y: number,
    span: number,
    slope: number,
    height: number,
    colour: string,
  ) =>
    Array.from({ length: count }, (_, i) => {
      const u = i / count,
        h = height * (0.34 + 0.66 * Math.pow(Math.cos(i * 41.7), 2));
      const base = y + slope * u + Math.sin(i * 0.7) * 3;
      return (
        <use
          key={i}
          href={"#" + id + "tree"}
          transform={`translate(${x + span * u} ${base}) scale(${h / 104} ${h / 100})`}
          fill={colour}
        />
      );
    });
  return (
    <svg
      className="landscape"
      viewBox="0 0 1040 400"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id + "sky"} x2="0" y2="1">
          <stop stopColor="#f6c0a4" />
          <stop offset=".48" stopColor="#fee2af" />
          <stop offset="1" stopColor="#e8a983" />
        </linearGradient>
        <linearGradient id={id + "air"}>
          <stop stopColor="#fbe8cd" />
          <stop offset=".16" stopColor="#fbe8cd" stopOpacity=".9" />
          <stop offset=".46" stopColor="#ffe3bf" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id + "sun"} x2="0" y2="1">
          <stop stopColor="#ffeb9a" />
          <stop offset="1" stopColor="#ffbd51" />
        </linearGradient>
        <path
          id={id + "tree"}
          d="M0-100L-6-80L-3-81L-11-66L-6-68L-15-52L-9-54L-20-35L-11-38L-23-18L-15-21L-25-7L-2-11L-2 0H2V-10L22-7L12-20L23-17L10-38L17-37L9-55L16-52L6-70L10-68L3-84L6-81Z"
        />
        <filter id={id + "grain"} x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency=".63"
            numOctaves="3"
            seed="17"
            stitchTiles="stitch"
          />
          <feColorMatrix type="saturate" values="0" />
        </filter>
      </defs>
      <path d="M0 0H1040V400H0Z" fill={ink("sky")} />
      <circle cx="731" cy="128" r="81" fill={ink("sun")} />
      <g fill="#ffedc5" opacity=".74">
        <path d="M472 92q45-4 68-2 25-15 52-6 30-5 45 3l66 6zm288-32 42-6q12-10 35-8 15-12 43-4 27 5 42 14l52 4zM516 132l49-7 37 3 55 5z" />
        <path d="M742 105l68-5 45 3 44 5h-122zM282 55l68-7 21 1 74 5z" />
      </g>
      <path
        fill="#db897d"
        d="M0 228L260 148L386 181L492 115L530 132L592 111L670 168L713 153L748 161L792 141L856 103L887 112L956 69L1040 104V400H0Z"
      />
      <path
        fill="#b26f79"
        d="M175 235L391 143L432 153L484 144L563 183L611 172L646 185L704 178L785 201L884 134L946 121L1010 66L1040 82V400H175Z"
      />
      <path
        fill="#8e6075"
        d="M0 242L380 144 412 145 462 169 493 172 561 206 626 197 713 222 774 215 834 181 891 178 938 137 1004 110 1040 72V400H289Z"
      />
      <path
        fill="#694e6a"
        d="M405 221L464 182 565 235 596 222 646 246 724 247 812 218 881 192 913 194 969 159 1040 112V400H405Z"
      />
      <path fill="#f7b179" d="M355 242H895L809 249 859 253 760 261 815 265 751 274 930 338H424Z" />
      <path
        fill="#ffdc9d"
        d="M666 245h115l-73 4h-41l37-2zm-13 9 117-2-67 5zm-12 8 80-1 24 2-55 2zm43 6 42-1 14 3-89 1z"
      />
      <path fill="#4a425c" d="M1040 133Q980 207 886 211T759 245L888 243 789 272 1040 317Z" />
      {grove(42, 814, 232, 238, -60, 43, "#4a425c")}
      <path fill="#5c4960" d="M0 179Q355 146 464 215T673 263Q523 312 0 316Z" />
      {grove(38, 377, 189, 219, 75, 36, "#5c4960")}
      <path fill="#ce6a4c" d="M44 245Q292 202 440 252T788 292L1040 329V400H35Z" />
      <path fill="#994457" d="M1040 230Q975 213 835 262T575 308L781 346H1040Z" />
      <path fill="#e28651" d="M1040 267Q916 241 771 292T536 339L736 394H1040Z" />
      <path fill="#f4a459" d="M372 299Q509 289 641 313T912 327L1040 398H278Z" />
      <path
        fill="#fee0a1"
        d="M809 280C723 298 641 285 634 301S794 320 770 335 605 340 526 400H691C673 365 839 359 803 329S582 301 712 295Q776 291 809 280Z"
      />
      <path fill="#37334e" d="M1040 213C924 252 912 323 752 363Q704 380 673 400H1040Z" />
      {grove(30, 827, 344, 221, -108, 91, "#37334e")}
      <path fill="#282a43" d="M1040 230C944 303 930 318 848 355L731 400H1040Z" />
      {grove(9, 927, 334, 133, -45, 174, "#282a43")}
      <use href={"#" + id + "tree"} transform="translate(980 313)scale(1.73 2.21)" fill="#282a43" />
      <use href={"#" + id + "tree"} transform="translate(920 340)scale(1.09 1.42)" fill="#282a43" />
      <path fill="#5d3c56" d="M104 254Q218 246 329 287Q377 303 461 301T677 341Q562 369 541 400H0Z" />
      {grove(27, 316, 293, 190, 21, 75, "#5d3c56")}
      <path fill="#352d49" d="M0 295Q148 254 296 310T598 400H0Z" />
      {grove(13, 318, 343, 143, 26, 124, "#352d49")}
      <g stroke="#40344b" fill="none" strokeWidth="2.6" strokeLinecap="round">
        <path d="M573 54q8 0 13 7 6-8 16-9M610 73q6-1 11 5 4-6 12-8M551 70q5 0 8 4 4-5 9-6" />
      </g>
      <g transform="translate(704 330)">
        <path stroke="#30283f" strokeWidth="4" fill="none" d="M-3-19L-8 0M-2-18L6-2" />
        <path fill="#e54928" d="M-6-16L-5-32Q0-35 4-30L5-15Z" />
        <circle r="4" cy="-36" fill="#2a233d" />
        <path
          stroke="#31233d"
          strokeLinecap="round"
          d="M4-28L8-19 13-22M13-24L15-2M-6-26V-20"
          strokeWidth="2.3"
          fill="none"
        />
        <rect x="-9" y="-31" width="7" height="13" rx="3" fill="#382c46" />
        <path fill="#36253b" opacity=".55" d="M-10-1L8-3 29 1Z" />
      </g>
      <path d="M0 0H1040V400H0Z" fill={ink("air")} />
      <path d="M0 0H1040V400H0Z" filter={ink("grain")} opacity=".21" style={{ mixBlendMode: "multiply" }} />
    </svg>
  );
}
