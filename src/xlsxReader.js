// Bộ đọc file .xlsx thuần bằng Web Streams (DecompressionStream) — 0 thư viện ngoài, chạy 100% trên máy người dùng.
// Bản chất: file .xlsx thực chất là 1 file .zip chứa các file .xml (sharedStrings.xml + sheet1.xml).

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const textDecoder = new TextDecoder('utf-8');

function findEndOfCentralDirectory(view, length) {
  const minOffset = Math.max(0, length - 65557);
  for (let offset = length - 22; offset >= minOffset; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIG) {
      return offset;
    }
  }
  throw new Error('File không đúng định dạng .xlsx (ZIP).');
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Trình duyệt quá cũ, chưa hỗ trợ giải nén file .xlsx.');
  }
  const stream = new Blob([compressedBytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

// Đọc mục lục file ZIP và chỉ giải nén những file XML cần thiết
async function readZipTextEntries(arrayBuffer, wantedPaths) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const eocdOffset = findEndOfCentralDirectory(view, bytes.length);

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const wanted = new Set(wantedPaths);
  const results = Object.create(null);
  let firstWorksheetEntry = null;

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (view.getUint32(cursor, true) !== CD_SIG) break;

    const compression = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const name = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    const isWorksheet = /^xl\/worksheets\/sheet\d+\.xml$/i.test(name);
    if (isWorksheet && !firstWorksheetEntry) {
      firstWorksheetEntry = { name, compression, compressedSize, localHeaderOffset };
    }

    if (!wanted.has(name)) continue;

    results[name] = await extractZipEntryText(bytes, view, {
      compression,
      compressedSize,
      localHeaderOffset,
    });
  }

  // Phòng trường hợp tên sheet đầu tiên không phải sheet1.xml
  if (!results['xl/worksheets/sheet1.xml'] && firstWorksheetEntry) {
    results['xl/worksheets/sheet1.xml'] = await extractZipEntryText(
      bytes,
      view,
      firstWorksheetEntry,
    );
  }

  return results;
}

async function extractZipEntryText(bytes, view, entry) {
  if (view.getUint32(entry.localHeaderOffset, true) !== LFH_SIG) {
    throw new Error('Cấu trúc file .xlsx bị lỗi.');
  }
  const nameLen = view.getUint16(entry.localHeaderOffset + 26, true);
  const extraLen = view.getUint16(entry.localHeaderOffset + 28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const slice = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  let rawBytes;
  if (entry.compression === 0) {
    rawBytes = slice;
  } else if (entry.compression === 8) {
    rawBytes = await inflateRaw(slice);
  } else {
    throw new Error(`Không hỗ trợ kiểu nén ZIP (${entry.compression}).`);
  }
  return textDecoder.decode(rawBytes);
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xmlText) {
  if (!xmlText) return [];

  if (typeof DOMParser === 'function') {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const items = doc.getElementsByTagName('si');
    const list = [];
    for (let i = 0; i < items.length; i += 1) {
      const tNodes = items[i].getElementsByTagName('t');
      let combined = '';
      for (let j = 0; j < tNodes.length; j += 1) {
        combined += tNodes[j].textContent || '';
      }
      list.push(combined);
    }
    return list;
  }

  // Fallback nhẹ cho môi trường test Node.js (không có DOMParser)
  const list = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let siMatch;
  while ((siMatch = siRegex.exec(xmlText)) !== null) {
    let combined = '';
    let tMatch;
    tRegex.lastIndex = 0;
    while ((tMatch = tRegex.exec(siMatch[1])) !== null) {
      combined += decodeXmlEntities(tMatch[1]);
    }
    list.push(combined);
  }
  return list;
}

function parseSheetRows(sheetXml, sharedStrings) {
  if (!sheetXml) return [];

  if (typeof DOMParser === 'function') {
    const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
    const rowNodes = doc.getElementsByTagName('row');
    const rows = [];

    for (let i = 0; i < rowNodes.length; i += 1) {
      const rowEl = rowNodes[i];
      const rowNum = Number(rowEl.getAttribute('r')) || i + 1;
      const cells = Object.create(null);
      const cellNodes = rowEl.getElementsByTagName('c');

      for (let j = 0; j < cellNodes.length; j += 1) {
        const cell = cellNodes[j];
        const ref = cell.getAttribute('r') || '';
        const col = ref.replace(/\d+/g, '');
        if (!col) continue;

        const type = cell.getAttribute('t');
        let value = '';

        if (type === 's') {
          const vNode = cell.getElementsByTagName('v')[0];
          const idx = vNode ? Number(vNode.textContent) : NaN;
          value = Number.isInteger(idx) ? (sharedStrings[idx] ?? '') : '';
        } else if (type === 'inlineStr') {
          const tNodes = cell.getElementsByTagName('t');
          for (let k = 0; k < tNodes.length; k += 1) {
            value += tNodes[k].textContent || '';
          }
        } else {
          const vNode = cell.getElementsByTagName('v')[0];
          value = vNode ? vNode.textContent || '' : '';
        }

        if (value !== '') {
          cells[col] = value;
        }
      }

      if (Object.keys(cells).length > 0) {
        rows.push({ rowNum, cells });
      }
    }
    return rows;
  }

  // Fallback cho môi trường test Node.js
  const rows = [];
  const rowRegex = /<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let rMatch;
  while ((rMatch = rowRegex.exec(sheetXml)) !== null) {
    const rowNum = Number(rMatch[1]);
    const cells = Object.create(null);
    let cMatch;
    cellRegex.lastIndex = 0;
    while ((cMatch = cellRegex.exec(rMatch[2])) !== null) {
      const attrs = cMatch[1];
      const inner = cMatch[2];
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      if (!refMatch) continue;
      const col = refMatch[1];
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const type = typeMatch ? typeMatch[1] : '';

      let value = '';
      if (type === 's') {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const idx = vMatch ? Number(vMatch[1]) : NaN;
        value = Number.isInteger(idx) ? (sharedStrings[idx] ?? '') : '';
      } else if (type === 'inlineStr') {
        const tMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
        value = tMatch ? decodeXmlEntities(tMatch[1]) : '';
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        value = vMatch ? decodeXmlEntities(vMatch[1]) : '';
      }

      if (value !== '') cells[col] = value;
    }
    if (Object.keys(cells).length > 0) rows.push({ rowNum, cells });
  }
  return rows;
}

/**
 * Đọc sheet đầu tiên của 1 file .xlsx thành danh sách hàng: [{ rowNum, cells: { A, B, C... } }]
 */
export async function readXlsxRows(arrayBuffer) {
  const entries = await readZipTextEntries(arrayBuffer, [
    'xl/sharedStrings.xml',
    'xl/worksheets/sheet1.xml',
  ]);
  const sharedStrings = parseSharedStrings(entries['xl/sharedStrings.xml']);
  return parseSheetRows(entries['xl/worksheets/sheet1.xml'], sharedStrings);
}
