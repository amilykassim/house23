import Link from "next/link"
import { WHATSAPP_NUMBER } from "@/lib/guest-stay"

const link = "inline-flex items-center min-h-11 transition-colors hover:text-foreground"
const dot = <span aria-hidden="true">·</span>

/**
 * The end of the information pages. House pages have their own (components/stay/foot.tsx), without the last line:
 * that line is the site's only way to the FAQ, Privacy and Terms pages.
 */
export function Footer() {
  return (
    <footer className="px-4 pt-14 pb-12 text-center text-[13px] uppercase tracking-[0.18em] text-muted-foreground">
      <p>Velstays · Kigali</p>
      <p className="flex items-center justify-center gap-2.5">
        <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" className={link}>
          WhatsApp
        </a>
        {dot}
        <a href="https://www.instagram.com/velstays/" target="_blank" rel="noopener noreferrer" className={link}>
          Instagram
        </a>
      </p>
      <p className="flex items-center justify-center gap-2.5 text-xs">
        <Link href="/faq" className={link}>
          FAQ
        </Link>
        {dot}
        <Link href="/privacy-policy" className={link}>
          Privacy
        </Link>
        {dot}
        <Link href="/terms-of-service" className={link}>
          Terms
        </Link>
      </p>
    </footer>
  )
}
