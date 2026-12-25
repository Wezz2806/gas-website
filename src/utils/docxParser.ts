import JSZip from 'jszip';
import { uploadToCloudinary } from '../services/storageService';

export interface ParsedDocxElement {
  type: 'paragraph' | 'image' | 'table';
  value: string | { headers: string[]; rows: string[][] };
  values?: string[];
  caption?: string | null;
  is_caption?: boolean;
}

export interface ParsedDocxQuestion {
  id: string;
  label: string;
  question_table: { headers: string[]; rows: string[][] } | null;
  image?: string;
  images?: string[];
}

export interface ParsedDocxResult {
  title: string;
  elements: ParsedDocxElement[];
  questions: ParsedDocxQuestion[];
}

function getAttr(el: Element, localName: string): string {
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (attr.localName === localName || attr.name === localName || attr.name.endsWith(`:${localName}`)) {
      return attr.value;
    }
  }
  return '';
}

function extractTextFromElement(root: Element): string {
  const tNodes = root.getElementsByTagName('*');
  let out = '';
  for (let i = 0; i < tNodes.length; i++) {
    if (tNodes[i].localName === 't') {
      out += tNodes[i].textContent ?? '';
    }
  }
  return out.trim();
}

function parseTableNode(tblNode: Element): { headers: string[]; rows: string[][] } | null {
  const rows: string[][] = [];
  const children = Array.from(tblNode.children);
  for (const child of children) {
    if (child.localName !== 'tr') continue;
    const cells: string[] = [];
    for (const cell of Array.from(child.children)) {
      if (cell.localName !== 'tc') continue;
      cells.push(extractTextFromElement(cell));
    }
    rows.push(cells);
  }
  if (rows.length === 0) return null;
  const headers = rows.shift() ?? [];
  return { headers, rows };
}

function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    default:
      return 'image/png';
  }
}

/**
 * Mem-parse berkas `.docx` langsung di browser dan mengunggah gambar `word/media/*` ke Cloudinary.
 */
