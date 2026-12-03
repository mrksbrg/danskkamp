#!/usr/bin/env node
// Locks the GitHub token that the scoring app uses with the domarläge password and writes
// key.enc.json (safe to publish: only the encrypted token is in it).
//
// The token is read from standard input, so it never appears on screen or in shell history:
//
//   pbpaste | node tools/encrypt-key.mjs            # password "rackets"
//   pbpaste | node tools/encrypt-key.mjs otherword  # another password
//
// The app decrypts it in the browser with the same scheme (see unlockWithPassword in app.js).
import { webcrypto as crypto } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ITERATIONS = 600000;
// Lowercase, like the app does with what the scorekeeper types (phones capitalise the first letter).
const password = (process.argv[2] ?? "rackets").trim().toLowerCase();

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const token = Buffer.concat(chunks).toString("utf8").trim();
if (!/^(github_pat_|ghp_)\w+$/.test(token)) {
  console.error("That does not look like a GitHub token. Copy the token, then run: pbpaste | node tools/encrypt-key.mjs");
  process.exit(1);
}

const enc = new TextEncoder();
const salt = crypto.getRandomValues(new Uint8Array(16));
const iv = crypto.getRandomValues(new Uint8Array(12));
const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
const key = await crypto.subtle.deriveKey(
  { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
  base,
  { name: "AES-GCM", length: 256 },
  false,
  ["encrypt"]
);
const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(token)));

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const out = fileURLToPath(new URL("../key.enc.json", import.meta.url));
writeFileSync(
  out,
  JSON.stringify({ v: 1, kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext) }, null, 2) + "\n"
);
console.log(`Wrote ${out}. The scorekeeper unlocks domarläge with the password "${password}".`);
