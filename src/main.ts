import { runTick } from "./core/kernel";
import { processes } from "./processes";

export const loop = (): void => runTick(processes);
