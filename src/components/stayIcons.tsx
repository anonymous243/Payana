import React from "react";

/**
 * Payana stay-type icons. Drawn for Indian stays on a 24px grid in the same style as
 * every other icon: 1.75 line, round caps and joins, no fills.
 */
export type StayType =
  | "homestays"
  | "lodges"
  | "cottages"
  | "plantations"
  | "havelis-heritage"
  | "beach-villas"
  | "farmstays"
  | "resorts";

export const STAY_ICON_PATHS: Record<StayType, string[]> = {
  // tiled-roof house with a verandah
  homestays: [
    "M2.5 10.5 12 4l9.5 6.5",
    "M4.5 9.2V20h15V9.2",
    "M2 20h20",
    "M10 20v-5h4v5",
    "M4.5 13h15",
    "M7.5 13v7M16.5 13v7",
  ],
  // small town lodge: rooms in a block plus a reception wing
  lodges: [
    "M2 21h20",
    "M4 21V5h11v16",
    "M15 10h5v11",
    "M7.5 9h4M7.5 12.5h4M7.5 16h4",
    "M8.5 21v-2.5h2V21",
  ],
  // stone cottage with chimney against a hill
  cottages: [
    "M2 20h20",
    "M14 20c1.6-3.8 4-5.6 8-6",
    "M3.5 13.5 9.5 8l6 5.5",
    "M5 12.2V20h9v-7.8",
    "M8.5 20v-3.5h2V20",
    "M12.5 10.5V7.5h1.5v4.4",
  ],
  // coffee leaf over terraced rows
  plantations: [
    "M2 20h20",
    "M3 16.5c3-1.2 6-1.2 9 0s6 1.2 9 0",
    "M3 12.5c3-1.2 6-1.2 9 0s6 1.2 9 0",
    "M12 9.5V6.5",
    "M12 6.5c0-2.2 1.8-4 4.5-4 0 2.2-1.8 4-4.5 4Z",
  ],
  // haveli facade: chhatri dome and arched jharokhas
  "havelis-heritage": [
    "M3 21h18",
    "M5 21V9h14v12",
    "M4 9h16",
    "M9.5 9a2.5 2.5 0 0 1 5 0",
    "M12 6.5V5",
    "M7.5 17v-3a1.5 1.5 0 0 1 3 0v3",
    "M13.5 17v-3a1.5 1.5 0 0 1 3 0v3",
  ],
  // palm and a low villa by the shore
  "beach-villas": [
    "M2 20h20",
    "M7 20c0-4 .6-7 2-10",
    "M9 10c-1.5-1.5-4-1.8-6-.5",
    "M9 10c.6-2 2.6-3.4 5-3",
    "M9 10c-.4-2.2-2.3-3.6-4.6-3.6",
    "M13 20v-5h7v5",
    "M12 15.5l4.5-3.5 4.5 3.5",
  ],
  // barn with hayloft beside crop rows
  farmstays: [
    "M2 21h20",
    "M4 21v-9l5-4.5 5 4.5v9",
    "M7.5 21v-4h3v4",
    "M9 10.5v2",
    "M17 21v-5M20 21v-7",
    "M17 16c0-1.2.9-2 2-2.5",
  ],
  // jungle camp: tent and a tree
  resorts: [
    "M2 21h20",
    "M3 21 8.5 10 14 21",
    "M8.5 21v-4",
    "M18 21v-4",
    "M18 17a3 3 0 0 0 2.5-4.7A3 3 0 0 0 18 7a3 3 0 0 0-2.5 5.3A3 3 0 0 0 18 17Z",
  ],
};

export function StayTypeIcon({ type, className = "w-5 h-5" }: { type: StayType; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {STAY_ICON_PATHS[type].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** Same icons as components, for maps like { homestays: HomestayTypeIcon }. */
const make = (type: StayType) => {
  const C = ({ className }: { className?: string }) => <StayTypeIcon type={type} className={className} />;
  C.displayName = `StayIcon(${type})`;
  return C;
};
export const STAY_ICONS: Record<StayType, React.ComponentType<{ className?: string }>> = {
  homestays: make("homestays"),
  lodges: make("lodges"),
  cottages: make("cottages"),
  plantations: make("plantations"),
  "havelis-heritage": make("havelis-heritage"),
  "beach-villas": make("beach-villas"),
  farmstays: make("farmstays"),
  resorts: make("resorts"),
};
