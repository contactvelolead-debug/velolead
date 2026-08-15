import { randomBytes } from "crypto";

export function generateId(prefix = "") {
  return prefix + randomBytes(8).toString("hex");
}
