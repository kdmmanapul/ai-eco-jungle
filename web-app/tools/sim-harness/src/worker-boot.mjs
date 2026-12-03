// A worker thread does not inherit tsx's TypeScript loader, so this small JavaScript entry registers it and then loads the real worker.
import { register } from "tsx/esm/api";

register();
await import("./worker.ts");
