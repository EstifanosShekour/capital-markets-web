import { NextResponse } from "next/server";
import { z } from "zod";
import Anthropic from "@anthropic-ai/sdk";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ANALYSIS_MODELS } from "@/lib/models";
import { claimAnalysis, dailyLimit } from "@/lib/usage";
import { cikFor, latest10Q, fetch10QText } from "@/lib/sec";

// Generating a full analysis has measured 60-95s (large filing + long JSON
// output) with real variance, so this needs headroom under Vercel's 300s
// Hobby/Fluid ceiling.
export const maxDuration = 180;
export const dynamic = "force-dynamic";

const SYSTEM =
  "You are a skeptical equity analyst reading 10-Q filings to find what headline numbers hide " +
  "(one-off items distorting earnings, inorganic growth, balance-sheet fragility, deterioration the " +
  "trailing ratios miss). You never give buy/sell advice, never invent figures, and flag truncation.";

const Body = z.object({
  symbol: z.string().min(1).max(10).toUpperCase(),
  model: z.enum(ANALYSIS_MODELS).default(ANALYSIS_MODELS[0]),
});

// Saved results are shared between users, so these figures come from our own
// snapshot rather than the request: nobody can slip text into a shared analysis.
async function screenerFigures(symbol: string): Promise<string> {
  const s = await prisma.marketSnapshot.findUnique({ where: { symbol } });
  return s ? `%fromHigh=${s.pctFromHigh}, P/E=${s.pe}, PEG=${s.peg}, ROE=${s.roe}` : "n/a";
}

// The newest saved analysis for each requested symbol. Never calls Claude or the SEC.
export async function GET(req: Request) {
  if (!((await auth())?.user as any)?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const symbols = (sp.get("symbols") ?? "").toUpperCase().split(",").filter(Boolean).slice(0, 600);
  const saved = await prisma.filingAnalysis.findMany({
    where: { symbol: { in: symbols }, model: sp.get("model") ?? ANALYSIS_MODELS[0] },
    orderBy: [{ reportDate: "desc" }, { createdAt: "desc" }],
    distinct: ["symbol"],
  });
  return NextResponse.json({ saved });
}

export async function POST(req: Request) {
  const userId = ((await auth())?.user as any)?.id as string | undefined;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return NextResponse.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 500 });

  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { symbol, model } = parsed.data;

  try {
    const cik = await cikFor(symbol);
    if (!cik) return NextResponse.json({ symbol, error: "no CIK / not in SEC list" }, { status: 200 });
    const filing = await latest10Q(cik);
    if (!filing) return NextResponse.json({ symbol, error: "no 10-Q on file" }, { status: 200 });
    const { url: filingUrl, reportDate } = filing;

    const id = { symbol, filingUrl, model };
    const saved = await prisma.filingAnalysis.findUnique({ where: { symbol_filingUrl_model: id } });
    if (saved) return NextResponse.json({ ...saved, cached: true });

    const [text, quant] = await Promise.all([fetch10QText(filingUrl), screenerFigures(symbol)]);

    // Claimed last, so lookups that fail before reaching Claude don't use up the limit.
    const remaining = await claimAnalysis(userId);
    if (remaining === null)
      return NextResponse.json(
        { symbol, error: `Daily limit of ${dailyLimit()} analyses reached. It resets at midnight UTC.` },
        { status: 429 }
      );

    const prompt =
      `Analyze this 10-Q excerpt for ${symbol}. Screener figures (market data, not the filing): ${quant}.\n\n` +
      "Assess earnings quality (clean vs distorted by one-offs), organic vs acquisition growth, " +
      "balance-sheet risk, margin trend, the likely reason for the sell-off, and key risks. " +
      "Respond with ONLY JSON using keys: earnings_quality ('clean'|'distorted'), earnings_quality_note, " +
      "growth_quality, balance_sheet_risk ('low'|'medium'|'high'), margin_trend, likely_drawdown_reason, " +
      "key_risks (array), bull_case, bear_case, red_flags (array), fundamental_conviction (int 1-10)." +
      `\n\nFILING:\n${text}`;

    const client = new Anthropic({ apiKey: key });
    const stream = client.messages.stream({
      model,
      max_tokens: 4000,
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
    });
    const response = await stream.finalMessage();

    let raw = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    raw = raw.replace(/^```(?:json)?|```$/gm, "").trim();
    const m = raw.match(/\{[\s\S]*\}/);
    const analysis = JSON.parse(m ? m[0] : raw);

    // Only keep usable results: a saved one is reused until the next filing. A failed
    // save must not lose an analysis that has already been paid for.
    const conviction = analysis.fundamental_conviction;
    if (Number.isInteger(conviction) && conviction >= 1 && conviction <= 10) {
      try {
        await prisma.filingAnalysis.upsert({
          where: { symbol_filingUrl_model: id },
          create: { ...id, reportDate, analysis }, update: {},
        });
      } catch (e) { console.error("Could not save analysis", symbol, e); }
    }
    return NextResponse.json({ ...id, reportDate, analysis, createdAt: new Date(), cached: false });
  } catch (e: any) {
    return NextResponse.json({ symbol, error: e.message || "analysis failed" }, { status: 200 });
  }
}
