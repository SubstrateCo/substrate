import type { NativeProcess } from "./process.ts";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

export function processWithPipes(): Pick<NativeProcess, "stdin" | "stdout" | "stderr"> &
  EventEmitter {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
}
