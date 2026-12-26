import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { check, InputError, marketSymbol, type Venue } from "./books.js";

export interface Entry {
  localId: string;
  venue: Venue;
  symbol: string;
  account: string;
  day: string;
  micros: number;
  state: "pending" | "open" | "filled" | "cancelled" | "cancelRequested";
  orderId?: string;
}
function read(file: string): Entry[] {
  if (!existsSync(file)) return [];
  try {
    if (!lstatSync(file).isFile()) throw new Error();
    const entries: Entry[] = JSON.parse(readFileSync(file, "utf8"));
    if (
      !Array.isArray(entries) ||
      !entries.every(
        (e) =>
          typeof e.localId === "string" &&
          /^[a-f0-9-]{36}$/.test(e.localId) &&
          /^[a-f0-9]{64}$/.test(e.account) &&
          marketSymbol(e.venue, e.symbol) &&
          /^\d{4}-\d{2}-\d{2}$/.test(e.day) &&
          Number.isSafeInteger(e.micros) &&
          e.micros > 0 &&
          [
            "pending",
            "open",
            "filled",
            "cancelled",
            "cancelRequested",
          ].includes(e.state) &&
          (e.state === "pending"
            ? e.orderId === undefined
            : typeof e.orderId === "string" &&
              /^[\w-]{1,128}$/.test(e.orderId)),
      ) ||
      new Set(entries.map((e) => e.localId)).size !== entries.length
    )
      throw new Error();
    return entries;
  } catch {
    throw new InputError("Invalid order journal, reconcile before trading");
  }
}
const directory = () => join(homedir(), ".multi-exchange-depth-resilience");
export function readJournal() {
  return read(join(directory(), "journal.json"));
}

// One writer across processes, including across the SDK call. An interrupted
// process leaves a lock for explicit reconciliation instead of guessing at fills.
export async function locked<T>(
  operation: (entries: Entry[], save: () => void) => Promise<T>,
) {
  const dir = directory(),
    file = join(dir, "journal.json"),
    lock = join(dir, "lock");
  mkdirSync(dir, { mode: 0o700, recursive: true });
  check(lstatSync(dir).isDirectory(), "Invalid journal directory");
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch {
    throw new InputError("Order journal locked, check for active executions");
  }
  try {
    const entries = read(file);
    function save() {
      const temp = join(dir, randomUUID() + ".tmp");
      writeFileSync(temp, JSON.stringify(entries, null, 2), {
        flag: "wx",
        mode: 0o600,
        flush: true,
      });
      renameSync(temp, file);
      if (process.platform !== "win32") {
        const fd = openSync(dir, "r");
        try {
          fsyncSync(fd);
        } finally {
          closeSync(fd);
        }
      }
    }
    return await operation(entries, save);
  } finally {
    rmdirSync(lock);
  }
}
