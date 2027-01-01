import type { Artwork } from "@/domain/stamps";

// This is the shared printing surface for the web book and chat image.
export function drawing(art: Artwork, size: number) {
  return (
    <svg
      role="img"
      aria-label={art.alt}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="100" height="100" fill={art.background} />
      {art.layers.map((layer, i) => {
        const paint = layer.stroke
          ? {
              stroke: layer.ink,
              strokeWidth: layer.stroke,
              strokeLinecap: "round" as const,
              strokeLinejoin: "round" as const,
              fill: "none",
            }
          : { fill: layer.ink };
        return "path" in layer ? (
          <path key={i} d={layer.path} {...paint} />
        ) : (
          <circle key={i} cx={layer.x} cy={layer.y} r={layer.r} {...paint} />
        );
      })}
    </svg>
  );
}

export function Postage({ art }: { art: Artwork }) {
  return (
    <span className="postage">
      <span className="stamp-face">
        {drawing(art, 180)}
        <span aria-hidden="true">{art.caption}</span>
      </span>
    </span>
  );
}
