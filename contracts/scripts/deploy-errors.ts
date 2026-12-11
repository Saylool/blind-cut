const SAFE_PROVIDER_CODES = new Set([
  "ACTION_REJECTED",
  "CALL_EXCEPTION",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "INSUFFICIENT_FUNDS",
  "INVALID_ARGUMENT",
  "NETWORK_ERROR",
  "NONCE_EXPIRED",
  "REPLACEMENT_UNDERPRICED",
  "SERVER_ERROR",
  "TIMEOUT",
  "TRANSACTION_REPLACED",
  "UNPREDICTABLE_GAS_LIMIT",
  "UNSUPPORTED_OPERATION",
]);

export class DeploymentError extends Error {
  constructor(
    readonly code: string,
    readonly hint: string,
  ) {
    super(code);
  }
}

export function reportDeploymentError(error: unknown) {
  if (error instanceof DeploymentError) {
    console.error(`Deployment failed (${error.code}). ${error.hint}`);
    return;
  }

  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const safeCode = typeof code === "string" && SAFE_PROVIDER_CODES.has(code) ? code : "UNKNOWN_ERROR";
  console.error(`Deployment failed (${safeCode}).`);
}
