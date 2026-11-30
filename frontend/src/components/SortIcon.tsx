import React from "react";
import Svg, { Path } from "react-native-svg";
import { colors } from "@/src/theme";

// Designer's sort glyph: up arrow on the left, down arrow on the right, with a gap.
export function SortIcon({ size = 18, color = colors.accent }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <Path
        d="M7 4.5L4.5 2L2 4.5M4.5 2L4.5 13M9 11.5L11.5 14L14 11.5M11.5 14L11.5 3"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
