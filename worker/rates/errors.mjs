export class RateIngestionError extends Error {
  constructor(code, message, { retryable = false, retryAfter = null } = {}) {
    super(message);
    this.name = "RateIngestionError";
    this.code = code;
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}
