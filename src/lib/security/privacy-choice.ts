import { PrivacyModePolicy, type PrivacyMode } from "./privacy-mode.ts";

/**
 * The privacy mode this browser picked, on /privacy. It is kept in this
 * browser only and sent with each request; the server decides the final mode
 * and can lock Enterprise for the whole deployment.
 */
const KEY = "aperture.privacyMode";

export class PrivacyChoice {
  static read(): PrivacyMode {
    try {
      if (typeof localStorage === "undefined") return PrivacyModePolicy.STANDARD;
      return PrivacyModePolicy.parse(localStorage.getItem(KEY)) ?? PrivacyModePolicy.STANDARD;
    } catch {
      return PrivacyModePolicy.STANDARD;
    }
  }

  static write(mode: PrivacyMode): void {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(KEY, mode);
    } catch {
      // Storage blocked: the choice lasts for this page only.
    }
  }

  /** The field a request carries when this browser picked Enterprise. */
  static requestField(): { privacyMode?: PrivacyMode } {
    return PrivacyChoice.read() === PrivacyModePolicy.ENTERPRISE
      ? { privacyMode: PrivacyModePolicy.ENTERPRISE }
      : {};
  }
}
