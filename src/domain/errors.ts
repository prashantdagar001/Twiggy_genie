/** A rule said no. The code is stable for clients; the message tells an agent what to do next. */
export class DomainError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  readonly status: number;
  constructor(code: string, message: string, details: Record<string, unknown> = {}, status = 422) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = status;
  }
}
