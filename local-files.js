'use strict';
// Offline CSV/XLSX reader, using browser-provided ZIP decompression and XML parsing.
const LocalFiles = (() => {
  const decoder = new TextDecoder();
  function xml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length)
      throw Error('Excel内のXML形式が不正です');
    return doc;
  }
  function all(node, name) {
    return [...node.getElementsByTagNameNS('*', name)];
  }
  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      u16 = (p) => view.getUint16(p, true),
      u32 = (p) => view.getUint32(p, true);
    let end = -1;
    for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65558); p--)
      if (u32(p) === 0x06054b50) {
        end = p;
        break;
      }
    if (end < 0) throw Error('XLSXファイルの形式が不正です');
    const count = u16(end + 10);
    if (count > 5000) throw Error('ファイル数が上限を超えています');
    let p = u32(end + 16),
      files = {},
      total = 0;
    for (let i = 0; i < count; i++) {
      if (u32(p) !== 0x02014b50) throw Error('XLSXの索引が不正です');
      const method = u16(p + 10),
        compressed = u32(p + 20),
        expanded = u32(p + 24),
        nameLength = u16(p + 28),
        extra = u16(p + 30),
        comment = u16(p + 32),
        offset = u32(p + 42),
        name = decoder.decode(bytes.slice(p + 46, p + 46 + nameLength));
      total += expanded;
      if (total > 40e6) throw Error('展開後の上限40MBを超えています');
      if (/\.(xml|rels)$/.test(name)) {
        const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
        if (start + compressed > bytes.length)
          throw Error('XLSXの内容が途中で切れています');
        const raw = bytes.slice(start, start + compressed);
        let decoded;
        if (method === 0) decoded = raw;
        else if (method === 8) {
          if (typeof DecompressionStream === 'undefined')
            throw Error(
              'このブラウザはXLSX展開に対応していません。Edge/Chromeを更新するかCSVをご使用ください',
            );
          let stream;
          try {
            stream = new Blob([raw])
              .stream()
              .pipeThrough(new DecompressionStream('deflate-raw'));
          } catch {
            throw Error('このブラウザではXLSXを展開できません。CSVをご使用ください');
          }
          const reader = stream.getReader(),
            parts = [];
          let size = 0;
          for (;;) {
            const item = await reader.read();
            if (item.done) break;
            size += item.value.length;
            if (size > 40e6) {
              await reader.cancel();
              throw Error('展開サイズが大きすぎます');
            }
            parts.push(item.value);
          }
          decoded = new Uint8Array(size);
          let pos = 0;
          for (const part of parts) {
            decoded.set(part, pos);
            pos += part.length;
          }
        } else throw Error('未対応のExcel圧縮形式です');
        files[name] = decoder.decode(decoded);
      }
      p += 46 + nameLength + extra + comment;
    }
    return files;
  }
  async function xlsx(bytes) {
    const files = await unzip(bytes),
      shared = files['xl/sharedStrings.xml']
        ? all(xml(files['xl/sharedStrings.xml']), 'si').map((si) =>
            all(si, 't')
              .map((t) => t.textContent)
              .join(''),
          )
        : [],
      rels = {};
    if (!files['xl/workbook.xml']) throw Error('Excelブックが見つかりません');
    if (files['xl/_rels/workbook.xml.rels'])
      for (const r of all(xml(files['xl/_rels/workbook.xml.rels']), 'Relationship'))
        rels[r.getAttribute('Id')] = r.getAttribute('Target');
    const result = [];
    for (const s of all(xml(files['xl/workbook.xml']), 'sheet')) {
      const rid =
          s.getAttribute('r:id') ||
          s.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'id',
          ),
        target = rels[rid];
      if (!target) continue;
      let path = target.startsWith('/')
        ? target.slice(1)
        : 'xl/' + target.replace(/^\.\//, '');
      if (!files[path]) continue;
      const rows = [];
      for (const r of all(xml(files[path]), 'row')) {
        const n = Number(r.getAttribute('r')) || rows.length + 1;
        if (n > 20000) throw Error('シートは20000行までです');
        while (rows.length < n) rows.push([]);
        const row = rows[n - 1];
        for (const c of all(r, 'c')) {
          const letters = (c.getAttribute('r') || 'A').match(/^[A-Z]+/)?.[0] || 'A';
          let ix = 0;
          for (const ch of letters) ix = ix * 26 + ch.charCodeAt(0) - 64;
          if (ix > 1000) throw Error('列数が上限を超えています');
          const type = c.getAttribute('t'),
            value = all(c, 'v')[0]?.textContent || '';
          row[ix - 1] =
            type === 's'
              ? (shared[Number(value)] ?? '')
              : type === 'inlineStr'
                ? all(c, 't')
                    .map((t) => t.textContent)
                    .join('')
                : value;
        }
      }
      result.push({
        name: s.getAttribute('name'),
        rows: rows.map((r) => Array.from({ length: r.length }, (_, i) => r[i] ?? '')),
      });
    }
    if (!result.length) throw Error('読込可能なシートがありません');
    return result;
  }
  async function read(name, base64) {
    const binary = atob(base64),
      bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    if (bytes.length > 12e6) throw Error('ファイルの上限12MBです');
    if (/\.csv$/i.test(name)) {
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        text = new TextDecoder('shift-jis').decode(bytes);
      }
      return C.parseCSV(text);
    }
    if (/\.xlsx$/i.test(name)) return xlsx(bytes);
    throw Error(
      'CSVまたはXLSXを選択してください。旧形式XLSはExcelで保存し直してください',
    );
  }
  return { read };
})();
