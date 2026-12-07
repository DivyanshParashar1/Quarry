/** A problem with the user's import (bad file, mapping, session). The API maps `statusCode`. */
export class OutreachImportError extends Error {
  constructor(
    message: string,
    readonly statusCode: 400 | 404 | 409 | 413 | 415 | 422 = 400,
  ) {
    super(message);
    this.name = 'OutreachImportError';
  }
}
