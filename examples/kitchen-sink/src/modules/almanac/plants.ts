export interface BedProps {
  plant: string;
  length: number;
  width: number;
  spacing: number;
}

/** Plants in a square grid. */
export const plantsThatFit = (length: number, width: number, spacing: number): number =>
  Math.max(1, Math.floor(length / spacing)) * Math.max(1, Math.floor(width / spacing));
