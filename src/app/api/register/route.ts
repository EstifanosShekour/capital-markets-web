import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "@/lib/prisma";

const sha = (s: string) => createHash("sha256").update(s).digest();

const Body = z.object({
  inviteCode: z.string().max(200).default(""),
  email: z.string().email(),
  name: z.string().min(1).max(80),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export async function POST(req: Request) {
  // Fails closed: with no code configured, nobody can sign up.
  const invite = process.env.INVITE_CODE?.trim();
  if (!invite) return NextResponse.json({ error: "Sign-up is currently closed." }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success)
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { email, name, password, inviteCode } = parsed.data;
  if (!timingSafeEqual(sha(inviteCode.trim()), sha(invite)))
    return NextResponse.json({ error: "Invalid invite code" }, { status: 403 });
  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (existing) return NextResponse.json({ error: "Email already registered" }, { status: 409 });
  const hash = await bcrypt.hash(password, 12);
  await prisma.user.create({ data: { email: email.toLowerCase(), name, password: hash } });
  return NextResponse.json({ ok: true });
}
