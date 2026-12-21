import { PACKET_TYPE, type DecodedPacket } from "./acousticModem";

/** Data and END share one wrapping sequence. A CRC only validates a single frame. */
export class Reception {
  private next = 0;
  private format = 0;
  private decoder = new TextDecoder("utf-8", { fatal: true });
  private chunks: Uint8Array[] = [];
  get wrapping() { return this.next === 0 && this.bytes > 0; }
  text = "";
  bytes = 0;

  accept(packet: DecodedPacket) {
    const { type, seq, payload } = packet;
    const end = type === PACKET_TYPE.OPENUI_END;
    if (seq !== this.next || (end && (!this.bytes || payload.length > 0))) {
      throw new Error("Missing or out-of-order frame. Resend from the start.");
    }
    if (!end) {
      if ((type !== PACKET_TYPE.OPENUI_ZIP && type !== PACKET_TYPE.OPENUI_CHUNK)
          || (this.format && type !== this.format) || !payload.length) {
        throw new Error("Unexpected frame format. Resend from the start.");
      }
      this.format = type;
      this.next = (seq + 1) & 255;
      this.bytes += payload.length;
      if (this.bytes > 65536) throw new Error("Transmission exceeds 64 KiB.");
      if (this.format === PACKET_TYPE.OPENUI_ZIP) this.chunks.push(payload);
      else this.text += this.decoder.decode(payload, { stream: true });
      return { done: false as const, text: this.text };
    }

    if (this.format !== PACKET_TYPE.OPENUI_ZIP) {
      this.text += this.decoder.decode();
      return { done: true as const, text: this.text, compressed: null };
    }
    const merged = new Uint8Array(this.bytes);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return { done: true as const, text: "", compressed: merged };
  }
}

export const soundCheck = (digits: string) => 'root=Deck("Sound check","Compare the digits",[Metric("Code","' + digits + '")])';

export function receiverLink(origin: string, profile: string) {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.username || url.password ||
        /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(url.hostname)) return "";
    return url.origin + "/?mode=receiver&profile=" + encodeURIComponent(profile);
  } catch {
    return "";
  }
}
