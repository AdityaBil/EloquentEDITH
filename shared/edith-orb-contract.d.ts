export type GrammarLevel = "minimal" | "smooth" | "polite";

export type GrammarCategory =
  | "spelling"
  | "grammar"
  | "punctuation"
  | "phrasing"
  | "clarity";

export type OrbStatus =
  | "idle"
  | "waking"
  | "polishing"
  | "clean"
  | "issues"
  | "cooldown"
  | "offline";

export interface GrammarRequest {
  text: string;
  level: GrammarLevel;
  temperature: number;
  max_tokens?: number | null;
}

export interface GrammarChange {
  original: string;
  replacement: string;
  category: GrammarCategory;
  reason: string;
}

export interface GrammarResponse {
  original: string;
  corrected: string;
  is_clean: boolean;
  changes: GrammarChange[];
  level: GrammarLevel;
  provider: string;
  model: string;
  latency_seconds: number;
  cached: boolean;
}

export interface HealthResponse {
  status: "ok";
  service: string;
  engine: "cold" | "warming" | "ready";
}

export interface DesktopSettings {
  apiBaseUrl: string;
  webAppUrl: string;
  hotkey: string;
  grammarLevel: GrammarLevel;
  grammarTemperature: number;
  grammarMaxTokens: number;
  orbVisible: boolean;
  orbEdge: "left" | "right";
  orbYRatio: number;
  launchAtLogin: boolean;
  accessibilityLiveMode: boolean;
  excludedApps: string[];
}

export interface EdithDesktopBridge {
  platform: "win32" | "darwin" | "linux";
  isDesktop: true;
  getSettings(): Promise<DesktopSettings>;
  updateSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  toggleOrb(): Promise<{ visible: boolean }>;
  setOrbVisible(visible: boolean): Promise<{ visible: boolean }>;
  openSettings(): Promise<void>;
  getAccessibilityStatus(): Promise<{ granted: boolean; platform: string }>;
  requestAccessibilityPermission(): Promise<{ granted: boolean }>;
  onSettingsChanged(cb: (settings: DesktopSettings) => void): () => void;
}

declare global {
  interface Window {
    edithDesktop?: EdithDesktopBridge;
    edithAndroid?: Record<string, unknown>;
    edithIOS?: Record<string, unknown>;
  }
}
