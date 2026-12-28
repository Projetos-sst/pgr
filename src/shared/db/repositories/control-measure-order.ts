import { sql } from "drizzle-orm";

import { controlMeasures } from "../schema/risks";

const LEVEL_ORDER = sql`array_position(
  ARRAY['elimination','substitution','collective_protection','administrative','ppe']::text[],
  ${controlMeasures.controlLevel}::text
)`;

export const CONTROL_MEASURE_ORDER = [
  LEVEL_ORDER,
  controlMeasures.createdAt,
  controlMeasures.id,
];
