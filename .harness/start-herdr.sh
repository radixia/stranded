#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
session="$(node --input-type=module -e '
  import {existsSync, readFileSync} from "node:fs"
  import {parse} from "yaml"
  if (existsSync(".env")) process.loadEnvFile(".env")
  console.log(process.env.HARNESS_SESSION || parse(readFileSync("harness.yaml","utf8")).session)
')"
exec herdr --session "$session"
