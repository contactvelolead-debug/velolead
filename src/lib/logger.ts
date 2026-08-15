type Level = "info" | "warn" | "error";

function log(level: Level, data: Record<string, unknown>, msg: string) {
  console[level === "info" ? "log" : level](
    JSON.stringify({ level, msg, ...data, ts: new Date().toISOString() })
  );
}

export const logger = {
  info:  (data: Record<string, unknown>, msg: string) => log("info",  data, msg),
  warn:  (data: Record<string, unknown>, msg: string) => log("warn",  data, msg),
  error: (data: Record<string, unknown>, msg: string) => log("error", data, msg),
};
