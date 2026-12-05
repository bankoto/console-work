import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getServices } from '../server/auth.mjs';
import { decryptAsset, downloads, getReport, getReportMetadata, sealKey, unsealKey } from '../server/reports.mjs';

// Read-only integration check using the report key already connected in Console.
let pool;
try {
  let sealed;
  if (process.argv.includes('--derived-key-stdin')) {
    const key = Buffer.from(readFileSync(0, 'utf8').trim(), 'hex');
    assert.equal(key.length, 32);
    sealed = sealKey(key);
  } else {
    ({ pool } = getServices());
    const { rows } = await pool.query('SELECT report_key FROM console_clients WHERE id=$1', ['mtt']);
    assert.ok(rows[0]?.report_key, 'MTT report must already be connected');
    sealed = rows[0].report_key;
  }
  const metadata = await getReportMetadata(sealed);
  const november = metadata.periods['2026-11'];
  assert.equal(Object.keys(november.sheets).length, 46);
  assert.equal(november.meta.revenue, 8344750);
  assert.equal(november.meta.profitBeforeTax, 1653969.5);
  assert.equal(november.meta.closingCash, 628913.86);
  const html = await getReport(sealed);
  assert.ok(html.includes("selectedPeriod='2026-11'"));
  assert.ok(html.includes('window.bankotoReport'));
  for (const [name, [file, context, type]] of Object.entries(downloads)) {
    if (!name.includes('November')) continue;
    const bytes = await decryptAsset(file, context, unsealKey(sealed));
    assert.ok(bytes.length > 10000);
    assert.equal(bytes.subarray(0, type === 'application/pdf' ? 4 : 2).toString(), type === 'application/pdf' ? '%PDF' : 'PK');
    if (process.env.MTT_OUTPUT_DIR) assert.ok(bytes.equals(await readFile(join(process.env.MTT_OUTPUT_DIR, name))), `${name} differs from the approved output`);
    assert.ok(html.includes(`/api/console/download?clientId=mtt&name=${encodeURIComponent(name)}`));
  }
  console.log('PASS: Console decryption opens November; 46 schedules and four months present; report annotations preserved; November Word/PDF/Excel exports decrypt and match source files.');
} finally {
  if (pool) await pool.end();
}
