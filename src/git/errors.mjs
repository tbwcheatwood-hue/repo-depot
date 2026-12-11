export class GitError extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   * @param {string} [code]
   */
  constructor(message, status = 400, code = undefined) {
    super(message);
    this.name = 'GitError';
    this.status = status;
    this.code = code;
  }
}