export async function parseDocxInBrowser(file: File): Promise<ParsedDocxResult> {
  const zip = await JSZip.loadAsync(file);

  // 1. Baca relasi gambar dari word/_rels/document.xml.rels
  const relsMap: Record<string, string> = {};
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (relsFile) {
    const relsXml = await relsFile.async('string');
    const relsDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
    const rels = Array.from(relsDoc.getElementsByTagName('Relationship'));
    for (const rel of rels) {
      const id = rel.getAttribute('Id') || '';
      const target = rel.getAttribute('Target') || '';
      const type = rel.getAttribute('Type') || '';
      if (type.includes('/image') && id && target) {
        relsMap[id] = target.split('/').pop() || target;
      }
    }
  }

  // 2. Ekstrak seluruh media di word/media/ dan unggah ke Cloudinary
  const imageWebPaths: Record<string, string> = {};
  const mediaEntries = Object.keys(zip.files).filter(
    (name) => name.startsWith('word/media/') && !zip.files[name].dir
  );

  for (const entryName of mediaEntries) {
    const baseName = entryName.split('/').pop() || entryName;
    const ext = (baseName.split('.').pop() || 'png').toLowerCase();
    if (!['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      continue;
    }
    const blob = await zip.file(entryName)!.async('blob');
    const imgFile = new File([blob], baseName, { type: mimeFromExt(ext) });
    const uploaded = await uploadToCloudinary('test', imgFile);
    imageWebPaths[baseName] = uploaded.secureUrl;
  }

  // 3. Parse word/document.xml
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('File word/document.xml tidak ditemukan di dalam DOCX.');
  }
  const docXml = await docFile.async('string');
  const doc = new DOMParser().parseFromString(docXml, 'application/xml');
  const body = Array.from(doc.getElementsByTagName('*')).find((el) => el.localName === 'body');
  if (!body) {
    throw new Error('Tag body tidak ditemukan di dalam document.xml.');
  }

  const elements: ParsedDocxElement[] = [];
  const questions: ParsedDocxQuestion[] = [];
  const skippedNodes = new Set<Element>();
  let pendingTableCaption: string | null = null;
  let lastProcessedWasQuestion = false;

  const bodyChildren = Array.from(body.children);
  for (let idx = 0; idx < bodyChildren.length; idx++) {
    const node = bodyChildren[idx];
    if (skippedNodes.has(node)) continue;

    if (node.localName === 'p') {
      const paraImagesSet = new Set<string>();

      const allDescendants = Array.from(node.getElementsByTagName('*'));
      for (const desc of allDescendants) {
        if (desc.localName === 'blip') {
          const embedId = getAttr(desc, 'embed') || getAttr(desc, 'link');
          const mediaFile = embedId ? relsMap[embedId] : '';
          if (mediaFile && imageWebPaths[mediaFile]) {
            paraImagesSet.add(imageWebPaths[mediaFile]);
          }
        } else if (desc.localName === 'imagedata') {
          const rId = getAttr(desc, 'id');
          const mediaFile = rId ? relsMap[rId] : '';
          if (mediaFile && imageWebPaths[mediaFile]) {
            paraImagesSet.add(imageWebPaths[mediaFile]);
          }
        }
      }

      const paraImages = Array.from(paraImagesSet);
      const text = extractTextFromElement(node);

      if (text !== '') {
        const qMatch = text.match(/^\s*([0-9]+)[.)]\s*(.+)$/);
        if (qMatch) {
          const qNum = Number(qMatch[1]);
          let questionTable: { headers: string[]; rows: string[][] } | null = null;
          const next = bodyChildren[idx + 1];
          if (next && next.localName === 'tbl') {
            questionTable = parseTableNode(next);
            if (questionTable) {
              skippedNodes.add(next);
            }
          }

          const qItem: ParsedDocxQuestion = {
            id: `q${qNum}`,
            label: text,
            question_table: questionTable,
          };
          if (paraImages.length > 0) {
            qItem.image = paraImages[0];
            qItem.images = paraImages;
          }
          questions.push(qItem);
          lastProcessedWasQuestion = true;
        } else {
          lastProcessedWasQuestion = false;

          for (const imgSrc of paraImages) {
            elements.push({ type: 'image', value: imgSrc });
          }

          const capMatch = text.match(/^(Gambar|Tabel|Diagram|Figure)\s+\d+[.:\-\s]/i);
          if (capMatch) {
            const capType = capMatch[1].toLowerCase();
            let attached = false;
            if (elements.length > 0) {
              const lastEl = elements[elements.length - 1];
              if ((capType === 'gambar' || capType === 'figure' || capType === 'diagram') && lastEl.type === 'image') {
                lastEl.caption = text;
                attached = true;
              } else if (capType === 'tabel' && lastEl.type === 'table') {
                lastEl.caption = text;
                attached = true;
              }
            }
            if (!attached) {
              if (capType === 'tabel') {
                pendingTableCaption = text;
              } else {
                elements.push({ type: 'paragraph', value: text, is_caption: true });
              }
            }
          } else {
            elements.push({ type: 'paragraph', value: text });
          }
        }
      } else if (paraImages.length > 0) {
        if (lastProcessedWasQuestion && questions.length > 0) {
          const lastQ = questions[questions.length - 1];
          if (!lastQ.image) {
            lastQ.image = paraImages[0];
            lastQ.images = paraImages;
          }
        }
        for (const imgSrc of paraImages) {
          elements.push({ type: 'image', value: imgSrc });
        }
      }
    } else if (node.localName === 'tbl') {
      const tableData = parseTableNode(node);
      if (tableData) {
        const tableEl: ParsedDocxElement = {
          type: 'table',
          value: tableData,
        };
        if (pendingTableCaption !== null) {
          tableEl.caption = pendingTableCaption;
          pendingTableCaption = null;
        }
        elements.push(tableEl);
      }
    }
  }

  // Gabungkan gambar berturutan menjadi array values
  const mergedElements: ParsedDocxElement[] = [];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.type === 'image') {
      const group: string[] = [String(el.value)];
      let caption = el.caption ?? null;
      while (i + 1 < elements.length && elements[i + 1].type === 'image') {
        i++;
        group.push(String(elements[i].value));
        if (elements[i].caption && caption === null) {
          caption = elements[i].caption ?? null;
        }
      }
      if (group.length > 1) {
        mergedElements.push({
          type: 'image',
          value: group[0],
          values: group,
          caption,
        });
      } else {
        mergedElements.push({ ...el, caption });
      }
    } else {
      mergedElements.push(el);
    }
  }

  // Deteksi judul otomatis
  let title = 'Kasus Baru';
  if (mergedElements.length > 0 && mergedElements[0].type === 'paragraph') {
    const firstText = String(mergedElements[0].value);
    if (/^kasus\s+\d+\s*:?$/i.test(firstText)) {
      if (
        mergedElements.length > 1 &&
        mergedElements[1].type === 'paragraph' &&
        String(mergedElements[1].value).length < 200
      ) {
        title = `${firstText} ${String(mergedElements[1].value)}`;
        mergedElements.shift();
        mergedElements.shift();
      } else {
        title = firstText;
        mergedElements.shift();
      }
    } else if (/^kasus\s+\d+/i.test(firstText) || firstText.length < 180) {
      title = firstText;
      mergedElements.shift();
    }
  }

  return { title, elements: mergedElements, questions };
}
