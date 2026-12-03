/** Error from the marketplace API. `message` never contains credentials. */
export class MarketError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, opts: { status?: number; code?: string; cause?: unknown } = {}) {
    super(message, { cause: opts.cause });
    this.name = 'MarketError';
    this.status = opts.status;
    this.code = opts.code;
  }
}
