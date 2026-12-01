/** Base class for errors shown to people and agents: every one carries a hint on how to fix it. */
export class DiagrammarError extends Error {
  constructor(
    message: string,
    public hint: string,
    public status: 400 | 404 | 409 | 500 | 501 = 400,
    public code = 'bad_request',
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class InvalidNameError extends DiagrammarError {
  constructor(name: string, reason?: string) {
    super(
      `Invalid diagram name "${name}"${reason ? `: ${reason}` : ''}`,
      'Use lowercase letters, digits, "-" and "_", with "/" for folders, e.g. "checkout-flow" or "payments/checkout". No ".." and no extension.',
      400,
      'invalid_name',
    );
  }
}

export class NotFoundError extends DiagrammarError {
  constructor(what: string, hint = 'Call list_diagrams (GET /api/diagrams) to see the diagrams that exist.') {
    super(`${what} not found`, hint, 404, 'not_found');
  }
}

export class ExistsError extends DiagrammarError {
  constructor(name: string) {
    super(`Diagram "${name}" already exists`, 'Pick another name, or update the existing diagram instead.', 409, 'exists');
  }
}

export class ConflictError extends DiagrammarError {
  constructor(
    public name: string,
    public baseVersion: string,
    public current: { source: string; version: string },
  ) {
    super(
      `Diagram "${name}" changed since version ${baseVersion} (it is now version ${current.version})`,
      'Someone else (probably the person in the editor) saved it in the meantime. Re-read it and re-apply your change on top of the current source with the new version.',
      409,
      'conflict',
    );
  }
}

export class NotImplementedError extends DiagrammarError {
  constructor(what: string, hint: string) {
    super(`${what} is not available in this build`, hint, 501, 'not_implemented');
  }
}
