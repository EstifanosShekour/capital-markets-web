import { prisma } from "@/lib/prisma";

const DEFAULT_LIMIT = 20;

export function dailyLimit(): number {
  const raw = process.env.DAILY_ANALYSIS_LIMIT?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_LIMIT;
}

// Claims one analysis for today (UTC). Returns how many are left, or null if the
// limit is reached. Check and increment are one statement, so parallel requests
// can't slip past the limit.
export async function claimAnalysis(userId: string): Promise<number | null> {
  const limit = dailyLimit();
  if (limit === 0) return null;
  const day = new Date().toISOString().slice(0, 10);
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO analysis_usage (user_id, day, count) VALUES (${userId}, ${day}, 1)
    ON CONFLICT (user_id, day) DO UPDATE SET count = analysis_usage.count + 1
    WHERE analysis_usage.count < ${limit}
    RETURNING count`;
  return rows.length ? limit - rows[0].count : null;
}
