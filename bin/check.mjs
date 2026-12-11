#!/usr/bin/env node
import { check } from "../src/check.mjs";

const files = process.argv.slice(2);
if (!files.length) {
  console.error("uso: advpl-check <fonte.prw|fonte.tlpp>...");
  process.exitCode = 2;
} else {
  console.log(JSON.stringify(await check(files)));
}
