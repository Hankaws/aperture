import { PrivacyModePolicy, type PrivacyMode } from "./privacy-mode.ts";

/**
 * The privacy mode this browser picked, on /privacy. It is kept in this
 * browser only and sent with each request; the server decides the final mode
 * and can lock Enterprise for the whole deployment.
 */
const KEY = "aperture.privacyMode";
/** What was picked on this page, for a browser that keeps nothing: sends have to follow the picker. */
let picked: PrivacyMode | null = null;

export class PrivacyChoice {
  static read(): PrivacyMode {
    if (picked) return picked;
    try {
      if (typeof localStorage === "undefined") return PrivacyModePolicy.STANDARD;
      return PrivacyModePolicy.parse(localStorage.getItem(KEY)) ?? PrivacyModePolicy.STANDARD;
    } catch {
      return PrivacyModePolicy.STANDARD;
    }
  }

  static write(mode: PrivacyMode): void {
    try {
      localStorage.setItem(KEY, mode);
      // Another tab may change it later.
      picked = null;
    } catch {
      // Storage blocked: the choice lasts until this page is loaded again.
      picked = mode;
    }
  }

  /** The field a request carries when this browser picked Enterprise. */
  static requestField(): { privacyMode?: PrivacyMode } {
    return PrivacyChoice.read() === PrivacyModePolicy.ENTERPRISE
      ? { privacyMode: PrivacyModePolicy.ENTERPRISE }
      : {};
  }
}
