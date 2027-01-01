// Runs both test files at the same time; fails if either does.
import { spawn } from "node:child_process";
const codes = await Promise.all(
  ["test.mjs", "test-update.mjs"].map(
    (file) =>
      new Promise((done) =>
        spawn("node", [file], { stdio: "inherit" }).on("close", done),
      ),
  ),
);
process.exitCode = codes.some((c) => c !== 0) ? 1 : 0;
