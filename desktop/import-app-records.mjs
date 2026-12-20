import path from 'node:path';

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const exePattern = /^[a-zA-Z0-9_][a-zA-Z0-9 _.-]{0,59}\.exe$/i;

// Import references only; do not copy, remove or open app profiles or executables.
export function mergeImportedAppRecords(existing, imported, localAppData) {
  if (!Array.isArray(existing) || !Array.isArray(imported) || imported.length > 10000 || typeof localAppData !== 'string' || !path.isAbsolute(localAppData)) throw new Error('Danh sách ứng dụng không hợp lệ.');
  const seen = new Set(existing.map((entry) => entry?.id).filter((id) => typeof id === 'string'));
  const result = [...existing]; let added = 0; let skipped = 0;
  for (const entry of imported) {
    if (!entry || entry.kind !== 'installed-quick' || typeof entry.id !== 'string' || !idPattern.test(entry.id) || seen.has(entry.id) || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 100 || /[\x00-\x1f]/.test(entry.name) || typeof entry.url !== 'string' || entry.url.length > 8192) { skipped++; continue; }
    let url; try { url = new URL(entry.url); } catch { skipped++; continue; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !Array.isArray(entry.outputs) || entry.outputs.length !== 1 || typeof entry.outputs[0]?.path !== 'string') { skipped++; continue; }
    const exe = entry.outputs[0].path; const basename = path.basename(exe); const expected = path.resolve(localAppData, 'WebAppMaker', 'apps', entry.id);
    if (!exePattern.test(basename) || path.dirname(path.resolve(exe)).toLowerCase() !== expected.toLowerCase()) { skipped++; continue; }
    const record = { id: entry.id, kind: 'installed-quick', name: entry.name, url: url.href, outputs: [{ path: path.resolve(exe), format: 'exe' }] };
    if (typeof entry.createdAt === 'string' && entry.createdAt.length < 40 && Number.isFinite(Date.parse(entry.createdAt))) record.createdAt = entry.createdAt;
    if (typeof entry.iconSource === 'string' && ['website', 'custom', 'fallback'].includes(entry.iconSource)) record.iconSource = entry.iconSource;
    if (typeof entry.extensionConfigured === 'boolean') record.extensionConfigured = entry.extensionConfigured;
    result.push(record); seen.add(entry.id); added++;
  }
  return { entries: result, added, skipped };
}
