import { crc32, deflateSync } from "node:zlib";

/** A PDF of `count` pages, each one saying which it is. */
export function pdf(count: number, say = (page: number) => `Pagina numero ${page} CLAVE-${page * 111}`): Buffer {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (let page = 1; page <= count; page++) {
    const text = `BT /F1 24 Tf 72 700 Td (${say(page)}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${3 + page * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const at = objects.map((body, i) => {
    const from = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return from;
  });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((one) => `${String(one).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export function png(width: number, height: number, color: (x: number, y: number) => [number, number, number]): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(color(x, y), y * (width * 3 + 1) + 1 + x * 3);
  const piece = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), piece("IHDR", head), piece("IDAT", deflateSync(rows)), piece("IEND", Buffer.alloc(0))]);
}

/** One picture that moves, for ever, out of several of the same size and kind. The first one is what is seen where it cannot. */
export function apng(frames: Buffer[], ms: number): Buffer {
  const chunks = (file: Buffer) => {
    const found: { name: string; data: Buffer }[] = [];
    for (let at = 8; at < file.length; ) {
      const size = file.readUInt32BE(at);
      found.push({ name: file.toString("latin1", at + 4, at + 8), data: file.subarray(at + 8, at + 8 + size) });
      at += size + 12;
    }
    return found;
  };
  const numbers = (...all: number[]) => {
    const data = Buffer.alloc(all.length * 4);
    all.forEach((one, i) => data.writeUInt32BE(one, i * 4));
    return data;
  };
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    return Buffer.concat([numbers(data.length), body, numbers(crc32(body))]);
  };
  const head = chunks(frames[0]).find((one) => one.name === "IHDR")!.data;
  const out = [frames[0].subarray(0, 8), chunk("IHDR", head), chunk("acTL", numbers(frames.length, 0))];
  let order = 0;
  frames.forEach((frame, i) => {
    const all = chunks(frame);
    if (!all.find((one) => one.name === "IHDR")!.data.equals(head)) throw new Error(`frame ${i} is not like the first one`);
    // Where it goes, how long it stays in thousandths, and that it takes the place of the one before.
    out.push(chunk("fcTL", Buffer.concat([numbers(order++, head.readUInt32BE(0), head.readUInt32BE(4), 0, 0), Buffer.from([ms >> 8, ms & 255, 1000 >> 8, 1000 & 255, 0, 0])])));
    for (const { data } of all.filter((one) => one.name === "IDAT")) out.push(i === 0 ? chunk("IDAT", data) : chunk("fdAT", Buffer.concat([numbers(order++), data])));
  });
  return Buffer.concat([...out, chunk("IEND", Buffer.alloc(0))]);
}
