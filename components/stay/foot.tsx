import { WHATSAPP_NUMBER } from "@/lib/guest-stay"
import { stayFonts } from "./fonts"
import s from "./stay.module.css"

/** The end of a house's page: two quiet lines. The information pages keep the full footer, with every link. */
export function StayFoot() {
    return (
        <footer className={`${s.tokens} ${stayFonts} ${s.foot}`}>
            <p>Velstays · Kigali</p>
            <p>
                <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer">
                    WhatsApp
                </a>
                <span aria-hidden="true">·</span>
                <a href="https://www.instagram.com/velstays/" target="_blank" rel="noopener noreferrer">
                    Instagram
                </a>
            </p>
        </footer>
    )
}
