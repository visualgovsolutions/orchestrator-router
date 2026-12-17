export class Logger {
  static info(message: string, data?: unknown) {
    console.log(JSON.stringify({
      level: 'info',
      timestamp: new Date().toISOString(),
      message,
      data
    }));
  }

  static warn(message: string, data?: unknown) {
    console.warn(JSON.stringify({
      level: 'warn',
      timestamp: new Date().toISOString(),
      message,
      data
    }));
  }

  static error(message: string, error?: unknown) {
    console.error(JSON.stringify({
      level: 'error',
      timestamp: new Date().toISOString(),
      message,
      error: error instanceof Error ? error.message : error
    }));
  }

  static debug(message: string, data?: unknown) {
    if (process.env.DEBUG) {
      console.log(JSON.stringify({
        level: 'debug',
        timestamp: new Date().toISOString(),
        message,
        data
      }));
    }
  }
}
