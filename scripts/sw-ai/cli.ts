#!/usr/bin/env node
import { runCli } from "./session.js";

void runCli().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
