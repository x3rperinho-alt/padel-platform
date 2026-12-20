// Расшифровать резервную копию: node scripts/decrypt-backup.mjs 2026-12-21.json.gz.enc ПАРОЛЬ
// Получится 2026-12-21.json рядом с файлом. (То же самое делает openssl, см. keepalive-and-backup.yml)
import { readFileSync, writeFileSync } from "node:fs";
import { pbkdf2Sync, createDecipheriv } from "node:crypto";
import { gunzipSync } from "node:zlib";
const [file, pass] = process.argv.slice(2);
if (!file || !pass) { console.error("Использование: node scripts/decrypt-backup.mjs <файл.json.gz.enc> <пароль>"); process.exit(1); }
const buf = readFileSync(file);
if (buf.subarray(0, 8).toString() !== "Salted__") { console.error("Это не зашифрованная копия"); process.exit(1); }
const salt = buf.subarray(8, 16), kiv = pbkdf2Sync(pass, salt, 200000, 48, "sha256");
const d = createDecipheriv("aes-256-cbc", kiv.subarray(0, 32), kiv.subarray(32));
let gz; try { gz = Buffer.concat([d.update(buf.subarray(16)), d.final()]); } catch (e) { console.error("Неверный пароль"); process.exit(1); }
const outName = file.replace(/\.gz\.enc$/, "").replace(/\.enc$/, "");
writeFileSync(outName, gunzipSync(gz)); console.log("готово:", outName);
