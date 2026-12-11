// Types for connect.mjs: FetchX Connect, where a user approves a key for your tool.

export interface ConnectLimitsInput {
  credits_per_day?: number;
  credits_per_month?: number;
  expires_at?: string;
  expires_in_days?: number;
}

export interface ConnectApproval {
  /** The page the user opens to approve; it carries the request but not the code. */
  verificationUri: string;
  /** The same page with the code in it, when the server offers one. */
  verificationUriComplete?: string;
  /** The short code the approval page shows, for the user to check against this one. */
  userCode: string;
}

export interface ConnectOptions {
  /** The FetchX site to approve on. Default: the hosted one. */
  origin?: string;
  /** The API's origin, when a self-hosted deployment serves it elsewhere. */
  apiOrigin?: string;
  /** The name the approval page shows. */
  clientName?: string;
  /** Limits to ask for; the user may change or remove them. */
  limits?: ConnectLimitsInput;
  /** Called once with the page to show the user; keep the process running until they approve. */
  onApproval: (approval: ConnectApproval) => void | Promise<void>;
}

export interface ConnectResult {
  token: string;
  apiBaseUrl: string;
  projectId: string;
  keyId: string;
  /** The limits the user approved. */
  limits: {credits_per_day: number | null; credits_per_month: number | null; expires_at: string | null} | null;
}

export function connectFetchX(options: ConnectOptions): Promise<ConnectResult>;
