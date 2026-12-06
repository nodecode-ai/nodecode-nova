#!/usr/bin/env node
"use strict";

const client = require("../Nodecode.novaextension/Scripts/client.js");

(async () => {
  const baseUrl = process.env.NODECODE_API_BASE || client.DEFAULT_API_BASE;
  const res = await client.requestModels({ apiBaseUrl: baseUrl, apiKey: process.env.NODECODE_API_KEY || "" });
  console.log("LIVE_SMOKE_OK", JSON.stringify(res));
  if (res.status !== 200 || !res.models.includes("nodecode-cyber-v1")) {
    console.error("Expected HTTP 200 containing nodecode-cyber-v1");
    process.exit(1);
  }
})().catch((err) => {
  console.error("LIVE_SMOKE_FAIL:", err.message || err);
  process.exit(1);
});
