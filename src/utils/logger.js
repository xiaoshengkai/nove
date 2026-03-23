/**
 * Logger utility for CLI output
 */
class Logger {
  constructor(options = {}) {
    this.verbose = options.verbose || false;
    this.prefix = options.prefix || '';
  }

  setVerbose(verbose) {
    this.verbose = verbose;
  }

  log(...args) {
    console.log(`${this.prefix}[LOG]`, ...args);
  }

  info(...args) {
    console.log(`${this.prefix}[INFO]`, ...args);
  }

  warn(...args) {
    console.warn(`${this.prefix}[WARN]`, ...args);
  }

  error(...args) {
    console.error(`${this.prefix}[ERROR]`, ...args);
  }

  debug(...args) {
    if (this.verbose) {
      console.debug(`${this.prefix}[DEBUG]`, ...args);
    }
  }

  success(...args) {
    console.log(`${this.prefix}✅`, ...args);
  }
}

export default new Logger();
