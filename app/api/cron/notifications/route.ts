import { NextRequest, NextResponse } from "next/server"
import { runChecks } from "@/lib/notify"

export const dynamic = "force-dynamic"

// Run by Vercel Cron every morning (vercel.json), so the day's check-ins and
// check-outs, double bookings and a silent Airbnb link reach phones as push
// alerts even when nobody opens the admin. With CRON_SECRET set, only a call
// carrying it (as Vercel sends it) runs. Without it, anyone may run the checks:
// they are safe to repeat, tell each thing once and answer only a count.
export async function GET(request: NextRequest) {
    const secret = process.env.CRON_SECRET
    if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    try {
        return NextResponse.json({ ok: true, added: await runChecks(Date.now()) })
    } catch (error) {
        console.error("[cron notifications]", error)
        return NextResponse.json({ ok: false }, { status: 500 })
    }
}
