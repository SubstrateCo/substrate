import { committedWrite } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import {
  openRequestForDevice,
  closeRequestForDevice,
  requestAnswersForDevice,
  requestStatusForDevice,
} from "../requests/device-requests";
import { loadSourcesForDevice } from "./sources";

export function createDeviceWorkRepository(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  const write = <A extends unknown[], R>(
    work: (tx: DatabaseExecutor, identity: ResolvedDeviceIdentity, ...args: A) => Promise<R>,
  ) => {
    const committed = committedWrite(work);
    return (...args: A) => committed(db, identity, ...args);
  };
  return {
    loadSources: write(loadSourcesForDevice),
    openRequest: write(openRequestForDevice),
    closeRequest: write(closeRequestForDevice),
    requestAnswers: () => requestAnswersForDevice(db, identity),
    requestStatus: (requestId: string) => requestStatusForDevice(db, identity, requestId),
  };
}
